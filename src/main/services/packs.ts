import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { percentage } from '../marking'
import { describeAnswer } from '../../shared/answers'
import { markdownImageSources } from '../../shared/assets'
import { MAX_PACK_SLIDES } from '../../shared/packPrompt'
import {
  compareLabels,
  type MarkPoint,
  type PackContent,
  type PackPreview,
  type PackQuizChoice,
  type PackScope,
  type PackStats,
  type QuizDraftRow,
  type StudyPack,
  type StudyPackRow,
  type WrittenMarking
} from '../../shared/types'
import { createDraft } from './drafts'
import { getModule } from './modules'
import { readContent } from './packContent'
import { pendingMarkingSql, UserError } from './rows'

// Study packs: what went wrong across a choice of quizzes, worked out here from the answers
// (never by Claude), then Claude's explanation of it, saved and laid out as PDFs.
//
// Answers are followed by question id (qkey), so a question answered again in a practice set,
// which is kept in the module's hidden 'bank' quiz, counts towards the quiz it came from.

/** One finished answer. */
interface Answer {
  responseId: number
  key: string
  attemptId: number
  quizId: number
  kind: 'quiz' | 'bank'
  awarded: number
  marks: number
  correct: boolean
  /** A written answer nobody has marked yet: neither right nor wrong. */
  pending: boolean
  seconds: number
  topic: string
  /** The question's traps; none for "I don't know", which isn't falling for one. */
  traps: string[]
}

