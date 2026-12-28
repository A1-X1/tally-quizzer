import { describe, expect, it } from 'vitest'
import { CalcError } from '../../src/shared/calc/exact'
import { DEFAULT_FORMAT, format } from '../../src/shared/calc/format'
import {
  derivative, findExtrema, findIntersections, findRoots, integrate, inverse, matrixPower, polyRoots, solve,
  solveInequality, solveLinear, type Root
} from '../../src/shared/calc/numeric'

const tex = (re: Root['re']): string => format({ kind: 'num', re }, DEFAULT_FORMAT)
const roots = (...c: number[]) => polyRoots(c).map((r) => [tex(r.re), tex(r.im)])

describe('polynomials', () => {
  it('gives rational and surd roots of quadratics exactly', () => {
    expect(roots(1, -5, 6)).toEqual([['3', '0'], ['2', '0']])
    expect(roots(1, -1, -1)).toEqual([['\\frac{1+\\sqrt{5}}{2}', '0'], ['\\frac{1-\\sqrt{5}}{2}', '0']])
    expect(roots(6, -1, -1)).toEqual([['\\frac{1}{2}', '0'], ['-\\frac{1}{3}', '0']])
    expect(roots(1, -2, 1)).toEqual([['1', '0'], ['1', '0']])
  })
  it('gives complex roots', () => {
    expect(roots(1, 2, 5)).toEqual([['-1', '2'], ['-1', '-2']])
  })
  it('solves cubics and quartics', () => {
    expect(roots(1, -6, 11, -6).map((r) => r[0])).toEqual(['3', '2', '1'])
    expect(roots(1, -2, -2, 4)).toEqual([['2', '0'], ['\\sqrt{2}', '0'], ['-\\sqrt{2}', '0']])
    expect(roots(1, -4, 6, -4, 1).map((r) => r[0])).toEqual(['1', '1', '1', '1'])
    const q = polyRoots([1, 0, 0, 0, 1])
    expect(q).toHaveLength(4)
    for (const r of q) expect(Math.hypot(r.re.x, r.im.x)).toBeCloseTo(1, 9)
    expect(polyRoots([1, 0, -1, -1])[0]!.re.x).toBeCloseTo(1.324717957, 8)
  })
  it('refuses a leading zero', () => {
    expect(() => polyRoots([0, 1, 1])).toThrow(CalcError)
  })
})

describe('simultaneous equations', () => {
  const values = (m: number[][]) => {
    const s = solveLinear(m)
    return s.kind === 'unique' ? s.values.map(tex) : s.kind
  }
  it('solves exactly in fractions', () => {
    expect(values([[2, 3, 7], [1, -1, 1]])).toEqual(['2', '1'])
    expect(values([[3, 0, 1], [0, 7, 2]])).toEqual(['\\frac{1}{3}', '\\frac{2}{7}'])
    expect(values([[1, 1, 1, 6], [0, 2, 5, -4], [2, 5, -1, 27]])).toEqual(['5', '3', '-2'])
    expect(values([[1, 0, 0, 0, 1], [0, 1, 0, 0, 2], [0, 0, 1, 0, 3], [0, 0, 0, 1, 0.5]])).toEqual(['1', '2', '3', '0.5'].map((v) => (v === '0.5' ? '\\frac{1}{2}' : v)))
  })
  it('says when there is no single answer', () => {
    expect(values([[1, 1, 2], [2, 2, 4]])).toBe('infinite')
    expect(values([[1, 1, 2], [1, 1, 3]])).toBe('none')
  })
})

describe('inequalities', () => {
  it('returns the intervals where it holds', () => {
    const show = (c: number[], op: '<' | '>' | '<=' | '>=') =>
      solveInequality(c, op).map((i) => [i.from?.x ?? null, i.to?.x ?? null, i.fromClosed, i.toClosed])
    expect(show([1, -5, 6], '<')).toEqual([[2, 3, false, false]])
    expect(show([1, -5, 6], '>=')).toEqual([[null, 2, false, true], [3, null, true, false]])
    expect(show([1, 0, 1], '<')).toEqual([])
    expect(show([1, 0, 1], '>')).toEqual([[null, null, false, false]])
    expect(show([1, -2, 1], '<=')).toEqual([[1, 1, true, true]])
    expect(show([1, -6, 11, -6], '>')).toEqual([[1, 2, false, false], [3, null, false, false]])
  })
})

describe('functions', () => {
  it('integrates and differentiates', () => {
    expect(integrate((x) => Math.exp(-x * x), -10, 10)).toBeCloseTo(Math.sqrt(Math.PI), 10)
    expect(integrate((x) => x, 1, 0)).toBeCloseTo(-0.5, 12)
    expect(integrate((x) => 1 / Math.sqrt(x), 0, 1)).toBeCloseTo(2, 4)
    expect(() => integrate((x) => 1 / x, -1, 1)).toThrow(CalcError)
    expect(derivative(Math.exp, 1)).toBeCloseTo(Math.E, 9)
    expect(() => derivative(Math.abs, 0)).toThrow(CalcError)
  })
  it('solves from a guess, and says when it cannot', () => {
    expect(solve((x) => x * x - 2, 1)).toBeCloseTo(Math.SQRT2, 12)
    expect(solve((x) => Math.cos(x) - x, 0)).toBeCloseTo(0.7390851332, 9)
    expect(solve((x) => Math.exp(x) - 1000, 0)).toBeCloseTo(Math.log(1000), 9)
    expect(() => solve((x) => x * x + 1, 0)).toThrow("Can't solve")
  })
  it('finds roots, turning points and crossings in a window', () => {
    const near = (got: number[], want: number[]) => {
      expect(got).toHaveLength(want.length)
      got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 6))
    }
    near(findRoots((x) => x ** 3 - 4 * x, -5, 5), [-2, 0, 2])
    near(findRoots((x) => (x - 1) ** 2, -5, 5), [1])
    near(findRoots((x) => 1 / x, -5, 5), [])
    near(findRoots(Math.tan, -2, 2), [0])
    const e = findExtrema((x) => x ** 3 - 3 * x, -5, 5)
    near(e.max.map((p) => p.x), [-1])
    near(e.min.map((p) => p.y), [-2])
    near(findIntersections((x) => x * x, (x) => x + 2, -5, 5).map((p) => p.x), [-1, 2])
    near(findRoots(Math.sqrt, -5, 5), [0])
  })
})

describe('matrices', () => {
  it('inverts and raises to powers', () => {
    expect(inverse([[4, 7], [2, 6]])).toEqual([[0.6, -0.7], [-0.2, 0.4]])
    expect(() => inverse([[1, 2], [2, 4]])).toThrow('Math ERROR')
    expect(() => inverse([[1, 2, 3]])).toThrow('Dimension ERROR')
    expect(matrixPower([[1, 1], [0, 1]], 5)).toEqual([[1, 5], [0, 1]])
  })
})
