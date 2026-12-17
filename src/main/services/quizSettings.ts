import type { DB } from '../db/connection'
import { UserError } from './rows'
import { DEFAULT_QUIZ_SETTINGS, type MarkingMode, type QuizSettings } from '../../shared/types'

/** A quiz's default settings, filled in with the defaults for anything it does not set. */
export function readQuizSettings(db: DB, quizId: number): QuizSettings {
  const raw = db.prepare('SELECT settings_json FROM quizzes WHERE id = ?').pluck().get(quizId) as string | null | undefined
  return parseQuizSettings(raw)
}

export function parseQuizSettings(raw: string | null | undefined): QuizSettings {
  if (!raw) return { ...DEFAULT_QUIZ_SETTINGS }
  try {
    return normaliseQuizSettings({ ...DEFAULT_QUIZ_SETTINGS, ...(JSON.parse(raw) as Partial<QuizSettings>) })
  } catch {
    return { ...DEFAULT_QUIZ_SETTINGS }
  }
}

const MODES: readonly MarkingMode[] = ['strict', 'partial', 'moodle', 'custom']

export function normaliseQuizSettings(s: Partial<QuizSettings>): QuizSettings {
  const limit = s.timeLimitMinutes
  return {
    scoring: s.scoring && MODES.includes(s.scoring) ? s.scoring : null,
    timeLimitMinutes: typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.min(600, Math.round(limit)) : null,
    timeWarning: s.timeWarning !== false,
    shuffleOptions: s.shuffleOptions !== false
  }
}


export function setQuizSettings(db: DB, id: number, settings: QuizSettings): void {
  if (!db.prepare('SELECT 1 FROM quizzes WHERE id = ?').get(id)) throw new UserError('That quiz no longer exists.', 'NOT_FOUND')
  db.prepare('UPDATE quizzes SET settings_json = ? WHERE id = ?').run(JSON.stringify(normaliseQuizSettings(settings)), id)
}

