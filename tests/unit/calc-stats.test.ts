import { describe, expect, it } from 'vitest'
import {
  binomialCD, binomialPD, inverseNormal, normalCD, normalPD, oneVar, poissonCD, poissonPD, predict, regression, twoVar
} from '../../src/shared/calc/stats'

const rel = (got: number, want: number): void => expect(Math.abs(got / want - 1)).toBeLessThan(5e-10)

describe('one variable', () => {
  it('gives the usual summary', () => {
    const s = oneVar([2, 4, 4, 4, 5, 5, 7, 9])
    expect(s).toMatchObject({ n: 8, mean: 5, sum: 40, sumSquares: 232, sigma: 2, min: 2, q1: 4, median: 4.5, q3: 6, max: 9 })
    expect(s.s).toBeCloseTo(2.138089935, 8)
  })
  it('takes quartiles as the halves either side of the median', () => {
    expect(oneVar([1, 2, 3, 4, 5])).toMatchObject({ q1: 1.5, median: 3, q3: 4.5 })
    expect(oneVar([4, 1, 3, 2])).toMatchObject({ q1: 1.5, median: 2.5, q3: 3.5 })
    expect(oneVar([7])).toMatchObject({ q1: 7, median: 7, q3: 7, s: null })
  })
  it('uses frequencies', () => {
    expect(oneVar([1, 2, 3], [2, 0, 3])).toEqual(oneVar([1, 1, 3, 3, 3]))
    expect(oneVar([5], [1e9]).n).toBe(1e9)
  })
  it('refuses nothing and negative frequencies', () => {
    expect(() => oneVar([])).toThrow('Math ERROR')
    expect(() => oneVar([1], [-1])).toThrow('Math ERROR')
    expect(() => oneVar([1, 2], [1])).toThrow('Dimension ERROR')
  })
})

describe('two variables', () => {
  const xs = [1, 2, 3, 4, 5]
  it('summarises both', () => {
    const s = twoVar(xs, [2, 4, 5, 4, 5])
    expect(s).toMatchObject({ n: 5, sumProducts: 66 })
    expect(s.x.mean).toBe(3)
    expect(s.y.mean).toBe(4)
  })
  it('fits y = a + bx with r', () => {
    const f = regression('linear', xs, [2, 4, 5, 4, 5])
    expect(f.a).toBeCloseTo(2.2, 10)
    expect(f.b).toBeCloseTo(0.6, 10)
    expect(f.r).toBeCloseTo(0.7745966692, 9)
  })
  it.each([
    ['quadratic', (x: number) => 2 + 3 * x + 0.5 * x * x, [2, 3, 0.5]],
    ['log', (x: number) => 2 + 3 * Math.log(x), [2, 3]],
    ['exponential', (x: number) => 2 * Math.exp(0.3 * x), [2, 0.3]],
    ['abExponential', (x: number) => 2 * 1.5 ** x, [2, 1.5]],
    ['power', (x: number) => 2 * x ** 1.5, [2, 1.5]],
    ['inverse', (x: number) => 2 + 3 / x, [2, 3]]
  ] as const)('fits %s', (kind, f, want) => {
    const got = regression(kind, xs, xs.map(f))
    expect([got.a, got.b, ...(got.c === undefined ? [] : [got.c])].map((v) => Number(v.toFixed(8)))).toEqual(want)
    expect(predict(got, 2)).toBeCloseTo(f(2), 8)
  })
  it('refuses data a model cannot take', () => {
    expect(() => regression('log', [0, 1], [1, 2])).toThrow('Math ERROR')
    expect(() => regression('linear', [1, 1], [1, 2])).toThrow('Math ERROR')
  })
})

describe('distributions', () => {
  it('normal', () => {
    rel(normalPD(0), 0.3989422804014327)
    rel(normalCD(-Infinity, 1.96), 0.9750021048517796)
    rel(normalCD(-1, 1), 0.6826894921370859)
    rel(normalCD(5, Infinity), 2.866515718791939e-7)
    rel(normalCD(90, 110, 15, 100), 0.4950149249061541)
    rel(inverseNormal(0.975), 1.959963984540054)
    rel(inverseNormal(0.001, 15, 100), 100 - 15 * 3.090232306167813)
    expect(inverseNormal(0.5, 2, 7)).toBe(7)
    expect(() => inverseNormal(1.2)).toThrow('Math ERROR')
    expect(() => normalPD(0, 0)).toThrow('Math ERROR')
  })
  it('binomial', () => {
    rel(binomialPD(3, 10, 0.5), 120 / 1024)
    rel(binomialCD(3, 10, 0.5), 176 / 1024)
    rel(binomialCD(45, 100, 0.5), 0.18410080866334788)
    expect(binomialCD(10, 10, 0.3)).toBe(1)
    expect(binomialPD(0, 5, 0)).toBe(1)
    expect(() => binomialPD(1, 5, 2)).toThrow('Math ERROR')
    expect(() => binomialPD(1.5, 5, 0.5)).toThrow('Math ERROR')
  })
  it('poisson', () => {
    rel(poissonPD(2, 3), 4.5 * Math.exp(-3))
    rel(poissonCD(2, 3), 8.5 * Math.exp(-3))
    expect(poissonPD(0, 1000)).toBe(0)
  })
})
