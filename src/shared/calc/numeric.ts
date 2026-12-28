// Numerical and exact methods: calculus, equations, matrices, vectors and base-n.
//
// Exports
//   integrate(f, a, b, tolerance?), derivative(f, x)
//   solve(f, guess): x                               throws "Can't solve"
//   findRoots(f, a, b, samples?): number[]
//   findExtrema(f, a, b, samples?): {max: Point[], min: Point[]}
//   findIntersections(f, g, a, b, samples?): Point[]
//   polyRoots(coefficients, highest first): Root[]   degree 1 to 4; {re: Real, im: Real}
//   solveLinear(rows of [a₁ … aₙ, constant]): {kind:'unique', values: Real[]} | {kind:'none'|'infinite'}
//   solveInequality(coefficients, '<'|'>'|'<='|'>='): Interval[]   null end means unbounded
//   matrixAdd/Scale/Multiply/Power, transpose, identity, determinant, inverse
//   vectorAdd, dot, cross, magnitude, vectorAngle (radians), unitVector
//   parseBase, formatBase, baseOperation, type Base
// Complex arithmetic lives in evaluate.ts (ctx.complex).

import type { Real } from './evaluate'
import { add, asRational, CalcError, div, fromDecimal, mul, neg, rational, sqrt, toNumber, type Exact } from './exact'

// ---------- calculus ----------

const K_NODES = [0.991455371120812639, 0.949107912342758525, 0.864864423359769073, 0.741531185599394440,
  0.586087235467691130, 0.405845151377397167, 0.207784955007898468, 0]
const K_WEIGHTS = [0.022935322010529225, 0.063092092629978553, 0.104790010322250184, 0.140653259715525919,
  0.169004726639267903, 0.190350578064785410, 0.204432940075298892, 0.209482141084727828]
const G_WEIGHTS = [0.129484966168869693, 0.279705391489276668, 0.381830050505118945, 0.417959183673469388]

const finite = (v: number): number => {
  if (!Number.isFinite(v)) throw new CalcError('Math ERROR')
  return v
}

function kronrod(f: (x: number) => number, a: number, b: number): { a: number; b: number; value: number; error: number } {
  const mid = (a + b) / 2
  const half = (b - a) / 2
  let k = 0
  let g = 0
  for (let i = 0; i < 8; i++) {
    const x = half * K_NODES[i]!
    const y = i === 7 ? finite(f(mid)) : finite(f(mid - x)) + finite(f(mid + x))
    k += K_WEIGHTS[i]! * y
    if (i % 2 === 1) g += G_WEIGHTS[(i - 1) / 2]! * y
  }
  return { a, b, value: k * half, error: Math.abs((k - g) * half) }
}

/** f, with NaN wherever it has no value. Running out of time is passed on. */
const safe = (f: F): F => (x) => {
  try {
    const y = f(x)
    return Number.isFinite(y) ? y : NaN
  } catch (e) {
    if (e instanceof CalcError && e.kind !== 'Time Out') return NaN
    throw e
  }
}

/** Points to split at round the peaks of |f|, so a narrow one isn't stepped over. */
function peaks(f: F, a: number, b: number, n: number): number[] {
  const g = safe(f)
  const h = (b - a) / n
  const sizes = Array.from({ length: n }, (_, i) => Math.abs(g(a + h * (i + 0.5))) || 0)
  const tops = sizes
    .map((size, i) => ({ size, x: a + h * (i + 0.5), top: size > (sizes[i - 1] ?? 0) && size >= (sizes[i + 1] ?? 0) }))
    .filter((p) => p.top)
    .sort((p, q) => q.size - p.size)
    .slice(0, 40)
  return tops.flatMap(({ x }) => [-64, -16, -4, -1, 0, 1, 4, 16, 64].map((k) => x + k * h))
}

/**
 * ∫ f from a to b by adaptive Gauss–Kronrod (7, 15). Time Out if it won't settle.
 * With `scan`, f is first looked at in that many places for peaks.
 */
export function integrate(f: F, a: number, b: number, tolerance = 1e-12, scan = 0): number {
  if (a === b) return 0
  if (a > b) return -integrate(f, b, a, tolerance, scan)
  const pieces = scan ? 8 : 1
  const even = Array.from({ length: pieces + 1 }, (_, i) => a + ((b - a) * i) / pieces)
  const cuts = [...even, ...(scan ? peaks(f, a, b, scan) : [])]
    .filter((x) => x >= a && x <= b)
    .sort((x, y) => x - y)
    .filter((x, i, all) => i === 0 || x - all[i - 1]! > (b - a) * 1e-12)
  cuts[cuts.length - 1] = b
  const parts = cuts.slice(1).map((end, i) => kronrod(f, cuts[i]!, end))
  for (let splits = 0; ; splits++) {
    const value = parts.reduce((s, p) => s + p.value, 0)
    const error = parts.reduce((s, p) => s + p.error, 0)
    const scale = Math.max(1, Math.abs(value))
    if (error <= tolerance * scale) return finite(value)
    if (splits >= 300) {
      if (error <= 1e-6 * scale) return finite(value)
      throw new CalcError('Time Out')
    }
    let worst = 0
    parts.forEach((p, i) => { if (p.error > parts[worst]!.error) worst = i })
    const p = parts[worst]!
    const mid = (p.a + p.b) / 2
    parts.splice(worst, 1, kronrod(f, p.a, mid), kronrod(f, mid, p.b))
  }
}

