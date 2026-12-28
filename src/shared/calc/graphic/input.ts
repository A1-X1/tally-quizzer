// What a key types, and the shared business of editing an expression or a number.

import * as E from '../editor'
import type { Edit, Node, Row, TemplateKind } from '../editor'
import { CalcError, evaluate, numberOf, outOfTime, type EvalContext, type Real } from '../evaluate'
import { formatNumber, DEFAULT_FORMAT } from '../format'
import type { State } from './state'

export interface Press {
  id: string
  shift: boolean
  alpha: boolean
}

export type Op =
  | { t: 'token'; v: string }
  | { t: 'tpl'; kind: TemplateKind }
  /** 10^x and e^x. */
  | { t: 'base'; digits: string[] }

const token = (v: string): Op => ({ t: 'token', v })
const tpl = (kind: TemplateKind): Op => ({ t: 'tpl', kind })

const PLAIN: Record<string, Op> = {
  ...Object.fromEntries([...'0123456789'].map((d) => [d, token(d)])),
  plus: token('+'), minus: token('-'), times: token('×'), divide: token('÷'), dot: token('.'),
  neg: token('neg'), lp: token('('), rp: token(')'), comma: token(','), exp: token('×10^'),
  xtt: token('x'), sq: token('²'), pow: tpl('pow'), log: token('log('), ln: token('ln('),
  sin: token('sin('), cos: token('cos('), tan: token('tan('), frac: tpl('frac')
}

const SHIFTED: Record<string, Op> = {
  sq: tpl('sqrt'), pow: tpl('root'), log: { t: 'base', digits: ['1', '0'] }, ln: { t: 'base', digits: ['e'] },
  sin: token('asin('), cos: token('acos('), tan: token('atan('), frac: tpl('mixed'), lp: tpl('cbrt'),
  rp: token('⁻¹'), xtt: token('∠'), exp: token('π'), neg: token('Ans'), dot: token('='), '0': token('i')
}

export const ALPHA: Record<string, string> = {
  xtt: 'A', log: 'B', ln: 'C', sin: 'D', cos: 'E', tan: 'F', '7': 'M', plus: 'x', minus: 'y'
}

export function opFor(k: Press): Op | null {
  if (k.alpha && ALPHA[k.id]) return token(ALPHA[k.id]!)
  return (k.shift ? SHIFTED[k.id] : PLAIN[k.id]) ?? null
}

/** The row the cursor is in. */
function currentRow(e: Edit): Row {
  return e.path.reduce<Row>((row, step) => (row[step.node] as Extract<Node, { t: 'tpl' }>).slots[step.slot]!, e.root)
}

export function apply(e: Edit, op: Op): Edit {
  if (op.t === 'token') return E.insert(e, op.v)
  if (op.t === 'tpl') return E.insertTemplate(e, op.kind)
  // The base of 10^x must not run into a number just typed.
  const before = currentRow(e)[e.pos - 1]
  let out = e
  if (before?.t === 'sym' && /^[0-9.]$/.test(before.v)) out = E.insert(out, '×')
  for (const d of op.digits) out = E.insert(out, d)
  return E.insertTemplate(out, 'pow')
}

/** Arrows and DEL inside an edit; null when the key is neither. */
export function cursorKey(e: Edit, k: Press): Edit | null {
  if (k.shift) return null
  if (k.id === 'left' || k.id === 'right' || k.id === 'up' || k.id === 'down') return E.move(e, k.id)
  return k.id === 'del' ? E.del(e) : null
}

/**
 * Typing into a box that holds a number. Returns the new entry, or undefined when the key isn't
 * part of typing. Arrows only belong to an entry once something is in it.
 */
export function typeInto(entry: Edit | null, k: Press): Edit | null | undefined {
  const op = opFor(k)
  if (op) return apply(entry ?? E.emptyEdit(), op)
  if (!entry) return undefined
  if (k.id === 'del') {
    const next = E.del(entry)
    return E.isEmpty(next) ? null : next
  }
  if (!k.shift && (k.id === 'left' || k.id === 'right')) return E.move(entry, k.id)
  if (k.id === 'ac' || k.id === 'exit') return null
  return undefined
}

export const has = (row: Row, test: (n: Node) => boolean): boolean =>
  row.some((n) => test(n) || (n.t === 'tpl' && n.slots.some((s) => has(s, test))))

export const hasSym = (row: Row, ...names: string[]): boolean => has(row, (n) => n.t === 'sym' && names.includes(n.v))

/** A seeded generator that lives in the state, so that Ran# keeps presses pure. */
export function context(s: State, row: Row = []): EvalContext {
  let seed = s.seed
  return {
    angle: s.setup.angle,
    vars: s.vars,
    ans: s.ans,
    matrices: s.matrices,
    complex: s.setup.complex || hasSym(row, 'i', '∠'),
    random: () => {
      seed = (seed * 48271) % 2147483647
      return (seed - 1) / 2147483646
    }
  }
}

/** The real number an entry stands for, with its exact form. */
export function realOf(s: State, e: Edit): Real {
  const v = evaluate(e.root, context(s, e.root))
  if (v.kind !== 'num' || v.im) throw new CalcError('Math ERROR')
  return v.re
}
export const valueOf = (s: State, e: Edit): number => numberOf({ kind: 'num', re: realOf(s, e) }) + 0

/** For drawing and listing: no value rather than an error, including when time has run out. */
export const orNaN = (f: (x: number) => number): ((x: number) => number) => (x) => {
  if (outOfTime()) return NaN
  try {
    return f(x)
  } catch (e) {
    if (e instanceof CalcError) return NaN
    throw e
  }
}

/** A number as plain text, for cells and the coordinate line. */
export function plain(x: number): string {
  if (!Number.isFinite(x)) return 'ERROR'
  return formatNumber(x, DEFAULT_FORMAT)
    .replace(/\{\\times\}10\^\{(-?\d+)\}/, 'E$1')
    .replace(/-/g, '−')
}

/** Rounding noise taken off a computed coordinate. */
export function tidy(x: number, scale = 1): number {
  if (Math.abs(x) < 1e-11 * Math.max(1e-6, Math.abs(scale))) return 0
  return Number(x.toPrecision(11)) + 0
}

export const clampTo = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v))

export const texOf = (e: Edit, cursor: boolean): string => E.toTex(e, { cursor })

const SYMBOL_TEXT: Record<string, string> = { neg: '−', '-': '−', '×10^': 'E', dms: '°', 'asin(': 'sin⁻¹(', 'acos(': 'cos⁻¹(', 'atan(': 'tan⁻¹(' }

/** An expression on one line, for cells and prompts. */
export function rowText(row: Row): string {
  return row
    .map((n) => {
      if (n.t === 'sym') return SYMBOL_TEXT[n.v] ?? n.v
      const [a = '', b = '', c = ''] = n.slots.map(rowText)
      switch (n.kind) {
        case 'frac': return `${a}⌟${b}`
        case 'mixed': return `${a}⌟${b}⌟${c}`
        case 'sqrt': return `√(${a})`
        case 'cbrt': return `∛(${a})`
        case 'root': return `${a}ˣ√(${b})`
        case 'pow': return `${a}^${b}`
        case 'logb': return `log(${a},${b})`
        case 'abs': return `Abs(${a})`
        case 'int': return `∫(${a},${b},${c})`
        case 'diff': return `d/dx(${a},${b})`
        case 'sum': return `Σ(${a},${b},${c})`
        case 'recur': return a
      }
    })
    .join('')
}
