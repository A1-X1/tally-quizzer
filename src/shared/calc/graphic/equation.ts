// The Equation application: simultaneous (2 to 6 unknowns), polynomial (degree 2 to 4) and Solver.

import * as E from '../editor'
import type { Row } from '../editor'
import { CalcError, compileRow, realValue, numberOf, type Real } from '../evaluate'
import { forms } from '../format'
import { polyRoots, solve, solveLinear } from '../numeric'
import type { Screen } from '../types'
import { clampTo, context, has, plain, realOf, rowText, texOf, typeInto, valueOf, type Press } from './input'
import { formatSettings } from './run'
import { number } from './stats'
import type { EquationState, Line, State } from './state'

export const initialEquation = (): EquationState => ({
  view: 'menu', kind: 'siml', n: 2, cells: [], row: 0, col: 0, entry: null, lines: [], at: 0, back: 'grid', equation: E.emptyEdit()
})

const UNKNOWNS = ['x', 'y', 'z', 't', 'u', 'v']
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'M', 'x', 'y']

const withEquation = (s: State, equation: Partial<EquationState>): State => ({ ...s, equation: { ...s.equation, ...equation } })

const KINDS = ['Simultaneous', 'Polynomial', 'Solver']

const choose = (s: State, i: number): State => {
  if (i === 2) return withEquation(s, { view: 'solver', row: 0, entry: null })
  return withEquation(s, { view: 'size', kind: i ? 'poly' : 'siml', at: 0 })
}

const sizes = (e: EquationState): number[] => (e.kind === 'siml' ? [2, 3, 4, 5, 6] : [2, 3, 4])

function start(s: State, n: number): State {
  const rows = s.equation.kind === 'siml' ? n : 1
  const cells = Array.from({ length: rows }, () => Array.from({ length: n + 1 }, (): Real => ({ x: 0, ex: [] })))
  return withEquation(s, { view: 'grid', n, cells, row: 0, col: 0, entry: null })
}

function solveGrid(s: State): State {
  const { kind, cells } = s.equation
  let lines: Line[]
  if (kind === 'siml') {
    const out = solveLinear(cells)
    if (out.kind !== 'unique') return { ...s, error: out.kind === 'none' ? 'No Solution' : 'Infinitely Many Solutions' }
    lines = out.values.map((v, i) => ({ nameTex: UNKNOWNS[i]!, valueTex: forms({ kind: 'num', re: v }, formatSettings(s))[0]!.tex }))
  } else {
    const roots = polyRoots(cells[0]!)
      .filter((r) => s.setup.complex || r.im.x === 0)
      .filter((r, i, all) => all.findIndex((o) => o.re.x === r.re.x && o.im.x === r.im.x) === i)
    if (!roots.length) return { ...s, error: 'No Real Roots' }
    lines = roots.map((r, i) => ({
      nameTex: `x_{${i + 1}}`,
      valueTex: forms({ kind: 'num', re: r.re, ...(r.im.x === 0 ? {} : { im: r.im }) }, formatSettings(s))[0]!.tex
    }))
  }
  return withEquation(s, { view: 'results', lines, at: 0, back: 'grid', entry: null })
}

/** The letters in the equation, x first: the Solver's rows. */
function variables(row: Row): string[] {
  const found = LETTERS.filter((l) => has(row, (n) => n.t === 'sym' && n.v === l))
  return found.includes('x') ? ['x', ...found.filter((l) => l !== 'x')] : found
}

