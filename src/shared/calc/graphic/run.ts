// Run-Matrix: natural input with history, exact results, SolveN and the matrix editor.

import * as E from '../editor'
import type { Row } from '../editor'
import { CalcError, compileRow, evaluate, realValue, type Value } from '../evaluate'
import { forms, type FormatSettings } from '../format'
import { findRoots } from '../numeric'
import type { Screen } from '../types'
import { ALPHA, apply, clampTo, context, has, hasSym, opFor, cursorKey, plain, texOf, typeInto, valueOf, type Press } from './input'
import type { MatrixView, RunState, State } from './state'

export const MATRIX_NAMES = ['A', 'B', 'C', 'D', 'E', 'F']
const MAX_HISTORY = 20
const MAX_SIZE = 6

export const initialRun = (): RunState => ({
  edit: E.emptyEdit(), done: null, history: [], at: 0, store: null, solving: false, matrix: null
})

export const formatSettings = (s: State): FormatSettings => ({
  notation: s.setup.notation === 'fix' || s.setup.notation === 'sci'
    ? { mode: s.setup.notation, n: s.setup.digits }
    : { mode: s.setup.notation },
  fraction: s.setup.mixed ? 'ab/c' : 'd/c',
  mathOutput: 'math',
  complexForm: 'rect',
  angle: s.setup.angle
})

const withRun = (s: State, run: Partial<RunState>): State => ({ ...s, run: { ...s.run, ...run } })

/** Keys that carry on from the last answer. */
const CONTINUES = new Set(['plus', 'minus', 'times', 'divide', 'sq', 'pow', 'frac'])

/** Lets a matrix name or a variable be typed wherever an expression is. */
export function inserted(s: State, op: ReturnType<typeof opFor>): State {
  if (!op) return s
  const fresh = s.run.done ? E.emptyEdit() : s.run.edit
  return withRun(s, { edit: apply(fresh, op), done: null })
}

export const insertedToken = (s: State, v: string): State => inserted(s, { t: 'token', v })

/** The equation as f(x) = 0. */
function difference(s: State, row: Row): (x: number) => number {
  const eq = row.findIndex((n) => n.t === 'sym' && n.v === '=')
  const ctx = context(s, row)
  if (eq < 0) return compileRow(row, ctx)
  const left = compileRow(row.slice(0, eq), ctx)
  const right = compileRow(row.slice(eq + 1), ctx)
  return (x) => left(x) - right(x)
}

export const isHeavy = (row: Row): boolean => has(row, (n) => n.t === 'tpl' && ['int', 'diff', 'sum'].includes(n.kind))

function solveN(s: State): State {
  const { edit } = s.run
  const roots = findRoots(difference(s, edit.root), -100, 100, isHeavy(edit.root) ? 100 : 20000).slice(0, 10)
  if (!roots.length) throw new CalcError("Can't solve")
  const tex = `x=\\{${roots.map((r) => forms(realValue(Number(r.toPrecision(10))), formatSettings(s))[0]!.tex).join(',\\,')}\\}`
  return finish(s, null, [tex])
}

function finish(s: State, value: Value | null, shown: string[]): State {
  const history = [...s.run.history, { edit: s.run.edit, forms: shown }].slice(-MAX_HISTORY)
  return withRun(s, { done: { value, forms: shown, i: 0 }, history, at: history.length - 1 })
}

function execute(s: State): State {
  const { edit, done, store, solving } = s.run
  if (done && !store) return s
  if (E.isEmpty(edit)) return s
  if (solving) return solveN(s)
  if (store && !store.to) throw new CalcError('Syntax ERROR')
  const value = evaluate(edit.root, context(s, edit.root))
  const out = finish(s, value, forms(value, formatSettings(s)).map((f) => f.tex))
  const stored = store?.to ? { ...out.vars, [store.to]: value } : out.vars
  return { ...out, ans: value, vars: stored, seed: (out.seed * 48271) % 2147483647, run: { ...out.run, store: null } }
}