/** Richardson extrapolation of central differences, starting at h0, with its own error estimate. */
function richardson(f: F, x: number, h0: number): { value: number; error: number } {
  const table: number[][] = []
  let value = NaN
  let error = Infinity
  for (let i = 0; i < 6; i++) {
    const h = h0 / 2 ** i
    const row = [(finite(f(x + h)) - finite(f(x - h))) / (2 * h)]
    for (let j = 1; j <= i; j++) {
      row.push(row[j - 1]! + (row[j - 1]! - table[i - 1]![j - 1]!) / (4 ** j - 1))
      const e = Math.max(Math.abs(row[j]! - row[j - 1]!), Math.abs(row[j]! - table[i - 1]![j - 1]!))
      if (e < error) [value, error] = [row[j]!, e]
    }
    table.push(row)
  }
  return { value, error }
}

/**
 * f′(x) by differences, for functions that can't be differentiated by rule. Two sizes of step must
 * agree; Math ERROR if none do, or at a corner or a jump.
 */
export function derivative(f: F, x: number): number {
  const scale = Math.max(1, Math.abs(x))
  const at = finite(f(x))
  const small = 1e-7 * scale
  const right = (finite(f(x + small)) - at) / small
  const left = (at - finite(f(x - small))) / small
  if (Math.abs(right - left) > 1e-2 * Math.max(1, Math.abs(right), Math.abs(left))) throw new CalcError('Math ERROR')
  let last: number | null = null
  for (let h = 1e-3 * scale; h >= 1e-8 * scale; h /= 8) {
    let found: { value: number; error: number }
    try {
      found = richardson(f, x, h)
    } catch (e) {
      if (!(e instanceof CalcError) || e.kind === 'Time Out') throw e
      last = null
      continue
    }
    const size = Math.max(1, Math.abs(found.value))
    if (!(found.error <= 1e-7 * size)) {
      last = null
      continue
    }
    if (last !== null && Math.abs(found.value - last) <= 1e-7 * size) return Math.abs(found.value) < 1e-10 ? 0 : found.value
    last = found.value
  }
  throw new CalcError('Math ERROR')
}

// ---------- matrices and vectors ----------

export type Matrix = number[][]

const dimension = (ok: boolean): void => {
  if (!ok) throw new CalcError('Dimension ERROR')
}

export const matrixAdd = (a: Matrix, b: Matrix, sign = 1): Matrix => {
  dimension(a.length === b.length && a[0]!.length === b[0]!.length)
  return a.map((row, i) => row.map((v, j) => v + sign * b[i]![j]!))
}
export const matrixScale = (a: Matrix, k: number): Matrix => a.map((row) => row.map((v) => v * k))
export const matrixMultiply = (a: Matrix, b: Matrix): Matrix => {
  dimension(a[0]!.length === b.length)
  return a.map((row) => b[0]!.map((_, j) => row.reduce((s, v, k) => s + v * b[k]![j]!, 0)))
}
export const transpose = (a: Matrix): Matrix => a[0]!.map((_, j) => a.map((row) => row[j]!))
export const identity = (n: number): Matrix =>
  Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))

/**
 * Gauss–Jordan with partial pivoting. Rows and then columns are first brought to a largest entry
 * of 1, so that "too small to be a pivot" means the same for any size of matrix entries.
 */
function reduce(a: Matrix): { det: number; inverse: Matrix | null } {
  dimension(a.length === a[0]!.length)
  const n = a.length
  const largest = (v: number[]): number => Math.max(...v.map(Math.abs)) || 1
  const rowSize = a.map(largest)
  const rows = a.map((row, i) => row.map((v) => v / rowSize[i]!))
  const colSize = rows[0]!.map((_, j) => largest(rows.map((r) => r[j]!)))
  const m = rows.map((row, i) => [...row.map((v, j) => v / colSize[j]!), ...identity(n)[i]!])
  let det = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r
    if (Math.abs(m[p]![c]!) <= 1e-13) return { det: 0, inverse: null }
    if (p !== c) {
      ;[m[p], m[c]] = [m[c]!, m[p]!]
      det = -det
    }
    const pivot = m[c]![c]!
    det *= pivot
    m[c] = m[c]!.map((v) => v / pivot)
    for (let r = 0; r < n; r++) {
      const factor = m[r]![c]!
      if (r !== c && factor !== 0) m[r] = m[r]!.map((v, j) => v - factor * m[c]![j]!)
    }
  }
  for (let i = 0; i < n; i++) det *= rowSize[i]! * colSize[i]!
  const inverse = m.map((row, i) => row.slice(n).map((v, j) => Number((v / colSize[i]! / rowSize[j]!).toPrecision(14)) + 0))
  return { det: Number(det.toPrecision(14)), inverse }
}
export const determinant = (a: Matrix): number => reduce(a).det
export function inverse(a: Matrix): Matrix {
  const { inverse: out } = reduce(a)
  if (!out) throw new CalcError('Math ERROR')
  return out
}
export function matrixPower(a: Matrix, k: number): Matrix {
  dimension(a.length === a[0]!.length)
  if (!Number.isInteger(k) || Math.abs(k) > 100) throw new CalcError('Math ERROR')
  let base = k < 0 ? inverse(a) : a
  let out = identity(a.length)
  for (let n = Math.abs(k); n > 0; n >>= 1) {
    if (n & 1) out = matrixMultiply(out, base)
    if (n > 1) base = matrixMultiply(base, base)
  }
  return out
}

