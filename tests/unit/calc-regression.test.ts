// Calculations made by pressing keys, checked against values worked out independently in Python
// (fractions, statistics and mpmath at 40 figures) with seeded random inputs.

import { describe, expect, it } from 'vitest'
import { graphState } from './calc-keys'
import { graphic } from '../../src/shared/calc/graphic'
import { alevel, gcse } from './calc-keys'
import type { Screen } from '../../src/shared/calc/types'
import cases from './calc-regression.json'

type Z = [number, number]
type Case = { group: string; model: string; keys: string; kind: string; want: unknown; tol?: number }

/** The value of the TeX a result is written in: numbers, fractions, surds, π and i. */
function read(tex: string): Z {
  let s = tex.replace(/\{\\times\}10\^\{(-?\d+)\}/g, 'e$1').replace(/\\;/g, '')
  const add = (a: Z, b: Z, k = 1): Z => [a[0] + k * b[0], a[1] + k * b[1]]
  const mul = (a: Z, b: Z): Z => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
  let i = 0
  const eat = (t: string): boolean => {
    if (!s.startsWith(t, i)) return false
    i += t.length
    return true
  }
  const group = (): Z => {
    if (!eat('{')) throw new Error(`no group at ${i} in ${tex}`)
    const v = sum()
    eat('}')
    return v
  }
  const factor = (): Z | null => {
    const n = /^\d+(\.\d+)?(e-?\d+)?/.exec(s.slice(i))
    if (n) {
      i += n[0].length
      return [Number(n[0]), 0]
    }
    if (eat('\\frac')) {
      const top = group()
      const below = group()[0]
      return [top[0] / below, top[1] / below]
    }
    if (eat('(')) {
      const v = sum()
      eat(')')
      return v
    }
    if (eat('\\sqrt')) return [Math.sqrt(group()[0]), 0]
    if (eat('\\pi')) return [Math.PI, 0]
    if (eat('i')) return [0, 1]
    return null
  }
  const term = (): Z => {
    let out = factor()
    if (!out) throw new Error(`cannot read ${tex}`)
    for (let f = factor(); f; f = factor()) out = mul(out, f)
    return out
  }
  function sum(): Z {
    let k = eat('-') ? -1 : 1
    let out = add([0, 0], term(), k)
    while (eat('+') || s[i] === '-') {
      k = eat('-') ? -1 : 1
      out = add(out, term(), k)
    }
    return out
  }
  const out = sum()
  if (i !== s.length) throw new Error(`left over in ${tex}`)
  return out
}

/** Ten figures are shown, so agreement is to about six in the tenth. */
function close(got: number, want: number, tol = 6e-10, what = ''): void {
  const size = Math.abs(want) || 1
  expect(Math.abs(got - want) / size, `${what}: ${got} for ${want}`).toBeLessThanOrEqual(tol)
}

function inside(result: string, x: number): boolean {
  if (result === '\\text{No solution}') return false
  if (result === '\\text{All real numbers}') return true
  const near = (a: number): boolean => Math.abs(a - x) < 1e-7 * Math.max(1, Math.abs(a))
  const bound = (t: string): number => read(t)[0]
  return result.split(',\\;').some((part) => {
    if (part.startsWith('x=')) return near(bound(part.slice(2)))
    const bits = part.split(/(<|\\le )/)
    const at = bits.indexOf('x')
    const low = at === 2 ? { v: bound(bits[0]!), closed: bits[1] !== '<' } : null
    const high = bits.length > at + 1 ? { v: bound(bits[at + 2]!), closed: bits[at + 1] !== '<' } : null
    const above = !low || (near(low.v) ? low.closed : x > low.v)
    const below = !high || (near(high.v) ? high.closed : x < high.v)
    return above && below
  })
}

function check(c: Case): void {
  let screen: Screen
  let error: string | null = null
  if (c.model === 'graphic') {
    const state = graphState(c.keys)
    error = state.error
    screen = graphic.screen(state)
  } else screen = (c.model === 'gcse' ? gcse : alevel)(c.keys)
  if (c.kind === 'error') return void expect(error).toBe(c.want)

  const lines = screen.kind === 'results' ? screen.lines : null
  const result = screen.kind === 'calc' ? (screen.error ?? screen.resultTex ?? '') : ''
  const seen = JSON.stringify(lines ?? result)
  switch (c.kind) {
    case 'value': {
      const want = c.want as number
      if (want === 0) return void expect(Math.abs(read(lines ? lines[0]!.valueTex : result)[0]), seen).toBeLessThan(1e-12)
      return close(read(lines ? lines[0]!.valueTex : result)[0], want, c.tol, seen)
    }
    case 'fraction': {
      const [n, d] = c.want as Z
      return void expect(result).toBe(d === 1 ? `${n}` : `${n < 0 ? '-' : ''}\\frac{${Math.abs(n)}}{${d}}`)
    }
    case 'fractions':
      expect(lines, seen).toHaveLength((c.want as Z[]).length)
      return (c.want as Z[]).forEach(([n, d], i) => close(read(lines![i]!.valueTex)[0], n / d, 6e-10, seen))
    case 'contains': return void expect(result).toContain(c.want as string)
    case 'roots': {
      const got = lines!.filter((l) => l.nameTex.startsWith('x')).map((l) => read(l.valueTex))
      const want = c.want as Z[]
      expect(got, seen).toHaveLength(want.length)
      for (const [re, im] of want) {
        expect(got.some((g) => Math.hypot(g[0] - re, g[1] - im) <= 1e-9 * Math.max(1, Math.hypot(re, im))), `${re}+${im}i in ${seen}`).toBe(true)
      }
      return
    }
    case 'intervals':
      return (c.want as [number, boolean][]).forEach(([x, holds]) => expect(inside(result, x), `${x} in ${result}`).toBe(holds))
    case 'coefficients': {
      const got = lines!.filter((l) => l.nameTex !== 'r').map((l) => read(l.valueTex)[0])
      expect(got, seen).toHaveLength((c.want as number[]).length)
      return (c.want as number[]).forEach((v, i) => close(got[i]!, v, 1e-8, seen))
    }
    case 'named':
      return Object.entries(c.want as Record<string, number>).forEach(([name, v]) => {
        const line = lines!.find((l) => l.nameTex === name)
        expect(line, `${name} in ${seen}`).toBeDefined()
        close(read(line!.valueTex)[0], v, 6e-10, name)
      })
    default: throw new Error(c.kind)
  }
}

const all = cases as Case[]

describe.each([...new Set(all.map((c) => c.group))])('%s', (group) => {
  it.each(all.filter((c) => c.group === group))('$model: $keys', check)
})

it('has plenty of cases', () => expect(all.length).toBeGreaterThanOrEqual(150))
