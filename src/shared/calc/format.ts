// Turns a value into the TeX shown on the display.
//
// Exports
//   type FormatSettings, DEFAULT_FORMAT
//   forms(value, settings): {id, tex}[]   what S⇔D cycles through, the one to show first at [0];
//                                         ids: exact improper mixed decimal recurring dms
//   format(value, settings): string       forms(...)[0].tex
//   formatNumber(x, settings): string     Norm1/Norm2, Fix n, Sci n
//   engExponent(x), formatEng(x, exponent?): engineering notation; ∓3 on the exponent shifts it
//   formatDms(x), factorise(x): string | null

import { add, asRational, div, inverseTrig, mul, piTimes, rational, sqrt, toNumber, type Exact } from './exact'
import type { AngleUnit, Real, Value } from './evaluate'
import { formatBase, type Base } from './numeric'

export interface FormatSettings {
  notation: { mode: 'norm1' | 'norm2' } | { mode: 'fix' | 'sci'; n: number }
  fraction: 'd/c' | 'ab/c'
  mathOutput: 'math' | 'decimal'
  complexForm: 'rect' | 'polar'
  angle: AngleUnit
  base?: Base
}

export const DEFAULT_FORMAT: FormatSettings = {
  notation: { mode: 'norm1' }, fraction: 'd/c', mathOutput: 'math', complexForm: 'rect', angle: 'deg'
}

export interface Form {
  id: 'exact' | 'improper' | 'mixed' | 'decimal' | 'recurring' | 'dms'
  tex: string
}

// ---------- decimals ----------

/** |x| to 15 significant figures: digits "d₁d₂…" and the power of ten of d₁. */
function parts(x: number): { digits: string; exp: number } {
  const [mantissa, exp] = Math.abs(x).toExponential(14).split('e')
  return { digits: mantissa!.replace('.', ''), exp: Number(exp) }
}

/** Round half up to `keep` significant digits. */
function round(x: number, keep: number): { digits: string; exp: number } {
  let { digits, exp } = parts(x)
  if (keep < 0) return { digits: '0', exp }
  const up = (digits[keep] ?? '0') >= '5'
  let n = BigInt(digits.slice(0, keep) || '0') + (up ? 1n : 0n)
  let out = String(n)
  if (out.length > Math.max(keep, up ? 1 : 0)) {
    exp++
    if (keep > 0) out = out.slice(0, keep)
  }
  return { digits: out, exp }
}

/** Digits and exponent written out in place: 123456, -1 → 0.123456. */
function place(digits: string, exp: number): string {
  if (exp < 0) return `0.${'0'.repeat(-exp - 1)}${digits}`
  if (digits.length <= exp + 1) return digits + '0'.repeat(exp + 1 - digits.length)
  return `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`
}

const trim = (s: string): string => (s.includes('.') ? s.replace(/\.?0+$/, '') : s)
const tenTo = (mantissa: string, exp: number): string => `${mantissa}{\\times}10^{${exp}}`
const sign = (x: number): string => (x < 0 ? '-' : '')

function scientific(x: number, figures: number, keepZeros: boolean): string {
  const { digits, exp } = round(x, figures)
  const mantissa = place(digits.padEnd(figures, '0'), 0)
  return sign(x) + tenTo(keepZeros ? mantissa : trim(mantissa), exp)
}

export function formatNumber(x: number, settings: FormatSettings): string {
  const n = settings.notation
  if (n.mode === 'sci') return scientific(x, n.n || 10, true)
  if (n.mode === 'fix') {
    if (Math.abs(x) >= 1e10) return scientific(x, 10, false)
    const { digits, exp } = round(x, x === 0 ? -1 : parts(x).exp + 1 + n.n)
    const scaled = x === 0 || /^0*$/.test(digits) ? 0n : BigInt(digits) * 10n ** BigInt(Math.max(0, exp + n.n + 1 - digits.length))
    const s = String(scaled).padStart(n.n + 1, '0')
    const out = n.n ? `${s.slice(0, -n.n)}.${s.slice(-n.n)}` : s
    return (scaled ? sign(x) : '') + out
  }
  if (x === 0) return '0'
  const { digits, exp } = round(x, 10)
  if (exp >= 10 || exp < (n.mode === 'norm1' ? -2 : -9)) return scientific(x, 10, false)
  return sign(x) + trim(place(digits, exp))
}

export const engExponent = (x: number): number => (x === 0 ? 0 : Math.floor(round(x, 10).exp / 3) * 3)

export function formatEng(x: number, exponent = engExponent(x)): string {
  if (x === 0) return tenTo('0', exponent)
  const { digits, exp } = round(x, 10)
  return sign(x) + tenTo(trim(place(digits, exp - exponent)), exponent)
}

export function formatDms(x: number): string {
  if (Math.abs(x) >= 1e7) return formatNumber(x, DEFAULT_FORMAT)
  const hundredths = Math.round(Math.abs(x) * 360000)
  const d = Math.floor(hundredths / 360000)
  const m = Math.floor((hundredths % 360000) / 6000)
  const s = (hundredths % 6000) / 100
  return `${hundredths ? sign(x) : ''}${d}^{\\circ}${m}'${s}''`
}