export const vectorAdd = (a: number[], b: number[], sign = 1): number[] => {
  dimension(a.length === b.length)
  return a.map((v, i) => v + sign * b[i]!)
}
export const dot = (a: number[], b: number[]): number => {
  dimension(a.length === b.length)
  return a.reduce((s, v, i) => s + v * b[i]!, 0)
}
/** Two-dimensional vectors are taken to lie in the x–y plane. */
export const cross = (a: number[], b: number[]): number[] => {
  dimension(a.length === b.length && (a.length === 2 || a.length === 3))
  const [x, y, z = 0] = a
  const [u, v, w = 0] = b
  return [y! * w - z * v!, z * u! - x! * w, x! * v! - y! * u!]
}
export const magnitude = (a: number[]): number => Math.hypot(...a)
/** In radians. */
export function vectorAngle(a: number[], b: number[]): number {
  const size = magnitude(a) * magnitude(b)
  if (size === 0) throw new CalcError('Math ERROR')
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / size)))
}
export function unitVector(a: number[]): number[] {
  const size = magnitude(a)
  if (size === 0) throw new CalcError('Math ERROR')
  return a.map((v) => v / size)
}

// ---------- base-n ----------

export type Base = 'dec' | 'hex' | 'bin' | 'oct'
export const RADIX: Record<Base, number> = { dec: 10, hex: 16, bin: 2, oct: 8 }

/** Base-n works in 32-bit two's complement. */
function int32(v: number): number {
  if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) throw new CalcError('Math ERROR')
  return v + 0
}

export function parseBase(digits: string, base: Base): number {
  const radix = RADIX[base]
  if (!digits || [...digits].some((c) => Number.isNaN(parseInt(c, radix)))) throw new CalcError('Syntax ERROR')
  const v = parseInt(digits, radix)
  if (base === 'dec') return int32(v)
  if (v > 0xffffffff) throw new CalcError('Math ERROR')
  return v | 0
}

export const formatBase = (v: number, base: Base): string =>
  base === 'dec' ? String(int32(v)) : (int32(v) >>> 0).toString(RADIX[base]).toUpperCase()

export type BaseOp = '+' | '-' | '*' | '/' | 'and' | 'or' | 'xor' | 'xnor'
export function baseOperation(op: BaseOp, a: number, b: number): number {
  switch (op) {
    case '+': return int32(a + b)
    case '-': return int32(a - b)
    case '*': return int32(a * b)
    case '/':
      if (b === 0) throw new CalcError('Math ERROR')
      return int32(Math.trunc(a / b))
    case 'and': return a & b
    case 'or': return a | b
    case 'xor': return a ^ b
    case 'xnor': return ~(a ^ b)
  }
}

// ---------- equations ----------

export interface Root {
  re: Real
  im: Real
}
export interface Point {
  x: number
  y: number
}

const gcd = (a: bigint, b: bigint): bigint => {
  while (b) [a, b] = [b, a % b]
  return a < 0n ? -a : a
}

/** A coefficient: a plain number, or a value with its exact form. */
export type Coefficient = number | Real

/** A typed number as a fraction of whole numbers, to 15 significant figures. */
function fractionOf(v: number): { n: bigint; d: bigint } {
  finite(v)
  const [mantissa, exp] = Math.abs(v).toExponential(14).split('e') as [string, string]
  const ex = fromDecimal(mantissa.replace(/\.?0+$/, ''), Number(exp))
  const q = ex && asRational(ex)
  if (!q) throw new CalcError('Math ERROR')
  return { n: v < 0 ? -q.n : q.n, d: q.d }
}

type Fraction = { n: bigint; d: bigint }

/** null for a surd, a multiple of π and anything else only known as a decimal. */
function rationalOf(c: Coefficient): Fraction | null {
  if (typeof c !== 'number') return c.ex ? asRational(c.ex) : null
  return Math.abs(c) < 1e40 && (c === 0 || Math.abs(c) > 1e-25) ? fractionOf(c) : null
}
const realOf = (c: Coefficient): Real => (typeof c === 'number' ? { x: c } : c)

const exactReal = (ex: Exact | null, fallback: number): Real =>
  ex ? { x: toNumber(ex), ex } : { x: fallback }
const ZERO: Real = { x: 0, ex: [] }
const root = (re: Real, im: Real = ZERO): Root => ({ re, im })

/** Both roots of ax² + bx + c, exact when they are rational or surds. */
function quadratic(a: bigint, b: bigint, c: bigint): Root[] {
  const disc = b * b - 4n * a * c
  const size = disc < 0n ? -disc : disc
  const centre = rational(-b, 2n * a)
  const squared = rational(size, 4n * a * a)
  const half = squared && sqrt(squared)
  const x = -Number(b) / (2 * Number(a))
  const h = Math.sqrt(Number(size)) / Math.abs(2 * Number(a))
  if (disc < 0n) {
    const re = exactReal(centre, x)
    return [root(re, exactReal(half, h)), root(re, exactReal(half && neg(half), -h))]
  }
  // Take the root that doesn't cancel first, and get the other from the product c/a.
  const far = x + (x < 0 ? -h : h)
  const near = far === 0 ? 0 : Number(c) / Number(a) / far
  const [high, low] = x < 0 ? [near, far] : [far, near]
  const up = centre && half && add(centre, half)
  const down = centre && half && add(centre, neg(half))
  return [root(exactReal(up, high)), root(exactReal(down, low))]
}

