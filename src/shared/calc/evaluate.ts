// Reads an editor row with the precedence of an exam calculator and works out its value.
//
// Exports
//   evaluate(row, ctx): Value            throws CalcError
//   compileRow(row, ctx): (x) => number  for graphs and tables; NaN where there is no real value;
//                                        throws CalcError at once for a syntax error
//   numberOf(value): number              the real part (first part of a Pol/Rec pair)
//   realValue(x): Value                  wrap a plain number, e.g. to store in Ans
//   budgeted(work, ops?), outOfTime()    one limit on the work done for a key press or a drawing
//   compileSlope(row, ctx): (x) => number  f′(x), differentiating the tree where it can
//   class CalcError                      kinds: 'Math ERROR', 'Syntax ERROR', 'Argument ERROR', ...
//   types EvalContext, Value, Real, AngleUnit
//
// Precedence, tightest first: brackets and functions; postfix (² ³ ⁻¹ ! % ° …) and powers;
// (−); implied multiplication (2π, 2(3+4)); nPr nCr ∠; dot product; × ÷; + −; and or xor.

import type { Node, Row } from './editor'
import * as X from './exact'
import { CalcError, type Exact } from './exact'
import * as N from './numeric'

export { CalcError } from './exact'
export type { CalcErrorKind } from './exact'

export type AngleUnit = 'deg' | 'rad' | 'gra'

/** A real number, with its exact form when it has a tidy one. */
export interface Real {
  x: number
  ex?: Exact
}

export type Value =
  /** dec: decimals were typed, so show a decimal first. dms: show in degrees, minutes, seconds. */
  | { kind: 'num'; re: Real; im?: Real; dec?: boolean; dms?: boolean }
  | { kind: 'matrix'; rows: number[][] }
  | { kind: 'vector'; v: number[] }
  /** The two results of Pol( or Rec(. */
  | { kind: 'pair'; names: 'rθ' | 'xy'; values: [Real, Real] }

export interface EvalContext {
  angle: AngleUnit
  vars?: Partial<Record<string, Value | number>>
  ans?: Value
  /** Complex mode: i and ∠ work, and √ of a negative number is imaginary. */
  complex?: boolean
  /** Base-n mode: whole numbers only. */
  base?: N.Base
  /** 0 ≤ random() < 1; Math.random by default. */
  random?: () => number
  matrices?: Partial<Record<string, number[][]>>
  vectors?: Partial<Record<string, number[]>>
  /** What Rnd( rounds with: the display setting. Ten significant figures by default. */
  round?: (x: number) => number
}

// ---------- parsing ----------

type Ast =
  | { t: 'num'; digits: string; rep: string; exp: number }
  | { t: 'int'; v: number }
  | { t: 'name'; name: string }
  | { t: 'bin'; op: string; a: Ast; b: Ast }
  | { t: 'neg'; a: Ast }
  | { t: 'post'; op: string; a: Ast }
  | { t: 'call'; f: string; args: Ast[] }
  | { t: 'dms'; parts: Ast[] }
  /** A value already worked out, while differentiating. */
  | { t: 'lit'; v: number }

