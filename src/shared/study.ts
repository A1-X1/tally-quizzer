import type { QuestionHistoryEntry, ReviewSchedule } from './types'

// Spaced repetition and practice-set sampling. Pure functions: the schedule is worked out from
// the answers already saved, so it needs no state of its own and syncs with the attempts.

/** Days to wait in each Leitner box: a wrong answer goes back to box 0, a right one moves up. */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30, 60] as const
const DAY = 86_400_000

/**
 * Replay a question's answers, oldest first. Right: up a box. Partly right: down one. Wrong (or
 * unanswered): back to box 0, due again straight away.
 */
export function scheduleFor(history: readonly QuestionHistoryEntry[], now: Date = new Date()): ReviewSchedule | null {
  if (history.length === 0) return null
  let box = 0
  for (const h of history) {
    if (h.isCorrect) box = Math.min(box + 1, BOX_DAYS.length - 1)
    else if (h.awarded > 0) box = Math.max(box - 1, 0)
    else box = 0
  }
  const lastAt = history[history.length - 1].at
  const due = new Date(Date.parse(lastAt) + BOX_DAYS[box] * DAY)
  return {
    box,
    lastAt,
    dueAt: due.toISOString(),
    overdueDays: Math.round(((now.getTime() - due.getTime()) / DAY) * 10) / 10
  }
}

/** Whether the latest answer to a question was wrong or only partly right. */
export function isMistake(history: readonly QuestionHistoryEntry[]): boolean {
  return history.length > 0 && !history[history.length - 1].isCorrect
}

export interface ReviewCandidate {
  key: string
  schedule: ReviewSchedule | null
}

/**
 * The questions due for review, most overdue first; among equally overdue ones, the lower box
 * (the shakier question) first. Questions never answered are not due.
 */
export function dueForReview<T extends ReviewCandidate>(items: readonly T[]): T[] {
  return items
    .filter((i) => i.schedule !== null && i.schedule.overdueDays >= 0)
    .sort((a, b) => b.schedule!.overdueDays - a.schedule!.overdueDays || a.schedule!.box - b.schedule!.box || (a.key < b.key ? -1 : 1))
}

export interface BankQuestion {
  id: number
  key: string
  topic: string | null
  source: string | null
  traps: string[]
  /** Questions sharing a stem: they are picked, and kept, together. */
  group: string | null
}

export interface BankFilter {
  topics?: string[]
  sources?: string[]
  traps?: string[]
}

/** A question passes when it matches every filter given (any of the values within one). */
export function matchesFilter(q: BankQuestion, f: BankFilter): boolean {
  const has = (list: string[] | undefined, v: string | null): boolean => !list?.length || (v !== null && list.some((x) => x.toLowerCase() === v.toLowerCase()))
  if (!has(f.topics, q.topic)) return false
  if (!has(f.sources, q.source)) return false
  if (f.traps?.length && !q.traps.some((t) => f.traps!.some((x) => x.toLowerCase() === t.toLowerCase()))) return false
  return true
}

/**
 * How much more often to pick a topic: 1 for one always answered right, up to 3 for one always
 * wrong; 2 for a topic with no answers yet.
 */
export function topicWeight(accuracy: number | null | undefined): number {
  if (accuracy === null || accuracy === undefined) return 2
  return 1 + 2 * (1 - Math.min(1, Math.max(0, accuracy / 100)))
}

/**
 * Pick about `count` questions. Questions in a group come as one block (a block is never split
 * or cut short), so the set can fall a little short of `count` rather than break a group.
 * With `weights` (by topic), weak topics are picked more often: weighted sampling without
 * replacement, each block keyed u^(1/w).
 */
export function sampleBank(
  questions: readonly BankQuestion[],
  count: number,
  opts: { filter?: BankFilter; weights?: ReadonlyMap<string, number>; random?: () => number } = {}
): BankQuestion[] {
  const random = opts.random ?? Math.random
  const filter = opts.filter ?? {}
  // Blocks: a group's questions, in their order, or one question. A group comes whole when any
  // of its questions passes the filter, since they share a stem.
  const blocks: BankQuestion[][] = []
  const byGroup = new Map<string, BankQuestion[]>()
  for (const q of questions) {
    if (!q.group) {
      blocks.push([q])
      continue
    }
    const b = byGroup.get(q.group)
    if (b) b.push(q)
    else {
      const nb = [q]
      byGroup.set(q.group, nb)
      blocks.push(nb)
    }
  }
  const pool = blocks.filter((b) => b.some((q) => matchesFilter(q, filter)))
  const weightOf = (b: BankQuestion[]): number => {
    if (!opts.weights) return 1
    const ws = b.map((q) => opts.weights!.get(q.topic ?? '') ?? topicWeight(null))
    return ws.reduce((s, w) => s + w, 0) / ws.length
  }
  const keyed = pool.map((b) => ({ b, k: Math.pow(Math.max(random(), 1e-12), 1 / weightOf(b)) }))
  keyed.sort((x, y) => y.k - x.k)
  const out: BankQuestion[] = []
  for (const { b } of keyed) {
    if (out.length >= count) break
    if (out.length + b.length > count && out.length > 0) continue
    out.push(...b)
  }
  return out
}

/** Seconds per question to stay on pace: the time limit spread evenly over the questions. */
export function paceSeconds(timeLimitMinutes: number | null, questions: number): number | null {
  if (!timeLimitMinutes) return null
  return questions > 0 ? Math.round(((timeLimitMinutes * 60) / questions) * 10) / 10 : null
}
