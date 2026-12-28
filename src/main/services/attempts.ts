import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { effectiveMode, markMatch, markOptionMarks, markQuestion, markShortAnswer, percentage, shuffle, type MarkOutcome } from '../marking'
import { blankMarking, markingTotal } from '../ai/mark'
import { describeAnswer } from '../../shared/answers'
import { MAX_TICK_SECONDS } from '../../shared/api'
import { readQuizSettings } from './quizSettings'
import { CALC_MODELS, type CalcModel } from '../../shared/calc/types'
import { paceSeconds } from '../../shared/study'
import { prefixImagePath, prefixImagePaths } from '../../shared/assets'
import { historyByKey, paceOf, recordOf, trapCounts } from './study'
import {
  compareLabels,
  optionLabel,
  type AnswerRequest,
  type MarkingMode,
  type MatchAnswer,
  type MatchAnswerRequest,
  type QuestionGroup,
  type AttemptListRow,
  type AttemptResult,
  type AttemptSession,
  type AttemptSettings,
  type ModuleColour,
  type QuestionFeedback,
  type QuestionType,
  type MistakeExplanation,
  type ReviewQuestion,
  type AttemptTiming,
  type MarkPoint,
  type QuizAssets,
  type WrittenMarking,
  type WrittenReview,
  type TopicTiming,
  type SessionQuestion,
  type StartAttemptRequest,
  type TickRequest
} from '../../shared/types'
import { ATTEMPT_SELECT, getAttemptRow, mapAttempt, pendingMarkingSql, type RawAttemptRow, UserError } from './rows'

interface RawAttempt {
  id: number
  quiz_id: number
  quiz_version_id: number
  attempt_number: number | null
  status: string
  is_practice: number
  marking_mode: MarkingMode
  feedback_mode: 'end' | 'each'
  settings_json: string
  started_at: string
  submitted_at: string | null
  duration_seconds: number
  marks_available: number
  current_position: number
}

interface RawResponse {
  id: number
  question_id: number
  display_position: number
  option_order_json: string
  selected_option_ids_json: string
  is_correct: number | null
  marks_awarded: number | null
  time_spent_seconds: number
  flagged: number
  revealed_at: string | null
  answered_at: string | null
  visit_count: number
  answer_changes: number
  first_answer_seconds: number | null
  prompt: string
  type: QuestionType
  marks: number
  explanation: string | null
  topic: string | null
  model_answer: string | null
  mark_scheme_json: string | null
  answers_json: string | null
  image: string | null
  scoring: MarkingMode | null
  group_key: string | null
  group_stem: string | null
  items_json: string | null
  /** The question's right letter for each item (questions.match_json). */
  q_match_json: string | null
  answer_rules: string | null
  /** The answer given to a matching question (responses.match_json). */
  match_json: string | null
  written_answer: string | null
  /** Short answers: the working shown, marked against the mark scheme if the final answer is wrong. */
  working: string | null
  /** Claude's explanation of the mistake (MistakeExplanation). */
  mistake_json: string | null
  marking_json: string | null
  marked_by: string | null
  q_version_id: number
  qkey: string | null
  source: string | null
  traps_json: string | null
  hint: string | null
  hint_used: number
  unsure: number
}

function mistakeOf(json: string | null): MistakeExplanation | null {
  if (!json) return null
  try {
    const v = JSON.parse(json) as Partial<MistakeExplanation> | null
    if (!v || typeof v.why !== 'string' || typeof v.correct !== 'string') return null
    return {
      why: v.why,
      correct: v.correct,
      tip: typeof v.tip === 'string' ? v.tip : '',
      at: typeof v.at === 'string' ? v.at : '',
      similarDraft: typeof v.similarDraft === 'string' ? v.similarDraft : null,
      chat: Array.isArray(v.chat)
        ? v.chat.filter((c) => typeof c?.question === 'string' && typeof c.answer === 'string').map((c) => ({ question: c.question, answer: c.answer, at: String(c.at ?? '') }))
        : []
    }
  } catch {
    return null
  }
}

interface RawOption {
  id: number
  question_id: number
  label: string
  text: string
  is_correct: number
  marks: number | null
  feedback: string | null
  pinned: number
}

export { MAX_TICK_SECONDS }

/** Every column a response needs, with its question's. */
const RESPONSE_SELECT = `SELECT r.*, q.prompt, q.type, q.marks, q.explanation, q.topic, q.model_answer, q.mark_scheme_json,
  q.answers_json, q.image, q.scoring, q.group_key, q.group_stem, q.items_json, q.match_json AS q_match_json, q.answer_rules,
  q.quiz_version_id AS q_version_id, q.qkey, q.source, q.traps_json, q.hint
  FROM responses r JOIN questions q ON q.id = r.question_id`

const MODES: readonly MarkingMode[] = ['strict', 'partial', 'moodle', 'custom']

/** The attempt's scoring mode: from its settings, which hold every mode, else the old column. */
function attemptMode(a: RawAttempt): MarkingMode {
  try {
    const m = (JSON.parse(a.settings_json) as Partial<AttemptSettings>).marking
    if (m && MODES.includes(m)) return m
  } catch {
    // fall through
  }
  return a.marking_mode
}

function loadAttempt(db: DB, id: number): RawAttempt {
  const a = db.prepare('SELECT * FROM attempts WHERE id = ?').get(id) as RawAttempt | undefined
  if (!a) throw new UserError('That attempt no longer exists.', 'NOT_FOUND')
  return a
}

function requireInProgress(a: RawAttempt): void {
  if (a.status !== 'in_progress') throw new UserError('This attempt has already finished.', 'NOT_IN_PROGRESS')
}

function parseIds(json: string): number[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []
  } catch {
    return []
  }
}

function nextAttemptNumber(db: DB, quizId: number): number {
  return (
    ((db
      .prepare('SELECT MAX(attempt_number) FROM attempts WHERE quiz_id = ?')
      .pluck()
      .get(quizId) as number | null) ?? 0) + 1
  )
}

