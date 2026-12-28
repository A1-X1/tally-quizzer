// Exact arithmetic on sums of terms (n/d)·√r·πᵖ, and the calculator's error type.
// Every function returns null when the answer has no tidy exact form (or would be too big),
// and the caller carries on in floating point. Integers are kept as strings so values are JSON safe.
//
// Exports
//   class CalcError (kind: CalcErrorKind)
//   types  Term {n,d,r,p}, Exact = Term[]  (zero is [])
//   rational(n, d?), piTimes(n, d), fromDecimal(digits, pow10?, repeating?)
//   add, sub, neg, mul, div, powInt, sqrt, cbrt, toNumber
//   asRational(e): {n: bigint, d: bigint} | null
//   sinTurns/cosTurns/tanTurns(k24)        k24 is the angle in 24ths of a turn (multiples of 15°)
//   inverseTrig(fn, e): k24 | null

export type CalcErrorKind =
  | 'Math ERROR' | 'Syntax ERROR' | 'Argument ERROR' | 'Dimension ERROR' | 'Stack ERROR'
  | 'Variable ERROR' | 'Range ERROR' | "Can't solve" | 'Time Out'

export class CalcError extends Error {
  constructor(public kind: CalcErrorKind) {
    super(kind)
  }
}

export interface Term {
  n: string
  d: string
  /** Square-free number under the root; 1 when there is none. */
  r: number
  /** Power of π. */
  p: number
}
export type Exact = Term[]

interface T { n: bigint; d: bigint; r: number; p: number }

const LIMIT = 10n ** 40n
const MAX_RADICAND = 1e9
const MAX_TERMS = 4

const abs = (a: bigint): bigint => (a < 0n ? -a : a)
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a)
  b = abs(b)
  while (b) [a, b] = [b, a % b]
  return a
}

const read = (e: Exact): T[] => e.map((t) => ({ n: BigInt(t.n), d: BigInt(t.d), r: t.r, p: t.p }))

/** Collect like terms, reduce, and give up on anything too large. */
function make(terms: T[]): Exact | null {
  const out: T[] = []
  for (const t of terms) {
    const like = out.find((o) => o.r === t.r && o.p === t.p)
    if (like) {
      like.n = like.n * t.d + t.n * like.d
      like.d *= t.d
    } else out.push({ ...t })
  }
  const kept: Exact = []
  for (const t of out.sort((a, b) => a.p - b.p || a.r - b.r)) {
    if (t.n === 0n) continue
    const g = gcd(t.n, t.d) * (t.d < 0n ? -1n : 1n)
    const n = t.n / g
    const d = t.d / g
    if (abs(n) >= LIMIT || d >= LIMIT || t.r > MAX_RADICAND || Math.abs(t.p) > 3) return null
    kept.push({ n: String(n), d: String(d), r: t.r, p: t.p })
  }
  return kept.length > MAX_TERMS ? null : kept
}

export const rational = (n: number | bigint, d: number | bigint = 1): Exact | null =>
  BigInt(d) === 0n ? null : make([{ n: BigInt(n), d: BigInt(d), r: 1, p: 0 }])

export const piTimes = (n: number, d: number): Exact | null => make([{ n: BigInt(n), d: BigInt(d), r: 1, p: 1 }])

/** "12.5" × 10^pow10, with `repeating` digits recurring after it. */
export function fromDecimal(digits: string, pow10 = 0, repeating = ''): Exact | null {
  const [whole = '', frac = ''] = digits.split('.')
  if (whole.length + frac.length + repeating.length > 40 || Math.abs(pow10) > 120) return null
  let n = BigInt((whole || '0') + frac)
  let d = 10n ** BigInt(frac.length)
  if (repeating) {
    const nines = 10n ** BigInt(repeating.length) - 1n
    n = n * nines + BigInt(repeating)
    d *= nines
  }
  if (pow10 > 0) n *= 10n ** BigInt(pow10)
  else d *= 10n ** BigInt(-pow10)
  return make([{ n, d, r: 1, p: 0 }])
}

export const add = (a: Exact, b: Exact): Exact | null => make([...read(a), ...read(b)])
export const neg = (a: Exact): Exact => a.map((t) => ({ ...t, n: String(-BigInt(t.n)) }))
export const sub = (a: Exact, b: Exact): Exact | null => add(a, neg(b))

export function mul(a: Exact, b: Exact): Exact | null {
  const out: T[] = []
  for (const x of read(a)) {
    for (const y of read(b)) {
      // Both are square-free, so √x.r·√y.r = g·√((x.r/g)(y.r/g)).
      const g = Number(gcd(BigInt(x.r), BigInt(y.r)))
      out.push({ n: x.n * y.n * BigInt(g), d: x.d * y.d, r: (x.r / g) * (y.r / g), p: x.p + y.p })
    }
  }
  return make(out)
}

