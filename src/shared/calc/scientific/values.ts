// Evaluating rows and writing values out, under the calculator's current settings.

import { fromString, type Row } from '../editor'
import { evaluate, realValue, type EvalContext, type Real, type Value } from '../evaluate'
import { CalcError } from '../exact'
import { format, formatNumber, type FormatSettings } from '../format'
import type { State } from './state'

export const formatSettings = (s: State): FormatSettings => ({
  ...s.settings,
  // Polar form belongs to complex mode; elsewhere -1 is just -1.
  complexForm: s.mode === 'complex' ? s.settings.complexForm : 'rect',
  base: s.mode === 'base' ? s.base : undefined
})

export function context(s: State): EvalContext {
  const n = s.settings.notation
  return {
    angle: s.settings.angle,
    vars: s.vars,
    ans: s.ans ?? undefined,
    complex: s.mode === 'complex',
    base: s.mode === 'base' ? s.base : undefined,
    matrices: s.matrices,
    vectors: s.vectors,
    round: (x) => Number(n.mode === 'fix' ? x.toFixed(n.n) : x.toPrecision(n.mode === 'sci' ? n.n || 10 : 10))
  }
}

export function calculate(s: State, row: Row): Value {
  const value = evaluate(row, context(s))
  // A recurring decimal is an exact number, so it reads as a fraction.
  if (value.kind === 'num' && row.some((n) => n.t === 'tpl' && n.kind === 'recur')) delete value.dec
  return value
}

/** A single real number, for a box in a form. */
export function realOf(s: State, row: Row): Value {
  const value = calculate(s, row)
  if (value.kind === 'pair') return { kind: 'num', re: value.values[0] }
  if (value.kind !== 'num' || value.im) throw new CalcError('Math ERROR')
  return value
}

export const num = (x: number): Value => {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e100) throw new CalcError('Math ERROR')
  return realValue(x)
}
/** A result that should read as a decimal, such as a statistic. */
export const decimal = (x: number): Value => ({ ...(num(x) as Extract<Value, { kind: 'num' }>), dec: true })
export const exactNum = (re: Real): Value => ({ kind: 'num', re })

export function xOf(v: Value | 'error' | null): number | null {
  return v && v !== 'error' && v.kind === 'num' ? v.re.x : null
}

export const valueTex = (s: State, v: Value): string => format(v, formatSettings(s))

const RAISED: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }

/** A number as plain text, for a table. */
export function cellText(s: State, cell: Value | 'error' | null): string {
  if (cell === null) return ''
  if (cell === 'error') return 'ERROR'
  if (cell.kind !== 'num') return ''
  return formatNumber(cell.re.x, formatSettings(s))
    .replace('{\\times}10^', '×10')
    .replace(/\{(-?\d+)\}$/, (_, e: string) => [...e].map((c) => RAISED[c]).join(''))
}

/** The keystrokes of a number, as a row to put into the working. */
export function numberRow(x: number): Row {
  const [mantissa, exp] = String(Number(x.toPrecision(15))).split('e') as [string, string?]
  const digits = (t: string): string => t.replace('-', 'neg ')
  return fromString(digits(mantissa) + (exp ? `×10^${digits(exp.replace('+', ''))}` : ''))
}