const MAX_NESTING = 24
const VARIABLE = /^[A-FMxy]$/
const DIGIT = /^[0-9.]$/
const NAMES = /^([A-FMxy]|π|e|i|Ans|Ran#|(Mat|Vct)(A|B|C|D|E|F|Ans))$/
const POSTFIX = new Set(['!', '%', '²', '³', '⁻¹', '°', 'ʳ', 'ᵍ'])
const ARITY: Record<string, [number, number]> = {
  log: [1, 2], Pol: [2, 2], Rec: [2, 2], 'RanInt#': [2, 2], GCD: [2, 2], LCM: [2, 2], Angle: [2, 2]
}

const syntax = (): CalcError => new CalcError('Syntax ERROR')

function parse(row: Row, base: N.Base | undefined, depth = 0): Ast {
  if (depth > MAX_NESTING) throw new CalcError('Stack ERROR')
  let i = 0
  const peek = (): string | null => {
    const n = row[i]
    return n?.t === 'sym' ? n.v : null
  }
  const eat = (v: string): boolean => {
    if (peek() !== v) return false
    i++
    return true
  }
  const deeper = (): void => {
    if (++depth > MAX_NESTING) throw new CalcError('Stack ERROR')
  }

  const binary = (ops: Record<string, string>, next: () => Ast) => (): Ast => {
    let a = next()
    for (let op = peek(); op !== null && op in ops; op = peek()) {
      i++
      a = { t: 'bin', op: ops[op]!, a, b: next() }
    }
    return a
  }

  const startsOperand = (): boolean => {
    const n = row[i]
    if (!n) return false
    if (n.t === 'tpl') return true
    return n.v === '(' || n.v.endsWith('(') || NAMES.test(n.v) || DIGIT.test(n.v) || (base !== undefined && VARIABLE.test(n.v))
  }

  const implicit = (): Ast => {
    let a = unary()
    while (startsOperand()) a = { t: 'bin', op: '*', a, b: postfix() }
    return a
  }
  const comb = binary({ nPr: 'nPr', nCr: 'nCr', '∠': '∠' }, implicit)
  const dots = binary({ '·': '·' }, comb)
  const product = binary({ '×': '*', '÷': '/' }, dots)
  const sum = binary({ '+': '+', '-': '-' }, product)
  const logic = binary({ and: 'and', or: 'or', xor: 'xor', xnor: 'xnor' }, sum)

  function unary(): Ast {
    const op = peek()
    if (op !== '-' && op !== 'neg' && op !== '+') return postfix()
    i++
    deeper()
    const a = unary()
    depth--
    return op === '+' ? a : { t: 'neg', a }
  }

  function postfix(): Ast {
    let a = primary()
    for (let op = peek(); ; op = peek()) {
      if (op !== null && POSTFIX.has(op)) {
        i++
        a = { t: 'post', op, a }
      } else if (op === '×10^') {
        i++
        const power: Ast = { t: 'int', v: 10 }
        a = { t: 'bin', op: '*', a, b: { t: 'bin', op: '^', a: power, b: exponent() } }
      } else return a
    }
  }

  /** The signed whole number after ×10^. */
  function exponent(): Ast {
    const negative = eat('neg') || eat('-')
    if (!negative) eat('+')
    let digits = ''
    while (/^[0-9]$/.test(peek() ?? '')) digits += (row[i++] as { v: string }).v
    if (!digits) throw syntax()
    return { t: 'int', v: (negative ? -1 : 1) * Number(digits) }
  }

  const isDigitNode = (n: Node | undefined): boolean =>
    n?.t === 'sym' ? DIGIT.test(n.v) : n?.t === 'tpl' && n.kind === 'recur'

  function number(): Ast {
    let digits = ''
    let rep = ''
    while (!rep && isDigitNode(row[i])) {
      const n = row[i++]!
      if (n.t === 'sym') digits += n.v
      else {
        rep = n.slots[0]!.map((d) => (d.t === 'sym' && /^[0-9]$/.test(d.v) ? d.v : '?')).join('')
        if (!rep || rep.includes('?') || !digits.includes('.')) throw syntax()
      }
    }
    if (digits.split('.').length > 2 || !/[0-9]/.test(digits + rep)) throw syntax()
    let exp = 0
    if (eat('×10^')) exp = (exponent() as { v: number }).v
    return { t: 'num', digits, rep, exp }
  }

  function primary(): Ast {
    const n = row[i]
    if (!n) throw syntax()
    if (base !== undefined && n.t === 'sym' && /^[0-9A-F]$/.test(n.v)) {
      let digits = ''
      while (/^[0-9A-F]$/.test(peek() ?? '')) digits += (row[i++] as { v: string }).v
      return { t: 'int', v: N.parseBase(digits, base) }
    }
    if (isDigitNode(n)) {
      const first = number()
      if (!eat('dms')) return first
      const parts = [first]
      while (parts.length < 3 && isDigitNode(row[i])) {
        parts.push(number())
        if (!eat('dms')) break
      }
      return { t: 'dms', parts }
    }
    i++
    if (n.t === 'tpl') {
      const args = n.slots.map((slot) => parse(slot, base, depth + 1))
      return { t: 'call', f: n.kind, args }
    }
    if (NAMES.test(n.v)) return { t: 'name', name: n.v }
    if (!n.v.endsWith('(')) throw syntax()
    deeper()
    const args = [logic()]
    while (n.v !== '(' && eat(',')) args.push(logic())
    // Closing brackets may be left off at the end.
    if (!eat(')') && i < row.length) throw syntax()
    depth--
    if (n.v === '(') return args[0]!
    const f = n.v.slice(0, -1)
    const [min, max] = ARITY[f] ?? [1, 1]
    if (args.length < min || args.length > max) throw syntax()
    return { t: 'call', f, args }
  }

  const out = logic()
  if (i < row.length) throw syntax()
  return out
}

// ---------- values ----------

interface Env {
  ctx: EvalContext
  /** Keep exact forms; off for plotting. */
  exact: boolean
  x?: number
  budget: { left: number }
}

type Num = Extract<Value, { kind: 'num' }>

// ---------- the work limit ----------

/** About a quarter of a second of evaluating. */
const KEY_OPS = 5_000_000
let meter: { left: number } | null = null

/** Everything evaluated inside `work` shares one limit, after which it is a Time Out. */
export function budgeted<T>(work: () => T, ops = KEY_OPS): T {
  if (meter) return work()
  meter = { left: ops }
  try {
    return work()
  } finally {
    meter = null
  }
}
export const outOfTime = (): boolean => meter !== null && meter.left < 0

const math = (): CalcError => new CalcError('Math ERROR')

function real(x: number, ex?: Exact | null): Real {
  if (ex) x = X.toNumber(ex)
  if (!Number.isFinite(x) || Math.abs(x) >= 1e100) throw math()
  if (Math.abs(x) < 1e-99) return ex ? { x: 0, ex: [] } : { x: 0 }
  return ex ? { x, ex } : { x }
}

const whole = (v: number): Real => real(v, X.rational(v))
const num = (re: Real, im?: Real): Num => (im && (im.x !== 0) ? { kind: 'num', re, im } : { kind: 'num', re })

type Op2 = (a: Exact, b: Exact) => Exact | null
function combine(a: Real, b: Real, float: number, exact: Op2): Real {
  return real(float, a.ex && b.ex ? exact(a.ex, b.ex) : null)
}
function plus(a: Real, b: Real): Real {
  let x = a.x + b.x
  if (Math.abs(x) < 1e-14 * Math.max(Math.abs(a.x), Math.abs(b.x))) x = 0
  return combine(a, b, x, X.add)
}
const negate = (a: Real): Real => (a.ex ? { x: -a.x + 0, ex: X.neg(a.ex) } : { x: -a.x + 0 })
const minus = (a: Real, b: Real): Real => plus(a, negate(b))
const times = (a: Real, b: Real): Real => combine(a, b, a.x * b.x, X.mul)
function over(a: Real, b: Real): Real {
  if (b.x === 0) throw math()
  return combine(a, b, a.x / b.x, X.div)
}

/** The whole number that `a` is, or a Math ERROR. */
function integer(a: Real, limit = 1e10): number {
  const r = Math.round(a.x)
  if (Math.abs(a.x - r) > 1e-9 * Math.max(1, Math.abs(r)) || Math.abs(r) >= limit) throw math()
  return r + 0
}

function asNum(v: Value): Num {
  if (v.kind === 'num') return v
  if (v.kind === 'pair') return { kind: 'num', re: v.values[0] }
  throw new CalcError('Dimension ERROR')
}
function asReal(v: Value): Real {
  const n = asNum(v)
  if (n.im) throw math()
  return n.re
}
export const numberOf = (v: Value): number => asNum(v).re.x
/** The exact form of a number that is a short decimal; a long one has most likely been rounded already. */
function shortDecimal(v: number): Exact | null {
  const [mantissa, exp] = Math.abs(v).toExponential().split('e') as [string, string]
  if (mantissa.replace('.', '').length > 10) return null
  const ex = X.fromDecimal(mantissa, Number(exp))
  return ex && v < 0 ? X.neg(ex) : ex
}
export function realValue(x: number): Value {
  const ex = shortDecimal(x)
  return { kind: 'num', re: ex ? { x, ex } : { x } }
}

// ---------- complex ----------

interface Z { re: Real; im: Real }
const ZERO: Real = { x: 0, ex: [] }
const z = (v: Value): Z => {
  const n = asNum(v)
  return { re: n.re, im: n.im ?? ZERO }
}
const zMul = (a: Z, b: Z): Z => ({
  re: minus(times(a.re, b.re), times(a.im, b.im)),
  im: plus(times(a.re, b.im), times(a.im, b.re))
})
function zDiv(a: Z, b: Z): Z {
  const size = plus(times(b.re, b.re), times(b.im, b.im))
  const top = zMul(a, { re: b.re, im: negate(b.im) })
  return { re: over(top.re, size), im: over(top.im, size) }
}

function squareRoot(a: Real): Real {
  if (a.x < 0) throw math()
  return real(Math.sqrt(a.x), a.ex && X.sqrt(a.ex))
}

function zSqrt(a: Z, env: Env): Value {
  if (a.im.x === 0) {
    if (a.re.x >= 0) return num(squareRoot(a.re))
    if (!env.ctx.complex) throw math()
    return num(ZERO, squareRoot(negate(a.re)))
  }
  const size = Math.hypot(a.re.x, a.im.x)
  return num(real(Math.sqrt((size + a.re.x) / 2)), real(Math.sign(a.im.x) * Math.sqrt((size - a.re.x) / 2)))
}

/** An approximate fraction with a small denominator, for odd roots of negative numbers. */
function smallFraction(r: Real): { n: number; d: number } | null {
  const q = r.ex && X.asRational(r.ex)
  if (q) return { n: Number(q.n), d: Number(q.d) }
  for (let d = 1; d <= 99; d++) {
    const n = Math.round(r.x * d)
    if (Math.abs(n / d - r.x) < 1e-14 * Math.max(1, Math.abs(r.x))) return { n, d }
  }
  return null
}

function realPower(a: Real, b: Real, env: Env): Value {
  if (a.x === 0) {
    if (b.x <= 0) throw math()
    return num(ZERO)
  }
  const q = b.ex && X.asRational(b.ex)
  if (a.x > 0) {
    let ex: Exact | null = null
    if (a.ex && q?.d === 1n) ex = X.powInt(a.ex, Number(q.n))
    else if (a.ex && q?.d === 2n) {
      const root = X.sqrt(a.ex)
      ex = root && X.powInt(root, Number(q.n))
    } else if (a.ex && q?.d === 3n) {
      const root = X.cbrt(a.ex)
      ex = root && X.powInt(root, Number(q.n))
    }
    return num(real(a.x ** b.x, ex))
  }
  const f = smallFraction(b)
  if (f && f.d % 2 === 1) {
    let ex: Exact | null = null
    if (a.ex && f.d === 1) ex = X.powInt(a.ex, f.n)
    else if (a.ex && f.d === 3) {
      const root = X.cbrt(a.ex)
      ex = root && X.powInt(root, f.n)
    }
    const size = Math.abs(a.x) ** (f.n / f.d)
    return num(real(f.n % 2 === 0 ? size : -size, ex))
  }
  if (env.ctx.complex && f && f.d === 2 && f.n === 1) return num(ZERO, squareRoot(negate(a)))
  throw math()
}

function power(a: Value, b: Value, env: Env): Value {
  if (a.kind === 'matrix') return { kind: 'matrix', rows: N.matrixPower(a.rows, integer(asReal(b))) }
  const base = z(a)
  const e = asReal(b)
  if (base.im.x === 0) return realPower(base.re, e, env)
  let k = integer(e, 1e6)
  let out: Z = { re: whole(1), im: ZERO }
  let square = base
  const inverted = k < 0
  for (k = Math.abs(k); k > 0; k >>= 1) {
    if (k & 1) out = zMul(out, square)
    if (k > 1) square = zMul(square, square)
  }
  if (inverted) out = zDiv({ re: whole(1), im: ZERO }, out)
  return num(out.re, out.im)
}

// ---------- angles ----------

/** Units in one full turn. */
const TURN: Record<AngleUnit, number> = { deg: 360, rad: 2 * Math.PI, gra: 400 }
const toRadians = (x: number, unit: AngleUnit): number => (x * 2 * Math.PI) / TURN[unit]

/** The angle in 24ths of a turn when it is exactly a multiple of 15°. */
function steps(a: Real, unit: AngleUnit): number | null {
  if (!a.ex) return null
  if (a.ex.length === 0) return 0
  let turns: { n: bigint; d: bigint }
  if (unit === 'rad') {
    const [t, more] = a.ex
    if (!t || more || t.p !== 1 || t.r !== 1) return null
    turns = { n: BigInt(t.n), d: BigInt(t.d) * 2n }
  } else {
    const q = X.asRational(a.ex)
    if (!q) return null
    turns = { n: q.n, d: q.d * BigInt(TURN[unit]) }
  }
  return (turns.n * 24n) % turns.d === 0n ? Number(((turns.n * 24n) / turns.d) % 24n) : null
}

/** k 24ths of a turn, in the given unit. */
function angleOf(k: number, unit: AngleUnit): Real {
  const ex = unit === 'rad' ? X.piTimes(k, 12) : X.rational(k * TURN[unit], 24)
  return real((k * TURN[unit]) / 24, ex)
}

function trig(fn: 'sin' | 'cos' | 'tan', a: Real, env: Env): Real {
  const unit = env.ctx.angle
  if (Math.abs(a.x / TURN[unit]) > 2.5e7) throw math()
  const k = steps(a, unit)
  if (k !== null) {
    const ex = fn === 'sin' ? X.sinTurns(k) : fn === 'cos' ? X.cosTurns(k) : X.tanTurns(k)
    if (!ex) throw math()
    const value = real(0, ex)
    return env.exact ? value : { x: value.x }
  }
  const r = toRadians(unit === 'rad' ? a.x : a.x % TURN[unit], unit)
  if (fn === 'tan' && Math.abs(Math.cos(r)) < 1e-14) throw math()
  const v = Math[fn](r)
  return real(Math.abs(v) < 1e-15 ? 0 : v)
}

function arcTrig(fn: 'asin' | 'acos' | 'atan', a: Real, env: Env): Real {
  if (fn !== 'atan' && Math.abs(a.x) > 1) throw math()
  const unit = env.ctx.angle
  const k = a.ex ? X.inverseTrig(fn, a.ex) : null
  if (k !== null) return angleOf(k, unit)
  return real((Math[fn](a.x) * TURN[unit]) / (2 * Math.PI))
}

/** atan2 in the current unit, exact on the usual angles. */
function argument(y: Real, x: Real, env: Env): Real {
  const unit = env.ctx.angle
  if (x.x === 0 && y.x === 0) return ZERO
  if (x.x === 0) return angleOf(y.x > 0 ? 6 : -6, unit)
  if (y.x === 0) return angleOf(x.x > 0 ? 0 : 12, unit)
  const ratio = over(y, x)
  const k = ratio.ex ? X.inverseTrig('atan', ratio.ex) : null
  if (k !== null) return angleOf(x.x > 0 ? k : k + (y.x > 0 ? 12 : -12), unit)
  return real((Math.atan2(y.x, x.x) * TURN[unit]) / (2 * Math.PI))
}

const polar = (r: Real, theta: Real, env: Env): [Real, Real] =>
  [times(r, trig('cos', theta, env)), times(r, trig('sin', theta, env))]

/** From degrees, radians or gradians into the current unit. */
function convert(a: Real, from: AngleUnit, env: Env): Real {
  const to = env.ctx.angle
  if (from === to) return a
  const half = (u: AngleUnit): Real => (u === 'rad' ? real(Math.PI, X.piTimes(1, 1)) : whole(TURN[u] / 2))
  return over(times(a, half(to)), half(from))
}

// ---------- evaluation ----------

function factorial(a: Real): Real {
  const n = integer(a, 70)
  if (n < 0) throw math()
  let x = 1
  let ex = X.rational(1)
  for (let k = 2; k <= n; k++) {
    x *= k
    ex = ex && X.mul(ex, X.rational(k)!)
  }
  return real(x, ex)
}

function choose(n: number, r: number, ordered: boolean): Real {
  if (n < 0 || r < 0 || r > n) throw math()
  const count = ordered ? r : Math.min(r, n - r)
  let out = 1
  for (let k = 1; k <= count; k++) {
    out = ordered ? out * (n - k + 1) : (out * (n - count + k)) / k
    if (out >= 1e100) throw math()
  }
  const x = ordered ? out : Math.round(out)
  return Number.isSafeInteger(x) ? whole(x) : real(x)
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a))

