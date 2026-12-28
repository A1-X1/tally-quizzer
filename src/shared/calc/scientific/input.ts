// What a key types into the working, wherever the working is.

import { del, insert, insertTemplate, move, type Edit, type TemplateKind } from '../editor'
import type { State } from './state'

export type Typed = (edit: Edit) => Edit

/** The letters under STO, on the keys they are printed on. */
export const LETTERS: Record<string, string> = { neg: 'A', dms: 'B', inverse: 'C', sin: 'D', cos: 'E', tan: 'F', close: 'x', sd: 'y', mplus: 'M' }

const tokens = (...list: string[]): Typed => (e) => list.reduce(insert, e)
const template = (kind: TemplateKind): Typed => (e) => insertTemplate(e, kind)

/** A power of ten or of e: the base is typed for you and the cursor goes to the exponent. */
const raised = (base: string[]): Typed => (e) => {
  const typed = base.reduce(insert, e)
  const before = e.pos > 0 ? rowOf(e)[e.pos - 1] : undefined
  const glued = base[0] === '1' && before?.t === 'sym' && /^[0-9.]$/.test(before.v)
  return insertTemplate(glued ? base.reduce(insert, insert(e, '×')) : typed, 'pow')
}

const rowOf = (e: Edit): Edit['root'] =>
  e.path.reduce((row, step) => (row[step.node] as Extract<Edit['root'][number], { t: 'tpl' }>).slots[step.slot]!, e.root)

const recurring: Typed = (e) => insertTemplate(e, 'recur')

function lookup(s: State, key: string, shift: boolean, alpha: boolean): Typed | null {
  if (s.mode === 'base') {
    if (key in LETTERS && /^[A-F]$/.test(LETTERS[key]!)) return tokens(LETTERS[key]!)
    if (key === 'neg') return tokens('neg')
  }
  if (alpha) {
    if (key in LETTERS) return tokens(LETTERS[key]!)
    const table: Record<string, Typed> = {
      calc: tokens('='), eng: tokens('i'), exp: tokens('e'), point: tokens('RanInt#('),
      times: tokens('GCD('), divide: tokens('LCM('), plus: tokens('Int('), minus: tokens('Intg(')
    }
    return table[key] ?? null
  }
  if (shift) {
    const table: Record<string, Typed> = {
      frac: template('mixed'), sqrt: template('cbrt'), square: tokens('³'), power: template('root'),
      log: raised(['1', '0']), ln: raised(['e']), neg: tokens('log('), inverse: tokens('!'),
      sin: tokens('asin('), cos: tokens('acos('), tan: tokens('atan('), integral: template('diff'), var: template('sum'),
      open: template('abs'), close: tokens(','), times: tokens('nPr'), divide: tokens('nCr'),
      plus: tokens('Pol('), minus: tokens('Rec('), '0': tokens('Rnd('), point: tokens('Ran#'), exp: tokens('π'), ans: tokens('%')
    }
    return table[key] ?? null
  }
  if (/^[0-9]$/.test(key)) return tokens(key)
  const table: Record<string, Typed> = {
    cube: tokens('³'), point: tokens('.'), plus: tokens('+'), minus: tokens('-'), times: tokens('×'), divide: tokens('÷'),
    exp: tokens('×10^'), ans: tokens('Ans'), neg: tokens('neg'), open: tokens('('), close: tokens(')'), dms: tokens('dms'),
    frac: template('frac'), sqrt: template('sqrt'), square: tokens('²'), power: template('pow'),
    logb: template('logb'), ln: tokens('ln('), inverse: tokens('⁻¹'), sin: tokens('sin('), cos: tokens('cos('), tan: tokens('tan('),
    integral: template('int'), var: tokens('x')
  }
  return table[key] ?? null
}

/** Replace what follows the cursor, when it is a plain symbol. */
function overwriting(typed: Typed): Typed {
  return (e) => {
    const next = move(e, 'right')
    const plain = next.path.length === e.path.length && next.pos === e.pos + 1 && rowOf(e)[e.pos]?.t === 'sym'
    return typed(plain ? del(next) : e)
  }
}

export function typedBy(s: State, model: 'gcse' | 'alevel', key: string, shift: boolean, alpha: boolean): Typed | null {
  // The GCSE log key is base ten; the A Level one takes any base.
  const typed = key === 'log' && !shift && !alpha
    ? model === 'gcse' ? tokens('log(') : template('logb')
    : key === 'square' && shift && model === 'gcse' ? recurring
    : lookup(s, key, shift, alpha)
  return typed && s.overwrite ? overwriting(typed) : typed
}

/** Keys that carry on from the last answer when pressed straight after it. */
export function continues(key: string, shift: boolean, alpha: boolean): boolean {
  if (alpha) return key === 'times' || key === 'divide'
  if (shift) return ['square', 'power', 'inverse', 'times', 'divide', 'ans'].includes(key)
  return ['plus', 'minus', 'times', 'divide', 'exp', 'frac', 'cube', 'square', 'power', 'inverse'].includes(key)
}
