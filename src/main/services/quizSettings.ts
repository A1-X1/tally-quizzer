import type { DB } from '../db/connection'
import { UserError } from './rows'
import { DEFAULT_MODULE_SETTINGS, DEFAULT_QUIZ_SETTINGS, type MarkingMode, type ModuleSettings, type QuizSettings } from '../../shared/types'
import { parsePresetId, PRESETS, type PresetId } from '../../shared/presets'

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
    shuffleOptions: s.shuffleOptions !== false,
    preset: parsePresetId(s.preset),
    warnUnanswered: typeof s.warnUnanswered === 'boolean' ? s.warnUnanswered : null,
    showPace: s.showPace === true
  }
}

/**
 * The settings a preset gives a quiz, with anything chosen explicitly on top. Choosing a preset
 * sets its scoring, time limit and unanswered warning; the rest stay as they were.
 */
export function applyPreset(base: Partial<QuizSettings>, preset: PresetId | null, explicit: Partial<QuizSettings> = {}): Partial<QuizSettings> {
  if (!preset) return { ...base, ...explicit }
  const p = PRESETS[preset]
  return {
    ...base,
    preset,
    scoring: p.scoring,
    timeLimitMinutes: p.timeLimitMinutes,
    warnUnanswered: p.warnUnanswered,
    ...explicit
  }
}

/** A module's settings, with defaults for anything missing. */
export function parseModuleSettings(raw: string | null | undefined): ModuleSettings {
  if (!raw) return { ...DEFAULT_MODULE_SETTINGS, topics: [] }
  try {
    const v = JSON.parse(raw) as Partial<ModuleSettings>
    return normaliseModuleSettings(v)
  } catch {
    return { ...DEFAULT_MODULE_SETTINGS, topics: [] }
  }
}

export function normaliseModuleSettings(v: Partial<ModuleSettings>): ModuleSettings {
  const topics = Array.isArray(v.topics) ? v.topics : []
  const seen = new Set<string>()
  const clean: string[] = []
  for (const t of topics) {
    if (typeof t !== 'string') continue
    const x = t.trim().replace(/\s+/g, ' ').slice(0, 80)
    if (x && !seen.has(x.toLowerCase())) {
      seen.add(x.toLowerCase())
      clean.push(x)
    }
  }
  return { preset: parsePresetId(v.preset), topics: clean.slice(0, 100) }
}

export function readModuleSettings(db: DB, moduleId: number): ModuleSettings {
  return parseModuleSettings(db.prepare('SELECT settings_json FROM modules WHERE id = ?').pluck().get(moduleId) as string | null | undefined)
}

export function setModuleSettings(db: DB, moduleId: number, settings: ModuleSettings): ModuleSettings {
  if (!db.prepare('SELECT 1 FROM modules WHERE id = ?').get(moduleId)) throw new UserError('That module no longer exists.', 'NOT_FOUND')
  const clean = normaliseModuleSettings(settings)
  db.prepare('UPDATE modules SET settings_json = ? WHERE id = ?').run(JSON.stringify(clean), moduleId)
  return clean
}


export function setQuizSettings(db: DB, id: number, settings: QuizSettings): void {
  if (!db.prepare('SELECT 1 FROM quizzes WHERE id = ?').get(id)) throw new UserError('That quiz no longer exists.', 'NOT_FOUND')
  db.prepare('UPDATE quizzes SET settings_json = ? WHERE id = ?').run(JSON.stringify(normaliseQuizSettings(settings)), id)
}

