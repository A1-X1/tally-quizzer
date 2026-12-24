import type { StrengthBand } from './study'
import type { TopicTile } from './types'

// The topic map's rules: what to call a topic as a whole, and which topic comes first.

type Counts = Pick<TopicTile, 'questions' | 'weak' | 'learning' | 'secure' | 'unseen'>

/**
 * One name for a topic. Secure only when every question in it is; otherwise it is judged on what
 * has been answered: weak when at least half of that is weak, learning when less is.
 */
export function tileBand(t: Counts): StrengthBand {
  if (t.unseen === t.questions) return 'unseen'
  if (t.secure === t.questions) return 'secure'
  return t.weak * 2 >= t.questions - t.unseen ? 'weak' : 'learning'
}

const ORDER: Record<StrengthBand, number> = { weak: 0, learning: 1, unseen: 2, secure: 3 }

/** How well the answered questions are known, 0 (all weak) to 1 (all secure). */
const known = (t: Counts): number => (t.questions === t.unseen ? 0 : (t.learning / 2 + t.secure) / (t.questions - t.unseen))

/**
 * Weakest first, in the same order as weakestFirst asks questions: weak, learning, not seen,
 * secure. Between two alike, the one with more left to learn comes first.
 */
export function weakestTopicFirst(a: Counts, b: Counts): number {
  return ORDER[tileBand(a)] - ORDER[tileBand(b)] || known(a) - known(b) || b.questions - b.secure - (a.questions - a.secure)
}
