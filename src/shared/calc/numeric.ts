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
import { add, asRational, CalcError, fromDecimal, neg, rational, sqrt, toNumber, type Exact } from './exact'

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

/** ∫ f from a to b by adaptive Gauss–Kronrod (7, 15). Time Out if it won't settle. */
export function integrate(f: (x: number) => number, a: number, b: number, tolerance = 1e-12): number {
  if (a === b) return 0
  const parts = [kronrod(f, a, b)]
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

/** f′(x) by central differences with Richardson extrapolation. Math ERROR at a corner or a jump. */
export function derivative(f: (x: number) => number, x: number): number {
  const h0 = 1e-3 * Math.max(1, Math.abs(x))
  const at = finite(f(x))
  const small = h0 * 1e-4
  const right = (finite(f(x + small)) - at) / small
  const left = (at - finite(f(x - small))) / small
  if (Math.abs(right - left) > 1e-2 * Math.max(1, Math.abs(right), Math.abs(left))) throw new CalcError('Math ERROR')
  const table: number[][] = []
  let best = NaN
  let bestError = Infinity
  for (let i = 0; i < 6; i++) {
    const h = h0 / 2 ** i
    const row = [(finite(f(x + h)) - finite(f(x - h))) / (2 * h)]
    for (let j = 1; j <= i; j++) {
      row.push(row[j - 1]! + (row[j - 1]! - table[i - 1]![j - 1]!) / (4 ** j - 1))
      const error = Math.max(Math.abs(row[j]! - row[j - 1]!), Math.abs(row[j]! - table[i - 1]![j - 1]!))
      if (error < bestError) [best, bestError] = [row[j]!, error]
    }
    table.push(row)
  }
  return Math.abs(best) < 1e-10 ? 0 : best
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

/** Gauss–Jordan with partial pivoting: the determinant, and the inverse when there is one. */
function reduce(a: Matrix): { det: number; inverse: Matrix | null } {
  dimension(a.length === a[0]!.length)
  const n = a.length
  const m = a.map((row, i) => [...row, ...identity(n)[i]!])
  const size = Math.max(...a.flat().map(Math.abs), 1)
  let det = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r
    if (Math.abs(m[p]![c]!) <= 1e-12 * size) return { det: 0, inverse: null }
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
  return { det: Number(det.toPrecision(14)), inverse: m.map((row) => row.slice(n).map((v) => Number(v.toPrecision(14)))) }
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

/** A typed number as a fraction of whole numbers, to 15 significant figures. */
function fractionOf(v: number): { n: bigint; d: bigint } {
  finite(v)
  const [mantissa, exp] = Math.abs(v).toExponential(14).split('e') as [string, string]
  const ex = fromDecimal(mantissa.replace(/\.?0+$/, ''), Number(exp))
  const q = ex && asRational(ex)
  if (!q) throw new CalcError('Math ERROR')
  return { n: v < 0 ? -q.n : q.n, d: q.d }
}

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

export function polyRoots(coefficients: number[]): Root[] {
  const degree = coefficients.length - 1
  if (degree < 1 || degree > 4 || coefficients[0] === 0) throw new CalcError('Math ERROR')
  const parts = coefficients.map(fractionOf)
  const common = parts.reduce((l, p) => (l / gcd(l, p.d)) * p.d, 1n)
  let c = parts.map((p) => p.n * (common / p.d))
  const out: Root[] = []
  while (c.length > 3) {
    const found = rationalRoot(c, approximateRoots(c.map(Number)))
    if (!found) break
    const { p, q } = found
    out.push(root(exactReal(rational(p, q), Number(p) / Number(q))))
    // Divide by (qx − p); the quotient has whole-number coefficients.
    const next: bigint[] = []
    for (let i = 0; i < c.length - 1; i++) next.push((c[i]! + (i ? p * next[i - 1]! : 0n)) / q)
    c = next
  }
  if (c.length === 3) out.push(...quadratic(c[0]!, c[1]!, c[2]!))
  else if (c.length === 2) out.push(root(exactReal(rational(-c[1]!, c[0]!), -Number(c[1]) / Number(c[0]))))
  else {
    const tidy = (v: number): number => (Math.abs(v) < 1e-10 ? 0 : Number(v.toPrecision(12)))
    for (const [x, y] of approximateRoots(c.map(Number))) out.push(root({ x: tidy(x) }, tidy(y) === 0 ? ZERO : { x: tidy(y) }))
  }
  return inOrder(out)
}

export type LinearSolution = { kind: 'unique'; values: Real[] } | { kind: 'none' | 'infinite' }

export function solveLinear(rows: number[][]): LinearSolution {
  const n = rows.length
  dimension(n > 0 && rows.every((r) => r.length === n + 1))
  type Q = { n: bigint; d: bigint }
  const reduced = (top: bigint, bottom: bigint): Q => {
    const g = gcd(top, bottom) * (bottom < 0n ? -1n : 1n)
    return { n: top / g, d: bottom / g }
  }
  const m: Q[][] = rows.map((r) => r.map(fractionOf))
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

export function solveInequality(coefficients: number[], op: Inequality): Interval[] {
  const points = polyRoots(coefficients)
    .filter((r) => r.im.x === 0)
    .map((r) => r.re)
    .sort((a, b) => a.x - b.x)
    .filter((r, i, all) => i === 0 || Math.abs(r.x - all[i - 1]!.x) > 1e-9 * Math.max(1, Math.abs(r.x)))
  const holds = (x: number): boolean => {
    const v = coefficients.reduce((sum, c) => sum * x + c, 0)
    return op.startsWith('<') ? v < 0 : v > 0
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
    const before = points[i - 1] ?? null
    const after = points[i] ?? null
    const middle = before && after ? (before.x + after.x) / 2 : before ? before.x + 1 : after ? after.x - 1 : 0
    segment(before, after, holds(middle), false)
    if (after) segment(after, after, closed, true)
  }
  if (open) out.push(open)
  return out
}

// ---------- features of a function ----------

type F = (x: number) => number

/** f, with NaN wherever it has no value. */
const safe = (f: F): F => (x) => {
  try {
    const y = f(x)
    return Number.isFinite(y) ? y : NaN
  } catch (e) {
    if (e instanceof CalcError) return NaN
    throw e
  }
}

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

export function findRoots(fn: F, a: number, b: number, samples = 600): number[] {
  const f = safe(fn)
  const { xs, ys } = samplesOf(f, a, b, samples)
  const found: number[] = []
  for (let i = 0; i <= samples; i++) {
    const y = ys[i]!
    const next = ys[i + 1]
    if (y === 0) found.push(xs[i]!)
    else if (next !== undefined && y * next < 0) {
      const x = bisect(f, xs[i]!, xs[i + 1]!)
      // A sign change across a pole is not a root: there the value grows.
      if (Math.abs(f(x)) <= Math.min(Math.abs(y), Math.abs(next))) found.push(x)
    } else if (i > 0 && Math.abs(y) < Math.abs(ys[i - 1]!) && next !== undefined && Math.abs(y) <= Math.abs(next) && ys[i - 1]! * y > 0) {
      const x = lowest((t) => Math.abs(f(t)), xs[i - 1]!, xs[i + 1]!)
      if (Math.abs(f(x)) < 1e-10) found.push(x)
    }
  }
  const apart = (b - a) / samples / 2
  return found.map(snap).filter((x, i, all) => i === 0 || x - all[i - 1]! > apart)
}

export function findExtrema(fn: F, a: number, b: number, samples = 600): { max: Point[]; min: Point[] } {
  const f = safe(fn)
  const { xs, ys } = samplesOf(f, a, b, samples)
  const out: { max: Point[]; min: Point[] } = { max: [], min: [] }
  for (let i = 1; i < samples; i++) {
    const [before, y, after] = [ys[i - 1]!, ys[i]!, ys[i + 1]!]
    for (const [kind, s] of [['max', -1], ['min', 1]] as const) {
      if (!(s * y < s * before && s * y <= s * after)) continue
      let x = lowest((t) => s * f(t), xs[i - 1]!, xs[i + 1]!)
      // Sharpen on the slope, which changes sign cleanly where the values are flat.
      const h = 1e-6 * Math.max(1, Math.abs(x))
      const slope = (t: number): number => f(t + h) - f(t - h)
      const reach = (b - a) / samples / 100
      if (slope(x - reach) * slope(x + reach) < 0) x = bisect(slope, x - reach, x + reach)
      x = snap(x)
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

export function solve(fn: F, guess: number): number {
  const f = safe(fn)
  const good = (x: number): boolean => Math.abs(f(x)) < 1e-9 * Math.max(1, Math.abs(x))
  let x = guess
  for (let i = 0; i < 60; i++) {
    const h = 1e-7 * Math.max(1, Math.abs(x))
    const y = f(x)
    if (y === 0) return x
    const slope = (f(x + h) - f(x - h)) / (2 * h)
    const step = y / slope
    if (!Number.isFinite(step)) break
    x -= step
    if (Math.abs(step) <= 1e-13 * Math.max(1, Math.abs(x)) && good(x)) return snap(x)
  }
  // Newton wandered off: look further and further out for a change of sign.
  for (let reach = 0.01; reach < 1e11; reach *= 1.3) {
    for (const end of [guess + reach, guess - reach]) {
      const inner = guess + (end - guess) / 1.3
      if (f(inner) * f(end) <= 0) {
        const found = bisect(f, Math.min(inner, end), Math.max(inner, end))
        if (good(found)) return snap(found)
      }
    }
  }
  throw new CalcError("Can't solve")
}