/** All the roots at once (Durand–Kerner), as [re, im]. */
function approximateRoots(c: number[]): [number, number][] {
  const lead = c[0]!
  const monic = c.map((v) => v / lead)
  const n = c.length - 1
  const radius = 1 + Math.max(...monic.slice(1).map(Math.abs))
  let z: [number, number][] = Array.from({ length: n }, (_, k) => {
    const t = (2 * Math.PI * k) / n + 0.4
    return [radius * Math.cos(t), radius * Math.sin(t)]
  })
  for (let step = 0; step < 500; step++) {
    let moved = 0
    z = z.map(([x, y], i) => {
      let re = 1
      let im = 0
      for (const v of monic.slice(1)) [re, im] = [re * x - im * y + v, re * y + im * x]
      let dr = 1
      let di = 0
      z.forEach(([u, w], j) => {
        if (i !== j) [dr, di] = [dr * (x - u) - di * (y - w), dr * (y - w) + di * (x - u)]
      })
      const size = dr * dr + di * di || 1e-300
      const qr = (re * dr + im * di) / size
      const qi = (im * dr - re * di) / size
      moved = Math.max(moved, Math.hypot(qr, qi))
      return [x - qr, y - qi]
    })
    if (moved < 1e-15 * radius) break
  }
  return z
}

/** A root p/q that satisfies the whole-number polynomial exactly. */
function rationalRoot(c: bigint[], near: [number, number][]): { p: bigint; q: bigint } | null {
  for (const [x, y] of near) {
    if (Math.abs(y) > 0.05 * Math.max(1, Math.abs(x))) continue
    for (let q = 1; q <= 1000; q++) {
      const p = Math.round(x * q)
      if (Math.abs(p / q - x) > 0.01 || !Number.isSafeInteger(p)) continue
      const bp = BigInt(p)
      const bq = BigInt(q)
      let value = 0n
      let scale = 1n
      for (const v of c) {
        value = value * bp + v * scale
        scale *= bq
      }
      if (value === 0n) {
        const g = gcd(bp, bq)
        return { p: bp / g, q: bq / g }
      }
    }
  }
  return null
}

/** Real roots first, largest first; then complex ones in conjugate pairs. */
const inOrder = (roots: Root[]): Root[] =>
  roots.sort((a, b) =>
    Number(a.im.x !== 0) - Number(b.im.x !== 0) || b.re.x - a.re.x || b.im.x - a.im.x)

// Polynomials with whole-number coefficients, highest first, for splitting off repeated factors.

const content = (p: bigint[]): bigint => p.reduce((g, v) => gcd(g, v), 0n)
/** Without a common factor, and with a positive leading coefficient. */
function primitive(p: bigint[]): bigint[] {
  const first = p.findIndex((v) => v !== 0n)
  if (first < 0) return []
  const g = content(p) * (p[first]! < 0n ? -1n : 1n)
  return p.slice(first).map((v) => v / g)
}
const differentiate = (p: bigint[]): bigint[] => p.slice(0, -1).map((v, i) => v * BigInt(p.length - 1 - i))

function polynomialGcd(a: bigint[], b: bigint[]): bigint[] {
  let [p, q] = [primitive(a), primitive(b)]
  while (q.length) {
    // Pseudo-remainder: scale p by q's leading coefficient so the division stays whole.
    let r = p
    while (r.length >= q.length) {
      const lead = r[0]!
      r = r.map((v, i) => v * q[0]! - (i < q.length ? lead * q[i]! : 0n)).slice(1)
      const first = r.findIndex((v) => v !== 0n)
      r = first < 0 ? [] : r.slice(first)
    }
    ;[p, q] = [q, primitive(r)]
  }
  return p
}

/** a ÷ b where b is primitive and divides a. */
function polynomialDivide(a: bigint[], b: bigint[]): bigint[] {
  const rest = [...a]
  const out: bigint[] = []
  for (let i = 0; i + b.length <= a.length; i++) {
    const f = rest[i]! / b[0]!
    out.push(f)
    b.forEach((v, j) => (rest[i + j] = rest[i + j]! - f * v))
  }
  return out
}

/** Yun's method: factors with no repeated roots, each with the number of times it occurs. */
function squareFree(p: bigint[]): { factor: bigint[]; times: number }[] {
  const out: { factor: bigint[]; times: number }[] = []
  let g = polynomialGcd(p, differentiate(p))
  let w = polynomialDivide(p, g)
  for (let times = 1; w.length > 1; times++) {
    const y = polynomialGcd(w, g)
    const factor = polynomialDivide(w, y)
    if (factor.length > 1) out.push({ factor: primitive(factor), times })
    w = y
    g = polynomialDivide(g, y)
  }
  return out
}

const tidyRoot = (v: number): number => (Math.abs(v) < 1e-10 ? 0 : Number(v.toPrecision(12)))
const approximate = (x: number, y: number): Root => root({ x: tidyRoot(x) }, tidyRoot(y) === 0 ? ZERO : { x: tidyRoot(y) })

