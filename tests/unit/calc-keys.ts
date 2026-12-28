// Pressing keys on the three machines, for the tests.

import { graphic, step, type State } from '../../src/shared/calc/graphic'
import { alevelMachine, gcseMachine } from '../../src/shared/calc/scientific'
import type { Machine, Screen } from '../../src/shared/calc/types'

const SYMBOLS: Record<string, string> = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divide', '.': 'point', '(': 'open', ')': 'close', '=': 'eq' }

/** Space-separated key ids; runs of digits and symbols are spelled out key by key. */
function keysOn<S>(m: Machine<S>, keys: string): S {
  const ids = keys.split(/\s+/).filter(Boolean).flatMap((word) =>
    /^[0-9.+*/()=-]+$/.test(word) ? [...word].map((c) => SYMBOLS[c] ?? c) : [word])
  return ids.reduce((s, id) => {
    if (!m.layout.some((k) => k.id === id)) throw new Error(`no key "${id}"`)
    return m.press(s, id)
  }, m.init())
}

export const alevel = (keys: string): Screen => alevelMachine.screen(keysOn(alevelMachine, keys))
export const gcse = (keys: string): Screen => gcseMachine.screen(keysOn(gcseMachine, keys))

/** Graphing keys; a run of digits and points types them. */
export function graphState(keys: string): State {
  return keys.split(/\s+/).filter(Boolean).reduce((state, k) => {
    if (/^[0-9.]+$/.test(k)) return [...k].reduce((a, c) => step(a, c === '.' ? 'dot' : c), state)
    return step(state, k)
  }, graphic.init())
}
export const graphing = (keys: string): Screen => graphic.screen(graphState(keys))

/** What the screen says, as one line: the answer or error, the result lines, or the graph's readout. */
export function said(v: Screen): string {
  switch (v.kind) {
    case 'calc': return v.error ?? v.resultTex ?? ''
    case 'results': return v.lines.map((l) => `${l.nameTex}=${l.valueTex}`).join('; ')
    case 'graph': {
      const plot = v.plot as { readout?: string[] }
      return v.message ?? plot.readout?.join(' ') ?? ''
    }
    default: return `${v.kind} screen`
  }
}