export function factorise(x: number): string | null {
  if (!Number.isInteger(x) || x < 2 || x >= 1e10) return null
  const out: string[] = []
  let n = x
  for (let f = 2; f * f <= n; f += f === 2 ? 1 : 2) {
    let k = 0
    while (n % f === 0) {
      n /= f
      k++
    }
    if (k) out.push(k === 1 ? `${f}` : `${f}^{${k}}`)
  }
  if (n > 1) out.push(`${n}`)
  return out.join('{\\times}')
}

// ---------- fractions and surds ----------

const abs = (a: bigint): bigint => (a < 0n ? -a : a)
const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : abs(a))

/** null when the fraction is too long for the screen. */
function fraction(n: bigint, d: bigint): string | null {
  if (String(abs(n)).length + String(d).length > 10) return null
  return `${n < 0n ? '-' : ''}\\frac{${abs(n)}}{${d}}`
}

function mixedNumber(n: bigint, d: bigint): string {
  const size = abs(n)
  return `${n < 0n ? '-' : ''}${size / d}\\frac{${size % d}}{${d}}`
}

/** 1/7 → 0.\dot{1}4285\dot{7}; null if it terminates or the cycle is long. */
function recurring(n: bigint, d: bigint): string | null {
  const size = abs(n)
  const whole = String(size / d)
  const seen = new Map<bigint, number>()
  let digits = ''
  let r = size % d
  while (r !== 0n && !seen.has(r)) {
    if (digits.length + whole.length > 16) return null
    seen.set(r, digits.length)
    r *= 10n
    digits += String(r / d)
    r %= d
  }
  if (r === 0n || digits.length + whole.length > 16) return null
  const start = seen.get(r)!
  const cycle = digits.slice(start)
  const dotted = cycle.length === 1
    ? `\\dot{${cycle}}`
    : `\\dot{${cycle[0]}}${cycle.slice(1, -1)}\\dot{${cycle.at(-1)}}`
  return `${n < 0n ? '-' : ''}${whole}.${digits.slice(0, start)}${dotted}`
}

/** A surd or multiple of π, or null when it is not one a calculator would show. */
function surd(e: Exact): string | null {
  const [first] = e
  if (!first || e.length > 2) return null
  if (e.some((t) => t.p !== 0)) {
    if (e.length !== 1 || first.p !== 1 || first.r !== 1) return null
    if (first.d === '1') {
      return String(abs(BigInt(first.n))).length > 10 ? null : `${first.n === '1' ? '' : first.n === '-1' ? '-' : first.n}\\pi`
    }
    const f = fraction(BigInt(first.n), BigInt(first.d))
    return f && `${f}\\pi`
  }
  const below = e.reduce((l, t) => (l / gcd(l, BigInt(t.d))) * BigInt(t.d), 1n)
  if (below >= 1000n) return null
  const terms = e.map((t) => ({ n: BigInt(t.n) * (below / BigInt(t.d)), r: t.r }))
  // Two surds read √6 − √2, positive first; a whole number stays in front: −1 + √2.
  if (terms.length === 2 && terms[0]!.r !== 1 && terms[0]!.n < 0n) terms.reverse()
  if (terms.some((t) => abs(t.n) >= 1000n || t.r >= 1000)) return null
  const allNegative = terms.every((t) => t.n < 0n)
  const top = terms
    .map((t, i) => {
      const n = allNegative ? -t.n : t.n
      const size = abs(n)
      const body = t.r === 1 ? String(size) : `${size === 1n ? '' : size}\\sqrt{${t.r}}`
      return `${n < 0n ? '-' : i ? '+' : ''}${body}`
    })
    .join('')
  const lead = allNegative ? '-' : ''
  if (below !== 1n) return `${lead}\\frac{${top}}{${below}}`
  return allNegative && terms.length > 1 ? `-(${top})` : lead + top
}

// ---------- values ----------

function realForms(r: Real, settings: FormatSettings, preferDecimal: boolean): Form[] {
  const decimal: Form = { id: 'decimal', tex: formatNumber(r.x, settings) }
  const q = r.ex && asRational(r.ex)
  const exact: Form[] = []
  const later: Form[] = []
  if (q) {
    const improper = q.d === 1n ? null : fraction(q.n, q.d)
    if (improper) {
      exact.push({ id: 'improper', tex: improper })
      if (abs(q.n) > q.d) {
        const m: Form = { id: 'mixed', tex: mixedNumber(q.n, q.d) }
        if (settings.fraction === 'ab/c') exact.unshift(m)
        else later.push(m)
      }
      const rec = recurring(q.n, q.d)
      if (rec) later.unshift({ id: 'recurring', tex: rec })
    }
  } else if (r.ex) {
    const tex = surd(r.ex)
    if (tex) exact.push({ id: 'exact', tex })
  }
  if (!exact.length) return [decimal]
  return preferDecimal || settings.mathOutput === 'decimal'
    ? [decimal, ...exact, ...later]
    : [exact[0]!, ...exact.slice(1).filter((f) => f.id !== 'mixed'), decimal, ...later, ...exact.slice(1).filter((f) => f.id === 'mixed')]
}

