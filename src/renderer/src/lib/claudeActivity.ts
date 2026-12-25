import { useEffect, useState, useSyncExternalStore } from 'react'

/** What Claude Code is doing for Tally now, or why its last task failed. Kept outside any page, as a task outlives the page it started from. */
export type ClaudeActivity =
  | { state: 'running'; label: string; since: number; from: string }
  | { state: 'failed'; label: string; message: string; from: string }

let now: ClaudeActivity | null = null
const listeners = new Set<() => void>()
function set(next: ClaudeActivity | null): void {
  now = next
  for (const l of listeners) l()
}

export const useClaudeActivity = (): ClaudeActivity | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => now
  )

export const dismissActivity = (): void => {
  if (now?.state === 'failed') set(null)
}

/** Run a Claude Code task, showing it in the sidebar until it ends, and showing why if it fails. */
export async function trackClaude<T>(label: string, work: () => Promise<T>, explain: (e: unknown) => string): Promise<T> {
  // Claude does one task at a time. A second is refused at once and mustn't hide the first.
  if (now?.state === 'running') return work()
  const mine: ClaudeActivity = { state: 'running', label, since: Date.now(), from: location.hash }
  set(mine)
  try {
    const r = await work()
    set(null)
    return r
  } catch (e) {
    const message = explain(e)
    set(/was stopped/i.test(message) ? null : { state: 'failed', label, message, from: mine.from })
    throw e
  }
}

/** Minutes and seconds since a time, ticking. */
export function useElapsed(since: number | null): string {
  const [, tick] = useState(0)
  useEffect(() => {
    if (since === null) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [since])
  if (since === null) return ''
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
