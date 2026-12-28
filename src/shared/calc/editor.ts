// The expression being typed: a tree of rows with a cursor, JSON-serialisable and pure.
//
// Exports
//   types  Node ({t:'sym',v} | {t:'tpl',kind,slots}), Row = Node[], Edit {root,path,pos}, TemplateKind
//   TOKENS                         every symbol `insert` understands (digits, operators, functions, ...)
//   emptyEdit(): Edit
//   editOf(row): Edit              an edit holding `row`, cursor at its end
//   insert(edit, token): Edit
//   insertTemplate(edit, kind): Edit   'frac' and 'pow' take the operand before the cursor
//   move(edit, 'left'|'right'|'up'|'down'): Edit
//   del(edit): Edit
//   toTex(edit, {cursor}): string  KaTeX; the cursor needs trust for \htmlClass
//   isEmpty(edit): boolean
//   fromString(text): Row          shorthand for tests and presets: "2+frac{1}{3}", "x^2", "pow{x}{2}"
//
// Template slots: frac [num,den]  mixed [whole,num,den]  sqrt [x]  cbrt [x]  root [n,x]  pow [base,exp]
//   logb [base,x]  abs [x]  int [f,from,to]  diff [f,at]  sum [f,from,to]  recur [digits]

import { CURSOR_CLASS } from './types'

export type TemplateKind =
  | 'frac' | 'mixed' | 'sqrt' | 'cbrt' | 'root' | 'pow' | 'logb' | 'abs' | 'int' | 'diff' | 'sum' | 'recur'

export type Node = { t: 'sym'; v: string } | { t: 'tpl'; kind: TemplateKind; slots: Row[] }
export type Row = Node[]

export interface Edit {
  root: Row
  /** The templates the cursor is inside, outermost first. */
  path: { node: number; slot: number }[]
  pos: number
}

const SLOTS: Record<TemplateKind, number> = {
  frac: 2, mixed: 3, sqrt: 1, cbrt: 1, root: 2, pow: 2, logb: 2, abs: 1, int: 3, diff: 2, sum: 3, recur: 1
}

const MAX_NODES = 200
const MAX_DEPTH = 12

const FUNCTION_TEX: Record<string, string> = {
  'sin(': '\\sin(', 'cos(': '\\cos(', 'tan(': '\\tan(',
  'asin(': '\\sin^{-1}(', 'acos(': '\\cos^{-1}(', 'atan(': '\\tan^{-1}(',
  'sinh(': '\\sinh(', 'cosh(': '\\cosh(', 'tanh(': '\\tanh(',
  'asinh(': '\\sinh^{-1}(', 'acosh(': '\\cosh^{-1}(', 'atanh(': '\\tanh^{-1}(',
  'log(': '\\log(', 'ln(': '\\ln(',
  ...Object.fromEntries(
    ['Pol', 'Rec', 'Rnd', 'Int', 'Intg', 'Arg', 'Conjg', 'Re', 'Im', 'GCD', 'LCM', 'Det', 'Trn', 'Identity', 'Angle', 'UnitV', 'Abs', 'Not', 'Neg']
      .map((n) => [`${n}(`, `\\operatorname{${n}}(`])
  ),
  'RanInt#(': '\\operatorname{RanInt}\\#('
}

const SYMBOL_TEX: Record<string, string> = {
  '+': '+', '-': '-', neg: '{-}', '×': '\\times ', '÷': '\\div ', '(': '(', ')': ')', ',': ',', '.': '.', '=': '=',
  π: '\\pi ', e: 'e', i: 'i', Ans: '\\text{Ans}', 'Ran#': '\\text{Ran}\\#',
  '%': '\\%', '!': '!', '°': '{}^{\\circ}', ʳ: '{}^{r}', ᵍ: '{}^{g}', dms: '{}^{\\circ}',
  '²': '{}^{2}', '³': '{}^{3}', '⁻¹': '{}^{-1}',
  nPr: '\\,\\mathbf{P}\\,', nCr: '\\,\\mathbf{C}\\,', '∠': '\\angle ', '·': '\\cdot ', '×10^': '{\\times}_{10}',
  and: '\\,\\text{and}\\,', or: '\\,\\text{or}\\,', xor: '\\,\\text{xor}\\,', xnor: '\\,\\text{xnor}\\,',
  ...Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'Ans'].flatMap((n) => [
    [`Mat${n}`, `\\text{Mat${n}}`], [`Vct${n}`, `\\text{Vct${n}}`]
  ]))
}