export function startAttempt(db: DB, req: StartAttemptRequest, random: () => number = Math.random): number {
  const quiz = db
    .prepare('SELECT q.id, q.archived_at, m.archived_at AS m_archived FROM quizzes q JOIN modules m ON m.id = q.module_id WHERE q.id = ?')
    .get(req.quizId) as { id: number; archived_at: string | null; m_archived: string | null } | undefined
  if (!quiz) throw new UserError('That quiz no longer exists.', 'NOT_FOUND')
  if (quiz.archived_at || quiz.m_archived) throw new UserError('Restore this quiz from the archive before taking it.')

  let versionId: number
  let questionIds: number[]
  let parentId: number | null = null
  const isPractice = req.practiceFromAttemptId !== null

  if (req.practiceFromAttemptId !== null) {
    const src = loadAttempt(db, req.practiceFromAttemptId)
    if (src.quiz_id !== req.quizId || src.status !== 'submitted') {
      throw new UserError('Practice runs can only be started from a finished attempt of this quiz.')
    }
    versionId = src.quiz_version_id
    parentId = src.id
    questionIds = db
      .prepare(
        `SELECT r.question_id FROM responses r JOIN questions q ON q.id = r.question_id
         WHERE r.attempt_id = ? AND COALESCE(r.is_correct, 0) = 0 ORDER BY q.quiz_version_id, q.position`
      )
      .pluck()
      .all(src.id) as number[]
    if (questionIds.length === 0) throw new UserError('Every answer in that attempt was right, so there is nothing to practise.')
  } else {
    const v = db
      .prepare('SELECT id FROM quiz_versions WHERE quiz_id = ? ORDER BY version_no DESC LIMIT 1')
      .get(req.quizId) as { id: number } | undefined
    if (!v) throw new UserError('This quiz has no questions.')
    versionId = v.id
    questionIds = db
      .prepare(
        `SELECT id FROM questions WHERE quiz_version_id = ?
           AND (@types = 'all' OR (@types = 'written' AND type = 'written') OR (@types = 'choice' AND type <> 'written'))
         ORDER BY position`
      )
      .pluck()
      .all(versionId, { types: req.settings.questionTypes ?? 'all' }) as number[]
    if (questionIds.length === 0) throw new UserError('This quiz has no questions of that kind.')
  }

  const practice = req.settings.practice === true
  // A quiz set to keep its options in order never shuffles them.
  const quizSettings = readQuizSettings(db, req.quizId)
  // Pace: the time limit (or the quiz's) spread over the questions.
  const paceLimit = req.settings.timeLimitMinutes ?? quizSettings.timeLimitMinutes
  const s: AttemptSettings = {
    shuffleQuestions: req.settings.shuffleQuestions,
    shuffleOptions: req.settings.shuffleOptions && quizSettings.shuffleOptions,
    // Practice: no clock, and each answer and explanation straight after the question.
    feedback: practice ? 'each' : req.settings.feedback,
    timeLimitMinutes: practice ? null : req.settings.timeLimitMinutes,
    marking: MODES.includes(req.settings.marking) ? req.settings.marking : 'strict',
    aiMarking: req.settings.aiMarking ?? false,
    questionTypes: req.settings.questionTypes ?? 'all',
    timeWarning: !practice && req.settings.timeWarning !== false && req.settings.timeLimitMinutes !== null,
    practice,
    warnUnanswered: req.settings.warnUnanswered !== undefined ? req.settings.warnUnanswered : quizSettings.warnUnanswered,
    // A retry keeps the pace per question of the attempt it retries.
    paceSeconds: (isPractice ? req.settings.paceSeconds : null) ?? paceSeconds(paceLimit, questionIds.length),
    showPace: req.settings.showPace ?? quizSettings.showPace,
    hints: req.settings.hints,
    ...(req.settings.calculator ? { calculator: req.settings.calculator } : {}),
    ...(isPractice && req.settings.set
      ? { set: { ...req.settings.set, label: req.settings.set.label.startsWith('Retry: ') ? req.settings.set.label : `Retry: ${req.settings.set.label}` } }
      : {})
  }
  return createAttempt(db, { quizId: req.quizId, versionId, isPractice, parentId, settings: s, questionIds, replaceInProgress: req.replaceInProgress }, random)
}

export interface NewAttempt {
  quizId: number
  versionId: number
  isPractice: boolean
  parentId: number | null
  settings: AttemptSettings
  /** In the order to ask them (before any shuffle); groups must already sit together. */
  questionIds: number[]
  replaceInProgress: boolean
}

/** Save a new attempt and its empty responses, shuffling as its settings say. */
export function createAttempt(db: DB, n: NewAttempt, random: () => number = Math.random): number {
  // Unless this attempt says otherwise, hints follow the setting: so sets and cram rounds do too.
  const s: AttemptSettings = { ...n.settings, hints: n.settings.hints ?? hintsOn(db) }
  const { questionIds } = n
  const existing = db
    .prepare(`SELECT id FROM attempts WHERE quiz_id = ? AND status = 'in_progress'`)
    .pluck()
    .all(n.quizId) as number[]

  const tx = db.transaction((): number => {
    if (existing.length > 0) {
      if (!n.replaceInProgress) {
        throw new UserError('You already have an unfinished attempt at this quiz.', 'IN_PROGRESS')
      }
      db.prepare(`UPDATE attempts SET status = 'abandoned' WHERE quiz_id = ? AND status = 'in_progress'`).run(n.quizId)
    }
    // Group names are per version: a set can mix groups from several quizzes.
    const groups = db
      .prepare(`SELECT id, quiz_version_id || ':' || group_key AS group_key FROM questions WHERE id IN (${questionIds.map(() => '?').join(',')})`)
      .all(...questionIds) as { id: number; group_key: string | null }[]
    const order = s.shuffleQuestions ? shuffleKeepingGroups(questionIds, new Map(groups.map((g) => [g.id, g.group_key])), random) : questionIds
    const marks = db
      .prepare(`SELECT COALESCE(SUM(marks), 0) FROM questions WHERE id IN (${order.map(() => '?').join(',')})`)
      .pluck()
      .get(...order) as number
    const info = db
      .prepare(
        `INSERT INTO attempts (quiz_id, quiz_version_id, attempt_number, status, is_practice, marking_mode,
           feedback_mode, settings_json, started_at, marks_available, parent_attempt_id)
         VALUES (?, ?, NULL, 'in_progress', ?, ?, ?, ?, ?, ?, ?)`
      )
      // The column only knows the two original modes; settings_json holds the exact one.
      .run(n.quizId, n.versionId, n.isPractice ? 1 : 0, s.marking === 'strict' ? 'strict' : 'partial', s.feedback, JSON.stringify(s), nowIso(), marks, n.parentId)
    const attemptId = Number(info.lastInsertRowid)
    const optStmt = db.prepare('SELECT id, pinned FROM options WHERE question_id = ? ORDER BY length(label), label')
    const typeStmt = db.prepare('SELECT type FROM questions WHERE id = ?').pluck()
    const insR = db.prepare(
      `INSERT INTO responses (attempt_id, question_id, display_position, option_order_json)
       VALUES (?, ?, ?, ?)`
    )
    order.forEach((qid, i) => {
      const opts = optStmt.all(qid) as { id: number; pinned: number }[]
      // Matching questions list their choices in CSV order; pinned options keep their place.
      const optOrder = s.shuffleOptions && typeStmt.get(qid) !== 'match' ? shufflePinned(opts, random) : opts.map((o) => o.id)
      insR.run(attemptId, qid, i + 1, JSON.stringify(optOrder))
    })
    return attemptId
  })
  return tx()
}

/**
 * Shuffle questions, keeping each group's questions together and in their CSV order: the
 * groups and the questions outside groups are shuffled as blocks.
 */