/**
 * Newton's method with the polynomial evaluated exactly, for roots so sensitive that rounding in
 * p(x) would show. The point is (a + bi) / 2⁶⁰.
 */
function polish(p: bigint[], x: number, y: number): [number, number] {
  const scale = 2 ** 60
  let [a, b] = [BigInt(Math.round(x * scale)), BigInt(Math.round(y * scale))]
  for (let step = 0; step < 8; step++) {
    let [u, v, du, dv] = [p[0]!, 0n, 0n, 0n]
    for (let k = 1; k < p.length; k++) {
      ;[du, dv] = [du * a - dv * b + u, du * b + dv * a + v]
      ;[u, v] = [u * a - v * b + (p[k]! << (60n * BigInt(k))), u * b + v * a]
    }
    const size = du * du + dv * dv
    if (size === 0n) break
    const [da, db] = [(u * du + v * dv) / size, (v * du - u * dv) / size]
    if (da === 0n && db === 0n) break
    ;[a, b] = [a - da, b - db]
  }
  return [Number(a) / scale, Number(b) / scale]
}

/** The roots of a polynomial that has none repeated. */
function simpleRoots(p: bigint[]): Root[] {
  let c = p
  const out: Root[] = []
  while (c.length > 3) {
    const found = rationalRoot(c, approximateRoots(c.map(Number)))
    if (!found) break
    const { p: top, q } = found
    out.push(root(exactReal(rational(top, q), Number(top) / Number(q))))
    // Divide by (qx − p); the quotient has whole-number coefficients.
    const next: bigint[] = []
    for (let i = 0; i < c.length - 1; i++) next.push((c[i]! + (i ? top * next[i - 1]! : 0n)) / q)
    c = next
  }
  if (c.length === 3) out.push(...quadratic(c[0]!, c[1]!, c[2]!))
  else if (c.length === 2) out.push(root(exactReal(rational(-c[1]!, c[0]!), -Number(c[1]) / Number(c[0]))))
  else for (const [x, y] of approximateRoots(c.map(Number))) out.push(approximate(...polish(c, x, y)))
  return out
}

/** A quadratic with a surd or π in it; a discriminant of nothing means one root twice. */
function surdQuadratic([a, b, c]: [Real, Real, Real]): Root[] {
  const both = (x: Exact | null, y: Exact | null): Exact | null => x && y && mul(x, y)
  const four = both(rational(4), both(a.ex ?? null, c.ex ?? null))
  const squared = both(b.ex ?? null, b.ex ?? null)
  const disc = squared && four && add(squared, neg(four))
  let d = disc ? toNumber(disc) : b.x * b.x - 4 * a.x * c.x
  if (!disc && Math.abs(d) <= 1e-13 * (b.x * b.x + Math.abs(4 * a.x * c.x))) d = 0
  const twice = both(rational(2), a.ex ?? null)
  const over = (top: Exact | null): Exact | null => top && twice && div(top, twice)
  const centre = over(b.ex ? neg(b.ex) : null)
  const x = -b.x / (2 * a.x)
  if (d === 0 || disc?.length === 0) return [root(exactReal(centre, x)), root(exactReal(centre, x))]
  const half = over(disc && sqrt(d < 0 ? neg(disc) : disc))
  const h = Math.sqrt(Math.abs(d)) / Math.abs(2 * a.x)
  const up = a.x > 0 ? half : half && neg(half)
  if (d < 0) {
    const re = exactReal(centre, x)
    return [root(re, exactReal(half, h)), root(re, exactReal(half && neg(half), -h))]
  }
  return [
    root(exactReal(centre && up && add(centre, up), x + h)),
    root(exactReal(centre && up && add(centre, neg(up)), x - h))
  ]
}

type Z = [number, number]

/** p and its derivative of the given order at z. */
function complexAt(c: number[], z: Z, order: number): Z {
  let p = c
  for (let k = 0; k < order; k++) p = p.slice(0, -1).map((v, i) => v * (p.length - 1 - i))
  return p.reduce<Z>(([re, im], v) => [re * z[0] - im * z[1] + v, re * z[1] + im * z[0]], [0, 0])
}

/**
 * Decimal coefficients: Durand–Kerner leaves a repeated root as a ring of near misses, so roots
 * close together are checked for being one root of the derivative as well.
 */
function decimalRoots(c: number[]): Root[] {
  const z = approximateRoots(c)
  const done = new Set<number>()
  const degree = c.length - 1
  for (let times = degree; times >= 2; times--) {
    for (let i = 0; i < degree; i++) {
      if (done.has(i)) continue
      const reach = 2e-3 * Math.max(1, Math.hypot(...z[i]!))
      const near = z.map((_, j) => j).filter((j) => !done.has(j) && Math.hypot(z[j]![0] - z[i]![0], z[j]![1] - z[i]![1]) < reach)
      if (near.length < times) continue
      const group = near.slice(0, times)
      let at: Z = [group.reduce((s, j) => s + z[j]![0], 0) / times, group.reduce((s, j) => s + z[j]![1], 0) / times]
      for (let step = 0; step < 40; step++) {
        const [u, v] = complexAt(c, at, times - 1)
        const [du, dv] = complexAt(c, at, times)
        const size = du * du + dv * dv
        if (!size) break
        at = [at[0] - (u * du + v * dv) / size, at[1] - (v * du - u * dv) / size]
      }
      const scale = c.reduce((s, v) => s * Math.hypot(...at) + Math.abs(v), 0)
      if (!Array.from({ length: times }, (_, k) => Math.hypot(...complexAt(c, at, k))).every((v) => v <= 2e-13 * scale)) continue
      for (const j of group) {
        z[j] = at
        done.add(j)
      }
    }
  }
  return z.map(([x, y]) => approximate(x, y))
}