/** A logarithm, exact when it comes out whole. */
function logarithm(x: number, base: number): Real {
  if (x <= 0 || base <= 0 || base === 1) throw math()
  const v = base === 10 ? Math.log10(x) : base === Math.E ? Math.log(x) : Math.log(x) / Math.log(base)
  const r = Math.round(v)
  return Math.abs(v - r) < 1e-12 && Math.abs(base ** r - x) <= 1e-12 * x ? whole(r) : real(v)
}

function lookup(name: string, env: Env): Value {
  const { ctx } = env
  if (name === 'π') return num(real(Math.PI, env.exact ? X.piTimes(1, 1) : null))
  if (name === 'e') return num(real(Math.E))
  if (name === 'i') {
    if (!ctx.complex) throw syntax()
    return num(ZERO, whole(1))
  }
  if (name === 'Ran#') {
    const k = Math.floor((ctx.random ?? Math.random)() * 1000)
    return num(real(k / 1000, X.rational(k, 1000)))
  }
  if (name === 'Ans') return ctx.ans ?? num(ZERO)
  if (name.startsWith('Mat')) {
    const key = name.slice(3)
    const rows = key === 'Ans' && ctx.ans?.kind === 'matrix' ? ctx.ans.rows : ctx.matrices?.[key]
    if (!rows?.length) throw new CalcError('Dimension ERROR')
    return { kind: 'matrix', rows }
  }
  if (name.startsWith('Vct')) {
    const key = name.slice(3)
    const v = key === 'Ans' && ctx.ans?.kind === 'vector' ? ctx.ans.v : ctx.vectors?.[key]
    if (!v?.length) throw new CalcError('Dimension ERROR')
    return { kind: 'vector', v }
  }
  if (name === 'x' && env.x !== undefined) return num(env.exact ? realValueReal(env.x) : { x: env.x })
  const v = ctx.vars?.[name] ?? 0
  return typeof v === 'number' ? realValue(v) : v
}

