import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { paceSeconds, isMistake, matchesFilter, sampleBank, strengthBand, strengthOf, takeWhole, topicWeight, weakestFirst, type BankQuestion } from '../../shared/study'
import type {
  AttemptPace,
  AttemptSettings,
  MarkingMode,
  QuestionHistoryEntry,
  QuestionStrength,
  ReviewQuestion,
  StartSetRequest,
  StudyOverview,
  TrapCount
} from '../../shared/types'
import { createAttempt } from './attempts'
import { readModuleSettings, readQuizSettings } from './quizSettings'
import { pendingMarkingSql, UserError } from './rows'

// Studying across attempts: each question's history (followed by its id, so it survives
// re-imports), how well each is known, traps, pace, and practice sets drawn from a module's quizzes.

const jsonList = (raw: string | null): string[] => {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Every finished answer in a module, by question id, oldest first. Written answers count once marked. */
export function historyByKey(db: DB, moduleId: number, now: Date = new Date()): Map<string, QuestionHistoryEntry[]> {
  const rows = db
    .prepare(
      `SELECT COALESCE(qu.qkey, 'q' || qu.id) AS key, a.id AS attemptId, a.submitted_at AS at, COALESCE(r.marks_awarded, 0) AS awarded,
              qu.marks AS marks, COALESCE(r.is_correct, 0) AS correct, r.hint_used AS hinted, r.unsure
       FROM responses r
       JOIN attempts a ON a.id = r.attempt_id
       JOIN quizzes q ON q.id = a.quiz_id
       JOIN questions qu ON qu.id = r.question_id
       WHERE q.module_id = ? AND a.status = 'submitted'
         AND NOT ${pendingMarkingSql('r', 'qu')}
         AND a.submitted_at <= ?
       ORDER BY a.submitted_at, a.id`
    )
    .all(moduleId, now.toISOString()) as { key: string; attemptId: number; at: string; awarded: number; marks: number; correct: number; hinted: number; unsure: number }[]
  const out = new Map<string, QuestionHistoryEntry[]>()
  for (const r of rows) {
    const list = out.get(r.key) ?? []
    list.push({
      attemptId: r.attemptId,
      at: r.at,
      awarded: Math.round(r.awarded * 10000) / 10000,
      marks: r.marks,
      isCorrect: r.correct === 1,
      ...(r.hinted === 1 ? { hinted: true } : {}),
      ...(r.unsure === 1 ? { unsure: true } : {})
    })
    out.set(r.key, list)
  }
  return out
}

export interface Candidate extends BankQuestion {
  quizId: number
  versionId: number
  type: string
}

/**
 * The questions a set can draw on: the latest version of each quiz in the module (or one quiz),
 * archived quizzes left out, each question once by id (the most recently imported copy).
 */
export function candidates(db: DB, moduleId: number, quizId: number | null = null): Candidate[] {
  const rows = db
    .prepare(
      `SELECT qu.id, qu.qkey, qu.topic, qu.source, qu.traps_json, qu.group_key, qu.type, v.id AS version_id, q.id AS quiz_id
       FROM quizzes q
       JOIN quiz_versions v ON v.quiz_id = q.id AND v.version_no = (SELECT MAX(version_no) FROM quiz_versions WHERE quiz_id = q.id)
       JOIN questions qu ON qu.quiz_version_id = v.id
       WHERE q.module_id = @moduleId AND q.kind = 'quiz' AND q.archived_at IS NULL AND (@quizId IS NULL OR q.id = @quizId)
       ORDER BY q.created_at, q.id, qu.position`
    )
    .all({ moduleId, quizId }) as {
    id: number
    qkey: string | null
    topic: string | null
    source: string | null
    traps_json: string | null
    group_key: string | null
    type: string
    version_id: number
    quiz_id: number
  }[]
  const byKey = new Map<string, Candidate>()
  for (const r of rows) {
    const key = r.qkey ?? `q${r.id}`
    byKey.delete(key)
    byKey.set(key, {
      id: r.id,
      key,
      topic: r.topic,
      source: r.source,
      traps: jsonList(r.traps_json),
      group: r.group_key ? `${r.version_id}:${r.group_key}` : null,
      quizId: r.quiz_id,
      versionId: r.version_id,
      type: r.type
    })
  }
  // Back in quiz and question order, so groups sit together.
  const place = new Map(rows.map((r, i) => [r.id, i]))
  return [...byKey.values()].sort((a, b) => place.get(a.id)! - place.get(b.id)!)
}

/** Each topic's score over every finished answer in the module, as a percentage. */
export function topicAccuracy(db: DB, moduleId: number): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT qu.topic, SUM(COALESCE(r.marks_awarded, 0)) AS awarded, SUM(qu.marks) AS available
       FROM responses r JOIN attempts a ON a.id = r.attempt_id JOIN quizzes q ON q.id = a.quiz_id
       JOIN questions qu ON qu.id = r.question_id
       WHERE q.module_id = ? AND a.status = 'submitted' AND qu.topic IS NOT NULL
         AND NOT ${pendingMarkingSql('r', 'qu')}
       GROUP BY qu.topic`
    )
    .all(moduleId) as { topic: string; awarded: number; available: number }[]
  // Topics are the same whatever their capitals, so each spelling (and the lower-case one) gets the total.
  const totals = new Map<string, { awarded: number; available: number }>()
  for (const r of rows) {
    const t = totals.get(r.topic.toLowerCase()) ?? { awarded: 0, available: 0 }
    totals.set(r.topic.toLowerCase(), { awarded: t.awarded + r.awarded, available: t.available + r.available })
  }
  const out = new Map<string, number>()
  for (const topic of rows.flatMap((r) => [r.topic, r.topic.toLowerCase()])) {
    const t = totals.get(topic.toLowerCase())!
    if (t.available > 0) out.set(topic, (t.awarded / t.available) * 100)
  }
  return out
}

/** Keep each group's questions next to each other, where its first question falls. */
export function keepGroupsTogether<T extends { group: string | null }>(list: readonly T[]): T[] {
  const out: T[] = []
  const placed = new Set<string>()
  for (const q of list) {
    if (!q.group) out.push(q)
    else if (!placed.has(q.group)) {
      placed.add(q.group)
      out.push(...list.filter((x) => x.group === q.group))
    }
  }
  return out
}

/** The hidden quiz that holds a module's generated sets, made on first use. */
export function bankQuiz(db: DB, moduleId: number): { quizId: number; versionId: number } {
  const found = db
    .prepare(
      `SELECT q.id AS quizId, v.id AS versionId FROM quizzes q JOIN quiz_versions v ON v.quiz_id = q.id
       WHERE q.module_id = ? AND q.kind = 'bank' ORDER BY q.id, v.version_no LIMIT 1`
    )
    .get(moduleId) as { quizId: number; versionId: number } | undefined
  if (found) return found
  const now = nowIso()
  const quizId = Number(
    db.prepare(`INSERT INTO quizzes (module_id, title, created_at, kind) VALUES (?, 'Practice sets', ?, 'bank')`).run(moduleId, now).lastInsertRowid
  )
  const versionId = Number(
    db
      .prepare(
        `INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, source_filename, csv_text, question_count, total_marks, imported_at)
         VALUES (?, 1, ?, NULL, '', 0, 0, ?)`
      )
      .run(quizId, `bank-${moduleId}-${now}`, now).lastInsertRowid
  )
  return { quizId, versionId }
}

function describeSet(req: StartSetRequest, n: number, quizTitle: string | null): string {
  const filters = [...req.topics, ...req.sources, ...req.traps.map((t) => `trap: ${t}`)]
  const scope = quizTitle ? ` from “${quizTitle}”` : ''
  const what =
    req.kind === 'mistakes' ? `Your mistakes${scope}` : req.kind === 'review' ? `Weakest first${scope}` : `${n} questions${scope}`
  return [what, filters.length ? filters.join(', ') : '', req.kind === 'bank' && req.weightWeak ? 'weak topics first' : '']
    .filter(Boolean)
    .join(' · ')
}

/** Start a set: questions sampled from the module, your mistakes, or the weakest questions first. */
export function startSet(db: DB, req: StartSetRequest, random: () => number = Math.random): number {
  const mod = db.prepare('SELECT id, name, archived_at FROM modules WHERE id = ?').get(req.moduleId) as
    | { id: number; name: string; archived_at: string | null }
    | undefined
  if (!mod) throw new UserError('That module no longer exists.', 'NOT_FOUND')
  if (mod.archived_at) throw new UserError('Restore this module from the archive before practising it.')
  let quizTitle: string | null = null
  if (req.quizId !== null) {
    const q = db.prepare(`SELECT title, module_id FROM quizzes WHERE id = ? AND kind = 'quiz'`).get(req.quizId) as { title: string; module_id: number } | undefined
    if (!q || q.module_id !== req.moduleId) throw new UserError('That quiz is not in this module.')
    quizTitle = q.title
  }
  const pool = candidates(db, req.moduleId, req.quizId)
  const filter = { topics: req.topics, sources: req.sources, traps: req.traps }
  const count = Math.max(1, Math.min(200, Math.round(req.count)))
  let picked: Candidate[]
  if (req.kind === 'bank') {
    const weights = req.weightWeak ? new Map([...topicAccuracy(db, req.moduleId)].map(([t, acc]) => [t, topicWeight(acc)])) : undefined
    picked = sampleBank(pool, count, { filter, weights, random }) as Candidate[]
    if (picked.length === 0) throw new UserError('No questions match those filters. Choose fewer, or import more quizzes.')
  } else {
    const history = historyByKey(db, req.moduleId)
    const eligible = pool.filter((q) => matchesFilter(q, filter))
    if (req.kind === 'mistakes') {
      picked = eligible.filter((q) => isMistake(history.get(q.key) ?? []))
      if (picked.length === 0) throw new UserError('No mistakes to redo: your latest answer to every question here was right.')
      picked = keepGroupsTogether(picked.slice(0, count))
    } else {
      if (eligible.length === 0) {
        throw new UserError(pool.length ? 'No questions match those filters. Choose fewer.' : 'There are no questions here yet. Add a quiz to this module first.')
      }
      const ranked = weakestFirst(eligible.map((q) => ({ strength: strengthOf(history.get(q.key) ?? []), q })))
      picked = takeWhole(
        ranked.map((r) => r.q),
        pool,
        count
      )
    }
  }

  // A set from one quiz follows that quiz's settings: its scoring, and its pace (its time
  // limit spread over its questions).
  const quizSettings = req.quizId !== null ? readQuizSettings(db, req.quizId) : null
  const marking: MarkingMode = quizSettings?.scoring ?? 'strict'
  const quizCount =
    req.quizId !== null
      ? ((db.prepare('SELECT question_count FROM quiz_versions WHERE quiz_id = ? ORDER BY version_no DESC LIMIT 1').pluck().get(req.quizId) as number | undefined) ?? 0)
      : 0
  const pace = paceSeconds(quizSettings?.timeLimitMinutes ?? null, quizCount)
  const limit = !req.practice && pace ? Math.max(1, Math.ceil((pace * picked.length) / 60)) : null
  const settings: AttemptSettings = {
    shuffleQuestions: req.kind === 'bank',
    shuffleOptions: quizSettings?.shuffleOptions ?? true,
    feedback: req.practice ? 'each' : 'end',
    timeLimitMinutes: limit,
    marking,
    timeWarning: limit !== null && limit > 15,
    practice: req.practice,
    warnUnanswered: quizSettings?.warnUnanswered ?? null,
    paceSeconds: pace,
    showPace: !req.practice && !!pace && req.showPace,
    set: { kind: req.kind, label: describeSet(req, picked.length, quizTitle), quizId: req.quizId }
  }
  const bank = bankQuiz(db, req.moduleId)
  return createAttempt(
    db,
    { quizId: bank.quizId, versionId: bank.versionId, isPractice: true, parentId: null, settings, questionIds: picked.map((q) => q.id), replaceInProgress: req.replaceInProgress },
    random
  )
}

/**
 * Traps fallen for: each trap on a wrong or partly wrong question in this attempt, with how
 * often it has caught you across every finished attempt in the module.
 */
export function trapCounts(db: DB, attemptId: number, moduleId: number): TrapCount[] {
  const count = (rows: { traps_json: string | null }[]): Map<string, number> => {
    const m = new Map<string, number>()
    for (const r of rows) for (const t of jsonList(r.traps_json)) m.set(t, (m.get(t) ?? 0) + 1)
    return m
  }
  // "I don't know" isn't falling for a trap.
  const wrong = `COALESCE(r.is_correct, 0) = 0 AND r.unsure = 0 AND NOT ${pendingMarkingSql('r', 'qu')} AND qu.traps_json IS NOT NULL`
  const here = count(
    db.prepare(`SELECT qu.traps_json FROM responses r JOIN questions qu ON qu.id = r.question_id WHERE r.attempt_id = ? AND ${wrong}`).all(attemptId) as {
      traps_json: string | null
    }[]
  )
  const total = moduleTrapTotals(db, moduleId)
  return [...total.entries()]
    .filter(([t]) => here.has(t))
    .map(([trap, n]) => ({ trap, here: here.get(trap) ?? 0, total: n }))
    .sort((a, b) => b.here - a.here || b.total - a.total || a.trap.localeCompare(b.trap))
}

/** How many times each trap has caught you in a module's finished attempts. */
export function moduleTrapTotals(db: DB, moduleId: number): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT qu.traps_json FROM responses r JOIN attempts a ON a.id = r.attempt_id JOIN quizzes q ON q.id = a.quiz_id
       JOIN questions qu ON qu.id = r.question_id
       WHERE q.module_id = ? AND a.status = 'submitted' AND COALESCE(r.is_correct, 0) = 0 AND r.unsure = 0
         AND NOT ${pendingMarkingSql('r', 'qu')} AND qu.traps_json IS NOT NULL`
    )
    .all(moduleId) as { traps_json: string | null }[]
  const m = new Map<string, number>()
  for (const r of rows) for (const t of jsonList(r.traps_json)) m.set(t, (m.get(t) ?? 0) + 1)
  return m
}

