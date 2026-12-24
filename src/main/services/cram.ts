import { randomUUID } from 'node:crypto'
import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { cramLabel, cramSecondsLeft, ROUND_SIZE } from '../../shared/cram'
import { matchesFilter, strengthOf, takeWhole, weakestFirst } from '../../shared/study'
import type { AttemptSettings, CramInfo, CramRequest, CramStatus } from '../../shared/types'
import { createAttempt } from './attempts'
import { UserError } from './rows'
import { bankQuiz, candidates, historyByKey, type Candidate } from './study'

// Cram: short rounds against the clock, weakest first. A session is nothing but its rounds, each
// a practice attempt holding the same settings.cram.id, so a session survives a restart and
// syncs like any other attempts. What was fixed and what is still weak is worked out from them.

interface Round {
  attemptId: number
  status: 'in_progress' | 'submitted' | 'abandoned'
  cram: CramInfo
}

/** A question asked in the session, as its latest finished answer left it. */
interface Asked {
  key: string
  prompt: string
  topic: string | null
  right: boolean
  /** Not right at some point in the session. */
  missed: boolean
}

interface Session {
  moduleId: number
  moduleName: string
  archived: boolean
  cram: CramInfo
  rounds: CramStatus['rounds']
  /** In the order of their latest answer, the longest ago first. */
  asked: Asked[]
  inProgressAttemptId: number | null
}

function loadSession(db: DB, attemptId: number): Session {
  const a = db
    .prepare(
      `SELECT a.settings_json, m.id AS moduleId, m.name AS moduleName, m.archived_at AS archivedAt
       FROM attempts a JOIN quizzes q ON q.id = a.quiz_id JOIN modules m ON m.id = q.module_id WHERE a.id = ?`
    )
    .get(attemptId) as { settings_json: string; moduleId: number; moduleName: string; archivedAt: string | null } | undefined
  if (!a) throw new UserError('That attempt no longer exists.', 'NOT_FOUND')
  const own = (JSON.parse(a.settings_json) as AttemptSettings).cram
  if (!own) throw new UserError('That attempt is not part of a cram session.')

  const all = (
    db
      .prepare(
        `SELECT a.id AS attemptId, a.status, json_extract(a.settings_json, '$.cram') AS cram
         FROM attempts a JOIN quizzes q ON q.id = a.quiz_id
         WHERE q.module_id = ? AND json_extract(a.settings_json, '$.cram.id') = ?
         ORDER BY json_extract(a.settings_json, '$.cram.round'), COALESCE(a.submitted_at, a.started_at), a.id`
      )
      .all(a.moduleId, own.id) as { attemptId: number; status: Round['status']; cram: string }[]
  ).map((r): Round => ({ ...r, cram: JSON.parse(r.cram) as CramInfo }))
  // A discarded round counts for nothing.
  const kept = all.filter((r) => r.status !== 'abandoned')

  const answers = db.prepare(
    `SELECT COALESCE(qu.qkey, 'q' || qu.id) AS key, qu.prompt, qu.topic, COALESCE(r.is_correct, 0) AS correct
     FROM responses r JOIN questions qu ON qu.id = r.question_id WHERE r.attempt_id = ? ORDER BY r.display_position`
  )
  const asked = new Map<string, Asked>()
  const rounds: CramStatus['rounds'] = []
  for (const r of kept.filter((x) => x.status === 'submitted')) {
    const rows = answers.all(r.attemptId) as { key: string; prompt: string; topic: string | null; correct: number }[]
    rounds.push({ attemptId: r.attemptId, right: rows.filter((x) => x.correct === 1).length, questions: rows.length })
    for (const x of rows) {
      const right = x.correct === 1
      const missed = !right || (asked.get(x.key)?.missed ?? false)
      asked.delete(x.key)
      asked.set(x.key, { key: x.key, prompt: x.prompt, topic: x.topic, right, missed })
    }
  }
  return {
    moduleId: a.moduleId,
    moduleName: a.moduleName,
    archived: !!a.archivedAt,
    cram: kept.reduce((c, r) => (r.cram.round > c.round ? r.cram : c), kept[0]?.cram ?? own),
    rounds,
    asked: [...asked.values()],
    inProgressAttemptId: kept.filter((r) => r.status === 'in_progress').at(-1)?.attemptId ?? null
  }
}

/**
 * What cram can ask. A written answer has to be marked before anyone knows if it is right, so
 * those stay out, and so do the groups they belong to: the parts lean on each other and the stem.
 */
function askable(pool: Candidate[]): Candidate[] {
  const withWritten = new Set(pool.filter((q) => q.type === 'written' && q.group).map((q) => q.group))
  return pool.filter((q) => q.type !== 'written' && !(q.group && withWritten.has(q.group)))
}

