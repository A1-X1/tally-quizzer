import { useCallback, useState } from 'react'

/**
 * Options crossed out while taking a quiz: a visual aid, so they are kept on this computer and never
 * reach the attempt, its marks or its history.
 */

const KEY = 'tally.crossed-out'
const MAX_ATTEMPTS = 50

/** Crossed-out option ids, by question id. */
type Crossed = Record<string, number[]>

function readAll(): Record<string, Crossed> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Crossed>) : {}
  } catch {
    return {}
  }
}

function save(attempt: string, crossed: Crossed): void {
  try {
    const { [attempt]: _old, ...rest } = readAll()
    // Newest last, so the ones dropped are those used longest ago.
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest), [attempt, crossed]].slice(-MAX_ATTEMPTS))))
  } catch {
    /* remembering is a convenience */
  }
}

/** `attempt` names the attempt; its number alone can be used again after a backup is restored. */
export function useCrossedOut(attempt: string | null): {
  isCrossed: (questionId: number, optionId: number) => boolean
  cross: (questionId: number, optionId: number, on: boolean) => void
} {
  const [state, setState] = useState<{ attempt: string | null; crossed: Crossed }>({ attempt: null, crossed: {} })
  if (state.attempt !== attempt) setState({ attempt, crossed: attempt ? (readAll()[attempt] ?? {}) : {} })

  const cross = useCallback(
    (questionId: number, optionId: number, on: boolean): void => {
      if (!attempt) return
      const crossed = readAll()[attempt] ?? {}
      const was = crossed[questionId] ?? []
      if (was.includes(optionId) === on) return
      const next = { ...crossed, [questionId]: on ? [...was, optionId] : was.filter((x) => x !== optionId) }
      save(attempt, next)
      setState({ attempt, crossed: next })
    },
    [attempt]
  )
  return { isCrossed: (q, o) => state.crossed[q]?.includes(o) ?? false, cross }
}