const realValueReal = (x: number): Real => (realValue(x) as Num).re

const checked = (rows: number[][]): Value => {
  rows.forEach((row) => row.forEach((v) => real(v)))
  return { kind: 'matrix', rows }
}
const vector = (v: number[]): Value => {
  v.forEach((n) => real(n))
  return { kind: 'vector', v }
}

/** + − × ÷ and · when a matrix or a vector is involved. */
function arrays(op: string, a: Value, b: Value): Value {
  const dimension = new CalcError('Dimension ERROR')
  if (a.kind === 'matrix' && b.kind === 'matrix') {
    if (op === '+' || op === '-') return checked(N.matrixAdd(a.rows, b.rows, op === '+' ? 1 : -1))
    if (op === '*') return checked(N.matrixMultiply(a.rows, b.rows))
    throw dimension
  }
  if (a.kind === 'vector' && b.kind === 'vector') {
    if (op === '+' || op === '-') return vector(N.vectorAdd(a.v, b.v, op === '+' ? 1 : -1))
    if (op === '*') return vector(N.cross(a.v, b.v))
    if (op === '·') return num(real(N.dot(a.v, b.v)))
    throw dimension
  }
  const scale = (k: number): Value => {
    if (a.kind === 'matrix') return checked(N.matrixScale(a.rows, k))
    if (a.kind === 'vector') return vector(a.v.map((v) => v * k))
    if (b.kind === 'matrix') return checked(N.matrixScale(b.rows, k))
    return vector((b as Extract<Value, { kind: 'vector' }>).v.map((v) => v * k))
  }
  const aIsArray = a.kind === 'matrix' || a.kind === 'vector'
  if (op === '*') return scale(asReal(aIsArray ? b : a).x)
  if (op === '/' && aIsArray) return scale(over(whole(1), asReal(b)).x)
  throw dimension
}