const VARIABLES = ['A', 'B', 'C', 'D', 'E', 'F', 'M', 'x', 'y']

export const TOKENS: readonly string[] = [
  ...'0123456789', ...VARIABLES, ...Object.keys(SYMBOL_TEX), ...Object.keys(FUNCTION_TEX)
]
const KNOWN = new Set(TOKENS)

export const emptyEdit = (): Edit => ({ root: [], path: [], pos: 0 })
export const editOf = (row: Row): Edit => ({ root: row, path: [], pos: row.length })
export const isEmpty = (e: Edit): boolean => e.root.length === 0

type Tpl = Extract<Node, { t: 'tpl' }>

function rowAt(root: Row, path: Edit['path']): Row {
  return path.reduce<Row>((row, step) => (row[step.node] as Tpl).slots[step.slot]!, root)
}

/** A copy of `root` with the row at `path` replaced. */
function withRow(root: Row, path: Edit['path'], next: Row): Row {
  const [step, ...rest] = path
  if (!step) return next
  const tpl = root[step.node] as Tpl
  const slots = tpl.slots.map((s, i) => (i === step.slot ? withRow(s, rest, next) : s))
  return root.map((n, i) => (i === step.node ? { ...tpl, slots } : n))
}

const count = (row: Row): number =>
  row.reduce((sum, n) => sum + 1 + (n.t === 'tpl' ? n.slots.reduce((s, r) => s + count(r), 0) : 0), 0)

export function insert(e: Edit, token: string): Edit {
  if (!KNOWN.has(token) || count(e.root) >= MAX_NODES) return e
  const row = rowAt(e.root, e.path)
  const next = [...row.slice(0, e.pos), { t: 'sym' as const, v: token }, ...row.slice(e.pos)]
  return { root: withRow(e.root, e.path, next), path: e.path, pos: e.pos + 1 }
}

const POSTFIX = new Set(['!', '%', '²', '³', '⁻¹', '°', 'ʳ', 'ᵍ'])
const DIGIT = /^[0-9.]$/
const isSym = (n: Node | undefined, test: (v: string) => boolean): boolean => n?.t === 'sym' && test(n.v)
const isDigit = (n: Node | undefined): boolean => isSym(n, (v) => DIGIT.test(v)) || (n?.t === 'tpl' && n.kind === 'recur')

/** Where the operand that ends just before `end` starts; `end` when there is none. */
function operandStart(row: Row, end: number): number {
  let i = end
  while (i > 0 && isSym(row[i - 1], (v) => POSTFIX.has(v))) i--
  const last = row[i - 1]
  if (!last) return end
  if (isDigit(last) || isSym(last, (v) => v === 'dms')) {
    while (i > 0) {
      const n = row[i - 1]
      if (isDigit(n) || isSym(n, (v) => v === 'dms' || v === '×10^')) i--
      else if (isSym(n, (v) => v === 'neg' || v === '-') && isSym(row[i - 2], (v) => v === '×10^')) i--
      else break
    }
    return i
  }
  if (last.t === 'tpl') return i - 1
  if (last.v === ')') {
    let depth = 0
    for (let j = i - 1; j >= 0; j--) {
      const n = row[j]!
      if (n.t !== 'sym') continue
      if (n.v === ')') depth++
      else if (n.v.endsWith('(') && --depth === 0) return j
    }
    return 0
  }
  const atom = VARIABLES.includes(last.v) || ['π', 'e', 'i', 'Ans'].includes(last.v) || /^(Mat|Vct)/.test(last.v)
  return atom ? i - 1 : end
}

const depthOk = (e: Edit): boolean => e.path.length < MAX_DEPTH

export function insertTemplate(e: Edit, kind: TemplateKind): Edit {
  if (!depthOk(e) || count(e.root) >= MAX_NODES) return e
  const row = rowAt(e.root, e.path)
  const takes = kind === 'frac' || kind === 'pow'
  const from = takes ? operandStart(row, e.pos) : e.pos
  const slots: Row[] = Array.from({ length: SLOTS[kind] }, () => [])
  let slot = 0
  if (takes && from < e.pos) {
    slots[0] = row.slice(from, e.pos)
    slot = 1
  }
  const next: Row = [...row.slice(0, from), { t: 'tpl', kind, slots }, ...row.slice(e.pos)]
  return { root: withRow(e.root, e.path, next), path: [...e.path, { node: from, slot }], pos: 0 }
}