export function pressRun(s: State, k: Press): State {
  const { run } = s
  if (run.matrix) return pressMatrix(s, run.matrix, k)

  if (run.store && !run.store.to) {
    const letter = ALPHA[k.id]
    if (letter) return withRun(s, { store: { to: letter } })
  }
  if (k.id === 'store' && !k.shift) {
    if (run.done) return withRun(s, { edit: E.editOf([{ t: 'sym', v: 'Ans' }]), done: null, store: { to: null }, solving: false })
    return E.isEmpty(run.edit) ? s : withRun(s, { store: { to: null } })
  }
  if (k.id === 'exe') return execute(s)
  if (k.id === 'ac') return withRun(s, { edit: E.emptyEdit(), done: null, store: null, solving: false })
  if (k.id === 'exit') return withRun(s, { store: null, solving: false })
  if (k.id === 'sd') {
    if (k.shift) {
      const next: State = { ...s, setup: { ...s.setup, mixed: !s.setup.mixed } }
      if (!run.done?.value) return next
      return withRun(next, { done: { ...run.done, forms: forms(run.done.value, formatSettings(next)).map((f) => f.tex), i: 0 } })
    }
    return run.done ? withRun(s, { done: { ...run.done, i: (run.done.i + 1) % run.done.forms.length } }) : s
  }
  if (k.id === 'f1') return withRun(s, { matrix: { view: 'list', at: 0 } })

  const vertical = !k.shift && (k.id === 'up' || k.id === 'down')
  // Up and down walk the history unless the cursor has somewhere to go.
  if (vertical && (run.done || E.isEmpty(run.edit))) {
    if (!run.history.length) return s
    const from = run.done ? run.at : run.history.length
    const at = clampTo(from + (k.id === 'up' ? -1 : 1), 0, run.history.length - 1)
    const line = run.history[at]!
    return withRun(s, { at, edit: line.edit, done: { value: null, forms: line.forms, i: 0 }, store: null, solving: false })
  }
  if (run.done && (k.id === 'left' || k.id === 'right' || k.id === 'del')) {
    return withRun(s, { done: null, edit: k.id === 'left' || k.id === 'del' ? E.editOf(run.edit.root) : { root: run.edit.root, path: [], pos: 0 } })
  }
  const moved = run.done ? null : cursorKey(run.edit, k)
  if (moved) return withRun(s, { edit: moved })

  const op = opFor(k)
  if (!op) return s
  if (run.done && !k.alpha && (CONTINUES.has(k.id) || (k.shift && k.id === 'rp'))) {
    return withRun(s, { edit: apply(E.editOf([{ t: 'sym', v: 'Ans' }]), op), done: null, solving: false })
  }
  return inserted(run.done ? withRun(s, { solving: false }) : s, op)
}

// ---------- matrices ----------

const dims = (m: number[][] | undefined): string => (m?.length ? `${m.length}×${m[0]!.length}` : 'None')

function openMatrix(s: State, at: number): State {
  const name = MATRIX_NAMES[at]!
  const held = s.matrices[name]
  const size = held?.length ? [held.length, held[0]!.length] : [2, 2]
  return withRun(s, { matrix: { view: 'size', name, size, at: 0, entry: null } })
}