function sides(s: State): [(x: number) => number, (x: number) => number, string] {
  const row = s.equation.equation.root
  const names = variables(row)
  const unknown = names[Math.max(0, s.equation.row - 1)]
  if (!unknown) throw new CalcError('Variable ERROR')
  const eq = row.findIndex((n) => n.t === 'sym' && n.v === '=')
  const side = (part: Row): ((x: number) => number) => {
    // The unknown takes the place of the function variable.
    const swapped = JSON.parse(JSON.stringify(part), (_, v: unknown) => {
      const node = v as { t?: string; v?: string } | null
      if (node?.t !== 'sym') return v
      if (node.v === unknown) return { t: 'sym', v: 'x' }
      return node.v === 'x' ? { t: 'sym', v: 'y' } : v
    }) as Row
    const ctx = context(s, part)
    return compileRow(swapped, unknown === 'x' ? ctx : { ...ctx, vars: { ...ctx.vars, y: ctx.vars?.x ?? 0 } })
  }
  return eq < 0 ? [side(row), () => 0, unknown] : [side(row.slice(0, eq)), side(row.slice(eq + 1)), unknown]
}

function runSolver(s: State): State {
  const [left, right, unknown] = sides(s)
  const held = s.vars[unknown]
  const guess = held ? numberOf(held) : 0
  const x = solve((v) => left(v) - right(v), guess)
  const value = Number(x.toPrecision(11))
  const lines = [
    { nameTex: unknown, valueTex: number(value) },
    { nameTex: '\\text{Lft}', valueTex: number(left(value)) },
    { nameTex: '\\text{Rgt}', valueTex: number(right(value)) }
  ]
  return withEquation({ ...s, vars: { ...s.vars, [unknown]: realValue(value) } }, { view: 'results', lines, at: 0, back: 'solver', entry: null })
}

function pressSolver(s: State, k: Press): State {
  const e = s.equation
  const names = variables(e.equation.root)
  if (k.id === 'f6') return runSolver(s)
  if (e.row === 0) {
    if (k.id === 'exit') return withEquation(s, { view: 'menu' })
    if (k.id === 'ac') return withEquation(s, { equation: E.emptyEdit() })
    if (k.id === 'exe' || (k.id === 'down' && E.move(e.equation, 'down') === e.equation)) {
      return E.isEmpty(e.equation) ? s : withEquation(s, { row: Math.min(1, names.length) })
    }
    const next = typeInto(e.equation, k)
    return next === undefined ? s : withEquation(s, { equation: next ?? E.emptyEdit() })
  }
  const typed = typeInto(e.entry, k)
  if (typed !== undefined) return withEquation(s, { entry: typed })
  if (k.id === 'exit') return withEquation(s, { view: 'menu', row: 0 })
  if (k.id === 'up' || k.id === 'down') return withEquation(s, { row: clampTo(e.row + (k.id === 'up' ? -1 : 1), 0, names.length), entry: null })
  if (k.id !== 'exe' || !e.entry) return s
  const name = names[e.row - 1]!
  const value = realValue(valueOf(s, e.entry))
  return withEquation({ ...s, vars: { ...s.vars, [name]: value } }, { row: Math.min(names.length, e.row + 1), entry: null })
}