function operate(op: string, a: Value, b: Value, env: Env): Value {
  if (op === '^') return power(a, b, env)
  if (a.kind === 'matrix' || a.kind === 'vector' || b.kind === 'matrix' || b.kind === 'vector') return arrays(op, a, b)
  if (env.ctx.base !== undefined) {
    return num({ x: N.baseOperation(op as N.BaseOp, numberOf(a), numberOf(b)) })
  }
  if (op === 'nPr' || op === 'nCr') return num(choose(integer(asReal(a)), integer(asReal(b)), op === 'nPr'))
  if (op === '∠') {
    if (!env.ctx.complex) throw syntax()
    return num(...polar(asReal(a), asReal(b), env))
  }
  const p = z(a)
  const q = z(b)
  const isReal = p.im.x === 0 && q.im.x === 0
  switch (op) {
    case '+': return num(plus(p.re, q.re), isReal ? undefined : plus(p.im, q.im))
    case '-': return num(minus(p.re, q.re), isReal ? undefined : minus(p.im, q.im))
    case '*':
    case '·': {
      if (isReal) return num(times(p.re, q.re))
      const out = zMul(p, q)
      return num(out.re, out.im)
    }
    case '/': {
      if (isReal) return num(over(p.re, q.re))
      const out = zDiv(p, q)
      return num(out.re, out.im)
    }
    default: throw syntax()
  }
}

/** f as a function of x alone, in floating point. */
const inX = (body: Ast, env: Env) => (x: number): number => asReal(run(body, { ...env, exact: false, x })).x

const heavy = (a: Ast): boolean =>
  a.t === 'call' ? ['sum', 'int', 'diff'].includes(a.f) || a.args.some(heavy) : children(a).some(heavy)

/** An integral in f, looking closely for narrow peaks unless it is being done over and over. */
function integral(body: Ast, lo: number, hi: number, env: Env): number {
  const scan = env.x === undefined && !heavy(body) ? 20000 : 128
  return N.integrate(inX(body, env), lo, hi, 1e-12, scan)
}

// ---------- differentiating ----------

function children(a: Ast): Ast[] {
  switch (a.t) {
    case 'bin': return [a.a, a.b]
    case 'neg': case 'post': return [a.a]
    case 'call': return a.args
    case 'dms': return a.parts
    default: return []
  }
}

/** Whether x appears, other than as the variable a Σ, ∫ or d/dx runs over. */
function usesX(a: Ast): boolean {
  if (a.t === 'name') return a.name === 'x'
  const inside = a.t === 'call' && ['sum', 'int', 'diff'].includes(a.f) ? a.args.slice(1) : children(a)
  return inside.some(usesX)
}