/** The next round: what was missed and isn't right yet, then the weakest not asked in this session. */
function pick(db: DB, moduleId: number, topics: string[], asked: Asked[]): Candidate[] {
  const pool = askable(candidates(db, moduleId))
  const byKey = new Map(pool.map((q) => [q.key, q]))
  const again = asked.filter((x) => !x.right).flatMap((x) => byKey.get(x.key) ?? [])
  const seen = new Set(asked.map((x) => x.key))
  const history = historyByKey(db, moduleId)
  const fresh = weakestFirst(
    pool.filter((q) => !seen.has(q.key) && matchesFilter(q, { topics })).map((q) => ({ strength: strengthOf(history.get(q.key) ?? []), q }))
  )
  return takeWhole([...again, ...fresh.map((x) => x.q)], pool, ROUND_SIZE)
}

function createRound(db: DB, moduleId: number, picked: Candidate[], cram: CramInfo, replaceInProgress: boolean, random: () => number): number {
  // settings.hints stays unset: createAttempt follows the student's own setting.
  const settings: AttemptSettings = {
    shuffleQuestions: false,
    shuffleOptions: true,
    feedback: 'each',
    timeLimitMinutes: null,
    marking: 'strict',
    timeWarning: false,
    practice: true,
    warnUnanswered: null,
    paceSeconds: null,
    showPace: false,
    set: { kind: 'review', label: cramLabel(cram), quizId: null },
    cram
  }
  const bank = bankQuiz(db, moduleId)
  return createAttempt(
    db,
    { quizId: bank.quizId, versionId: bank.versionId, isPractice: true, parentId: null, settings, questionIds: picked.map((q) => q.id), replaceInProgress },
    random
  )
}

/** Why there is nothing to ask, and what to do about it. */
function nothingToAsk(db: DB, moduleId: number, topics: string[]): UserError {
  const pool = candidates(db, moduleId)
  if (pool.length === 0) return new UserError('There are no questions here yet. Add a quiz to this module first.')
  const matching = pool.filter((q) => matchesFilter(q, { topics }))
  if (matching.length === 0) return new UserError('No questions match those topics. Choose others, or none to use the whole module.')
  return new UserError(
    `Every question ${topics.length ? 'on those topics' : 'here'} is a written one, or shares a stem with one. Those need marking first, so cram leaves them out. ${
      topics.length ? 'Choose other topics, or take' : 'Take'
    } the quiz itself instead.`
  )
}

/** Start a cram session with its first round, and return that attempt. */
export function startCram(db: DB, req: CramRequest, random: () => number = Math.random): number {
  const mod = db.prepare('SELECT archived_at FROM modules WHERE id = ?').get(req.moduleId) as { archived_at: string | null } | undefined
  if (!mod) throw new UserError('That module no longer exists.', 'NOT_FOUND')
  if (mod.archived_at) throw new UserError('Restore this module from the archive before practising it.')
  const picked = pick(db, req.moduleId, req.topics, [])
  if (picked.length === 0) throw nothingToAsk(db, req.moduleId, req.topics)
  const cram: CramInfo = { id: randomUUID(), round: 1, minutes: req.minutes, startedAt: nowIso(), topics: req.topics }
  return createRound(db, req.moduleId, picked, cram, req.replaceInProgress, random)
}

/** The session's next round; an unfinished one is returned as it is rather than doubled. */
export function nextRound(db: DB, attemptId: number, random: () => number = Math.random): number {
  const s = loadSession(db, attemptId)
  if (s.inProgressAttemptId !== null) return s.inProgressAttemptId
  if (s.archived) throw new UserError('Restore this module from the archive before practising it.')
  if (cramSecondsLeft(s.cram, new Date()) === 0) throw new UserError('Time is up for this cram session. Start another to carry on.')
  const picked = pick(db, s.moduleId, s.cram.topics, s.asked)
  if (picked.length === 0) throw new UserError('You have got every question right, so there is nothing left to ask in this session.')
  try {
    return createRound(db, s.moduleId, picked, { ...s.cram, round: s.rounds.length + 1 }, false, random)
  } catch (e) {
    if (e instanceof UserError && e.code === 'IN_PROGRESS') {
      throw new UserError('You have another unfinished practice set in this module. Finish or discard it from the dashboard, then carry on here.', 'IN_PROGRESS')
    }
    throw e
  }
}

/** Where a session stands, given any of its rounds. */
export function cramStatus(db: DB, attemptId: number, now: Date = new Date()): CramStatus {
  const s = loadSession(db, attemptId)
  const left = cramSecondsLeft(s.cram, now)
  const brief = ({ key, prompt, topic }: Asked): CramStatus['fixed'][number] => ({ key, prompt, topic })
  return {
    moduleId: s.moduleId,
    moduleName: s.moduleName,
    cram: s.cram,
    secondsLeft: left,
    asked: s.asked.length,
    fixed: s.asked.filter((x) => x.missed && x.right).map(brief),
    stillWeak: s.asked.filter((x) => !x.right).map(brief),
    rounds: s.rounds,
    more: left !== 0 && !s.archived && pick(db, s.moduleId, s.cram.topics, s.asked).length > 0,
    inProgressAttemptId: s.inProgressAttemptId
  }
}