export function shuffleKeepingGroups(ids: readonly number[], groupOf: ReadonlyMap<number, string | null>, random: () => number = Math.random): number[] {
  const blocks: number[][] = []
  const byKey = new Map<string, number[]>()
  for (const id of ids) {
    const key = groupOf.get(id) ?? null
    if (key === null) {
      blocks.push([id])
      continue
    }
    const block = byKey.get(key)
    if (block) block.push(id)
    else {
      const b = [id]
      byKey.set(key, b)
      blocks.push(b)
    }
  }
  return shuffle(blocks, random).flat()
}

/** Shuffle options, leaving pinned ones where they are. */
export function shufflePinned(opts: readonly { id: number; pinned: number | boolean }[], random: () => number = Math.random): number[] {
  const free = shuffle(
    opts.filter((o) => !o.pinned).map((o) => o.id),
    random
  )
  let k = 0
  return opts.map((o) => (o.pinned ? o.id : free[k++]))
}

function loadResponses(db: DB, attemptId: number): { responses: RawResponse[]; options: Map<number, RawOption[]> } {
  const responses = db
    .prepare(
      `${RESPONSE_SELECT} WHERE r.attempt_id = ? ORDER BY r.display_position`
    )
    .all(attemptId) as RawResponse[]
  const options = new Map<number, RawOption[]>()
  const all = db
    .prepare(
      `SELECT o.* FROM options o JOIN responses r ON r.question_id = o.question_id WHERE r.attempt_id = ?`
    )
    .all(attemptId) as RawOption[]
  for (const o of all) {
    const list = options.get(o.question_id) ?? []
    list.push(o)
    options.set(o.question_id, list)
  }
  return { responses, options }
}

function orderedOptions(r: RawResponse, options: Map<number, RawOption[]>): RawOption[] {
  const byId = new Map((options.get(r.question_id) ?? []).map((o) => [o.id, o]))
  const order = parseIds(r.option_order_json)
  const list = order.map((id) => byId.get(id)).filter((o): o is RawOption => !!o)
  // Guard against a malformed order: fall back to label order.
  return list.length === byId.size && list.length > 0 ? list : [...byId.values()].sort((a, b) => compareLabels(a.label, b.label))
}