/** A step function, a second derivative and the like, which only numbers can deal with. */
class Unsupported extends Error {}

interface Dual {
  v: number
  d: number
}

const slopeSum = (a: number, b: number): number => plus({ x: a }, { x: b }).x

/** d(aᵇ), given v = aᵇ. */
function powerSlope(a: Dual, b: Dual, v: number): number {
  if (b.d !== 0) {
    if (a.v <= 0) throw math()
    return v * (b.d * Math.log(a.v) + (b.v * a.d) / a.v)
  }
  if (a.d === 0) return b.v < 1 && a.v === 0 ? fail() : 0
  if (a.v === 0) return b.v > 1 ? 0 : b.v === 1 ? a.d : fail()
  return (b.v * v * a.d) / a.v
}
const fail = (): never => {
  throw math()
}

/** The value and the derivative of the tree at env.x, by the rules of differentiation. */
function dual(ast: Ast, env: Env): Dual {
  const lit = (v: number): Ast => ({ t: 'lit', v })
  const value = (node: Ast): number => asReal(run(node, env)).x
  if (!usesX(ast)) return { v: value(ast), d: 0 }
  if (--env.budget.left < 0) throw new CalcError('Time Out')
  const unit = toRadians(1, env.ctx.angle)
  const apply = (f: string, ...args: number[]): number => value({ t: 'call', f, args: args.map(lit) })
  switch (ast.t) {
    case 'name': return { v: env.x!, d: 1 }
    case 'neg': {
      const a = dual(ast.a, env)
      return { v: -a.v, d: -a.d }
    }
    case 'bin': {
      const a = dual(ast.a, env)
      const b = dual(ast.b, env)
      const v = value({ t: 'bin', op: ast.op, a: lit(a.v), b: lit(b.v) })
      switch (ast.op) {
        case '+': return { v, d: slopeSum(a.d, b.d) }
        case '-': return { v, d: slopeSum(a.d, -b.d) }
        case '*': case '·': return { v, d: slopeSum(a.d * b.v, a.v * b.d) }
        case '/': return { v, d: slopeSum(a.d, -v * b.d) / b.v }
        case '^': return { v, d: powerSlope(a, b, v) }
        default: throw new Unsupported()
      }
    }
    case 'post': {
      const a = dual(ast.a, env)
      const v = value({ t: 'post', op: ast.op, a: lit(a.v) })
      switch (ast.op) {
        case '²': return { v, d: 2 * a.v * a.d }
        case '³': return { v, d: 3 * a.v * a.v * a.d }
        case '⁻¹': return { v, d: -a.d / (a.v * a.v) }
        case '%': return { v, d: a.d / 100 }
        case '!': throw new Unsupported()
        default: return { v, d: a.d * value({ t: 'post', op: ast.op, a: lit(1) }) }
      }
    }
    case 'call': return dualCall(ast.f, ast.args, env, apply, unit)
    default: throw new Unsupported()
  }
}

function dualCall(
  f: string, args: Ast[], env: Env,
  apply: (f: string, ...args: number[]) => number, unit: number
): Dual {
  if (f === 'int') {
    const lo = dual(args[1]!, env)
    const hi = dual(args[2]!, env)
    const at = inX(args[0]!, env)
    const d = (hi.d === 0 ? 0 : at(hi.v) * hi.d) - (lo.d === 0 ? 0 : at(lo.v) * lo.d)
    return { v: integral(args[0]!, lo.v, hi.v, env), d }
  }
  if (f === 'sum' || f === 'diff') throw new Unsupported()
  const all = args.map((a) => dual(a, env))
  const [a, b, c] = all as [Dual, Dual, Dual]
  const v = apply(f, ...all.map((x) => x.v))
  const u = a.v
  const du = a.d
  const out = (d: number): Dual => ({ v, d })
  const log = (x: Dual, base: Dual): number =>
    x.d / x.v / Math.log(base.v) - (Math.log(x.v) * (base.d / base.v)) / Math.log(base.v) ** 2
  switch (f) {
    case 'frac': return out(slopeSum(du, -v * b.d) / b.v)
    case 'mixed': {
      const part = slopeSum(b.d, -(b.v / c.v) * c.d) / c.v
      return out(a.v < 0 ? a.d - part : a.d + part)
    }
    case 'pow': return out(powerSlope(a, b, v))
    case 'sqrt': return out(u === 0 ? fail() : du / (2 * v))
    case 'cbrt': return out(u === 0 ? fail() : du / (3 * v * v))
    case 'root': {
      if (a.d === 0) return out(powerSlope(b, { v: 1 / a.v, d: 0 }, v))
      if (b.v <= 0) throw math()
      return out(v * (b.d / (b.v * a.v) - (Math.log(b.v) * a.d) / (a.v * a.v)))
    }
    case 'abs': case 'Abs':
      if (u === 0) return out(du === 0 ? 0 : fail())
      return out(u < 0 ? -du : du)
    case 'ln': return out(du / u)
    case 'log': return out(args.length === 2 ? log(b, a) : du / (u * Math.LN10))
    case 'logb': return out(log(b, a))
    case 'sin': return out(apply('cos', u) * unit * du)
    case 'cos': return out(-apply('sin', u) * unit * du)
    case 'tan': return out((1 + v * v) * unit * du)
    case 'asin': case 'acos': {
      if (Math.abs(u) >= 1) throw math()
      const d = du / (Math.sqrt((1 - u) * (1 + u)) * unit)
      return out(f === 'asin' ? d : -d)
    }
    case 'atan': return out(du / ((1 + u * u) * unit))
    case 'sinh': return out(Math.cosh(u) * du)
    case 'cosh': return out(Math.sinh(u) * du)
    case 'tanh': return out(du / Math.cosh(u) ** 2)
    case 'asinh': return out(du / Math.hypot(u, 1))
    case 'acosh': return out(u <= 1 ? fail() : du / Math.sqrt((u - 1) * (u + 1)))
    case 'atanh': return out(du / ((1 - u) * (1 + u)))
    default: throw new Unsupported()
  }
}

