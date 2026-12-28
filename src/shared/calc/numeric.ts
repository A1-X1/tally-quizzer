import { CalcError } from './exact'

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