export function polyRoots(coefficients: Coefficient[]): Root[] {
  const degree = coefficients.length - 1
  if (degree < 1 || degree > 4 || realOf(coefficients[0]!).x === 0) throw new CalcError('Math ERROR')
  const parts = coefficients.map(rationalOf)
  if (parts.every((p) => p !== null)) {
    const common = parts.reduce((l, p) => (l / gcd(l, p.d)) * p.d, 1n)
    const c = primitive(parts.map((p) => p.n * (common / p.d)))
    return inOrder(squareFree(c).flatMap(({ factor, times }) => {
      const found = simpleRoots(factor)
      return Array.from({ length: times }, () => found).flat()
    }))
  }
  const reals = coefficients.map(realOf)
  const c = reals.map((r) => finite(r.x))
  if (degree === 1) return [root({ x: -c[1]! / c[0]! })]
  return inOrder(degree === 2 ? surdQuadratic(reals as [Real, Real, Real]) : decimalRoots(c))
}

export type LinearSolution = { kind: 'unique'; values: Real[] } | { kind: 'none' | 'infinite' }

/** With surds or π about: elimination in floating point, after bringing everything to size 1. */
function decimalLinear(rows: number[][]): LinearSolution {
  const n = rows.length
  const largest = (v: number[]): number => Math.max(...v.map(Math.abs)) || 1
  const byRow = rows.map((r) => r.map((v) => finite(v) / largest(r.slice(0, n))))
  const colSize = Array.from({ length: n }, (_, j) => largest(byRow.map((r) => r[j]!)))
  const m = byRow.map((r) => r.map((v, j) => (j < n ? v / colSize[j]! : v)))
  const size = largest(m.map((r) => r[n]!))
  let rank = 0
  for (let c = 0; c < n; c++) {
    let p = rank
    for (let r = rank + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r
    const pivot = Math.abs(m[p]?.[c] ?? 0)
    if (pivot <= 1e-11) continue
    // Too close to call: neither an answer nor "no answer" could be trusted.
    if (pivot <= 1e-7) throw new CalcError('Math ERROR')
    ;[m[rank], m[p]] = [m[p]!, m[rank]!]
    m[rank] = m[rank]!.map((v, _, row) => v / row[c]!)
    for (let r = 0; r < n; r++) {
      const f = m[r]![c]!
      if (r !== rank && f !== 0) m[r] = m[r]!.map((v, j) => v - f * m[rank]![j]!)
    }
    rank++
  }
  if (rank < n) return { kind: m.slice(rank).some((r) => Math.abs(r[n]!) > 1e-9 * Math.max(1, size)) ? 'none' : 'infinite' }
  return { kind: 'unique', values: m.map((r, i) => ({ x: Number((r[n]! / colSize[i]!).toPrecision(12)) + 0 })) }
}

export function solveLinear(rows: Coefficient[][]): LinearSolution {
  const n = rows.length
  dimension(n > 0 && rows.every((r) => r.length === n + 1))
  const parts = rows.map((r) => r.map(rationalOf))
  if (!parts.every((r) => r.every((v) => v !== null))) return decimalLinear(rows.map((r) => r.map((v) => realOf(v).x)))
  type Q = Fraction
  const reduced = (top: bigint, bottom: bigint): Q => {
    const g = gcd(top, bottom) * (bottom < 0n ? -1n : 1n)
    return { n: top / g, d: bottom / g }
  }
  const m = parts as Q[][]
  let rank = 0
  for (let c = 0; c < n; c++) {
    const p = m.findIndex((r, i) => i >= rank && r[c]!.n !== 0n)
    if (p < 0) continue
    ;[m[rank], m[p]] = [m[p]!, m[rank]!]
    const pivot = m[rank]![c]!
    m[rank] = m[rank]!.map((v) => reduced(v.n * pivot.d, v.d * pivot.n))
    for (let r = 0; r < n; r++) {
      const f = m[r]![c]!
      if (r === rank || f.n === 0n) continue
      m[r] = m[r]!.map((v, j) => {
        const k = m[rank]![j]!
        return reduced(v.n * f.d * k.d - f.n * k.n * v.d, v.d * f.d * k.d)
      })
    }
    rank++
  }
  if (rank < n) return { kind: m.slice(rank).some((r) => r[n]!.n !== 0n) ? 'none' : 'infinite' }
  return { kind: 'unique', values: m.map((r) => exactReal(rational(r[n]!.n, r[n]!.d), Number(r[n]!.n) / Number(r[n]!.d))) }
}

export type Inequality = '<' | '>' | '<=' | '>='
export interface Interval {
  from: Real | null
  to: Real | null
  fromClosed: boolean
  toClosed: boolean
}

export function solveInequality(coefficients: Coefficient[], op: Inequality): Interval[] {
  const real = polyRoots(coefficients).filter((r) => r.im.x === 0).map((r) => r.re).sort((a, b) => a.x - b.x)
  const points: { at: Real; times: number }[] = []
  for (const r of real) {
    const last = points.at(-1)
    if (last && Math.abs(r.x - last.at.x) <= 1e-12 * Math.max(1, Math.abs(r.x))) last.times++
    else points.push({ at: r, times: 1 })
  }
  // The sign changes by the number of roots passed, so it needn't be worked out near a root.
  const lead = Math.sign(realOf(coefficients[0]!).x)
  const holds = (i: number): boolean => {
    const above = points.slice(i).reduce((sum, p) => sum + p.times, 0)
    const sign = above % 2 ? -lead : lead
    return op.startsWith('<') ? sign < 0 : sign > 0
  }
  const closed = op.endsWith('=')
  const out: Interval[] = []
  let open: Interval | null = null
  const segment = (from: Real | null, to: Real | null, yes: boolean, isPoint: boolean): void => {
    if (!yes) {
      if (open) out.push(open)
      open = null
    } else if (!open) open = { from, to, fromClosed: isPoint, toClosed: isPoint }
    else [open.to, open.toClosed] = [to, isPoint]
  }
  for (let i = 0; i <= points.length; i++) {
    const before = points[i - 1]?.at ?? null
    const after = points[i]?.at ?? null
    segment(before, after, holds(i), false)
    if (after) segment(after, after, closed, true)
  }
  if (open) out.push(open)
  return out
}

// ---------- features of a function ----------

type F = (x: number) => number

function bisect(f: F, a: number, b: number): number {
  let fa = f(a)
  for (let i = 0; i < 100; i++) {
    const m = (a + b) / 2
    const fm = f(m)
    if (fm === 0 || m === a || m === b) return m
    if (fa * fm < 0) b = m
    else [a, fa] = [m, fm]
  }
  return (a + b) / 2
}

/** Where g is smallest between a and b, by golden section. */
function lowest(g: F, a: number, b: number): number {
  const k = (Math.sqrt(5) - 1) / 2
  for (let i = 0; i < 90; i++) {
    const c = b - k * (b - a)
    const d = a + k * (b - a)
    if (g(c) < g(d)) b = d
    else a = c
  }
  return (a + b) / 2
}

const snap = (x: number): number => {
  const near = Number(x.toFixed(9))
  return Math.abs(near - x) < 1e-12 ? near + 0 : x
}

function samplesOf(f: F, a: number, b: number, n: number): { xs: number[]; ys: number[] } {
  const xs = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
  return { xs, ys: xs.map(f) }
}

/**
 * The turning point near x, found where the slope changes sign. That is sharp where the values
 * themselves are too flat to tell apart.
 */
function sharpen(f: F, x: number): number {
  const h = 1e-4 * Math.max(1, Math.abs(x))
  const slope = (t: number): number => 8 * (f(t + h) - f(t - h)) - (f(t + 2 * h) - f(t - 2 * h))
  for (const reach of [1e-6, 1e-4]) {
    const r = reach * Math.max(1, Math.abs(x))
    if (slope(x - r) * slope(x + r) < 0) {
      const found = bisect(slope, x - r, x + r)
      const near = Number(found.toFixed(9))
      return Math.abs(near - found) < 2e-10 && Math.abs(f(near)) <= Math.abs(f(found)) ? near + 0 : found
    }
  }
  return snap(x)
}

/** The rounding noise to expect in f near x. */
const noise = (x: number): number => 4e-15 * Math.max(1, x * x)

interface Candidate {
  x: number
  /** Touches the axis there, rather than crossing it. */
  tangent: boolean
}

/** The root between a and b, unless the sign changes there by a jump or across a pole. */
function crossing(f: F, a: number, b: number): Candidate[] {
  const x = bisect(f, a, b)
  const y = Math.abs(f(x))
  const size = Math.max(Math.abs(f(a)), Math.abs(f(b)))
  return y <= 1e-12 || y <= 1e-3 * size ? [{ x, tangent: false }] : []
}

/** Where |f| dips between a and b without f changing sign at the samples: two roots, one or none. */
function dip(f: F, a: number, b: number, sign: number): Candidate[] {
  const m = lowest((t) => sign * f(t), a, b)
  const value = sign * f(m)
  if (value < -noise(m)) return [...crossing(f, a, m), ...crossing(f, m, b)]
  const x = sharpen(f, m)
  const y = Math.abs(f(x))
  const d = 1e-3 * Math.max(1, Math.abs(x))
  const around = Math.max(Math.abs(f(x - d)), Math.abs(f(x + d)))
  return y <= 25 * noise(x) && y <= 1e-6 * around ? [{ x, tangent: true }] : []
}

const dips = (ys: number[], i: number): boolean => {
  const [before, y, after] = [ys[i - 1]!, ys[i]!, ys[i + 1]!]
  return before * y > 0 && y * after > 0 && Math.abs(y) <= Math.abs(before) && Math.abs(y) <= Math.abs(after)
}

function candidates(f: F, a: number, b: number): Candidate[] {
  const { xs, ys } = samplesOf(f, a, b, 64)
  return xs.flatMap((x, i): Candidate[] => {
    const y = ys[i]!
    // A run of zeros is a function that is zero (or too small to hold) there, not a row of roots.
    if (y === 0) return ys[i - 1] === 0 || ys[i + 1] === 0 ? [] : [{ x, tangent: false }]
    if (i < 64 && y * ys[i + 1]! < 0) return crossing(f, x, xs[i + 1]!)
    return i > 0 && i < 64 && dips(ys, i) ? dip(f, xs[i - 1]!, xs[i + 1]!, Math.sign(y)) : []
  })
}

export function findRoots(fn: F, a: number, b: number, samples = 600): number[] {
  const f = safe(fn)
  const { xs, ys } = samplesOf(f, a, b, samples)
  if (ys.every((y) => !(Math.abs(y) > 1e-12))) return []
  // Look closely, 64 times finer, wherever the samples suggest a root.
  const spots = xs.flatMap((_, i) => {
    const y = ys[i]!
    const zero = y === 0 && ys[i - 1] !== 0 && ys[i + 1] !== 0
    const crosses = i < samples && y * ys[i + 1]! < 0
    const touches = i > 0 && i < samples && dips(ys, i)
    return zero || crosses || touches ? [i] : []
  })
  const windows: [number, number][] = []
  for (const i of spots) {
    const [from, to] = [Math.max(0, i - 1), Math.min(samples, i + (ys[i]! * ys[i + 1]! < 0 ? 2 : 1))]
    const last = windows.at(-1)
    if (last && from < last[1] && to - last[0] <= 4) last[1] = Math.max(last[1], to)
    else windows.push([from, to])
  }
  const found = windows.slice(0, 300).flatMap(([from, to]) => candidates(f, xs[from]!, xs[to]!)).sort((p, q) => p.x - q.x)
  const out: Candidate[] = []
  for (const c of found) {
    const last = out.at(-1)
    const size = Math.max(1, Math.abs(c.x))
    const same = last && (c.x - last.x <= 1e-9 * size || (c.x - last.x <= 1e-6 * size && Math.abs(f((c.x + last.x) / 2)) <= noise(c.x)))
    if (!same) out.push(c)
    else if (c.tangent && !last!.tangent) out[out.length - 1] = c
  }
  return out.map((c) => snap(c.x))
}

export function findExtrema(fn: F, a: number, b: number, samples = 600): { max: Point[]; min: Point[] } {
  const f = safe(fn)
  const { xs, ys } = samplesOf(f, a, b, samples)
  const out: { max: Point[]; min: Point[] } = { max: [], min: [] }
  for (let i = 1; i < samples; i++) {
    const [before, y, after] = [ys[i - 1]!, ys[i]!, ys[i + 1]!]
    for (const [kind, s] of [['max', -1], ['min', 1]] as const) {
      if (!(s * y < s * before && s * y <= s * after)) continue
      const x = sharpen(f, lowest((t) => s * f(t), xs[i - 1]!, xs[i + 1]!))
      const value = f(x)
      // Next to a pole the refined value runs away from its neighbours.
      if (Math.abs(value - y) <= 10 * (Math.abs(y - before) + Math.abs(y - after))) out[kind].push({ x, y: value })
    }
  }
  return out
}

export function findIntersections(f: F, g: F, a: number, b: number, samples = 600): Point[] {
  return findRoots((x) => f(x) - g(x), a, b, samples).map((x) => ({ x, y: safe(f)(x) }))
}

/**
 * x, when f really has a root there: it changes sign, or touches zero and turns back. A value that
 * is merely small, as eˣ is far to the left, does not count.
 */
function confirmed(f: F, x: number, guess: number): number | null {
  const y = f(x)
  if (!Number.isFinite(y)) return null
  if (y === 0 && [guess, guess + 1.5, guess - 10.25, guess + 1000.3].every((t) => f(t) === 0)) return x
  const size = Math.max(1, Math.abs(x))
  const [l, r] = [f(x - 1e-7 * size), f(x + 1e-7 * size)]
  if (l * r < 0) return Math.abs(y) <= 1e-3 * Math.min(Math.abs(l), Math.abs(r)) ? x : null
  const at = sharpen(f, x)
  const [value, before, after] = [Math.abs(f(at)), f(at - 1e-4 * size), f(at + 1e-4 * size)]
  return before * after > 0 && value <= 1e-6 * Math.min(Math.abs(before), Math.abs(after)) ? at : null
}

export function solve(fn: F, guess: number): number {
  const f = safe(fn)
  let x = guess
  for (let i = 0; i < 100; i++) {
    const h = 1e-7 * Math.max(1, Math.abs(x))
    const y = f(x)
    if (y === 0) break
    const step = y / ((f(x + h) - f(x - h)) / (2 * h))
    if (!Number.isFinite(step)) break
    x -= step
    if (Math.abs(step) <= 1e-13 * Math.max(1, Math.abs(x))) break
  }
  const newton = confirmed(f, x, guess)
  if (newton !== null) return snap(newton)
  // Newton wandered off: look further and further out for a change of sign.
  for (let reach = 0.01; reach < 1e11; reach *= 1.3) {
    for (const end of [guess + reach, guess - reach]) {
      const inner = guess + (end - guess) / 1.3
      if (f(inner) * f(end) <= 0) {
        const found = confirmed(f, bisect(f, Math.min(inner, end), Math.max(inner, end)), guess)
        if (found !== null) return snap(found)
      }
    }
  }
  throw new CalcError("Can't solve")
}
