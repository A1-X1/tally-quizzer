// Statistics and distributions, as the exam calculators give them.
//
// Exports
//   oneVar(xs, freqs?): OneVar      {n, mean, sum, sumSquares, sigma, s, min, q1, median, q3, max}
//   twoVar(xs, ys, freqs?): TwoVar  {n, x, y, sumProducts, sumCubes, sumSquaresY, sumFourths}
//   regression(kind, xs, ys, freqs?): Fit {kind, a, b, c?, r}   kinds: linear (a+bx), quadratic (a+bx+cx²),
//       log (a+b ln x), exponential (ae^bx), abExponential (ab^x), power (ax^b), inverse (a+b/x)
//   predict(fit, x): number
//   normalPD(x, σ?, μ?), normalCD(lower, upper, σ?, μ?), inverseNormal(leftArea, σ?, μ?)
//   binomialPD(x, n, p), binomialCD(x, n, p), poissonPD(x, λ), poissonCD(x, λ)

import { CalcError } from './exact'

const need = (ok: boolean): void => {
  if (!ok) throw new CalcError('Math ERROR')
}

export interface OneVar {
  n: number
  mean: number
  sum: number
  sumSquares: number
  sigma: number
  /** null for a single value. */
  s: number | null
  min: number
  q1: number
  median: number
  q3: number
  max: number
}

function frequencies(length: number, freqs?: number[]): number[] {
  if (freqs && freqs.length !== length) throw new CalcError('Dimension ERROR')
  const f = freqs ?? Array<number>(length).fill(1)
  need(f.every((v) => v >= 0 && Number.isFinite(v)) && f.some((v) => v > 0))
  return f
}

const total = (xs: number[], f: number[], term: (x: number, i: number) => number): number =>
  xs.reduce((sum, x, i) => sum + f[i]! * term(x, i), 0)

export function oneVar(xs: number[], freqs?: number[]): OneVar {
  const f = frequencies(xs.length, freqs)
  const n = f.reduce((a, b) => a + b, 0)
  const sum = total(xs, f, (x) => x)
  const mean = sum / n
  const spread = total(xs, f, (x) => (x - mean) ** 2)
  const sorted = xs.map((x, i) => [x, f[i]!] as const).filter((p) => p[1] > 0).sort((a, b) => a[0] - b[0])
  /** The value at position k (from 0) in the data written out in order. */
  const at = (k: number): number => {
    let seen = 0
    for (const [x, count] of sorted) {
      seen += count
      if (k < seen) return x
    }
    return sorted.at(-1)![0]
  }
  const median = (from: number, length: number): number =>
    (at(from + Math.floor((length - 1) / 2)) + at(from + Math.ceil((length - 1) / 2))) / 2
  // The quartiles are the medians of the halves, leaving the middle value out when n is odd.
  const half = Math.floor(n / 2)
  const middle = median(0, n)
  return {
    n,
    mean,
    sum,
    sumSquares: total(xs, f, (x) => x * x),
    sigma: Math.sqrt(spread / n),
    s: n > 1 ? Math.sqrt(spread / (n - 1)) : null,
    min: sorted[0]![0],
    q1: half ? median(0, half) : middle,
    median: middle,
    q3: half ? median(n - half, half) : middle,
    max: sorted.at(-1)![0]
  }
}

export interface TwoVar {
  n: number
  x: OneVar
  y: OneVar
  sumProducts: number
  sumCubes: number
  sumSquaresY: number
  sumFourths: number
}

export function twoVar(xs: number[], ys: number[], freqs?: number[]): TwoVar {
  if (xs.length !== ys.length) throw new CalcError('Dimension ERROR')
  const f = frequencies(xs.length, freqs)
  const x = oneVar(xs, f)
  return {
    n: x.n,
    x,
    y: oneVar(ys, f),
    sumProducts: total(xs, f, (v, i) => v * ys[i]!),
    sumCubes: total(xs, f, (v) => v ** 3),
    sumSquaresY: total(xs, f, (v, i) => v * v * ys[i]!),
    sumFourths: total(xs, f, (v) => v ** 4)
  }
}

export type RegressionKind =
  | 'linear' | 'quadratic' | 'log' | 'exponential' | 'abExponential' | 'power' | 'inverse'

export interface Fit {
  kind: RegressionKind
  a: number
  b: number
  c?: number
  /** Correlation of the fitted straight line; null for the quadratic. */
  r: number | null
}

