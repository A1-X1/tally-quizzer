import type { QuestionHistoryEntry, QuestionStrength } from './types'

// How well each question is known, and practice-set sampling. Pure functions: strength is worked
// out from the answers already saved, so it needs no state of its own and syncs with the attempts.
// Nothing is ever held back: strength only decides what comes first.

/** The level at which a question counts as secure. */
export const SECURE = 3

/**
 * Replay a question's answers, oldest first. Right: up a level, to 3 (secure). Partly right: down
 * one. Wrong, unanswered or "I don't know": back to 0. Right with a hint: stays where it was, since
 * the hint did some of the work. Several answers on one day all count.
 */
export function strengthOf(history: readonly QuestionHistoryEntry[]): QuestionStrength | null {
  if (history.length === 0) return null
  let level = 0
  let lastFailedAt: string | null = null
  for (const h of history) {
    if (h.isCorrect) {
      if (!h.hinted) level = Math.min(level + 1, SECURE)
    } else {
      level = h.awarded > 0 ? Math.max(level - 1, 0) : 0
      lastFailedAt = h.at
    }
  }
  return { level: level as QuestionStrength['level'], lastAt: history[history.length - 1].at, lastFailedAt }
}

export type StrengthBand = 'weak' | 'learning' | 'secure' | 'unseen'

export function strengthBand(s: QuestionStrength | null): StrengthBand {
  if (!s) return 'unseen'
  return s.level === 0 ? 'weak' : s.level >= SECURE ? 'secure' : 'learning'
}

/** Whether the latest answer to a question was wrong or only partly right. */
export function isMistake(history: readonly QuestionHistoryEntry[]): boolean {
  return history.length > 0 && !history[history.length - 1].isCorrect
}

/** Newest first; never (null) last. */
const newestFirst = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a > b ? -1 : 1)

/**
 * Every question, weakest first:
 * 1. answered but not secure: lowest level, then the most recently failed (ones never failed
 *    last), then the longest since it was seen;
 * 2. never answered, in the order given;
 * 3. secure, the longest since it was seen first.
 * Questions still equal (answered alike in one sitting) keep the order given: quiz order.
 */
export function weakestFirst<T extends { strength: QuestionStrength | null }>(items: readonly T[]): T[] {
  const rank = (s: QuestionStrength | null): number => (s === null ? 1 : s.level >= SECURE ? 2 : 0)
  return [...items].sort((a, b) => {
    const x = a.strength
    const y = b.strength
    if (rank(x) !== rank(y)) return rank(x) - rank(y)
    if (!x || !y) return 0
    return (
      x.level - y.level ||
      (x.level >= SECURE ? 0 : newestFirst(x.lastFailedAt, y.lastFailedAt)) ||
      -newestFirst(x.lastAt, y.lastAt)
    )
  })
}

/**
 * The first `count` questions of an ordered list, with groups whole: a group comes where its
 * first question in `ordered` falls, with all its questions in the order of `all`. The last group
 * can run a question or two over `count`.
 */
export function takeWhole<T extends { id: number; group: string | null }>(ordered: readonly T[], all: readonly T[], count: number): T[] {
  const out: T[] = []
  const placed = new Set<string>()
  for (const q of ordered) {
    if (out.length >= count) break
    if (!q.group) out.push(q)
    else if (!placed.has(q.group)) {
      placed.add(q.group)
      out.push(...all.filter((x) => x.group === q.group))
    }
  }
  return out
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