/** Time against the target: per question from the settings, and per topic. */
export function paceOf(settings: AttemptSettings, questions: Pick<ReviewQuestion, 'topic' | 'timeSpent'>[]): AttemptPace | null {
  const target = settings.paceSeconds ?? null
  if (!target) return null
  const topics = new Map<string, { questions: number; seconds: number }>()
  for (const q of questions) {
    if (!q.topic) continue
    const t = topics.get(q.topic) ?? { questions: 0, seconds: 0 }
    t.questions++
    t.seconds += q.timeSpent
    topics.set(q.topic, t)
  }
  return {
    targetSeconds: target,
    topics: [...topics.entries()].map(([topic, t]) => ({ topic, questions: t.questions, seconds: t.seconds, target: Math.round(t.questions * target) }))
  }
}

/** A module at a glance for studying: how well its questions are known, mistakes to redo, traps, topics and sources. */
export function studyOverview(db: DB, moduleId: number): StudyOverview {
  const pool = candidates(db, moduleId)
  const history = historyByKey(db, moduleId)
  const strength = { weak: 0, learning: 0, secure: 0, unseen: 0 }
  let mistakes = 0
  for (const q of pool) {
    const h = history.get(q.key) ?? []
    if (isMistake(h)) mistakes++
    strength[strengthBand(strengthOf(h))]++
  }
  const acc = topicAccuracy(db, moduleId)
  const declared = readModuleSettings(db, moduleId).topics
  const found = [...new Set(pool.map((q) => q.topic).filter((t): t is string => !!t))]
  // Each topic once, whatever its capitals: the module's own spelling, or the first one found.
  const topics = [...declared, ...found].filter((t, i, all) => all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i)
  return {
    questions: pool.length,
    seen: pool.length - strength.unseen,
    strength,
    mistakes,
    topics: topics.map((t) => ({
      topic: t,
      questions: pool.filter((q) => q.topic?.toLowerCase() === t.toLowerCase()).length,
      percentage: acc.get(t.toLowerCase()) ?? null
    })),
    sources: [...new Set(pool.map((q) => q.source).filter((s): s is string => !!s))].sort(),
    traps: [...moduleTrapTotals(db, moduleId).entries()].map(([trap, total]) => ({ trap, total })).sort((a, b) => b.total - a.total),
    trapTags: [...new Set(pool.flatMap((q) => q.traps))].sort()
  }
}

/** A question's history and how well it is known, for the results. */
export function recordOf(history: Map<string, QuestionHistoryEntry[]>, key: string): { history: QuestionHistoryEntry[]; strength: QuestionStrength | null } {
  const h = history.get(key) ?? []
  return { history: h, strength: strengthOf(h) }
}
