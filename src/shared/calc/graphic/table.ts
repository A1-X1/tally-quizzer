// The Table application: the graph's functions, listed as numbers.

import { CalcError, compileRow } from '../evaluate'
import type { Screen } from '../types'
import { draw, defined, listData, pressList, typeSoft } from './graph'
import { clampTo, context, orNaN, plain, texOf, tidy, typeInto, valueOf, type Press } from './input'
import type { State, TableState } from './state'

export const initialTable = (): TableState => ({
  view: 'list', start: 1, end: 5, step: 1, at: 0, entry: null, row: 0, col: 0
})

const MAX_ROWS = 200
const FIELDS = ['start', 'end', 'step'] as const

const withTable = (s: State, table: Partial<TableState>): State => ({ ...s, table: { ...s.table, ...table } })

/** The functions that can be tabulated: those of x. */
const columns = (s: State): number[] =>
  s.graph.funcs.flatMap((f, i) => (f.on && defined(f) && f.type !== 'x' && f.type !== 'param' ? [i] : []))

function length(t: TableState): number {
  const n = Math.floor((t.end - t.start) / t.step + 1e-9) + 1
  if (!(n >= 1 && n <= MAX_ROWS)) throw new CalcError('Range ERROR')
  return n
}

export function pressTable(s: State, k: Press): State {
  const t = s.table
  if (t.view === 'set') {
    const typed = typeInto(t.entry, k)
    if (typed !== undefined) return withTable(s, { entry: typed })
    if (k.id === 'up' || k.id === 'down') return withTable(s, { at: (t.at + (k.id === 'up' ? 2 : 1)) % 3, entry: null })
    if (k.id === 'exit' || k.id === 'ac' || (k.id === 'exe' && !t.entry)) return withTable(s, { view: 'list', entry: null })
    if (k.id !== 'exe') return s
    return withTable(s, { [FIELDS[t.at]!]: valueOf(s, t.entry!), at: Math.min(2, t.at + 1), entry: null })
  }
  if (t.view === 'table') {
    if (k.id === 'exit' || k.id === 'ac' || k.id === 'f1') return withTable(s, { view: 'list' })
    if (k.id === 'f6') return { ...draw(s), app: 'graph' }
    const rows = length(t)
    const cols = columns(s).length + 1
    if (k.id === 'up' || k.id === 'down') return withTable(s, { row: clampTo(t.row + (k.id === 'up' ? -1 : 1), 0, rows - 1) })
    if (k.id === 'left' || k.id === 'right') return withTable(s, { col: clampTo(t.col + (k.id === 'left' ? -1 : 1), 0, cols - 1) })
    return s
  }
  const cleared: State = s.graph.message ? { ...s, graph: { ...s.graph, message: null } } : s
  if (s.graph.types === null) {
    if (k.id === 'f5' && !k.shift) return withTable(cleared, { view: 'set', at: 0, entry: null })
    if (k.id === 'f6') {
      // Commit whatever is being typed, then make sure there is something to list.
      const committed = pressList(cleared, { id: 'up', shift: false, alpha: false }) ?? cleared
      const state = cleared.graph.draft ? committed : cleared
      if (!columns(state).length) return { ...state, graph: { ...state.graph, message: 'No function selected' } }
      length(state.table)
      return withTable(state, { view: 'table', row: 0, col: 0 })
    }
  }
  return pressList(cleared, k) ?? cleared
}

/** The table's values are worked out once, however often it is drawn. */
const tables = new Map<string, { head: string; cells: string[] }[]>()

function listed(s: State, cols: number[]): { head: string; cells: string[] }[] {
  const t = s.table
  const rows = cols.map((i) => s.graph.funcs[i]!.edit.root)
  const key = JSON.stringify([t.start, t.end, t.step, cols, rows, s.setup, s.vars, s.ans, s.matrices, s.seed])
  let out = tables.get(key)
  if (!out) {
    const fns = rows.map((row) => orNaN(compileRow(row, context(s, row))))
    out = Array.from({ length: length(t) }, (_, i) => {
      const x = tidy(t.start + i * t.step, t.step)
      return { head: String(i + 1), cells: [plain(x), ...fns.map((f) => plain(tidy(f(x))))] }
    })
    if (tables.size >= 6) tables.delete(tables.keys().next().value!)
    tables.set(key, out)
  }
  return out
}

export function tableScreen(s: State, indicators: string[], soft: string[] | undefined): Screen {
  const t = s.table
  if (t.view === 'set') {
    const rows = ['Start', 'End', 'Step'].map((head, i) => ({ head, cells: [plain(t[FIELDS[i]!])] }))
    return { kind: 'grid', indicators, title: 'Table Setting', columns: [''], rows, at: { row: t.at, col: 0 }, entryTex: t.entry ? texOf(t.entry, true) : null }
  }
  if (t.view === 'table') {
    const cols = columns(s)
    const rows = listed(s, cols)
    return {
      kind: 'grid', indicators, title: null, columns: ['X', ...cols.map((i) => `Y${i + 1}`)], rows,
      at: { row: t.row, col: t.col }, entryTex: null, soft: soft ?? ['FORM', '', '', '', '', 'G-PLT']
    }
  }
  const listSoft = s.graph.types !== null ? typeSoft(s.graph.types) : ['SEL', 'DEL', 'TYPE', 'COL', 'SET', 'TABLE']
  return { kind: 'graph', indicators, plot: listData(s, 'Table Func'), message: s.graph.message, soft: soft ?? listSoft }
}