/** A coefficient whose whole contribution is only rounding noise is zero. */
const clean = (c: number, y: number, x = 1): number => (Math.abs(c) * x <= 1e-11 * y ? 0 : c)

/** Least squares y = a + bx. */
function line(xs: number[], ys: number[], f: number[]): { a: number; b: number; r: number | null } {
  const n = f.reduce((a, b) => a + b, 0)
  const mx = total(xs, f, (x) => x) / n
  const my = total(ys, f, (y) => y) / n
  const sxx = total(xs, f, (x) => (x - mx) ** 2)
  const syy = total(ys, f, (y) => (y - my) ** 2)
  const sxy = total(xs, f, (x, i) => (x - mx) * (ys[i]! - my))
  need(sxx > 0)
  const b = sxy / sxx
  const x = Math.max(...xs.map(Math.abs))
  const y = Math.max(...ys.map(Math.abs))
  return { a: clean(my - b * mx, y), b: clean(b, y, x), r: syy > 0 ? sxy / Math.sqrt(sxx * syy) : null }
}

function parabola(xs: number[], ys: number[], f: number[]): Fit {
  const n = f.reduce((a, b) => a + b, 0)
  need(new Set(xs.filter((_, i) => f[i]! > 0)).size >= 3)
  // Centre and scale x to run within ±1, so neither large nor tiny values spoil the sums.
  const m = total(xs, f, (x) => x) / n
  const h = Math.max(...xs.map((x) => Math.abs(x - m)))
  const u = xs.map((x) => (x - m) / h)
  const s = (k: number): number => total(u, f, (v) => v ** k)
  const t = (k: number): number => total(u, f, (v, i) => v ** k * ys[i]!)
  const rows = [[n, s(1), s(2), t(0)], [s(1), s(2), s(3), t(1)], [s(2), s(3), s(4), t(2)]]
  for (let c = 0; c < 3; c++) {
    let p = c
    for (let r = c + 1; r < 3; r++) if (Math.abs(rows[r]![c]!) > Math.abs(rows[p]![c]!)) p = r
    ;[rows[c], rows[p]] = [rows[p]!, rows[c]!]
    need(Math.abs(rows[c]![c]!) > 1e-10 * n)
    rows[c] = rows[c]!.map((v) => v / rows[c]![c]!)
    for (let r = 0; r < 3; r++) {
      if (r === c) continue
      const k = rows[r]![c]!
      rows[r] = rows[r]!.map((v, j) => v - k * rows[c]![j]!)
    }
  }
  const [a, b, c] = rows.map((r) => r[3]!) as [number, number, number]
  const square = c / h / h
  const slope = b / h - 2 * square * m
  const at0 = a - (b * m) / h + square * m * m
  const x = Math.max(...xs.map(Math.abs))
  const y = Math.max(...ys.map(Math.abs))
  return { kind: 'quadratic', a: clean(at0, y), b: clean(slope, y, x), c: clean(square, y, x * x), r: null }
}

export function regression(kind: RegressionKind, xs: number[], ys: number[], freqs?: number[]): Fit {
  if (xs.length !== ys.length) throw new CalcError('Dimension ERROR')
  const f = frequencies(xs.length, freqs)
  if (kind === 'quadratic') return parabola(xs, ys, f)
  const lnX = kind === 'log' || kind === 'power'
  const lnY = kind === 'exponential' || kind === 'abExponential' || kind === 'power'
  need(!(lnX && xs.some((x) => x <= 0)) && !(lnY && ys.some((y) => y <= 0)))
  need(!(kind === 'inverse' && xs.includes(0)))
  const u = xs.map((x) => (lnX ? Math.log(x) : kind === 'inverse' ? 1 / x : x))
  const v = ys.map((y) => (lnY ? Math.log(y) : y))
  const { a, b, r } = line(u, v, f)
  return { kind, a: lnY ? Math.exp(a) : a, b: kind === 'abExponential' ? Math.exp(b) : b, r }
}

export function predict({ kind, a, b, c = 0 }: Fit, x: number): number {
  switch (kind) {
    case 'linear': return a + b * x
    case 'quadratic': return a + b * x + c * x * x
    case 'log': return a + b * Math.log(x)
    case 'exponential': return a * Math.exp(b * x)
    case 'abExponential': return a * b ** x
    case 'power': return a * x ** b
    case 'inverse': return a + b / x
  }
}

// ---------- normal ----------

const density = (z: number): number => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)

