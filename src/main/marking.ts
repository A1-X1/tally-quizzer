import type { MarkingMode } from '../shared/types'

export interface MarkOutcome {
  marksAwarded: number
  isCorrect: boolean
}

const round = (n: number): number => Math.round(n * 10000) / 10000

/**
 * Mark one question.
 *
 * strict  – full marks only for exactly the correct set of options.
 * partial – max(0, (correct selected − incorrect selected) / total correct) × marks.
 *
 * `isCorrect` is true only when the selection is exactly right, in either mode.
 */
export function markQuestion(
  correctIds: readonly number[],
  selectedIds: readonly number[],
  marks: number,
  mode: MarkingMode
): MarkOutcome {
  const correct = new Set(correctIds)
  const selected = new Set(selectedIds)
  let hits = 0
  let misses = 0
  for (const id of selected) {
    if (correct.has(id)) hits++
    else misses++
  }
  const exact = hits === correct.size && misses === 0 && correct.size > 0
  if (mode === 'strict') {
    return { marksAwarded: exact ? marks : 0, isCorrect: exact }
  }
  if (correct.size === 0) return { marksAwarded: 0, isCorrect: false }
  const fraction = Math.max(0, (hits - misses) / correct.size)
  return { marksAwarded: round(fraction * marks), isCorrect: exact }
}

/**
 * Mark a question that gives marks per option (the option_marks column). The score is the sum
 * of the marks of the ticked options, never below 0 and never above the question's marks.
 * This replaces strict or partial marking for the question. `isCorrect` means full marks.
 */
export function markOptionMarks(
  optionMarks: ReadonlyMap<number, number>,
  selectedIds: readonly number[],
  marks: number
): MarkOutcome {
  let sum = 0
  for (const id of new Set(selectedIds)) sum += optionMarks.get(id) ?? 0
  const awarded = round(Math.min(marks, Math.max(0, sum)))
  return { marksAwarded: awarded, isCorrect: marks > 0 && awarded >= marks - 1e-9 }
}

/** A number as a student or a CSV would write it: 145152, -3, 0.50, .5, 1e-3. */
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i

function asNumber(s: string): number | null {
  if (!NUMBER.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Case-insensitive, with surrounding whitespace removed and inner runs of spaces collapsed. */
export function normaliseAnswer(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Whether a typed answer matches one accepted answer. When both read as numbers they are
 * compared as numbers, so 0.50 matches 0.5; otherwise as text, ignoring case and spacing.
 */
export function answerMatches(input: string, accepted: string): boolean {
  const a = normaliseAnswer(input)
  const b = normaliseAnswer(accepted)
  if (a === '' || b === '') return false
  const x = asNumber(a)
  const y = asNumber(b)
  if (x !== null && y !== null) return x === y || Math.abs(x - y) <= 1e-12 * Math.max(Math.abs(x), Math.abs(y))
  return a === b
}

/** Mark a short answer: full marks if it matches any accepted answer, otherwise zero. */
export function markShortAnswer(input: string, accepted: readonly string[], marks: number): MarkOutcome {
  const right = accepted.some((a) => answerMatches(input, a))
  return { marksAwarded: right ? marks : 0, isCorrect: right }
}

export function percentage(awarded: number, available: number): number {
  if (available <= 0) return 0
  return Math.round((awarded / available) * 1000) / 10
}

/** Fisher–Yates shuffle with an injectable random source (for tests). */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = items.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
