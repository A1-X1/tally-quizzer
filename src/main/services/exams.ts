import type { DB } from '../db/connection'
import { strengthBand, strengthOf } from '../../shared/study'
import type { ExamCountdown, ModuleRow } from '../../shared/types'
import { getModule, listModules } from './modules'
import { isDate, readModuleSettings, setModuleSettings } from './quizSettings'
import { UserError } from './rows'
import { candidates, historyByKey } from './study'

// Exam dates: how long is left, and how much is left to learn. Only ever information: nothing is
// planned, held back or locked because of a date.

/** Timed answers needed before guessing how long the rest will take. */
const MIN_TIMED = 5

/**
 * Local calendar days from now to a date (YYYY-MM-DD): 0 all day on the day, negative after it.
 * Both days are compared as UTC midnights, where every day is 24 hours, so a clock change in
 * between doesn't count.
 */
export function daysLeft(date: string, now: Date): number {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000)
}

/** The median seconds spent on an answer in a module, so one left open over lunch doesn't count. */
function paceOfModule(db: DB, moduleId: number): number | null {
  const times = db
    .prepare(
      `SELECT r.time_spent_seconds FROM responses r JOIN attempts a ON a.id = r.attempt_id JOIN quizzes q ON q.id = a.quiz_id
       WHERE q.module_id = ? AND a.status = 'submitted' AND r.answered_at IS NOT NULL AND r.unsure = 0 AND r.time_spent_seconds > 0
       ORDER BY r.time_spent_seconds`
    )
    .pluck()
    .all(moduleId) as number[]
  if (times.length < MIN_TIMED) return null
  const mid = times.length / 2
  return Number.isInteger(mid) ? (times[mid - 1] + times[mid]) / 2 : times[Math.floor(mid)]
}

function countdownOf(db: DB, m: ModuleRow, date: string, now: Date): ExamCountdown {
  const pool = candidates(db, m.id)
  const history = historyByKey(db, m.id, now)
  const toGo = pool.filter((q) => strengthBand(strengthOf(history.get(q.key) ?? [])) !== 'secure').length
  const pace = paceOfModule(db, m.id)
  return {
    moduleId: m.id,
    moduleName: m.name,
    moduleColour: m.colour,
    date,
    daysLeft: daysLeft(date, now),
    questions: pool.length,
    toGo,
    seconds: pace === null ? null : Math.round(pace * toGo)
  }
}

/** A module's exam, even once it has passed; null when no date is set. */
export function countdown(db: DB, moduleId: number, now: Date = new Date()): ExamCountdown | null {
  const m = getModule(db, moduleId)
  return m.settings.examDate ? countdownOf(db, m, m.settings.examDate, now) : null
}

/** Exams still to come, today's included, soonest first. */
export function listExams(db: DB, now: Date = new Date()): ExamCountdown[] {
  return listModules(db, false)
    .flatMap((m) => (m.settings.examDate && daysLeft(m.settings.examDate, now) >= 0 ? [countdownOf(db, m, m.settings.examDate, now)] : []))
    .sort((a, b) => a.daysLeft - b.daysLeft)
}

/** Set, change or (null) remove a module's exam date. */
export function setExam(db: DB, moduleId: number, date: string | null, now: Date = new Date()): ExamCountdown | null {
  if (date !== null) {
    if (!isDate(date)) throw new UserError('Choose a date for the exam.')
    if (daysLeft(date, now) < 0) throw new UserError('This date has passed. Choose today or a later date.')
  }
  const old = readModuleSettings(db, moduleId)
  // Syncing keeps the later change, so this one must come after one made by a clock that is ahead.
  const last = Date.parse(old.examSetAt ?? '')
  setModuleSettings(db, moduleId, { ...old, examDate: date, examSetAt: new Date(last > now.getTime() ? last + 1 : now).toISOString() })
  return countdown(db, moduleId, now)
}