export function move(e: Edit, dir: 'left' | 'right' | 'up' | 'down'): Edit {
  if (dir === 'up' || dir === 'down') return vertical(e, dir)
  const row = rowAt(e.root, e.path)
  const left = dir === 'left'
  const beside = row[left ? e.pos - 1 : e.pos]
  if (beside?.t === 'tpl') {
    const slot = left ? beside.slots.length - 1 : 0
    const path = [...e.path, { node: left ? e.pos - 1 : e.pos, slot }]
    return { root: e.root, path, pos: left ? beside.slots[slot]!.length : 0 }
  }
  if (beside) return { ...e, pos: e.pos + (left ? -1 : 1) }

  const step = e.path.at(-1)
  if (!step) return { ...e, pos: left ? e.root.length : 0 }
  const outer = e.path.slice(0, -1)
  const tpl = rowAt(e.root, outer)[step.node] as Tpl
  const slot = step.slot + (left ? -1 : 1)
  const sibling = tpl.slots[slot]
  if (sibling) return { root: e.root, path: [...outer, { node: step.node, slot }], pos: left ? sibling.length : 0 }
  return { root: e.root, path: outer, pos: step.node + (left ? 0 : 1) }
}

/** For each template: which slot "up" leads to from each slot; "down" is the reverse. */
const UPWARD: Partial<Record<TemplateKind, [from: number, to: number][]>> = {
  frac: [[1, 0]], mixed: [[2, 1]], pow: [[0, 1]], root: [[1, 0]], logb: [[0, 1]],
  int: [[1, 0], [1, 2], [0, 2]], sum: [[1, 0], [1, 2], [0, 2]]
}

function vertical(e: Edit, dir: 'up' | 'down'): Edit {
  for (let level = e.path.length - 1; level >= 0; level--) {
    const step = e.path[level]!
    const outer = e.path.slice(0, level)
    const tpl = rowAt(e.root, outer)[step.node] as Tpl
    const moves = UPWARD[tpl.kind] ?? []
    // Limits: from the lower one, up goes straight to the upper one.
    const pair = dir === 'up'
      ? [...moves].reverse().find(([from]) => from === step.slot)
      : moves.find(([, to]) => to === step.slot)
    if (!pair) continue
    const slot = dir === 'up' ? pair[1] : pair[0]
    const pos = Math.min(level === e.path.length - 1 ? e.pos : Infinity, tpl.slots[slot]!.length)
    return { root: e.root, path: [...outer, { node: step.node, slot }], pos }
  }
  return e
}

export function del(e: Edit): Edit {
  const row = rowAt(e.root, e.path)
  if (e.pos > 0) {
    const before = row[e.pos - 1]!
    if (before.t === 'tpl' && before.slots.some((s) => s.length > 0)) return move(e, 'left')
    const next = [...row.slice(0, e.pos - 1), ...row.slice(e.pos)]
    return { root: withRow(e.root, e.path, next), path: e.path, pos: e.pos - 1 }
  }
  const step = e.path.at(-1)
  if (!step) return e
  const outer = e.path.slice(0, -1)
  const parent = rowAt(e.root, outer)
  const tpl = parent[step.node] as Tpl
  const next = [...parent.slice(0, step.node), ...tpl.slots.flat(), ...parent.slice(step.node + 1)]
  const before = tpl.slots.slice(0, step.slot).reduce((n, s) => n + s.length, 0)
  return { root: withRow(e.root, outer, next), path: outer, pos: step.node + before }
}

const CURSOR = `\\htmlClass{${CURSOR_CLASS}}{\\rule[-0.15em]{0.05em}{0.9em}}`
const EMPTY_AT_CURSOR = `\\htmlClass{${CURSOR_CLASS}}{\\square}`

