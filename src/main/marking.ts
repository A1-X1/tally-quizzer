import { matchesAny, normaliseText } from '../shared/answers'
import type { MarkingMode } from '../shared/types'

export interface MarkOutcome {
  marksAwarded: number
  isCorrect: boolean
}

const round = (n: number): number => Math.round(n * 10000) / 10000

/**
 * How far per-option marks may fall short of a question's marks and still reach them: thirds and
 * the like written as decimals (3.33;3.33;3.33, or 3.3333 each) add up to just under the total.
 */
export const OPTION_MARKS_ROUNDING = 0.01

/**
 * The scoring mode one question is marked with: its own `scoring` column if it has one, else
 * its per-option marks if it has them (as before scoring modes existed), else the attempt's.
 * An attempt in custom mode marks questions without per-option marks all or nothing.
 */
export function effectiveMode(questionScoring: MarkingMode | null, hasOptionMarks: boolean, attemptMode: MarkingMode): MarkingMode {
  if (questionScoring) return questionScoring === 'custom' && !hasOptionMarks ? 'strict' : questionScoring
  if (hasOptionMarks) return 'custom'
  return attemptMode === 'custom' ? 'strict' : attemptMode
}

/**
 * Mark one choice question.
 *
 * strict  – full marks only for exactly the correct set of options.
 * partial – max(0, (correct selected − incorrect selected) / total correct) × marks.
 * moodle  – max(0, correct selected / k − incorrect selected / w) × marks, where k options are
 *           correct and w are wrong. With no wrong options, wrong ticks cannot happen.
 * custom  – needs per-option marks (markOptionMarks); without them it is strict.
 *
 * `isCorrect` is true only when the selection is exactly right, in every mode.
 */
export function markQuestion(
  correctIds: readonly number[],
  selectedIds: readonly number[],
  marks: number,
  mode: MarkingMode,
  optionCount: number = correctIds.length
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
  if (mode === 'strict' || mode === 'custom') {
    return { marksAwarded: exact ? marks : 0, isCorrect: exact }
  }
  if (correct.size === 0) return { marksAwarded: 0, isCorrect: false }
  if (mode === 'moodle') {
    const wrong = Math.max(0, optionCount - correct.size)
    const fraction = Math.max(0, hits / correct.size - (wrong > 0 ? misses / wrong : 0))
    return { marksAwarded: round(Math.min(1, fraction) * marks), isCorrect: exact }
  }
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
  const full = marks > 0 && sum >= marks - OPTION_MARKS_ROUNDING - 1e-9
  const awarded = full ? marks : round(Math.min(marks, Math.max(0, sum)))
  return { marksAwarded: awarded, isCorrect: full }
}

/**
 * Mark a matching question: each item is one equal share of the marks. All or nothing gives
 * marks only when every item is right; the partial modes give a share per right item.
 */
export function markMatch(correct: readonly number[], answer: readonly (number | null)[], marks: number, mode: MarkingMode): MarkOutcome {
  const n = correct.length
  if (n === 0) return { marksAwarded: 0, isCorrect: false }
  let right = 0
  correct.forEach((id, i) => {
    if (answer[i] === id) right++
  })
  const all = right === n
  if (mode === 'strict' || mode === 'custom') return { marksAwarded: all ? marks : 0, isCorrect: all }
  return { marksAwarded: round((right / n) * marks), isCorrect: all }
}

/** Case-insensitive, with surrounding whitespace removed and inner runs of spaces collapsed. */
export const normaliseAnswer = normaliseText

/**
 * Whether a typed answer matches one accepted answer: as numbers when both are numbers (0.50
 * matches 0.5), otherwise as text ignoring case and spacing, under any rules the accepted
 * answer carries (tolerance, unit, base, logic notation; see shared/answers).
 */
export function answerMatches(input: string, accepted: string, rules: string | null = null): boolean {
  return matchesAny(input, [accepted], rules)
}

/** Mark a short answer: full marks if it matches any accepted answer, otherwise zero. */
export function markShortAnswer(input: string, accepted: readonly string[], marks: number, rules: string | null = null): MarkOutcome {
  const right = matchesAny(input, accepted, rules)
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
