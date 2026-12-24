import type { AttemptSettings, CramInfo } from './types'

/** Questions in a round; a group at the end can take it a question or two over. */
export const ROUND_SIZE = 8

/** The session lengths offered, in minutes; null is no limit. */
export const CRAM_MINUTES: readonly (number | null)[] = [15, 30, 45, 60, null]

/**
 * Seconds left of the time chosen, or null for no limit. It goes by the clock on the wall, not
 * the time spent answering: that is the time a student has before the exam.
 */
export function cramSecondsLeft(cram: CramInfo, now: Date): number | null {
  if (cram.minutes === null) return null
  const total = cram.minutes * 60
  const left = Math.ceil(total - (now.getTime() - Date.parse(cram.startedAt)) / 1000)
  return Math.min(total, Math.max(0, left))
}

/** A round's name in the history: "Cram, round 2 · Logic, Sets and 3 more topics". */
export function cramLabel(cram: Pick<CramInfo, 'round' | 'topics'>): string {
  const more = cram.topics.length - 2
  const topics = cram.topics.slice(0, 2).join(', ') + (more > 0 ? ` and ${more} more ${more === 1 ? 'topic' : 'topics'}` : '')
  return topics ? `Cram, round ${cram.round} · ${topics}` : `Cram, round ${cram.round}`
}

/**
 * The settings for retrying what was missed in an attempt. A retry of a cram round stands on its
 * own: it is not another round of that session, so it neither says so nor carries its clock.
 */
export function retrySettings(s: AttemptSettings): AttemptSettings {
  const { cram, ...rest } = s
  const again: AttemptSettings = { ...rest, timeLimitMinutes: null }
  return cram && again.set ? { ...again, set: { ...again.set, label: 'mistakes from a cram round' } } : again
}
