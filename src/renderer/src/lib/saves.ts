import { MAX_TICK_SECONDS } from '../../../shared/api'

/**
 * Typed answers waiting to be saved. Each box saves a moment after the last key; anything that
 * reads the answers (checking one, submitting) calls flush first, so the last words count.
 */
export class TypedSaves {
  private waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => Promise<void> }>()
  private sending = new Set<Promise<void>>()

  /** Save after a pause, in place of any save already waiting for the same box. */
  queue(key: string, save: () => Promise<void>, delay: number): void {
    const before = this.waiting.get(key)
    if (before) clearTimeout(before.timer)
    this.waiting.set(key, { save, timer: setTimeout(() => this.send(key), delay) })
  }

  /** Save what is waiting now (all of it, or one box's), and wait for every save on its way. */
  async flush(key?: string): Promise<void> {
    for (const k of key === undefined ? [...this.waiting.keys()] : [key]) this.send(k)
    await Promise.all(this.sending)
  }

  private send(key: string): void {
    const w = this.waiting.get(key)
    if (!w) return
    clearTimeout(w.timer)
    this.waiting.delete(key)
    // The box shows its own failure; it must not stop the others.
    const p = w.save().catch(() => undefined)
    this.sending.add(p)
    void p.finally(() => this.sending.delete(p))
  }
}

/**
 * Send active seconds in ticks no longer than one may be. A window out of sight is slowed to a
 * tick a minute, so more than one can be due. Returns the seconds that could not be sent.
 */
export async function sendSeconds(seconds: number, send: (seconds: number) => Promise<unknown>): Promise<number> {
  let left = seconds
  try {
    while (left > 0) {
      const n = Math.min(left, MAX_TICK_SECONDS)
      await send(n)
      left -= n
    }
  } catch {
    // Kept for the next try.
  }
  return left
}
