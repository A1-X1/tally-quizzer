import type { MarkingMode } from './types'

// Exam presets: how a real exam is set and scored, so practice matches it. A preset fills in
// a quiz's settings and adds checks when a CSV is imported under it.

export type PresetId = 'FC1' | 'CS1' | 'ELA'

export interface Preset {
  id: PresetId
  name: string
  /** One line for menus and the docs. */
  summary: string
  scoring: MarkingMode
  timeLimitMinutes: number
  /** How many questions the exam has, or null when it varies. */
  questionCount: number | null
  /** Every question is worth this many marks (null: whatever the CSV says). */
  marksPerQuestion: number | null
  /** Every question should be worth the same. */
  equalMarks: boolean
  /** single: exactly one right option per question; any: one or more. */
  answers: 'single' | 'any'
  /** Exactly this many options on every choice question. */
  optionsPerQuestion: number | null
  /** The last option must read exactly this (and is pinned in place). */
  lastOption: string | null
  /** Whether wrong ticks cost marks. */
  penalties: boolean
  /** Warn about unanswered questions before submitting: worth it only without penalties. */
  warnUnanswered: boolean
  /** Choice questions should have option_marks (negative marking). */
  wantsOptionMarks: boolean
}

export const PRESETS: Record<PresetId, Preset> = {
  FC1: {
    id: 'FC1',
    name: 'FC1',
    summary: '10 questions in 2 hours; one or more answers; all or nothing, with negative marks per option (option_marks); at least 0 per question.',
    scoring: 'custom',
    timeLimitMinutes: 120,
    questionCount: 10,
    marksPerQuestion: null,
    equalMarks: false,
    answers: 'any',
    optionsPerQuestion: null,
    lastOption: null,
    penalties: true,
    warnUnanswered: false,
    wantsOptionMarks: true
  },
  CS1: {
    id: 'CS1',
    name: 'CS1',
    summary: '25 questions × 4 marks in 2 hours; one answer from five options, the last always “None of the other answers”; no penalty for wrong answers.',
    scoring: 'strict',
    timeLimitMinutes: 120,
    questionCount: 25,
    marksPerQuestion: 4,
    equalMarks: true,
    answers: 'single',
    optionsPerQuestion: 5,
    lastOption: 'None of the other answers',
    penalties: false,
    warnUnanswered: true,
    wantsOptionMarks: false
  },
  ELA: {
    id: 'ELA',
    name: 'ELA',
    summary: '2 hours; any number of right options; partial credit with penalties for wrong ticks, at least 0 per question; equal marks.',
    scoring: 'moodle',
    timeLimitMinutes: 120,
    questionCount: null,
    marksPerQuestion: null,
    equalMarks: true,
    answers: 'any',
    optionsPerQuestion: null,
    lastOption: null,
    penalties: true,
    warnUnanswered: false,
    wantsOptionMarks: false
  }
}

export const PRESET_IDS = Object.keys(PRESETS) as PresetId[]

/** A preset named in a settings file or a CSV: case and spaces don't matter. */
export function parsePresetId(raw: unknown): PresetId | null {
  if (typeof raw !== 'string') return null
  const w = raw.trim().toUpperCase().replace(/\s+/g, '')
  return (PRESET_IDS as string[]).includes(w) ? (w as PresetId) : null
}

/** Whether an option's text is the preset's required last option (case, spacing and a final full stop aside). */
export function isLastOption(text: string, want: string): boolean {
  const n = (s: string): string => s.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase()
  return n(text) === n(want)
}

/**
 * Seconds per question to stay on pace: the time limit spread evenly over the questions. A
 * preset's own count wins (2 h ÷ 10 = 12 min for FC1, 2 h ÷ 25 = 4.8 min for CS1).
 */
export function paceSeconds(timeLimitMinutes: number | null, questions: number, preset: PresetId | null = null): number | null {
  if (!timeLimitMinutes) return null
  const n = (preset ? PRESETS[preset].questionCount : null) ?? questions
  return n > 0 ? Math.round(((timeLimitMinutes * 60) / n) * 10) / 10 : null
}