function pressMatrix(s: State, m: MatrixView, k: Press): State {
  const to = (matrix: MatrixView | null): State => withRun(s, { matrix })
  if (m.view === 'list') {
    if (k.id === 'exit' || k.id === 'ac') return to(null)
    if (k.id === 'up' || k.id === 'down') return to({ ...m, at: (m.at + (k.id === 'up' ? 5 : 1)) % 6 })
    if (k.id === 'exe') return openMatrix(s, m.at)
    if (k.id === 'f2') {
      const matrices = { ...s.matrices }
      delete matrices[MATRIX_NAMES[m.at]!]
      return { ...s, matrices }
    }
    return s
  }
  const typed = typeInto(m.entry, k)
  if (typed !== undefined) return to({ ...m, entry: typed })
  if (m.view === 'size') {
    if (k.id === 'exit') return to({ view: 'list', at: MATRIX_NAMES.indexOf(m.name) })
    if (k.id === 'up' || k.id === 'down') return to({ ...m, at: 1 - m.at, entry: null })
    if (k.id !== 'exe') return s
    const size = [...m.size]
    if (m.entry) {
      const v = valueOf(s, m.entry)
      if (!Number.isInteger(v) || v < 1 || v > MAX_SIZE) throw new CalcError('Dimension ERROR')
      size[m.at] = v
    }
    if (m.at === 0) return to({ ...m, size, at: 1, entry: null })
    const [rows, cols] = size as [number, number]
    const held = s.matrices[m.name]
    const cells = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => held?.[r]?.[c] ?? 0))
    return { ...to({ view: 'cells', name: m.name, row: 0, col: 0, entry: null }), matrices: { ...s.matrices, [m.name]: cells } }
  }
  const cells = s.matrices[m.name]!
  const rows = cells.length
  const cols = cells[0]!.length
  if (k.id === 'exit') return to({ view: 'list', at: MATRIX_NAMES.indexOf(m.name) })
  const step: Record<string, [number, number]> = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }
  const by = step[k.id]
  if (by) return to({ ...m, row: clampTo(m.row + by[0], 0, rows - 1), col: clampTo(m.col + by[1], 0, cols - 1), entry: null })
  if (k.id !== 'exe') return s
  const next = m.entry ? cells.map((r, i) => r.map((v, j) => (i === m.row && j === m.col ? valueOf(s, m.entry!) : v))) : cells
  const index = Math.min(rows * cols - 1, m.row * cols + m.col + 1)
  return { ...to({ ...m, row: Math.floor(index / cols), col: index % cols, entry: null }), matrices: { ...s.matrices, [m.name]: next } }
}

export function runScreen(s: State, indicators: string[], soft: string[] | undefined): Screen {
  const { run } = s
  const m = run.matrix
  if (m?.view === 'list') {
    const items = MATRIX_NAMES.map((n, i) => ({ key: `Mat ${n}`, label: dims(s.matrices[n]), on: i === m.at }))
    return { kind: 'menu', indicators, title: 'Matrix', items, columns: 1, soft: ['', 'DEL', '', '', '', ''] }
  }
  if (m?.view === 'size') {
    const rows = ['m (rows)', 'n (columns)'].map((head, i) => ({ head, cells: [String(m.size[i])] }))
    return { kind: 'grid', indicators, title: `Mat ${m.name} dimension`, columns: [''], rows, at: { row: m.at, col: 0 }, entryTex: m.entry ? texOf(m.entry, true) : null }
  }
  if (m?.view === 'cells') {
    const cells = s.matrices[m.name]!
    return {
      kind: 'grid',
      indicators,
      title: `Mat ${m.name}`,
      columns: cells[0]!.map((_, i) => String(i + 1)),
      rows: cells.map((r, i) => ({ head: String(i + 1), cells: r.map(plain) })),
      at: { row: m.row, col: m.col },
      entryTex: m.entry ? texOf(m.entry, true) : null
    }
  }
  let inputTex = texOf(run.edit, !run.done)
  if (run.solving) inputTex = `\\text{SolveN:}\\,${inputTex}`
  if (run.store) inputTex += `\\to ${run.store.to ?? ''}`
  if (s.mat) inputTex += '\\text{Mat}'
  if (run.done && hasSym(run.edit.root, 'i')) inputTex = texOf(run.edit, false)
  return { kind: 'calc', indicators, inputTex, resultTex: run.done ? run.done.forms[run.done.i]! : null, error: null, soft }
}