/** f′ at `at`, exactly by rule where possible, and otherwise by differences. */
function derivativeAt(body: Ast, at: number, env: Env): number {
  const inner: Env = { ...env, exact: false, x: at }
  try {
    const { d } = dual(body, inner)
    if (!Number.isFinite(d)) throw math()
    return d
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e
    return N.derivative(inX(body, env), at)
  }
}

function call(f: string, args: Ast[], env: Env): Value {
  if (f === 'int') {
    const lo = asReal(run(args[1]!, env)).x
    const hi = asReal(run(args[2]!, env)).x
    return num(real(integral(args[0]!, lo, hi, env)))
  }
  if (f === 'diff') return num(real(derivativeAt(args[0]!, asReal(run(args[1]!, env)).x, env)))
  if (f === 'sum') {
    const lo = integer(asReal(run(args[1]!, env)))
    const hi = integer(asReal(run(args[2]!, env)))
    if (lo > hi) throw math()
    if (hi - lo >= 100000) throw new CalcError('Time Out')
    const exact = env.exact && hi - lo < 200
    let total: Real = exact ? ZERO : { x: 0 }
    for (let x = lo; x <= hi; x++) {
      // Copying the variables for every term is slow, so in floating point x is passed directly.
      const inner: Env = exact
        ? { ...env, exact, x: undefined, ctx: { ...env.ctx, vars: { ...env.ctx.vars, x } } }
        : { ...env, exact, x }
      total = plus(total, asReal(run(args[0]!, inner)))
    }
    return num(total)
  }

  const values = args.map((a) => run(a, env))
  const [a, b] = values as [Value, Value]
  if (env.ctx.base !== undefined) {
    if (f === 'Not') return num({ x: ~numberOf(a) })
    if (f === 'Neg') return num({ x: N.baseOperation('-', 0, numberOf(a)) })
    throw syntax()
  }
  switch (f) {
    case 'frac': return operate('/', a, b, env)
    case 'mixed': {
      const [w, n, d] = values.map(asReal) as [Real, Real, Real]
      const part = over(n, d)
      return num(w.x < 0 ? minus(w, part) : plus(w, part))
    }
    case 'pow': return power(a, b, env)
    case 'sqrt': return zSqrt(z(a), env)
    case 'cbrt': {
      const x = asReal(a)
      return num(real(Math.cbrt(x.x), x.ex && X.cbrt(x.ex)))
    }
    case 'root': {
      const n = asReal(a)
      if (n.x === 0) throw math()
      return realPower(asReal(b), over(whole(1), n), env)
    }
    case 'logb': return num(logarithm(asReal(b).x, asReal(a).x))
    case 'log': return num(values.length === 2 ? logarithm(asReal(b).x, asReal(a).x) : logarithm(asReal(a).x, 10))
    case 'ln': return num(logarithm(asReal(a).x, Math.E))
    case 'recur': throw syntax()
    case 'abs':
    case 'Abs': {
      if (a.kind === 'matrix') return { kind: 'matrix', rows: a.rows.map((r) => r.map(Math.abs)) }
      if (a.kind === 'vector') return num(real(N.magnitude(a.v)))
      const c = z(a)
      if (c.im.x === 0) return num(c.re.x < 0 ? negate(c.re) : c.re)
      return num(squareRoot(plus(times(c.re, c.re), times(c.im, c.im))))
    }
    case 'sin': case 'cos': case 'tan': return num(trig(f, asReal(a), env))
    case 'asin': case 'acos': case 'atan': return num(arcTrig(f, asReal(a), env))
    case 'sinh': case 'cosh': case 'tanh': case 'asinh': case 'acosh': case 'atanh':
      return num(real(Math[f](asReal(a).x)))
    case 'Pol': {
      const x = asReal(a)
      const y = asReal(b)
      return { kind: 'pair', names: 'rθ', values: [squareRoot(plus(times(x, x), times(y, y))), argument(y, x, env)] }
    }
    case 'Rec': return { kind: 'pair', names: 'xy', values: polar(asReal(a), asReal(b), env) }
    case 'Arg': return num(argument(z(a).im, z(a).re, env))
    case 'Conjg': return num(z(a).re, negate(z(a).im))
    case 'Re': return num(z(a).re)
    case 'Im': return num(z(a).im)
    case 'RanInt#': {
      const lo = integer(asReal(a))
      const hi = integer(asReal(b))
      if (lo >= hi) throw new CalcError('Argument ERROR')
      return num(whole(lo + Math.floor((env.ctx.random ?? Math.random)() * (hi - lo + 1))))
    }
    case 'Rnd': {
      const x = asReal(a).x
      const v = env.ctx.round ? env.ctx.round(x) : Number(x.toPrecision(10))
      return num(real(v, shortDecimal(v)))
    }
    case 'Int': return num(whole(Math.trunc(asReal(a).x) + 0))
    case 'Intg': return num(whole(Math.floor(asReal(a).x)))
    case 'GCD': case 'LCM': {
      const p = integer(asReal(a))
      const q = integer(asReal(b))
      const g = gcd(p, q)
      return num(whole(f === 'GCD' ? g : g === 0 ? 0 : Math.abs((p / g) * q)))
    }
    case 'Det': case 'Trn': {
      if (a.kind !== 'matrix') throw new CalcError('Dimension ERROR')
      return f === 'Det' ? num(real(N.determinant(a.rows))) : checked(N.transpose(a.rows))
    }
    case 'Identity': {
      const n = integer(asReal(a), 5)
      if (n < 1) throw new CalcError('Argument ERROR')
      return checked(N.identity(n))
    }
    case 'Angle': case 'UnitV': {
      if (a.kind !== 'vector') throw new CalcError('Dimension ERROR')
      if (f === 'UnitV') return vector(N.unitVector(a.v))
      if (b.kind !== 'vector') throw new CalcError('Dimension ERROR')
      return num(real((N.vectorAngle(a.v, b.v) * TURN[env.ctx.angle]) / (2 * Math.PI)))
    }
    default: throw syntax()
  }
}

