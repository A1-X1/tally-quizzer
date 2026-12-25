import { useEffect, useSyncExternalStore } from 'react'
import { api, errorMessage } from '../api'
import { Toggle, useToast } from './ui'

// One choice, offered wherever questions are started and remembered for next time.
let on: boolean | null = null
const listeners = new Set<() => void>()
function put(next: boolean): void {
  on = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Whether to show hints, as last chosen. Null until it is known. */
export function useHints(): boolean | null {
  // Asked again each time: another data folder has its own.
  useEffect(() => {
    api('settings:getHints')
      .then(put)
      .catch(() => undefined)
  }, [])
  return useSyncExternalStore(subscribe, () => on, () => null)
}

/** "Show hints", for the questions about to be started. */
export function HintsToggle({ description }: { description?: string }) {
  const hints = useHints()
  const toast = useToast()
  return (
    <Toggle
      checked={hints === true}
      onChange={(next) => {
        put(next)
        api('settings:setHints', { on: next }).catch((e: unknown) => {
          put(!next)
          toast(errorMessage(e), 'bad')
        })
      }}
      label="Show hints"
      description={description ?? 'For questions that have one, and only when you ask. A right answer with a hint keeps its mark but doesn’t move the question towards Secure.'}
    />
  )
}