export function pressEquation(s: State, k: Press): State {
  const e = s.equation
  const f = /^f[1-6]$/.test(k.id) ? Number(k.id[1]) - 1 : -1
  switch (e.view) {
    case 'menu':
      if (f >= 0 && f < 3) return choose(s, f)
      if (/^[123]$/.test(k.id) && !k.shift) return choose(s, Number(k.id) - 1)
      if (k.id === 'up' || k.id === 'down') return withEquation(s, { at: (e.at + (k.id === 'up' ? 2 : 1)) % 3 })
      return k.id === 'exe' ? choose(s, e.at) : s
    case 'size': {
      if (k.id === 'exit' || k.id === 'ac') return withEquation(s, { view: 'menu', at: 0 })
      const list = sizes(e)
      if (f >= 0) return list[f] ? start(s, list[f]!) : s
      if (/^[2-6]$/.test(k.id) && list.includes(Number(k.id))) return start(s, Number(k.id))
      return s
    }
    case 'grid': {
      const typed = typeInto(e.entry, k)
      if (typed !== undefined) return withEquation(s, { entry: typed })
      if (k.id === 'exit' || k.id === 'ac') return withEquation(s, { view: 'size' })
      const rows = e.cells.length
      const cols = e.n + 1
      const set = (v: Real): State => withEquation(s, { cells: e.cells.map((r, i) => r.map((old, j) => (i === e.row && j === e.col ? v : old))), entry: null })
      const step: Record<string, [number, number]> = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }
      const by = step[k.id]
      if (by) return withEquation(s, { row: clampTo(e.row + by[0], 0, rows - 1), col: clampTo(e.col + by[1], 0, cols - 1), entry: null })
      if (k.id === 'f1') {
        const kept = e.entry ? set(realOf(s, e.entry)) : s
        return solveGrid(kept)
      }
      if (k.id === 'f2') return set({ x: 0, ex: [] })
      if (k.id === 'f3') return start(s, e.n)
      if (k.id !== 'exe') return s
      const index = Math.min(rows * cols - 1, e.row * cols + e.col + 1)
      const kept = e.entry ? set(realOf(s, e.entry)) : s
      return withEquation(kept, { row: Math.floor(index / cols), col: index % cols })
    }
    case 'results':
      if (k.id === 'exit' || k.id === 'ac' || k.id === 'exe') return withEquation(s, { view: e.back })
      if (k.id === 'up' || k.id === 'down') return withEquation(s, { at: clampTo(e.at + (k.id === 'up' ? -1 : 1), 0, e.lines.length - 1) })
      return s
    case 'solver':
      return pressSolver(s, k)
  }
}

export function equationScreen(s: State, indicators: string[], soft: string[] | undefined): Screen {
  const e = s.equation
  switch (e.view) {
    case 'menu': {
      const items = KINDS.map((label, i) => ({ key: `F${i + 1}`, label, on: i === e.at }))
      return { kind: 'menu', indicators, title: 'Equation', items, columns: 1, soft: ['SIML', 'POLY', 'SOLV', '', '', ''] }
    }
    case 'size': {
      const list = sizes(e)
      const title = e.kind === 'siml' ? 'Simultaneous' : 'Polynomial'
      const items = [{ key: '', label: e.kind === 'siml' ? 'Number of unknowns?' : 'Degree?' }]
      return { kind: 'menu', indicators, title, items, columns: 1, soft: Array.from({ length: 6 }, (_, i) => (list[i] ? String(list[i]) : '')) }
    }
    case 'grid': {
      const columns = Array.from({ length: e.n + 1 }, (_, i) => 'abcdefg'[i]!)
      const rows = e.cells.map((r, i) => ({ head: e.kind === 'siml' ? String(i + 1) : '', cells: r.map((c) => plain(c.x)) }))
      const title = e.kind === 'siml'
        ? `${columns.slice(0, e.n).map((c, i) => `${c}${UNKNOWNS[i]}`).join('+')}=${columns[e.n]}`
        : ['ax²+bx+c=0', 'ax³+bx²+cx+d=0', 'ax⁴+bx³+cx²+dx+e=0'][e.n - 2]!
      return { kind: 'grid', indicators, title, columns, rows, at: { row: e.row, col: e.col }, entryTex: e.entry ? texOf(e.entry, true) : null, soft: ['SOLV', 'DEL', 'CLR', '', '', ''] }
    }
    case 'results':
      return { kind: 'results', indicators, title: 'Solution', lines: e.lines, at: e.at }
    case 'solver': {
      const names = variables(e.equation.root)
      const rows = [
        { head: 'Eq', cells: [rowText(e.equation.root)] },
        ...names.map((n) => ({ head: n, cells: [plain(s.vars[n] ? numberOf(s.vars[n]!) : 0)] }))
      ]
      const entry = e.row === 0 ? texOf(e.equation, true) : e.entry ? texOf(e.entry, true) : null
      return { kind: 'grid', indicators, title: 'Solver', columns: [''], rows, at: { row: e.row, col: 0 }, entryTex: entry, soft: soft ?? ['', '', '', '', '', 'SOLV'] }
    }
  }
}