export function div(a: Exact, b: Exact): Exact | null {
  const [first, second, third] = read(b)
  if (!first || third) return null
  if (!second) {
    const inverse = make([{ n: first.d, d: first.n * BigInt(first.r), r: first.r, p: -first.p }])
    return inverse && mul(a, inverse)
  }
  if (first.p !== second.p) return null
  // Multiply top and bottom by the conjugate, which leaves a rational (times π²ᵖ) below.
  const conjugate = make([first, { ...second, n: -second.n }])
  const below = conjugate && mul(b, conjugate)
  if (!below || below.length !== 1 || below[0]!.r !== 1) return null
  const top = mul(a, conjugate!)
  return top && div(top, below)
}

export function powInt(a: Exact, k: number): Exact | null {
  if (!Number.isInteger(k) || Math.abs(k) > 1000) return null
  let result = rational(1)
  let base: Exact | null = a
  for (let n = Math.abs(k); n > 0 && result && base; n >>= 1) {
    if (n & 1) result = mul(result, base)
    if (n > 1) base = mul(base, base)
  }
  if (!base || !result) return null
  return k < 0 ? div(rational(1)!, result) : result
}

export function asRational(e: Exact): { n: bigint; d: bigint } | null {
  if (e.length === 0) return { n: 0n, d: 1n }
  const [t, more] = e
  return t && !more && t.r === 1 && t.p === 0 ? { n: BigInt(t.n), d: BigInt(t.d) } : null
}

export function sqrt(a: Exact): Exact | null {
  if (a.length === 0) return []
  const [t, more] = read(a)
  if (!t || more || t.r !== 1 || t.p % 2 !== 0 || t.n < 0n) return null
  // √(n/d) = √(nd)/d
  let inside = t.n * t.d
  if (inside > 10n ** 18n) return null
  let outside = 1n
  let rest = 1n
  for (let f = 2n; f * f <= inside && f <= 40000n; f++) {
    while (inside % (f * f) === 0n) {
      inside /= f * f
      outside *= f
    }
    if (inside % f === 0n) {
      inside /= f
      rest *= f
    }
  }
  if (inside > 1n) {
    const root = isqrt(inside)
    if (root * root === inside) outside *= root
    else rest *= inside
  }
  return rest > BigInt(MAX_RADICAND) ? null : make([{ n: outside, d: t.d, r: Number(rest), p: t.p / 2 }])
}

function isqrt(n: bigint): bigint {
  let x = BigInt(Math.floor(Math.sqrt(Number(n))))
  while (x * x > n) x--
  while ((x + 1n) * (x + 1n) <= n) x++
  return x
}

/** Exact only for perfect cubes. */
export function cbrt(a: Exact): Exact | null {
  const q = asRational(a)
  if (!q) return null
  const root = (v: bigint): bigint | null => {
    const r = BigInt(Math.round(Math.cbrt(Number(v))))
    return r * r * r === v ? r : null
  }
  const n = root(q.n)
  const d = root(q.d)
  return n === null || d === null ? null : rational(n, d)
}

export const toNumber = (e: Exact): number =>
  e.reduce((sum, t) => sum + (Number(t.n) / Number(t.d)) * Math.sqrt(t.r) * Math.PI ** t.p, 0)

const q = (n: number, d: number, r: number): T => ({ n: BigInt(n), d: BigInt(d), r, p: 0 })
/** sin of 0°, 15°, … 90° */
const SINES: Exact[] = [
  [], [q(1, 4, 6), q(-1, 4, 2)], [q(1, 2, 1)], [q(1, 2, 2)], [q(1, 2, 3)], [q(1, 4, 6), q(1, 4, 2)], [q(1, 1, 1)]
].map((t) => make(t)!)
/** tan of 0°, 15°, … 75° */
const TANS: Exact[] = [
  [], [q(2, 1, 1), q(-1, 1, 3)], [q(1, 3, 3)], [q(1, 1, 1)], [q(1, 1, 3)], [q(2, 1, 1), q(1, 1, 3)]
].map((t) => make(t)!)

const mod = (a: number, m: number): number => ((a % m) + m) % m

export function sinTurns(k24: number): Exact {
  const k = mod(k24, 24)
  const half = k % 12
  const value = SINES[half > 6 ? 12 - half : half]!
  return k >= 12 ? neg(value) : value
}
export const cosTurns = (k24: number): Exact => sinTurns(k24 + 6)
/** null at 90° and 270°, where there is no value. */
export function tanTurns(k24: number): Exact | null {
  const k = mod(k24, 12)
  if (k === 6) return null
  return k > 6 ? neg(TANS[12 - k]!) : TANS[k]!
}

export function inverseTrig(fn: 'asin' | 'acos' | 'atan', e: Exact): number | null {
  const same = (a: Exact): string => JSON.stringify(a)
  const want = same(e)
  const [from, to] = fn === 'asin' ? [-6, 6] : fn === 'acos' ? [0, 12] : [-5, 5]
  for (let k = from; k <= to; k++) {
    const value = fn === 'asin' ? sinTurns(k) : fn === 'acos' ? cosTurns(k) : tanTurns(k)!
    if (same(value) === want) return k
  }
  return null
}