/** "a + bi", or r∠θ; `pick` chooses the exact or the decimal form of each part. */
function complexTex(a: Real, b: Real, settings: FormatSettings, pick: (r: Real) => string): string {
  if (settings.complexForm === 'polar') {
    const size = Math.hypot(a.x, b.x)
    const turn = settings.angle === 'deg' ? 180 : settings.angle === 'gra' ? 200 : Math.PI
    const theta = (Math.atan2(b.x, a.x) / Math.PI) * turn
    const { r, t } = exactPolar(a, b, settings.angle)
    return `${pick(r ?? { x: size })}\\angle ${pick(t ?? { x: theta })}`
  }
  let im = pick(b)
  if (im === '1') im = ''
  else if (im === '-1') im = '-'
  else if (/.[+-]/.test(im) && !im.includes('\\frac') && !im.includes('10^')) im = `(${im})`
  if (a.x === 0) return `${im}i`
  return `${pick(a)}${im.startsWith('-') ? '' : '+'}${im}i`
}

function exactPolar(a: Real, b: Real, angle: AngleUnit): { r?: Real; t?: Real } {
  const out: { r?: Real; t?: Real } = {}
  if (!a.ex || !b.ex) return out
  const aa = mul(a.ex, a.ex)
  const bb = mul(b.ex, b.ex)
  const sum = aa && bb && add(aa, bb)
  const r = sum && sqrt(sum)
  if (r) out.r = { x: toNumber(r), ex: r }
  const ratio = a.x !== 0 ? div(b.ex, a.ex) : null
  let k = a.x === 0 ? (b.x > 0 ? 6 : -6) : b.x === 0 ? (a.x > 0 ? 0 : 12) : ratio && inverseTrig('atan', ratio)
  if (k === null) return out
  if (a.x < 0 && b.x !== 0) k += b.x > 0 ? 12 : -12
  const ex = angle === 'rad' ? piTimes(k, 12) : rational(k * (angle === 'deg' ? 15 : 50), angle === 'deg' ? 1 : 3)
  if (ex) out.t = { x: toNumber(ex), ex }
  return out
}

const table = (rows: string[][]): string => `\\begin{bmatrix}${rows.map((r) => r.join('&')).join('\\\\')}\\end{bmatrix}`

/** The fraction a matrix or vector entry is, if it is a short one. */
function entryFraction(x: number): string | null {
  for (let d = 1; d <= 1000; d++) {
    const n = Math.round(x * d)
    if (Math.abs(n / d - x) < 1e-12 * Math.max(1, Math.abs(x))) return d === 1 ? null : fraction(BigInt(n), BigInt(d))
  }
  return null
}

export function forms(value: Value, settings: FormatSettings): Form[] {
  if (value.kind === 'matrix' || value.kind === 'vector') {
    const rows = value.kind === 'matrix' ? value.rows : value.v.map((v) => [v])
    const decimal: Form = { id: 'decimal', tex: table(rows.map((r) => r.map((v) => formatNumber(v, settings)))) }
    if (!rows.some((r) => r.some((v) => entryFraction(v)))) return [decimal]
    const exact = table(rows.map((r) => r.map((v) => entryFraction(v) ?? formatNumber(v, settings))))
    return [decimal, { id: 'improper', tex: exact }]
  }
  if (value.kind === 'pair') {
    const names = value.names === 'rθ' ? ['r', '\\theta'] : ['x', 'y']
    const tex = value.values.map((v, i) => `${names[i]}=${formatNumber(v.x, settings)}`).join(',\\;')
    return [{ id: 'decimal', tex }]
  }
  if (settings.base) return [{ id: 'decimal', tex: `\\text{${formatBase(value.re.x, settings.base)}}` }]
  // In polar form a negative number has an angle of half a turn.
  const im = value.im ?? (settings.complexForm === 'polar' && value.re.x < 0 && !value.dms ? { x: 0, ex: [] } : undefined)
  if (im) {
    const decimal = (r: Real): string => formatNumber(r.x, settings)
    const exact = (r: Real): string => realForms(r, settings, false)[0]!.tex
    const both: Form[] = [
      { id: 'exact', tex: complexTex(value.re, im, settings, exact) },
      { id: 'decimal', tex: complexTex(value.re, im, settings, decimal) }
    ]
    if (both[0]!.tex === both[1]!.tex) return [both[1]!]
    return value.dec || settings.mathOutput === 'decimal' ? [both[1]!, both[0]!] : both
  }
  if (value.dms) return [{ id: 'dms', tex: formatDms(value.re.x) }, ...realForms(value.re, settings, true)]
  return realForms(value.re, settings, value.dec ?? false)
}

export const format = (value: Value, settings: FormatSettings): string => forms(value, settings)[0]!.tex