const strings = (json: string | null): string[] => {
  try {
    const v = JSON.parse(json ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Add to the list kept under a key. */
function push<K, V>(m: Map<K, V[]>, key: K, value: V): void {
  const list = m.get(key)
  if (list) list.push(value)
  else m.set(key, [value])
}

const round2 = (n: number): number => Math.round(n * 100) / 100
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Every finished answer in a module, oldest first. */
function moduleAnswers(db: DB, moduleId: number): Answer[] {
  const rows = db
    .prepare(
      `SELECT r.id AS responseId, COALESCE(qu.qkey, 'q' || qu.id) AS key, a.id AS attemptId, q.id AS quizId, q.kind,
              COALESCE(r.marks_awarded, 0) AS awarded, qu.marks, COALESCE(r.is_correct, 0) AS correct,
              ${pendingMarkingSql('r', 'qu')} AS pending, r.time_spent_seconds AS seconds, qu.topic, CASE WHEN r.unsure = 0 THEN qu.traps_json END AS traps
       FROM responses r
       JOIN attempts a ON a.id = r.attempt_id
       JOIN quizzes q ON q.id = a.quiz_id
       JOIN questions qu ON qu.id = r.question_id
       WHERE q.module_id = ? AND a.status = 'submitted'
       ORDER BY a.submitted_at, a.id, r.display_position`
    )
    .all(moduleId) as (Omit<Answer, 'correct' | 'pending' | 'traps' | 'topic'> & { correct: number; pending: number; traps: string | null; topic: string | null })[]
  return rows.map((r) => ({ ...r, topic: r.topic?.trim() ?? '', correct: r.correct === 1, pending: r.pending === 1, traps: strings(r.traps) }))
}

/** The ids of every question each quiz has had, across its versions. */
function quizKeys(db: DB, moduleId: number): Map<number, Set<string>> {
  const rows = db
    .prepare(
      `SELECT DISTINCT q.id AS quizId, COALESCE(qu.qkey, 'q' || qu.id) AS key
       FROM quizzes q JOIN quiz_versions v ON v.quiz_id = q.id JOIN questions qu ON qu.quiz_version_id = v.id
       WHERE q.module_id = ? AND q.kind = 'quiz'`
    )
    .all(moduleId) as { quizId: number; key: string }[]
  const out = new Map<number, Set<string>>()
  for (const r of rows) {
    const s = out.get(r.quizId) ?? new Set<string>()
    s.add(r.key)
    out.set(r.quizId, s)
  }
  return out
}

/** Whether an answer counts towards a quiz: given in it, or to one of its questions in a practice set. */
const belongsTo = (a: Answer, quizId: number, keys: Map<number, Set<string>>): boolean =>
  a.kind === 'quiz' ? a.quizId === quizId : !!keys.get(quizId)?.has(a.key)

/** Each question's latest answer. */
function latestOf(answers: Answer[]): Answer[] {
  const m = new Map<string, Answer>()
  for (const a of answers) {
    m.delete(a.key)
    m.set(a.key, a)
  }
  return [...m.values()]
}

/** The module's quizzes for the picker. A topic of '' stands for questions with no topic. */
export function choices(db: DB, moduleId: number): PackQuizChoice[] {
  getModule(db, moduleId)
  const quizzes = db
    .prepare(
      `SELECT q.id AS quizId, q.title,
              (SELECT percentage FROM attempts WHERE quiz_id = q.id AND status = 'submitted' AND attempt_number IS NOT NULL
               ORDER BY attempt_number DESC LIMIT 1) AS latest
       FROM quizzes q WHERE q.module_id = ? AND q.kind = 'quiz' AND q.archived_at IS NULL ORDER BY q.created_at DESC, q.id DESC`
    )
    .all(moduleId) as { quizId: number; title: string; latest: number | null }[]
  const answers = moduleAnswers(db, moduleId)
  const keys = quizKeys(db, moduleId)
  return quizzes.map((q) => {
    const mine = answers.filter((a) => belongsTo(a, q.quizId, keys))
    return {
      ...q,
      attempts: new Set(mine.map((a) => a.attemptId)).size,
      mistakes: latestOf(mine.filter((a) => !a.pending)).filter((a) => !a.correct).length,
      topics: [...new Set(mine.map((a) => a.topic))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    }
  })
}

/** Check a scope and tidy it. Everything in it must belong to its module. */
export function checkScope(db: DB, s: PackScope): PackScope {
  getModule(db, s.moduleId)
  const topics = [...new Map(s.topics.map((t) => [t.trim().toLowerCase(), t.trim()])).values()]
  const maxSlides = Math.max(1, Math.min(MAX_PACK_SLIDES, Math.round(s.maxSlides)))
  if (s.attemptId !== null) {
    const a = db
      .prepare('SELECT a.status, q.module_id AS moduleId FROM attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE a.id = ?')
      .get(s.attemptId) as { status: string; moduleId: number } | undefined
    if (!a || a.moduleId !== s.moduleId) throw new UserError('That attempt is not in this module.', 'NOT_FOUND')
    if (a.status !== 'submitted') throw new UserError('That attempt is not finished yet. Submit it first.')
    return { ...s, quizIds: [], topics, maxSlides }
  }
  const quizIds = [...new Set(s.quizIds)]
  if (!quizIds.length) throw new UserError('Choose at least one quiz.')
  const known = new Set(db.prepare(`SELECT id FROM quizzes WHERE module_id = ? AND kind = 'quiz'`).pluck().all(s.moduleId) as number[])
  if (quizIds.some((id) => !known.has(id))) throw new UserError('Some of those quizzes are not in this module any more.', 'NOT_FOUND')
  return { ...s, quizIds, topics, maxSlides }
}

interface Covered {
  scope: PackScope
  /** The answers that count: marked, in scope, and only the latest to each question unless every answer was asked for. */
  counted: Answer[]
  /** Questions with a written answer waiting for marks. */
  unmarked: number
  /** Every marked answer in the module, by question. */
  history: Map<string, Answer[]>
  keys: Map<number, Set<string>>
  /** Attempts with an answer in scope, by quiz. */
  attempts: Map<number, Set<number>>
}

/** The answers a scope covers. */
function cover(db: DB, asked: PackScope): Covered {
  const scope = checkScope(db, asked)
  const all = moduleAnswers(db, scope.moduleId)
  const keys = quizKeys(db, scope.moduleId)
  const inTopics = (a: Answer): boolean => !scope.topics.length || scope.topics.some((t) => same(t, a.topic))
  const mine = all.filter(
    (a) => inTopics(a) && (scope.attemptId !== null ? a.attemptId === scope.attemptId : scope.quizIds.some((id) => belongsTo(a, id, keys)))
  )
  const marked = mine.filter((a) => !a.pending)
  const history = new Map<string, Answer[]>()
  for (const a of all) if (!a.pending) push(history, a.key, a)
  const attempts = new Map<number, Set<number>>()
  const quizIds = scope.attemptId !== null ? [...keys.keys()] : scope.quizIds
  for (const a of mine) {
    for (const id of quizIds) {
      if (!belongsTo(a, id, keys)) continue
      attempts.set(id, (attempts.get(id) ?? new Set()).add(a.attemptId))
    }
  }
  return {
    scope,
    counted: scope.answers === 'all' ? marked : latestOf(marked),
    unmarked: new Set(mine.filter((a) => a.pending).map((a) => a.key)).size,
    history,
    keys,
    attempts
  }
}

/** The questions answered wrong or partly wrong, with their wrong answers, costliest first. */
interface Mistake {
  key: string
  topic: string
  wrong: Answer[]
  lost: number
}

function mistakesIn(counted: Answer[]): Mistake[] {
  const m = new Map<string, Mistake>()
  counted.forEach((a) => {
    if (a.correct) return
    const x = m.get(a.key) ?? { key: a.key, topic: a.topic, wrong: [], lost: 0 }
    x.wrong.push(a)
    x.topic = a.topic
    x.lost = round2(x.lost + Math.max(0, a.marks - a.awarded))
    m.set(a.key, x)
  })
  return [...m.values()].sort((a, b) => b.lost - a.lost || b.wrong.length - a.wrong.length)
}

/** What a choice covers, for the live count in the picker. */
export function preview(db: DB, scope: PackScope): PackPreview {
  const c = cover(db, scope)
  return { mistakes: mistakesIn(c.counted).length, questions: new Set(c.counted.map((a) => a.key)).size, unmarked: c.unmarked }
}

function statsOf(db: DB, c: Covered): PackStats {
  const sum = (list: Answer[], f: (a: Answer) => number): number => round2(list.reduce((n, a) => n + f(a), 0))
  const distinct = (list: Answer[]): number => new Set(list.map((a) => a.key)).size
  const score = (list: Answer[]) => {
    const awarded = sum(list, (a) => a.awarded)
    const available = sum(list, (a) => a.marks)
    return { awarded, available, percentage: percentage(awarded, available) }
  }
  const title = db.prepare('SELECT title FROM quizzes WHERE id = ?').pluck()
  const topics = new Map<string, Answer[]>()
  const traps = new Map<string, number>()
  for (const a of c.counted) {
    if (a.topic) push(topics, a.topic, a)
    if (!a.correct) for (const t of a.traps) traps.set(t, (traps.get(t) ?? 0) + 1)
  }
  const wrong = c.counted.filter((a) => !a.correct)
  const total = score(c.counted)
  return {
    quizzes: [...c.attempts].map(([quizId, attempts]) => ({
      quizId,
      title: String(title.get(quizId) ?? ''),
      attempts: attempts.size,
      percentage: score(c.counted.filter((a) => belongsTo(a, quizId, c.keys))).percentage
    })),
    questions: distinct(c.counted),
    wrong: distinct(wrong),
    awarded: total.awarded,
    available: total.available,
    seconds: Math.round(sum(c.counted, (a) => a.seconds)),
    // Weakest first: that is what the pack is about.
    topics: [...topics]
      .map(([topic, list]) => ({ topic, ...score(list), questions: distinct(list), wrong: distinct(list.filter((a) => !a.correct)) }))
      .sort((a, b) => a.percentage - b.percentage || b.wrong - a.wrong),
    traps: [...traps].map(([trap, count]) => ({ trap, count })).sort((a, b) => b.count - a.count || a.trap.localeCompare(b.trap))
  }
}

/** Cover a scope that has something to go over, or say why it hasn't. */
function coverMistakes(db: DB, scope: PackScope): Covered & { mistakes: Mistake[]; stats: PackStats } {
  const c = cover(db, scope)
  const mistakes = mistakesIn(c.counted)
  if (!mistakes.length) {
    const waiting = c.unmarked ? ` ${c.unmarked === 1 ? 'One written answer is' : `${c.unmarked} written answers are`} waiting for marks: mark ${c.unmarked === 1 ? 'it' : 'them'} first.` : ''
    if (!c.counted.length) {
      throw new UserError(waiting ? `Nothing to go over yet.${waiting}` : 'Nothing to go over: there are no finished answers in that choice yet.', 'NOTHING')
    }
    throw new UserError(`Nothing to go over: every answer in that choice was right.${waiting}`, 'NOTHING')
  }
  return { ...c, mistakes, stats: statsOf(db, c) }
}

// ---------------------------------------------------------------------------
// The brief Claude writes from

/**
 * Each page of the brief fits comfortably in one tool reply, with everything sent beside the
 * mistakes; the pages together fit in one conversation. Claude Code shows Claude only the start
 * of a reply over about 50,000 characters.
 */
const PAGE_CHARS = 24_000
const MAX_PAGES = 8
const MAX_MISTAKES = 150
/** With every answer covered: the most wrong answers shown for one question. */
const MAX_ANSWERS_EACH = 3

const clip = (text: string | null | undefined, max: number): string => {
  const t = (text ?? '').trim()
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()}… [shortened]`
}

interface RawDetail {
  question_id: number
  prompt: string
  type: string
  marks: number
  explanation: string | null
  source: string | null
  image: string | null
  group_stem: string | null
  group_key: string | null
  quiz_version_id: number
  model_answer: string | null
  mark_scheme_json: string | null
  answers_json: string | null
  answer_rules: string | null
  items_json: string | null
  q_match: string | null
  selected_option_ids_json: string
  match_json: string | null
  written_answer: string | null
  working: string | null
  marking_json: string | null
  time_spent_seconds: number
  unsure: number
  hint_used: number
}

interface OptionRow {
  id: number
  label: string
  text: string
  is_correct: number
  feedback: string | null
}

const parse = <T>(json: string | null, fallback: T): T => {
  try {
    return (JSON.parse(json ?? '') as T) ?? fallback
  } catch {
    return fallback
  }
}

function describer(db: DB): (m: Mistake, history: Answer[]) => Record<string, unknown> {
  const detail = db.prepare(
    `SELECT r.question_id, qu.prompt, qu.type, qu.marks, qu.explanation, qu.source, qu.image, qu.group_stem, qu.group_key, qu.quiz_version_id,
            qu.model_answer, qu.mark_scheme_json, qu.answers_json, qu.answer_rules, qu.items_json, qu.match_json AS q_match,
            r.selected_option_ids_json, r.match_json, r.written_answer, r.working, r.marking_json, r.time_spent_seconds, r.unsure, r.hint_used
     FROM responses r JOIN questions qu ON qu.id = r.question_id WHERE r.id = ?`
  )
  const optionsOf = db.prepare('SELECT id, label, text, is_correct, feedback FROM options WHERE question_id = ?')
  // Only the first question of a group carries its stem.
  const stemOf = db.prepare('SELECT group_stem FROM questions WHERE quiz_version_id = ? AND group_key = ? AND group_stem IS NOT NULL ORDER BY position LIMIT 1').pluck()

  const options = (questionId: number): OptionRow[] => (optionsOf.all(questionId) as OptionRow[]).sort((a, b) => compareLabels(a.label, b.label))
  const named = (o: OptionRow): string => `${o.label}: ${clip(o.text, 300)}`

  const given = (r: RawDetail, a: Answer): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    if (r.unsure === 1) {
      out.answer = `Said "I don't know", so there is no wrong answer to diagnose: explain the idea from scratch.`
    } else if (r.type === 'written' || r.type === 'short') {
      out.answer = clip(r.written_answer, 2500) || '(left blank)'
      if (r.working?.trim()) out.working = clip(r.working, 2000)
      const scheme = parse<MarkPoint[]>(r.mark_scheme_json, [])
      const marking = parse<WrittenMarking | null>(r.marking_json, null)
      if (marking && Array.isArray(marking.points) && scheme.length) {
        out.marking = scheme.map((p, i) => ({
          point: clip(p.text, 300),
          marks: `${marking.points[i]?.awarded ?? 0} of ${p.marks}`,
          ...(marking.points[i]?.reason ? { reason: clip(marking.points[i].reason, 300) } : {})
        }))
        if (marking.feedback) out.feedback = clip(marking.feedback, 800)
      }
    } else if (r.type === 'match') {
      const opts = options(r.question_id)
      const chosen = parse<unknown[]>(r.match_json, [])
      const right = strings(r.q_match)
      out.pairs = strings(r.items_json).map((item, i) => {
        const pick = opts.find((o) => o.id === chosen[i])
        const key = opts.find((o) => o.label === right[i])
        return { item: clip(item, 200), matched_to: pick ? clip(pick.text, 200) : '(left blank)', right: key ? clip(key.text, 200) : null, correct: !!pick && pick.id === key?.id }
      })
    } else {
      const ids = new Set(parse<unknown[]>(r.selected_option_ids_json, []))
      const picked = options(r.question_id).filter((o) => ids.has(o.id))
      out.answer = picked.length ? picked.map(named) : '(left blank)'
      const feedback = picked.filter((o) => o.feedback).map((o) => `${o.label}: ${clip(o.feedback, 300)}`)
      if (feedback.length) out.feedback_on_choice = feedback
    }
    if (r.hint_used === 1) out.used_a_hint = true
    out.marks = `${round2(a.awarded)} of ${a.marks}`
    if (r.time_spent_seconds > 0) out.seconds = Math.round(r.time_spent_seconds)
    return out
  }

  return (m, history) => {
    const last = m.wrong[m.wrong.length - 1]
    const r = detail.get(last.responseId) as RawDetail
    const stem = r.group_key ? (r.group_stem ?? (stemOf.get(r.quiz_version_id, r.group_key) as string | undefined)) : r.group_stem
    const missed = history.filter((a) => !a.correct).length
    const shown = m.wrong.slice(-MAX_ANSWERS_EACH).reverse()
    const out: Record<string, unknown> = {
      question: clip(r.prompt, 2000),
      ...(stem ? { shared_stem: clip(stem, 1500) } : {}),
      ...(r.image || markdownImageSources(`${r.prompt} ${stem ?? ''}`).length ? { note: 'This question shows a picture you cannot see.' } : {}),
      type: r.type,
      marks_lost: m.lost,
      missed: `${missed} of ${history.length} times answered`,
      right_in_another_attempt: history.some((a) => a.correct),
      ...(m.wrong.length > 1 || history[history.length - 1] !== last ? { right_last_time: history[history.length - 1].correct } : {})
    }
    if (r.type === 'single' || r.type === 'multi') {
      const opts = options(r.question_id)
      out.options = opts.slice(0, 26).map(named)
      out.right_answer = opts.filter((o) => o.is_correct === 1).map(named)
    } else if (r.type === 'short') {
      out.right_answer = strings(r.answers_json).map((x) => clip(describeAnswer(x, r.answer_rules), 200))
      if (r.model_answer) out.model_answer = clip(r.model_answer, 1500)
    } else if (r.type === 'written') {
      out.right_answer = clip(r.model_answer, 1500)
    }
    out.student_answers = shown.map((a) => given(a === last ? r : (detail.get(a.responseId) as RawDetail), a))
    if (r.explanation) out.explanation = clip(r.explanation, 1500)
    if (last.traps.length) out.traps = last.traps
    if (r.source) out.source = clip(r.source, 240)
    return out
  }
}

/**
 * One answered question as the brief describes a mistake: the question, what the student
 * answered, the right answer and the explanation. The answer may have been right.
 */
export function describeAnswered(db: DB, attemptId: number, questionId: number): Record<string, unknown> | null {
  const moduleId = db.prepare('SELECT q.module_id FROM attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE a.id = ?').pluck().get(attemptId) as number | undefined
  const responseId = db.prepare('SELECT id FROM responses WHERE attempt_id = ? AND question_id = ?').pluck().get(attemptId, questionId) as number | undefined
  if (moduleId === undefined || responseId === undefined) return null
  const a = moduleAnswers(db, moduleId).find((x) => x.responseId === responseId)
  if (!a) return null
  const { marks_lost: _lost, missed: _missed, right_in_another_attempt: _other, ...body } = describer(db)({ key: a.key, topic: a.topic, wrong: [a], lost: 0 }, [a])
  return { ...(a.topic ? { topic: a.topic } : {}), ...body }
}

export interface PackBrief {
  scope: PackScope
  moduleName: string
  page: number
  pages: number
  stats: PackStats
  unmarked: number
  /** Mistakes too many to fit; the least costly ones are left out. */
  leftOut: number
  /** This page's mistakes, by topic. */
  topics: { topic: string | null; mistakes: Record<string, unknown>[] }[]
}

/** What comes before the mistakes on the first page. */
export type PackIntro = (b: Pick<PackBrief, 'scope' | 'stats' | 'unmarked' | 'leftOut'>) => Record<string, unknown>

/** As sent: indented inside its topic. */
const sizeOf = (value: unknown): number => JSON.stringify([[[value]]], null, 1).length

/**
 * One page of the brief: the mistakes grouped by topic, costliest topic and question first. The
 * first page leaves room for the intro, and holds only that when the intro fills it.
 */
export function brief(db: DB, asked: PackScope, page = 1, intro?: PackIntro): PackBrief {
  const c = coverMistakes(db, asked)
  const describe = describer(db)
  const items: { m: Mistake; body: Record<string, unknown>; size: number }[] = []
  let total = 0
  for (const m of c.mistakes) {
    if (items.length >= MAX_MISTAKES) break
    const body = describe(m, c.history.get(m.key) ?? m.wrong)
    const size = sizeOf(body)
    // Leave room for pages that don't fill exactly.
    if (items.length && total + size > PAGE_CHARS * (MAX_PAGES - 1)) break
    total += size
    items.push({ m, body, size })
  }
  const lost = new Map<string, number>()
  for (const { m } of items) lost.set(m.topic, (lost.get(m.topic) ?? 0) + m.lost)
  const ordered = [...lost]
    .sort((a, b) => b[1] - a[1])
    .flatMap(([topic]) => items.filter((x) => x.m.topic === topic))
  const pages: (typeof items)[] = [[]]
  const leftOut = c.mistakes.length - items.length
  let used = intro ? sizeOf(intro({ scope: c.scope, stats: c.stats, unmarked: c.unmarked, leftOut })) : 0
  for (const x of ordered) {
    if (used && used + x.size > PAGE_CHARS) {
      pages.push([])
      used = 0
    }
    pages[pages.length - 1].push(x)
    used += x.size
  }
  if (page > pages.length) throw new UserError(`This brief has ${pages.length === 1 ? 'one page' : `${pages.length} pages`}; there is no page ${page}.`)
  const topics: PackBrief['topics'] = []
  for (const x of pages[page - 1]) {
    const at = topics[topics.length - 1]
    if (at && at.topic === (x.m.topic || null)) at.mistakes.push(x.body)
    else topics.push({ topic: x.m.topic || null, mistakes: [x.body] })
  }
  return {
    scope: c.scope,
    moduleName: getModule(db, c.scope.moduleId).name,
    page,
    pages: pages.length,
    stats: c.stats,
    unmarked: c.unmarked,
    leftOut,
    topics
  }
}

// ---------------------------------------------------------------------------
// Saved packs

interface RawPack {
  id: number
  uid: string
  module_id: number
  title: string
  scope_json: string
  stats_json: string
  content_json: string
  source: string
  created_at: string
}

/** The scope as saved. Row ids differ between computers, so it also keeps the records' own ids. */
type SavedScope = PackScope & { uids?: { quizzes: string[]; attempt: string | null } }

function scopeOf(db: DB, r: Pick<RawPack, 'module_id' | 'scope_json'>): PackScope {
  const s = parse<Partial<SavedScope>>(r.scope_json, {})
  const id = (table: 'quizzes' | 'attempts', uid: string): number | undefined => db.prepare(`SELECT id FROM ${table} WHERE uid = ?`).pluck().get(uid) as number | undefined
  const uids = s.uids
  return {
    moduleId: r.module_id,
    quizIds: (uids?.quizzes ?? []).map((u) => id('quizzes', u)).filter((x): x is number => x !== undefined),
    attemptId: uids?.attempt ? (id('attempts', uids.attempt) ?? null) : null,
    answers: s.answers === 'all' ? 'all' : 'latest',
    topics: Array.isArray(s.topics) ? s.topics.filter((t): t is string => typeof t === 'string') : [],
    maxSlides: typeof s.maxSlides === 'number' ? s.maxSlides : MAX_PACK_SLIDES,
    practice: s.practice === true
  }
}

function rowOf(db: DB, r: RawPack): StudyPackRow {
  return {
    id: r.id,
    moduleId: r.module_id,
    title: r.title,
    source: r.source,
    createdAt: r.created_at,
    concepts: parse<Partial<PackContent>>(r.content_json, {}).concepts?.length ?? 0,
    scope: scopeOf(db, r)
  }
}

export function list(db: DB, moduleId: number): StudyPackRow[] {
  return (db.prepare('SELECT * FROM study_packs WHERE module_id = ? ORDER BY created_at DESC, id DESC').all(moduleId) as RawPack[]).map((r) => rowOf(db, r))
}

function raw(db: DB, id: number): RawPack {
  const r = db.prepare('SELECT * FROM study_packs WHERE id = ?').get(id) as RawPack | undefined
  if (!r) throw new UserError('That study pack no longer exists.', 'NOT_FOUND')
  return r
}

export function get(db: DB, id: number): StudyPack {
  const r = raw(db, id)
  const content = readContent(r.content_json)
  const stats = parse<PackStats | null>(r.stats_json, null)
  if (!content || !stats || !Array.isArray(stats.topics)) throw new UserError("This study pack is damaged and can't be shown. Delete it and make a new one.", 'DAMAGED')
  return { ...rowOf(db, r), moduleName: getModule(db, r.module_id).name, stats, content }
}

/** A pack's own id, which is never reused, unlike its row id. */
export const packUid = (db: DB, id: number): string => raw(db, id).uid

export function remove(db: DB, id: number): void {
  raw(db, id)
  db.prepare('DELETE FROM study_packs WHERE id = ?').run(id)
}

export interface NewPack {
  scope: PackScope
  title: string
  content: PackContent
  source: string
  /** New questions as Tally CSV, saved as a draft quiz. */
  practice: { title: string; csv: string } | null
}

/** Save a pack, with Tally's own numbers, and its practice questions: both or neither. */
export function save(db: DB, p: NewPack): { pack: StudyPackRow; draft: QuizDraftRow | null } {
  const c = coverMistakes(db, p.scope)
  const uid = (table: 'quizzes' | 'attempts', id: number): string => db.prepare(`SELECT uid FROM ${table} WHERE id = ?`).pluck().get(id) as string
  const saved: SavedScope = {
    ...c.scope,
    uids: { quizzes: c.scope.quizIds.map((id) => uid('quizzes', id)), attempt: c.scope.attemptId === null ? null : uid('attempts', c.scope.attemptId) }
  }
  const title = p.title.trim().replace(/\s+/g, ' ').slice(0, 160)
  const tx = db.transaction(() => {
    const id = Number(
      db
        .prepare('INSERT INTO study_packs (module_id, title, scope_json, stats_json, content_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(c.scope.moduleId, title, JSON.stringify(saved), JSON.stringify(c.stats), JSON.stringify(p.content), p.source.slice(0, 60), nowIso()).lastInsertRowid
    )
    const draft = p.practice
      ? createDraft(db, {
          moduleId: c.scope.moduleId,
          title: p.practice.title,
          csv: p.practice.csv,
          source: p.source,
          materialIds: [],
          note: `Practice questions from the study pack “${title}”.`,
          strictMaths: true
        })
      : null
    return { pack: rowOf(db, raw(db, id)), draft }
  })
  return tx.immediate()
}

/** The packs a module has now, to tell which one a Claude run added. */
export const packUids = (db: DB, moduleId: number): Set<string> =>
  new Set(db.prepare('SELECT uid FROM study_packs WHERE module_id = ?').pluck().all(moduleId) as string[])

/** The pack added since `before`: the one for this scope if there is a choice, else the newest. */
export function addedSince(db: DB, before: Set<string>, scope: PackScope): StudyPackRow | null {
  const added = (db.prepare('SELECT * FROM study_packs WHERE module_id = ? ORDER BY id DESC').all(scope.moduleId) as RawPack[])
    .filter((r) => !before.has(r.uid))
    .map((r) => rowOf(db, r))
  const sorted = (s: PackScope): string => JSON.stringify([s.attemptId, [...s.quizIds].sort((a, b) => a - b), s.answers, s.topics])
  return added.find((r) => sorted(r.scope) === sorted(scope)) ?? added[0] ?? null
}