function schemeOf(r: RawResponse): MarkPoint[] {
  try {
    const v = JSON.parse(r.mark_scheme_json ?? '[]') as MarkPoint[]
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/**
 * Whether a response is marked against a mark scheme: every written answer, and short answers
 * whose question has a scheme, which gives method marks for the working.
 */
function usesScheme(r: RawResponse): boolean {
  return r.type === 'written' || (r.type === 'short' && schemeOf(r).length > 0)
}

function autoMarking(scheme: MarkPoint[], full: boolean, reason: string, feedback: string): WrittenMarking {
  return {
    points: scheme.map((p) => ({ awarded: full ? p.marks : 0, evidence: '', reason })),
    feedback,
    markedBy: 'auto',
    model: null,
    markedAt: nowIso(),
    edited: false
  }
}

/**
 * A short answer with a mark scheme, marked without anyone reading it where that is possible:
 * full marks for a right final answer, and nothing for a wrong one with no working. Null when the
 * working needs reading.
 */
function autoShortMarking(r: RawResponse): WrittenMarking | null {
  const scheme = schemeOf(r)
  const answer = (r.written_answer ?? '').trim()
  if (markShortAnswer(answer, answersOf(r), r.marks, r.answer_rules).isCorrect) {
    return autoMarking(scheme, true, 'The final answer is right.', '')
  }
  if ((r.working ?? '').trim()) return null
  return answer
    ? autoMarking(scheme, false, 'The final answer is wrong and no working was shown.', 'Your final answer is wrong. Show your working next time: marks can be given for correct steps.')
    : blankMarking(scheme)
}

function answersOf(r: RawResponse): string[] {
  try {
    const v = JSON.parse(r.answers_json ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function jsonStrings(json: string | null): string[] {
  try {
    const v = JSON.parse(json ?? '[]') as unknown
    return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : []
  } catch {
    return []
  }
}

/** A matching answer: one option id (or null) per item. */
function matchAnswerOf(r: RawResponse, itemCount: number): MatchAnswer {
  let v: unknown = []
  try {
    v = JSON.parse(r.match_json ?? '[]')
  } catch {
    v = []
  }
  const list = Array.isArray(v) ? v : []
  return Array.from({ length: itemCount }, (_, i) => (Number.isInteger(list[i]) ? (list[i] as number) : null))
}

/** The right option id for each item of a matching question. */
function correctMatchOf(r: RawResponse, opts: RawOption[]): number[] {
  const byLabel = new Map(opts.map((o) => [o.label, o.id]))
  return jsonStrings(r.q_match_json).map((l) => byLabel.get(l) ?? -1)
}

/**
 * Where each response sits in its group, by display order (groups are always consecutive).
 * Names belong to a version: two quizzes in one practice set can both have a group "t".
 */
function groupsOf(responses: RawResponse[], versionId: number): Map<number, QuestionGroup> {
  const keyOf = (r: RawResponse | undefined): string | null =>
    !r?.group_key ? null : r.q_version_id === versionId ? r.group_key : `v${r.q_version_id}:${r.group_key}`
  const out = new Map<number, QuestionGroup>()
  let i = 0
  while (i < responses.length) {
    const key = keyOf(responses[i])
    if (!key) {
      i++
      continue
    }
    let j = i
    while (j < responses.length && keyOf(responses[j]) === key) j++
    const stem = responses.slice(i, j).find((r) => r.group_stem)?.group_stem ?? null
    for (let k = i; k < j; k++) out.set(responses[k].question_id, { key, stem, index: k - i + 1, size: j - i })
    i = j
  }
  return out
}

/** The images that came with a quiz version, as data: URLs by path. */
export function versionAssets(db: DB, versionId: number): QuizAssets {
  const rows = db.prepare('SELECT path, mime, data FROM quiz_assets WHERE quiz_version_id = ?').all(versionId) as {
    path: string
    mime: string
    data: Buffer
  }[]
  return Object.fromEntries(rows.map((r) => [r.path, `data:${r.mime};base64,${Buffer.from(r.data).toString('base64')}`]))
}

/**
 * The images an attempt needs. A practice set draws on several quizzes, so each question's
 * images are put under its version's folder (v12/diagram.png) and its text pointed there.
 */
function attemptAssets(db: DB, a: RawAttempt, responses: RawResponse[], options: Map<number, RawOption[]>): QuizAssets {
  const foreign = [...new Set(responses.map((r) => r.q_version_id))].filter((v) => v !== a.quiz_version_id)
  if (foreign.length === 0) return versionAssets(db, a.quiz_version_id)
  const out: QuizAssets = { ...versionAssets(db, a.quiz_version_id) }
  for (const v of foreign) for (const [path, url] of Object.entries(versionAssets(db, v))) out[`v${v}/${path}`] = url
  const fix = (t: string | null, prefix: string): string | null => (t === null ? null : prefixImagePaths(t, prefix))
  for (const r of responses) {
    if (r.q_version_id === a.quiz_version_id) continue
    const p = `v${r.q_version_id}`
    r.prompt = prefixImagePaths(r.prompt, p)
    r.image = r.image === null ? null : prefixImagePath(r.image, p)
    r.explanation = fix(r.explanation, p)
    r.group_stem = fix(r.group_stem, p)
    r.model_answer = fix(r.model_answer, p)
    r.hint = fix(r.hint, p)
    if (r.items_json) r.items_json = JSON.stringify(jsonStrings(r.items_json).map((x) => prefixImagePaths(x, p)))
    for (const o of options.get(r.question_id) ?? []) {
      o.text = prefixImagePaths(o.text, p)
      o.feedback = fix(o.feedback, p)
    }
  }
  return out
}

function markingOf(r: RawResponse): WrittenMarking | null {
  if (!r.marking_json) return null
  try {
    return JSON.parse(r.marking_json) as WrittenMarking
  } catch {
    return null
  }
}

function writtenReview(r: RawResponse): WrittenReview {
  return { modelAnswer: r.model_answer ?? '', markScheme: schemeOf(r), marking: markingOf(r) }
}

function reviewOf(r: RawResponse): WrittenReview | null {
  return usesScheme(r) ? writtenReview(r) : null
}

const hasOptionMarks = (opts: RawOption[]): boolean => opts.length > 0 && opts.every((o) => o.marks !== null)

/** How one response is scored, given the attempt's mode. */
function modeFor(r: RawResponse, opts: RawOption[], attempt: MarkingMode): MarkingMode {
  return effectiveMode(r.scoring, hasOptionMarks(opts), attempt)
}

/** Mark an automatically marked (choice, matching or short-answer) response. */
function markAuto(r: RawResponse, opts: RawOption[], attempt: MarkingMode): MarkOutcome {
  if (r.unsure === 1) return { isCorrect: false, marksAwarded: 0 }
  if (r.type === 'short') return markShortAnswer(r.written_answer ?? '', answersOf(r), r.marks, r.answer_rules)
  const mode = modeFor(r, opts, attempt)
  if (r.type === 'match') {
    const correct = correctMatchOf(r, opts)
    return markMatch(correct, matchAnswerOf(r, correct.length), r.marks, mode)
  }
  const selected = parseIds(r.selected_option_ids_json)
  if (mode === 'custom' && hasOptionMarks(opts)) {
    return markOptionMarks(new Map(opts.map((o) => [o.id, o.marks ?? 0])), selected, r.marks)
  }
  return markQuestion(opts.filter((o) => o.is_correct === 1).map((o) => o.id), selected, r.marks, mode, opts.length)
}

function optionMarksOf(opts: RawOption[]): Record<number, number> | null {
  return hasOptionMarks(opts) ? Object.fromEntries(opts.map((o) => [o.id, o.marks ?? 0])) : null
}

function optionFeedbackOf(opts: RawOption[]): Record<number, string> | null {
  const withText = opts.filter((o) => o.feedback)
  return withText.length ? Object.fromEntries(withText.map((o) => [o.id, o.feedback ?? ''])) : null
}

function feedbackFor(r: RawResponse, opts: RawOption[], mode: MarkingMode): QuestionFeedback {
  if (usesScheme(r)) {
    const m = markingOf(r)
    const total = m ? markingTotal(m) : 0
    return {
      correctOptionIds: [],
      marksAwarded: total,
      isCorrect: total >= r.marks,
      explanation: r.explanation,
      written: writtenReview(r),
      ...(r.type === 'short' ? { acceptedAnswers: answersOf(r).map((x) => describeAnswer(x, r.answer_rules)) } : {})
    }
  }
  const outcome = markAuto(r, opts, mode)
  return {
    correctOptionIds: opts.filter((o) => o.is_correct === 1).map((o) => o.id),
    marksAwarded: outcome.marksAwarded,
    isCorrect: outcome.isCorrect,
    explanation: r.explanation,
    ...(r.type === 'short'
      ? { acceptedAnswers: answersOf(r).map((x) => describeAnswer(x, r.answer_rules)) }
      : {
          optionMarks: modeFor(r, opts, mode) === 'custom' ? optionMarksOf(opts) : null,
          optionFeedback: optionFeedbackOf(opts),
          ...(r.type === 'match' ? { correctMatch: correctMatchOf(r, opts) } : {})
        })
  }
}

export function getSession(db: DB, id: number): AttemptSession {
  const a = loadAttempt(db, id)
  requireInProgress(a)
  const meta = db
    .prepare(
      `SELECT q.title, m.id AS module_id, m.name, m.colour, v.version_no FROM quizzes q JOIN modules m ON m.id = q.module_id
       JOIN quiz_versions v ON v.id = ? WHERE q.id = ?`
    )
    .get(a.quiz_version_id, a.quiz_id) as { title: string; module_id: number; name: string; colour: string; version_no: number }
  const { responses, options } = loadResponses(db, id)
  const assets = attemptAssets(db, a, responses, options)
  const mode = attemptMode(a)
  const groups = groupsOf(responses, a.quiz_version_id)
  const offersHints = (JSON.parse(a.settings_json) as AttemptSettings).hints === true
  const questions: SessionQuestion[] = responses.map((r) => {
    const opts = orderedOptions(r, options)
    const items = r.type === 'match' ? jsonStrings(r.items_json) : []
    return {
      id: r.question_id,
      displayPosition: r.display_position,
      prompt: r.prompt,
      image: r.image,
      type: r.type,
      marks: r.marks,
      topic: r.topic,
      options: opts.map((o, i) => ({ id: o.id, label: optionLabel(i), text: o.text })),
      selected: parseIds(r.selected_option_ids_json),
      scoring: modeFor(r, opts, mode),
      group: groups.get(r.question_id) ?? null,
      items,
      matchAnswer: matchAnswerOf(r, items.length),
      flagged: r.flagged === 1,
      unsure: r.unsure === 1,
      hasHint: offersHints && !!r.hint,
      hint: r.hint_used === 1 ? r.hint : null,
      timeSpent: Math.round(r.time_spent_seconds),
      writtenAnswer: r.written_answer ?? '',
      takesWorking: r.type === 'short' && usesScheme(r),
      working: r.working ?? '',
      feedback: r.revealed_at ? feedbackFor(r, opts, mode) : null
    }
  })
  return {
    id: a.id,
    quizId: a.quiz_id,
    quizTitle: (JSON.parse(a.settings_json) as AttemptSettings).set?.label ?? meta.title,
    moduleId: meta.module_id,
    moduleName: meta.name,
    moduleColour: meta.colour as ModuleColour,
    versionNo: meta.version_no,
    isPractice: a.is_practice === 1,
    projectedAttemptNumber: a.is_practice === 1 ? null : nextAttemptNumber(db, a.quiz_id),
    settings: JSON.parse(a.settings_json) as AttemptSettings,
    startedAt: a.started_at,
    durationSeconds: Math.round(a.duration_seconds),
    currentPosition: a.current_position,
    marksAvailable: a.marks_available,
    questions,
    assets
  }
}

function loadResponse(db: DB, attemptId: number, questionId: number): RawResponse {
  const r = db
    .prepare(
      `${RESPONSE_SELECT} WHERE r.attempt_id = ? AND r.question_id = ?`
    )
    .get(attemptId, questionId) as RawResponse | undefined
  if (!r) throw new UserError('That question is not part of this attempt.')
  return r
}

export function saveAnswer(db: DB, req: AnswerRequest): void {
  const a = loadAttempt(db, req.attemptId)
  requireInProgress(a)
  const r = loadResponse(db, req.attemptId, req.questionId)
  if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
  const valid = new Set(parseIds(r.option_order_json))
  const selected = [...new Set(req.selected)]
  if (!selected.every((id) => valid.has(id))) throw new UserError('That option does not belong to this question.')
  if (r.type === 'single' && selected.length > 1) throw new UserError('Choose only one option for this question.')
  const previous = parseIds(r.selected_option_ids_json)
  const changed =
    previous.length > 0 && (previous.length !== selected.length || previous.some((id) => !selected.includes(id)))
  db.prepare(
    `UPDATE responses SET selected_option_ids_json = ?, unsure = 0, answered_at = ?,
       answer_changes = answer_changes + ?,
       first_answer_seconds = COALESCE(first_answer_seconds, CASE WHEN ? > 0 THEN time_spent_seconds END)
     WHERE id = ?`
  ).run(JSON.stringify(selected), selected.length ? nowIso() : null, changed ? 1 : 0, selected.length, r.id)
}

export function saveMatch(db: DB, req: MatchAnswerRequest): void {
  const a = loadAttempt(db, req.attemptId)
  requireInProgress(a)
  const r = loadResponse(db, req.attemptId, req.questionId)
  if (r.type !== 'match') throw new UserError('That question is not a matching question.')
  if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
  const items = jsonStrings(r.items_json).length
  const valid = new Set(parseIds(r.option_order_json))
  if (req.answer.length !== items) throw new UserError('Give one answer per item.')
  if (!req.answer.every((id) => id === null || valid.has(id))) throw new UserError('That option does not belong to this question.')
  const previous = matchAnswerOf(r, items)
  const changed = previous.some((id, i) => id !== null && id !== req.answer[i])
  const any = req.answer.some((id) => id !== null)
  db.prepare(
    `UPDATE responses SET match_json = ?, unsure = 0, answered_at = ?, answer_changes = answer_changes + ?,
       first_answer_seconds = COALESCE(first_answer_seconds, CASE WHEN ? > 0 THEN time_spent_seconds END)
     WHERE id = ?`
  ).run(JSON.stringify(req.answer), any ? nowIso() : null, changed ? 1 : 0, any ? 1 : 0, r.id)
}

export function revealAnswer(db: DB, attemptId: number, questionId: number): QuestionFeedback {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  if (a.feedback_mode !== 'each') throw new UserError('Answers are shown at the end of this attempt.')
  const r = loadResponse(db, attemptId, questionId)
  if (usesScheme(r)) {
    if (!r.revealed_at) {
      db.prepare('UPDATE responses SET revealed_at = ? WHERE id = ?').run(nowIso(), r.id)
      const m = r.type === 'short' ? autoShortMarking(r) : (r.written_answer ?? '').trim() ? null : blankMarking(schemeOf(r))
      if (m) applyMarking(db, attemptId, questionId, m)
    }
    return feedbackFor(loadResponse(db, attemptId, questionId), [], attemptMode(a))
  }
  const { options } = loadResponses(db, attemptId)
  const fb = feedbackFor(r, orderedOptions(r, options), attemptMode(a))
  if (!r.revealed_at) {
    db.prepare('UPDATE responses SET revealed_at = ?, is_correct = ?, marks_awarded = ? WHERE id = ?').run(
      nowIso(),
      fb.isCorrect ? 1 : 0,
      fb.marksAwarded,
      r.id
    )
  }
  return fb
}

export function setFlag(db: DB, attemptId: number, questionId: number, flagged: boolean): void {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  const r = loadResponse(db, attemptId, questionId)
  db.prepare('UPDATE responses SET flagged = ? WHERE id = ?').run(flagged ? 1 : 0, r.id)
}

/**
 * "I don't know": clears whatever was answered, so the question scores 0 with nothing left to mark,
 * and is recorded apart from a wrong answer. Any answer saved afterwards clears it again.
 */
export function setUnsure(db: DB, attemptId: number, questionId: number, unsure: boolean): void {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  const r = loadResponse(db, attemptId, questionId)
  if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
  if (!unsure) {
    // Only undoes "I don't know": an answer given since stays.
    db.prepare('UPDATE responses SET unsure = 0, answered_at = NULL WHERE id = ? AND unsure = 1').run(r.id)
    return
  }
  db.prepare(
    `UPDATE responses SET unsure = 1, answered_at = ?, selected_option_ids_json = '[]', match_json = NULL,
       written_answer = NULL, working = NULL WHERE id = ?`
  ).run(nowIso(), r.id)
}

export interface CalculatorChoice {
  on: boolean
  model: CalcModel
}

/** The calculator as last chosen on the setup page. Off at first; kept on this computer. */
export function calculatorChoice(db: DB): CalculatorChoice {
  const stored = db.prepare(`SELECT value FROM settings WHERE key = 'calculator'`).pluck().get() as string | undefined
  const [state, model] = stored?.split(':') ?? []
  return { on: state === 'on', model: CALC_MODELS.find((m) => m.id === model)?.id ?? 'gcse' }
}

export function setCalculatorChoice(db: DB, choice: CalculatorChoice): void {
  db.prepare(`INSERT INTO settings (key, value) VALUES ('calculator', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
    `${choice.on ? 'on' : 'off'}:${choice.model}`
  )
}

/** Whether new attempts offer hints, as last chosen when starting one. Off at first; kept on this computer. */
export function hintsOn(db: DB): boolean {
  return db.prepare(`SELECT value FROM settings WHERE key = 'show_hints'`).pluck().get() === '1'
}

export function setHintsOn(db: DB, on: boolean): void {
  db.prepare(`INSERT INTO settings (key, value) VALUES ('show_hints', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(on ? '1' : '0')
}

/** Give a question's hint, and record that it was used. */
export function useHint(db: DB, attemptId: number, questionId: number): string {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  if ((JSON.parse(a.settings_json) as AttemptSettings).hints !== true) throw new UserError('This attempt was started without hints.')
  const r = loadResponse(db, attemptId, questionId)
  if (!r.hint) throw new UserError('There is no hint for this question.')
  if (r.hint_used !== 1) {
    // With the answer showing, a hint is no help and shouldn't count against it.
    if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
    db.prepare('UPDATE responses SET hint_used = 1 WHERE id = ?').run(r.id)
  }
  // Pictures from another quiz are kept under its version, as attemptAssets puts them.
  return r.q_version_id === a.quiz_version_id ? r.hint : prefixImagePaths(r.hint, `v${r.q_version_id}`)
}

export function tick(db: DB, req: TickRequest): void {
  const a = loadAttempt(db, req.attemptId)
  if (a.status !== 'in_progress') return
  const seconds = Math.min(Math.max(req.seconds, 0), MAX_TICK_SECONDS)
  const tx = db.transaction(() => {
    db.prepare('UPDATE attempts SET duration_seconds = duration_seconds + ?, current_position = ? WHERE id = ?').run(
      seconds,
      Math.max(0, Math.floor(req.position)),
      a.id
    )
    if (req.questionId !== null) {
      db.prepare(
        `UPDATE responses SET time_spent_seconds = time_spent_seconds + ?, visit_count = visit_count + ?
         WHERE attempt_id = ? AND question_id = ?`
      ).run(seconds, req.visit ? 1 : 0, a.id, req.questionId)
    }
  })
  tx()
}

/**
 * A cram round can be stopped part-way. Questions the student never got to say nothing about
 * what they know, so they leave the round instead of counting as wrong. Returns how many stay.
 */
function dropUnreached(db: DB, id: number): number {
  db.prepare(
    `DELETE FROM responses WHERE attempt_id = ? AND answered_at IS NULL AND revealed_at IS NULL AND unsure = 0
       AND TRIM(COALESCE(working, '')) = ''`
  ).run(id)
  const left = db.prepare('SELECT id FROM responses WHERE attempt_id = ? ORDER BY display_position').pluck().all(id) as number[]
  const place = db.prepare('UPDATE responses SET display_position = ? WHERE id = ?')
  left.forEach((r, i) => place.run(i + 1, r))
  db.prepare(
    `UPDATE attempts SET marks_available = (SELECT COALESCE(SUM(q.marks), 0) FROM responses r JOIN questions q ON q.id = r.question_id
       WHERE r.attempt_id = attempts.id) WHERE id = ?`
  ).run(id)
  return left.length
}

/** Finish an attempt. False when it was a cram round with nothing answered, which is discarded instead. */
export function submitAttempt(db: DB, id: number, now: string = nowIso()): boolean {
  let a = loadAttempt(db, id)
  requireInProgress(a)
  const tx = db.transaction((): boolean => {
    if ((JSON.parse(a.settings_json) as AttemptSettings).cram) {
      if (dropUnreached(db, id) === 0) {
        abandonAttempt(db, id)
        return false
      }
      a = loadAttempt(db, id)
    }
    const { responses, options } = loadResponses(db, id)
    let awarded = 0
    const upd = db.prepare('UPDATE responses SET is_correct = ?, marks_awarded = ? WHERE id = ?')
    for (const r of responses) {
      if (usesScheme(r)) {
        let m = markingOf(r)
        if (!m) m = r.type === 'short' ? autoShortMarking(r) : (r.written_answer ?? '').trim() ? null : blankMarking(schemeOf(r))
        if (m && !r.marking_json) {
          db.prepare(`UPDATE responses SET marking_json = ?, marked_by = 'auto' WHERE id = ?`).run(JSON.stringify(m), r.id)
        }
        const got = m ? markingTotal(m) : 0
        awarded += got
        upd.run(m && got >= r.marks ? 1 : 0, got, r.id)
        continue
      }
      const out = markAuto(r, options.get(r.question_id) ?? [], attemptMode(a))
      awarded += out.marksAwarded
      upd.run(out.isCorrect ? 1 : 0, out.marksAwarded, r.id)
    }
    awarded = Math.round(awarded * 10000) / 10000
    const number = a.is_practice === 1 ? null : nextAttemptNumber(db, a.quiz_id)
    db.prepare(
      `UPDATE attempts SET status = 'submitted', submitted_at = ?, marks_awarded = ?, percentage = ?,
         attempt_number = ? WHERE id = ?`
    ).run(now, awarded, percentage(awarded, a.marks_available), number, id)
    recomputeAttempt(db, id)
    return true
  })
  return tx()
}

// ---------------------------------------------------------------------------
// Written answers

export function saveWritten(db: DB, attemptId: number, questionId: number, text: string): void {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  const r = loadResponse(db, attemptId, questionId)
  if (r.type !== 'written' && r.type !== 'short') throw new UserError('That question does not take a typed answer.')
  if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
  const previous = (r.written_answer ?? '').trim()
  const next = text.slice(0, r.type === 'short' ? 500 : 8000)
  const changed = previous !== '' && previous !== next.trim()
  db.prepare(
    `UPDATE responses SET written_answer = ?, unsure = 0, answered_at = ?, answer_changes = answer_changes + ?,
       selected_option_ids_json = '[]',
       first_answer_seconds = COALESCE(first_answer_seconds, CASE WHEN ? > 0 THEN time_spent_seconds END)
     WHERE id = ?`
  ).run(next, next.trim() ? nowIso() : null, changed && !previous.startsWith(next.trim()) && !next.trim().startsWith(previous) ? 1 : 0, next.trim().length, r.id)
}

/** The working shown for a short answer whose question has a mark scheme. */
export function saveWorking(db: DB, attemptId: number, questionId: number, text: string): void {
  const a = loadAttempt(db, attemptId)
  requireInProgress(a)
  const r = loadResponse(db, attemptId, questionId)
  if (r.type !== 'short' || !usesScheme(r)) throw new UserError('That question does not take working.')
  if (r.revealed_at) throw new UserError('You have already checked this answer.', 'LOCKED')
  db.prepare('UPDATE responses SET working = ?, unsure = 0 WHERE id = ?').run(text.slice(0, 8000), r.id)
}

/** What Tally tells the marker about a short answer whose working is being marked. */
function workingNote(r: RawResponse): string {
  const accepted = answersOf(r).map((x) => describeAnswer(x, r.answer_rules)).join(' or ')
  return `This is a short-answer question. The final answer was checked automatically and does not match the accepted answer (${accepted}), so mark the working for method marks. Award a point for a correct step even when it carries forward an earlier mistake. A point that needs the right final answer earns nothing.`
}

/** Written answers in a submitted attempt that still have no marking. */
export function unmarkedWritten(db: DB, attemptId: number): {
  questionId: number
  prompt: string
  marks: number
  scheme: MarkPoint[]
  modelAnswer: string
  answer: string
  /** Short answers: what Tally tells the marker about the working. */
  note: string | null
}[] {
  return (
    db
      .prepare(
        `${RESPONSE_SELECT}
         WHERE r.attempt_id = ? AND ${pendingMarkingSql()}
           AND (q.type <> 'written' OR TRIM(COALESCE(r.written_answer, '')) <> '')
         ORDER BY r.display_position`
      )
      .all(attemptId) as RawResponse[]
  ).map((r) => ({
    questionId: r.question_id,
    prompt: r.prompt,
    marks: r.marks,
    scheme: schemeOf(r),
    modelAnswer: r.model_answer ?? '',
    answer: r.type === 'short' ? `Final answer: ${(r.written_answer ?? '').trim() || '(none)'}\n\nWorking:\n${r.working ?? ''}` : (r.written_answer ?? ''),
    note: r.type === 'short' ? workingNote(r) : null
  }))
}

/** Submitted attempts that still have unmarked written answers, newest first. */
export function attemptsNeedingMarking(db: DB, limit = 20): { attemptId: number; quizTitle: string; moduleName: string; submittedAt: string; unmarked: number }[] {
  return db
    .prepare(
      `SELECT a.id AS attemptId, qz.title AS quizTitle, m.name AS moduleName, a.submitted_at AS submittedAt, COUNT(*) AS unmarked
       FROM responses r
       JOIN questions q ON q.id = r.question_id
       JOIN attempts a ON a.id = r.attempt_id
       JOIN quizzes qz ON qz.id = a.quiz_id
       JOIN modules m ON m.id = qz.module_id
       WHERE a.status = 'submitted' AND ${pendingMarkingSql()}
         AND (q.type <> 'written' OR TRIM(COALESCE(r.written_answer, '')) <> '')
       GROUP BY a.id ORDER BY a.submitted_at DESC LIMIT ?`
    )
    .all(limit) as { attemptId: number; quizTitle: string; moduleName: string; submittedAt: string; unmarked: number }[]
}

/** Store a marking for one written answer and update the attempt's totals. */
export function applyMarking(db: DB, attemptId: number, questionId: number, marking: WrittenMarking): void {
  const r = loadResponse(db, attemptId, questionId)
  if (!usesScheme(r)) throw new UserError('That question has no mark scheme.')
  const scheme = schemeOf(r)
  if (marking.points.length !== scheme.length) throw new UserError('The marks do not match the mark scheme.')
  const clean: WrittenMarking = {
    ...marking,
    points: marking.points.map((p, i) => ({ ...p, awarded: Math.min(scheme[i].marks, Math.max(0, Math.round(p.awarded * 2) / 2)) }))
  }
  const total = markingTotal(clean)
  const tx = db.transaction(() => {
    db.prepare('UPDATE responses SET marking_json = ?, marked_by = ?, marks_awarded = ?, is_correct = ? WHERE id = ?').run(
      JSON.stringify(clean),
      clean.markedBy,
      total,
      total >= r.marks ? 1 : 0,
      r.id
    )
    recomputeAttempt(db, attemptId)
  })
  tx()
}

/** Adjust the marks for a written answer by hand (self-marking or disagreeing with the AI). */
export function adjustMarking(db: DB, attemptId: number, questionId: number, awarded: number[]): void {
  const r = loadResponse(db, attemptId, questionId)
  const scheme = schemeOf(r)
  if (awarded.length !== scheme.length) throw new UserError('Give a mark for every point in the mark scheme.')
  const prev = markingOf(r)
  const marking: WrittenMarking = prev
    ? { ...prev, points: prev.points.map((p, i) => ({ ...p, awarded: awarded[i] })), edited: true, markedAt: nowIso() }
    : {
        points: scheme.map((_, i) => ({ awarded: awarded[i], evidence: '', reason: '' })),
        feedback: '',
        markedBy: 'self',
        model: null,
        markedAt: nowIso(),
        edited: false
      }
  applyMarking(db, attemptId, questionId, marking)
}

/** Re-total a submitted attempt after a written answer is (re)marked. */
export function recomputeAttempt(db: DB, attemptId: number): void {
  const a = loadAttempt(db, attemptId)
  if (a.status !== 'submitted') return
  const t = db
    .prepare(
      `SELECT COALESCE(SUM(r.marks_awarded), 0) AS awarded,
              SUM(${pendingMarkingSql()}) AS pending
       FROM responses r JOIN questions q ON q.id = r.question_id WHERE r.attempt_id = ?`
    )
    .get(attemptId) as { awarded: number; pending: number | null }
  const awarded = Math.round(t.awarded * 10000) / 10000
  db.prepare('UPDATE attempts SET marks_awarded = ?, percentage = ?, needs_marking = ? WHERE id = ?').run(
    awarded,
    percentage(awarded, a.marks_available),
    t.pending ?? 0,
    attemptId
  )
}

export function abandonAttempt(db: DB, id: number): void {
  const a = loadAttempt(db, id)
  requireInProgress(a)
  db.prepare(`UPDATE attempts SET status = 'abandoned' WHERE id = ?`).run(id)
}

export function inProgress(db: DB): AttemptListRow[] {
  return (
    db
      .prepare(
        `${ATTEMPT_SELECT} WHERE a.status = 'in_progress' AND q.archived_at IS NULL AND m.archived_at IS NULL
         ORDER BY a.started_at DESC`
      )
      .all() as RawAttemptRow[]
  ).map(mapAttempt)
}

export function getResult(db: DB, id: number): AttemptResult {
  const a = loadAttempt(db, id)
  if (a.status !== 'submitted') throw new UserError('This attempt has not been submitted.', 'NOT_SUBMITTED')
  const row = getAttemptRow(db, id)
  const { responses, options } = loadResponses(db, id)
  const assets = attemptAssets(db, a, responses, options)
  const mode = attemptMode(a)
  const groups = groupsOf(responses, a.quiz_version_id)
  const moduleId = (db.prepare('SELECT module_id FROM quizzes WHERE id = ?').get(a.quiz_id) as { module_id: number }).module_id
  const history = historyByKey(db, moduleId)
  const settings: AttemptSettings = { ...(JSON.parse(a.settings_json) as AttemptSettings), marking: mode }

  const questions: ReviewQuestion[] = responses.map((r) => {
    const opts = orderedOptions(r, options)
    const selected = parseIds(r.selected_option_ids_json)
    const items = r.type === 'match' ? jsonStrings(r.items_json) : []
    const matchAnswer = matchAnswerOf(r, items.length)
    const scoring = modeFor(r, opts, mode)
    return {
      id: r.question_id,
      displayPosition: r.display_position,
      prompt: r.prompt,
      image: r.image,
      type: r.type,
      marks: r.marks,
      topic: r.topic,
      explanation: r.explanation,
      options: opts.map((o, i) => ({
        id: o.id,
        label: optionLabel(i),
        text: o.text,
        isCorrect: o.is_correct === 1,
        marks: scoring === 'custom' ? o.marks : null,
        feedback: o.feedback
      })),
      selected,
      scoring,
      group: groups.get(r.question_id) ?? null,
      items,
      matchAnswer,
      correctMatch: r.type === 'match' ? correctMatchOf(r, opts) : [],
      marksAwarded: r.marks_awarded ?? 0,
      isCorrect: r.is_correct === 1,
      answered:
        r.type === 'written' || r.type === 'short'
          ? !!(r.written_answer ?? '').trim()
          : r.type === 'match'
            ? matchAnswer.some((x) => x !== null)
            : selected.length > 0,
      timeSpent: Math.round(r.time_spent_seconds),
      flagged: r.flagged === 1,
      visits: r.visit_count,
      answerChanges: r.answer_changes,
      firstAnswerSeconds: r.first_answer_seconds === null ? null : Math.round(r.first_answer_seconds),
      writtenAnswer: r.type === 'written' || r.type === 'short' ? (r.written_answer ?? '') : null,
      written: reviewOf(r),
      working: r.type === 'short' && usesScheme(r) ? (r.working ?? '') : null,
      acceptedAnswers: r.type === 'short' ? answersOf(r).map((x) => describeAnswer(x, r.answer_rules)) : null,
      key: r.qkey ?? `q${r.question_id}`,
      source: r.source,
      // One that wasn't asked for is never sent, so results don't advertise it either.
      hint: r.hint_used === 1 ? r.hint : null,
      hintUsed: r.hint_used === 1,
      unsure: r.unsure === 1,
      mistake: mistakeOf(r.mistake_json),
      traps: jsonStrings(r.traps_json),
      ...recordOf(history, r.qkey ?? `q${r.question_id}`)
    }
  })

  const topicMap = new Map<string, { awarded: number; available: number; questions: number }>()
  for (const q of questions) {
    if (!q.topic) continue
    const t = topicMap.get(q.topic) ?? { awarded: 0, available: 0, questions: 0 }
    t.awarded += q.marksAwarded
    t.available += q.marks
    t.questions += 1
    topicMap.set(q.topic, t)
  }
  const topics = [...topicMap.entries()].map(([topic, t]) => ({
    topic,
    awarded: Math.round(t.awarded * 100) / 100,
    available: t.available,
    percentage: percentage(t.awarded, t.available),
    questions: t.questions
  }))

  let previous: AttemptResult['previous'] = null
  let best: AttemptResult['best'] = null
  if (a.is_practice === 0 && a.attempt_number !== null) {
    const prev = db
      .prepare(
        `SELECT attempt_number, percentage FROM attempts WHERE quiz_id = ? AND attempt_number < ?
         ORDER BY attempt_number DESC LIMIT 1`
      )
      .get(a.quiz_id, a.attempt_number) as { attempt_number: number; percentage: number } | undefined
    if (prev) previous = { attemptNumber: prev.attempt_number, percentage: prev.percentage }
    const b = db
      .prepare(
        `SELECT attempt_number, percentage FROM attempts WHERE quiz_id = ? AND attempt_number IS NOT NULL
         ORDER BY percentage DESC, attempt_number ASC LIMIT 1`
      )
      .get(a.quiz_id) as { attempt_number: number; percentage: number } | undefined
    if (b) best = { attemptNumber: b.attempt_number, percentage: b.percentage }
  }

  return {
    attempt: row,
    settings,
    previous,
    best,
    topics,
    topicHistory: topicHistory(db, a.quiz_id, topics.map((t) => t.topic)),
    questions,
    wrongCount: questions.filter((q) => !q.isCorrect).length,
    timing: timingFor(questions),
    needsMarking: questions.filter((q) => q.written && !q.written.marking).length,
    assets,
    traps: trapCounts(db, id, moduleId),
    pace: paceOf(settings, questions)
  }
}

/** Each topic's score in every finished official attempt at a quiz, oldest first. */
export function topicHistory(db: DB, quizId: number, topics: string[]): AttemptResult['topicHistory'] {
  if (topics.length === 0) return []
  const rows = db
    .prepare(
      `SELECT a.attempt_number AS n, q.topic, SUM(COALESCE(r.marks_awarded, 0)) AS awarded, SUM(q.marks) AS available
       FROM attempts a
       JOIN responses r ON r.attempt_id = a.id
       JOIN questions q ON q.id = r.question_id
       WHERE a.quiz_id = ? AND a.status = 'submitted' AND a.attempt_number IS NOT NULL AND q.topic IS NOT NULL
         AND NOT ${pendingMarkingSql()}
       GROUP BY a.id, q.topic
       ORDER BY a.attempt_number`
    )
    .all(quizId) as { n: number; topic: string; awarded: number; available: number }[]
  return topics.map((topic) => {
    const mine = rows.filter((r) => r.topic === topic)
    const awarded = mine.reduce((s, r) => s + r.awarded, 0)
    const available = mine.reduce((s, r) => s + r.available, 0)
    return {
      topic,
      attempts: mine.map((r) => ({ attemptNumber: r.n, percentage: percentage(r.awarded, r.available) })),
      overall: percentage(awarded, available)
    }
  })
}

const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const r1 = (n: number): number => Math.round(n * 10) / 10

/** Where the time went in one attempt: overall, right versus wrong, and by topic. */
export function timingFor(questions: ReviewQuestion[]): AttemptTiming {
  const secs = questions.map((q) => q.timeSpent)
  const total = secs.reduce((a, b) => a + b, 0)
  const sorted = [...secs].sort((a, b) => a - b)
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0
  const right = avg(questions.filter((q) => q.isCorrect).map((q) => q.timeSpent))
  const wrong = avg(questions.filter((q) => !q.isCorrect).map((q) => q.timeSpent))
  const map = new Map<string, { seconds: number; questions: number; awarded: number; available: number }>()
  for (const q of questions) {
    const key = q.topic ?? 'No topic'
    const t = map.get(key) ?? { seconds: 0, questions: 0, awarded: 0, available: 0 }
    t.seconds += q.timeSpent
    t.questions += 1
    t.awarded += q.marksAwarded
    t.available += q.marks
    map.set(key, t)
  }
  const topics: TopicTiming[] = [...map.entries()]
    .map(([topic, t]) => ({
      topic,
      seconds: t.seconds,
      share: total > 0 ? r1((t.seconds / total) * 100) : 0,
      questions: t.questions,
      perQuestion: r1(t.seconds / t.questions),
      percentage: percentage(t.awarded, t.available)
    }))
    .sort((a, b) => b.seconds - a.seconds)
  return {
    questionSeconds: total,
    perQuestion: questions.length ? r1(total / questions.length) : 0,
    median: r1(median),
    rightPerQuestion: right === null ? null : r1(right),
    wrongPerQuestion: wrong === null ? null : r1(wrong),
    answerChanges: questions.reduce((s, q) => s + q.answerChanges, 0),
    topics
  }
}