/** P(Z > z) for z ≥ 0: a series near the middle, a continued fraction in the tail. */
function tail(z: number): number {
  if (z === Infinity) return 0
  if (z < 3) {
    let term = z
    let sum = z
    for (let k = 3; term > 1e-18 * sum; k += 2) {
      term *= (z * z) / k
      sum += term
    }
    return 0.5 - density(z) * sum
  }
  let below = z
  for (let k = 200; k > 0; k--) below = z + k / below
  return density(z) / below
}

export function normalPD(x: number, sigma = 1, mu = 0): number {
  need(sigma > 0)
  return density((x - mu) / sigma) / sigma
}

export function normalCD(lower: number, upper: number, sigma = 1, mu = 0): number {
  need(sigma > 0 && lower <= upper)
  const a = (lower - mu) / sigma
  const b = (upper - mu) / sigma
  if (a >= 0) return tail(a) - tail(b)
  if (b <= 0) return tail(-b) - tail(-a)
  return 1 - tail(b) - tail(-a)
}

export function inverseNormal(area: number, sigma = 1, mu = 0): number {
  need(sigma > 0 && area > 0 && area < 1)
  // Solve for the smaller tail, then put the sign back.
  const p = Math.min(area, 1 - area)
  if (p === 0.5) return mu
  // Acklam's starting value, then Halley's method.
  let z: number
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p))
    z = -(((((-7.784894002430293e-3 * q - 3.223964580411365e-1) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783) /
      ((((7.784695709041462e-3 * q + 3.224671290700398e-1) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1)
  } else {
    const q = p - 0.5
    const r = q * q
    z = -((((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q) /
      (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1)
  }
  z = Math.abs(z)
  for (let i = 0; i < 3; i++) {
    const u = (p - tail(z)) / density(z)
    z -= u / (1 + (z * u) / 2)
  }
  return mu + (area < 0.5 ? -z : z) * sigma
}

// ---------- discrete ----------

const MAX_TRIALS = 1e6
const count = (v: number): boolean => Number.isInteger(v) && v >= 0 && v <= MAX_TRIALS

export function binomialPD(x: number, n: number, p: number): number {
  need(count(n) && Number.isInteger(x) && p >= 0 && p <= 1)
  if (x < 0 || x > n) return 0
  if (x > n - x) [x, p] = [n - x, 1 - p]
  const q = 1 - p
  if (q === 0) return x === n ? 1 : 0
  // Multiply up, taking powers of q as they are needed so it never overflows or vanishes early.
  let out = 1
  let left = n - x
  for (let i = 1; i <= x; i++) {
    out *= ((n - x + i) / i) * p
    while (out > 1 && left > 0) {
      out *= q
      left--
    }
  }
  return out * q ** left
}

/** Sum outwards from the term at `from`, where each term is the last one times `ratio(k)`. */
function series(first: number, from: number, step: 1 | -1, end: number, ratio: (k: number) => number): number {
  let term = first
  let sum = first
  for (let k = from; k !== end && term > 1e-18 * sum; k += step) {
    term *= ratio(k)
    sum += term
  }
  return sum
}

export function binomialCD(x: number, n: number, p: number): number {
  need(count(n) && p >= 0 && p <= 1)
  const k = Math.floor(x)
  if (k < 0) return 0
  if (k >= n || p === 0) return 1
  if (p === 1) return 0
  const odds = p / (1 - p)
  if (k <= n * p) return series(binomialPD(k, n, p), k, -1, 0, (i) => i / ((n - i + 1) * odds))
  return 1 - series(binomialPD(k + 1, n, p), k + 1, 1, n, (i) => ((n - i) / (i + 1)) * odds)
}

export function poissonPD(x: number, mean: number): number {
  need(Number.isInteger(x) && x <= MAX_TRIALS && mean > 0 && mean <= MAX_TRIALS)
  if (x < 0) return 0
  let out = 1
  let left = mean
  for (let i = 1; i <= x; i++) {
    out *= mean / i
    while (out > 1 && left > 0) {
      const part = Math.min(1, left)
      out *= Math.exp(-part)
      left -= part
    }
  }
  return out * Math.exp(-left)
}

export function poissonCD(x: number, mean: number): number {
  need(mean > 0 && mean <= MAX_TRIALS)
  const k = Math.floor(x)
  if (k < 0) return 0
  need(k <= MAX_TRIALS)
  if (k <= mean) return series(poissonPD(k, mean), k, -1, 0, (i) => i / mean)
  return 1 - series(poissonPD(k + 1, mean), k + 1, 1, Infinity, (i) => mean / (i + 1))
}