function postfixed(op: string, a: Value, env: Env): Value {
  if (a.kind === 'matrix') {
    if (op === '²' || op === '³' || op === '⁻¹') {
      return checked(op === '⁻¹' ? N.inverse(a.rows) : N.matrixPower(a.rows, op === '²' ? 2 : 3))
    }
    throw new CalcError('Dimension ERROR')
  }
  switch (op) {
    case '²': return operate('*', a, a, env)
    case '³': return operate('*', operate('*', a, a, env), a, env)
    case '⁻¹': return operate('/', num(whole(1)), a, env)
    case '!': return num(factorial(asReal(a)))
    case '%': return operate('/', a, num(whole(100)), env)
    default: return num(convert(asReal(a), op === '°' ? 'deg' : op === 'ʳ' ? 'rad' : 'gra', env))
  }
}

function run(ast: Ast, env: Env): Value {
  if (--env.budget.left < 0 || (meter && --meter.left < 0)) throw new CalcError('Time Out')
  switch (ast.t) {
    case 'lit': return num({ x: ast.v })
    case 'num': {
      const x = Number(ast.digits + ast.rep.repeat(ast.rep ? Math.ceil(17 / ast.rep.length) : 0)) * 10 ** ast.exp
      return num(real(x, env.exact ? X.fromDecimal(ast.digits, ast.exp, ast.rep) : null))
    }
    case 'int': return num(env.exact ? whole(ast.v) : { x: ast.v })
    case 'name': return lookup(ast.name, env)
    case 'neg': {
      const a = run(ast.a, env)
      if (env.ctx.base !== undefined) return num({ x: N.baseOperation('-', 0, numberOf(a)) })
      if (a.kind === 'matrix') return { kind: 'matrix', rows: N.matrixScale(a.rows, -1) }
      if (a.kind === 'vector') return { kind: 'vector', v: a.v.map((v) => -v + 0) }
      const c = z(a)
      return num(negate(c.re), negate(c.im))
    }
    case 'bin': return operate(ast.op, run(ast.a, env), run(ast.b, env), env)
    case 'post': return postfixed(ast.op, run(ast.a, env), env)
    case 'call': return call(ast.f, ast.args, env)
    case 'dms': {
      const [d, m, s] = ast.parts.map((p) => asReal(run(p, env))) as [Real, Real?, Real?]
      let out = d
      if (m) out = plus(out, over(m, whole(60)))
      if (s) out = plus(out, over(s, whole(3600)))
      return num(out)
    }
  }
}

const some = (row: Row, test: (n: Node) => boolean): boolean =>
  row.some((n) => test(n) || (n.t === 'tpl' && n.kind !== 'recur' && n.slots.some((s) => some(s, test))))

export function evaluate(row: Row, ctx: EvalContext): Value {
  const ast = parse(row, ctx.base)
  const value = run(ast, { ctx, exact: ctx.base === undefined, budget: { left: 2_000_000 } })
  if (value.kind !== 'num') return value
  const tidy = (r: Real): Real => (r.ex ? r : { x: Number(r.x.toPrecision(15)) })
  if (ctx.base !== undefined) return { kind: 'num', re: { x: value.re.x } }
  const out: Num = num(tidy(value.re), value.im && tidy(value.im))
  const has = (v: string): boolean => some(row, (n) => n.t === 'sym' && n.v === v)
  if (has('.') || (has('Ans') && ctx.ans?.kind === 'num' && ctx.ans.dec)) out.dec = true
  if (has('dms') && !out.im) out.dms = true
  return out
}

export function compileRow(row: Row, ctx: EvalContext): (x: number) => number {
  const ast = parse(row, ctx.base)
  return (x) => {
    try {
      const v = run(ast, { ctx, exact: false, x, budget: { left: 500_000 } })
      return v.kind === 'num' && !v.im ? v.re.x : NaN
    } catch (e) {
      // Running out of time is not "no value here": a search must not carry on as if it were.
      if (e instanceof CalcError && e.kind !== 'Time Out') return NaN
      throw e
    }
  }
}

export function compileSlope(row: Row, ctx: EvalContext): (x: number) => number {
  const ast = parse(row, ctx.base)
  return (x) => derivativeAt(ast, x, { ctx, exact: false, budget: { left: 500_000 } })
}
