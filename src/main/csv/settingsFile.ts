import { parseScoringWord, type CsvIssue, type QuizSettings } from '../../shared/types'

// A quiz's settings can sit in a small JSON file next to its CSV (or in the same .zip), named
// tally.json or after the CSV (exam.csv → exam.json or exam.tally.json):
//
//   { "time_limit": 90, "show_pace": true }
//   { "scoring": "partial", "time_limit": 120, "warn_unanswered": false }
//
// Keys may be written in snake_case or camelCase.

export const MAX_SETTINGS_BYTES = 16 * 1024

/** Names a settings file for `csvName` may have, best first. */
export function settingsFileNames(csvName: string): string[] {
  const base = csvName.replace(/\.(csv|txt)$/i, '')
  return [`${base}.tally.json`, `${base}.json`, 'tally.json']
}

export interface FileSettings {
  settings: Partial<QuizSettings>
  errors: CsvIssue[]
}

const KEYS: Record<string, keyof QuizSettings> = {
  scoring: 'scoring',
  time_limit: 'timeLimitMinutes',
  time_limit_minutes: 'timeLimitMinutes',
  timelimit: 'timeLimitMinutes',
  timelimitminutes: 'timeLimitMinutes',
  time_warning: 'timeWarning',
  timewarning: 'timeWarning',
  shuffle_options: 'shuffleOptions',
  shuffleoptions: 'shuffleOptions',
  warn_unanswered: 'warnUnanswered',
  warnunanswered: 'warnUnanswered',
  show_pace: 'showPace',
  showpace: 'showPace'
}

/** Read a settings file. Problems come back in the validation report's style, by key. */
export function parseSettingsFile(text: string, name: string): FileSettings {
  const errors: CsvIssue[] = []
  const issue = (column: string | null, message: string, fix: string): void => {
    errors.push({ row: null, column, message: `${name}: ${message}`, fix })
  }
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    issue(null, 'this is not valid JSON.', 'Write the settings as JSON, for example {"time_limit": 120}, with double quotes around names and words.')
    return { settings: {}, errors }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    issue(null, 'the settings must be one JSON object.', 'Write them between { and }, for example {"scoring": "partial", "time_limit": 120}.')
    return { settings: {}, errors }
  }
  const settings: Partial<QuizSettings> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = KEYS[k.trim().toLowerCase().replace(/[\s-]+/g, '_')] ?? KEYS[k.trim().toLowerCase().replace(/[\s_-]+/g, '')]
    const bool = (): boolean | undefined => {
      if (typeof v === 'boolean') return v
      issue(k, `"${k}" must be true or false.`, `Write "${k}": true or "${k}": false.`)
      return undefined
    }
    switch (key) {
      case 'scoring': {
        const m = typeof v === 'string' ? parseScoringWord(v) : null
        if (!m) issue(k, `"${String(v)}" is not a scoring mode.`, 'Use "all_or_nothing", "partial" or "custom".')
        else settings.scoring = m
        break
      }
      case 'timeLimitMinutes':
        if (v === null || v === 0) settings.timeLimitMinutes = null
        else if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 600) settings.timeLimitMinutes = Math.round(v)
        else issue(k, `"${k}" must be a number of minutes from 1 to 600, or null for none.`, `For two hours, write "${k}": 120.`)
        break
      case 'timeWarning':
      case 'shuffleOptions':
      case 'warnUnanswered':
      case 'showPace': {
        const b = bool()
        if (b !== undefined) settings[key] = b
        break
      }
      default:
        issue(k, `"${k}" is not a setting Tally knows.`, 'Use scoring, time_limit, time_warning, shuffle_options, warn_unanswered or show_pace.')
    }
  }
  return { settings, errors }
}