/** `at` is the cursor's place relative to this row, or null when it is elsewhere. */
function rowTex(row: Row, at: { path: Edit['path']; pos: number } | null, slot: boolean): string {
  const here = at && at.path.length === 0 ? at.pos : -1
  if (row.length === 0) return here === 0 ? (slot ? EMPTY_AT_CURSOR : CURSOR) : slot ? '\\square ' : ''
  const out: string[] = []
  row.forEach((n, i) => {
    if (i === here) out.push(CURSOR)
    if (n.t === 'sym') out.push(FUNCTION_TEX[n.v] ?? SYMBOL_TEX[n.v] ?? n.v)
    else {
      const step = at?.path[0]
      const inside = step?.node === i ? { slot: step.slot, at: { path: at!.path.slice(1), pos: at!.pos } } : null
      out.push(templateTex(n, (k) => rowTex(n.slots[k]!, inside?.slot === k ? inside.at : null, true)))
    }
  })
  if (here === row.length) out.push(CURSOR)
  return out.join(' ')
}

/** Whether a power's base reads as one thing without brackets being drawn round it. */
function oneOperand(row: Row): boolean {
  if (row.length === 0) return true
  if (row.length === 1 && row[0]!.t === 'tpl') return !['frac', 'mixed', 'pow', 'int', 'diff', 'sum'].includes(row[0]!.kind)
  return operandStart(row, row.length) === 0 && !isSym(row.at(-1), (v) => POSTFIX.has(v))
}

function templateTex(n: Tpl, s: (k: number) => string): string {
  switch (n.kind) {
    case 'frac': return `\\frac{${s(0)}}{${s(1)}}`
    case 'mixed': return `{${s(0)}}\\frac{${s(1)}}{${s(2)}}`
    case 'sqrt': return `\\sqrt{${s(0)}}`
    case 'cbrt': return `\\sqrt[3]{${s(0)}}`
    case 'root': return `\\sqrt[{${s(0)}}]{${s(1)}}`
    case 'pow': return oneOperand(n.slots[0]!) ? `{${s(0)}}^{${s(1)}}` : `{\\left(${s(0)}\\right)}^{${s(1)}}`
    case 'logb': return `\\log_{${s(0)}}\\left(${s(1)}\\right)`
    case 'abs': return `\\left|${s(0)}\\right|`
    case 'int': return `\\int_{${s(1)}}^{${s(2)}}{${s(0)}}\\,dx`
    case 'diff': return `\\frac{d}{dx}\\left(${s(0)}\\right)\\Big|_{x=${s(1)}}`
    case 'sum': return `\\sum_{x=${s(1)}}^{${s(2)}}\\left(${s(0)}\\right)`
    case 'recur': return `\\overline{${s(0)}}`
  }
}

export function toTex(e: Edit, opts: { cursor: boolean }): string {
  return rowTex(e.root, opts.cursor ? { path: e.path, pos: e.pos } : null, false)
}

const KINDS = Object.keys(SLOTS) as TemplateKind[]

export function fromString(text: string): Row {
  const names = [...TOKENS, ...KINDS.map((k) => `${k}{`)].sort((a, b) => b.length - a.length)
  const aliases: Record<string, string> = { '*': '×', '/': '÷' }
  let i = 0
  const group = (): Row => {
    const row = read(true)
    if (text[i] !== '}') throw new Error(`Missing } in ${text}`)
    i++
    return row
  }
  const read = (inner: boolean, one = false): Row => {
    const row: Row = []
    while (i < text.length && !(inner && !one && text[i] === '}')) {
      if (text[i] === ' ') { i++; continue }
      if (text[i] === '^') {
        i++
        const from = operandStart(row, row.length)
        const base = row.splice(from)
        let exp: Row
        if (text[i] === '{') { i++; exp = group() }
        else {
          exp = read(inner, true)
          while (exp.every(isDigit) && /[0-9.]/.test(text[i] ?? '')) exp.push({ t: 'sym', v: text[i++]! })
        }
        row.push({ t: 'tpl', kind: 'pow', slots: [base, exp] })
        continue
      }
      const name = aliases[text[i]!] ? text[i]! : names.find((n) => text.startsWith(n, i))
      if (!name) throw new Error(`Unknown symbol at ${i} in ${text}`)
      i += name.length
      const kind = KINDS.find((k) => name === `${k}{`)
      if (kind) {
        const slots: Row[] = [group()]
        while (slots.length < SLOTS[kind]) {
          if (text[i] !== '{') throw new Error(`Missing { in ${text}`)
          i++
          slots.push(group())
        }
        row.push({ t: 'tpl', kind, slots })
      } else row.push({ t: 'sym', v: aliases[name] ?? name })
      if (one) break
    }
    return row
  }
  return read(false)
}
