// What each key does, on every screen.

import { del, editOf, emptyEdit, fromString, insert, insertTemplate, move, toTex, type Edit, type Row } from '../editor'
import { budgeted, compileRow, type Value } from '../evaluate'
import { CalcError } from '../exact'
import { engExponent, factorise, forms } from '../format'
import { solve as solveFor, type Base } from '../numeric'
import { continues, LETTERS, typedBy, type Typed } from './input'
import { menuFor } from './menus'
import * as solvers from './solvers'
import * as statistics from './statistics'
import { DEFAULT_SETTINGS, initialState, newLine, type Form, type Line, type ModeId, type Model, type State, type View } from './state'
import { CONSTANTS, CONVERSIONS, ENGINEER_SYMBOLS } from './tables'
import { calculate, context, decimal, formatSettings, num, numberRow, realOf, xOf } from './values'

const MAX_HISTORY = 30
const MAX_ROWS = 80
type Arrow = 'left' | 'right' | 'up' | 'down'
const isArrow = (k: string): k is Arrow => k === 'left' || k === 'right' || k === 'up' || k === 'down'

interface Press {
  model: Model
  key: string
  shift: boolean
  alpha: boolean
}

// ---------- modes ----------

const HOME_MENU: Partial<Record<ModeId, string>> = { dist: 'dist', equation: 'equation', inequality: 'inequality', ratio: 'ratio' }

/** Where a mode starts, and where AC leads back to. */
function home(s: State): State {
  const next: State = { ...s, menu: null, view: { v: 'line' }, line: newLine(), recall: null, storing: false }
  if (s.mode === 'table') return { ...next, view: { v: 'function', which: 0, edit: editOf(s.functions[0]) } }
  const menu = HOME_MENU[s.mode]
  return menu ? { ...next, menu: { id: menu, at: 0 } } : next
}

function enter(s: State, mode: ModeId): State {
  const next = home({ ...s, mode, history: [], base: 'dec', ans: s.ans?.kind === 'num' && !s.ans.im ? s.ans : null })
  if (mode === 'stats') return { ...next, stats: { type: 'one', cells: [] }, menu: { id: 'statsType', at: 0 } }
  if (mode === 'matrix') return { ...next, menu: { id: 'defineMatrix', at: 0 } }
  if (mode === 'vector') return { ...next, menu: { id: 'defineVector', at: 0 } }
  return next
}

// ---------- the calculation line ----------

const withLine = (s: State, line: Partial<Line>): State => ({ ...s, line: { ...s.line, ...line } })

/** Work the line out, keep the answer and remember the working. */
function execute(s: State): State {
  const row = s.line.edit.root
  if (!row.length) return s
  const value = calculate(s, row)
  const next: State = { ...s, recall: null, line: { ...newLine(s.line.edit), value } }
  if (value.kind === 'matrix') next.matrices = { ...s.matrices, Ans: value.rows }
  else if (value.kind === 'vector') next.vectors = { ...s.vectors, Ans: value.v }
  else if (value.kind === 'pair') {
    const [x, y] = value.values.map((re): Value => ({ kind: 'num', re })) as [Value, Value]
    next.ans = x
    next.vars = { ...s.vars, x, y }
  } else next.ans = value
  // Fails here, rather than on the screen, when the answer can't be written in the base.
  forms(value, formatSettings(next))
  next.history = [...s.history, { row, value }].slice(-MAX_HISTORY)
  return next
}

/** The line with an answer on it, working it out first if need be. */
const answered = (s: State): State => (s.line.value ? s : execute(s))

function showHistory(s: State, step: -1 | 1): State {
  const last = s.history.length - 1
  const from = s.recall ?? (s.line.value ? last : last + 1)
  const at = from + step
  const entry = s.history[at]
  return entry ? { ...s, recall: at, line: { ...newLine(editOf(entry.row)), value: entry.value } } : s
}

function toStart(edit: Edit): Edit {
  return { root: edit.root, path: [], pos: 0 }
}

function typeIntoLine(s: State, typed: Typed, p: Press): State {
  const { line } = s
  if (!line.value) return { ...s, undo: line.edit, line: { ...line, edit: typed(line.edit), error: null, note: null } }
  let start = emptyEdit()
  if (continues(p.key, p.shift, p.alpha)) {
    const kind = line.value.kind
    start = insert(start, kind === 'matrix' ? 'MatAns' : kind === 'vector' ? 'VctAns' : 'Ans')
  }
  return { ...s, undo: start, recall: null, line: newLine(typed(start)) }
}

const BASE_KEYS: Record<string, Base> = { square: 'dec', power: 'hex', log: 'bin', ln: 'oct' }

function store(s: State, name: string): State {
  const done = answered(s)
  const value = done.line.value ?? done.ans
  if (!value || value.kind === 'matrix' || value.kind === 'vector') return done
  const kept: Value = value.kind === 'pair' ? { kind: 'num', re: value.values[0] } : value
  return { ...done, vars: { ...done.vars, [name]: kept }, line: { ...done.line, value: kept, note: `Ans→${name}` } }
}

function memory(s: State, sign: 1 | -1): State {
  const done = answered(s)
  if (!done.line.value) return done
  const m = done.vars.M ? 'M' : '0'
  const total = calculate({ ...done, ans: done.line.value }, fromString(`${m}${sign > 0 ? '+' : '-'}Ans`))
  return { ...done, vars: { ...done.vars, M: total }, ans: done.line.value, line: { ...done.line, note: sign > 0 ? 'M+' : 'M−' } }
}

function toggleForm(s: State, mixed: boolean): State {
  const done = answered(s)
  const { value, show } = done.line
  if (!value) return done
  const all = forms(value, formatSettings(done))
  const index = show.as === 'form' ? show.index : 0
  if (mixed) {
    const other = all.findIndex((f) => f.id === (all[index]?.id === 'mixed' ? 'improper' : 'mixed'))
    return withLine(done, { show: { as: 'form', index: Math.max(other, 0) } })
  }
  return withLine(done, { show: { as: 'form', index: show.as === 'form' ? (index + 1) % all.length : 0 } })
}

function engineering(s: State, towards: 1 | -1): State {
  const done = answered(s)
  const { value, show } = done.line
  if (value?.kind !== 'num' || value.im) return done
  const exponent = show.as === 'eng' ? show.exponent - 3 * towards : engExponent(value.re.x) + (towards < 0 ? 3 : 0)
  return withLine(done, { show: { as: 'eng', exponent: Math.abs(exponent) > 99 ? engExponent(value.re.x) : exponent } })
}

function factors(s: State): State {
  const done = answered(s)
  const { value } = done.line
  if (value?.kind !== 'num') return done
  const tex = factorise(value.re.x)
  if (!tex) throw new CalcError('Math ERROR')
  return withLine(done, { show: { as: 'fact', tex } })
}

// ---------- CALC and SOLVE ----------

const VARIABLE = /^[A-FMxy]$/

function variablesIn(row: Row, found: string[] = []): string[] {
  for (const n of row) {
    if (n.t === 'sym') {
      if (VARIABLE.test(n.v) && !found.includes(n.v)) found.push(n.v)
    } else n.slots.forEach((slot) => variablesIn(slot, found))
  }
  return found
}

const equalsAt = (row: Row): number => row.findIndex((n) => n.t === 'sym' && n.v === '=')

function startCalc(s: State): State {
  const expr = s.line.edit.root
  if (!expr.length) return s
  const eq = equalsAt(expr)
  const names = variablesIn(eq === 1 ? expr.slice(2) : expr)
  if (!names.length) return execute(s)
  return { ...s, view: { v: 'prompt', kind: 'calc', names, at: 0, entry: null, expr, back: { v: 'line' } } }
}

function startSolve(s: State): State {
  const expr = s.line.edit.root
  const all = variablesIn(expr)
  if (!all.includes('x')) throw new CalcError('Variable ERROR')
  const names = [...all.filter((n) => n !== 'x'), 'x']
  return { ...s, view: { v: 'prompt', kind: 'solve', names, at: 0, entry: null, expr, back: { v: 'line' } } }
}

function finishPrompt(s: State, view: Extract<View, { v: 'prompt' }>): State {
  const { kind, expr } = view
  if (kind === 'estimate') {
    const x = xOf(s.vars.x ?? num(0)) ?? 0
    const value = decimal(statistics.estimate(s, x))
    return { ...s, view: { v: 'results', title: 'Estimate', lines: [{ nameTex: '\\hat{y}', value }], at: 0, form: 0, back: view.back } }
  }
  const eq = equalsAt(expr)
  if (kind === 'calc') {
    const assigns = eq === 1 && expr[0]!.t === 'sym' && VARIABLE.test(expr[0]!.v)
    const value = calculate(s, assigns ? expr.slice(2) : expr)
    const vars = assigns ? { ...s.vars, [(expr[0] as { v: string }).v]: value } : s.vars
    return { ...s, vars, ans: value.kind === 'num' ? value : s.ans, view: view.back, line: { ...newLine(editOf(expr)), value } }
  }
  const side = (row: Row): ((x: number) => number) => (row.length ? compileRow(row, context(s)) : () => 0)
  const left = side(eq < 0 ? expr : expr.slice(0, eq))
  const right = side(eq < 0 ? [] : expr.slice(eq + 1))
  const x = solveFor((t) => left(t) - right(t), xOf(s.vars.x ?? num(0)) ?? 0)
  const lines = [{ nameTex: 'x', value: decimal(x) }, { nameTex: 'L{-}R', value: num(left(x) - right(x)) }]
  return { ...s, vars: { ...s.vars, x: decimal(x) }, view: { v: 'results', title: 'Solve', lines, at: 0, form: 0, back: view.back } }
}

function prompt(s: State, view: Extract<View, { v: 'prompt' }>, p: Press): State {
  const at = (next: Partial<typeof view>): State => ({ ...s, view: { ...view, ...next } })
  if (p.key === 'ac') return view.entry ? at({ entry: null }) : { ...s, view: view.back }
  if (p.key === 'eq') {
    if (view.entry?.root.length) {
      const vars = { ...s.vars, [view.names[view.at]!]: realOf(s, view.entry.root) }
      return { ...s, vars, view: { ...view, entry: null, at: Math.min(view.at + 1, view.names.length - 1) } }
    }
    return view.at < view.names.length - 1 ? at({ at: view.at + 1 }) : finishPrompt(s, view)
  }
  if (p.key === 'up' || p.key === 'down') {
    const next = view.at + (p.key === 'up' ? -1 : 1)
    return at({ at: Math.max(0, Math.min(view.names.length - 1, next)), entry: null })
  }
  return typeIntoEntry(s, p, view.entry, (entry) => at({ entry }))
}

/** Typing into a box: the calculator's keys, DEL and the cursor. */
function typeIntoEntry(s: State, p: Press, entry: Edit | null, keep: (entry: Edit) => State): State {
  if (isArrow(p.key)) return entry ? keep(move(entry, p.key)) : s
  if (p.key === 'del' && !p.shift) return entry ? keep(del(entry)) : s
  const typed = typedBy(s, p.model, p.key, p.shift, p.alpha)
  return typed ? keep(typed(entry ?? emptyEdit())) : s
}

// ---------- forms ----------

const SOLVED = ['simultaneous', 'polynomial', 'inequality', 'ratio', 'range', 'dist', 'distParams']
const DOWNWARDS = ['stats', 'distList', 'vector', 'table']

/** What a changed form changes elsewhere. */
function keep(s: State, form: Form): State {
  const next: State = { ...s, view: { v: 'form', form } }
  const values = (): number[][] => form.cells.map((row) => row.map((c) => xOf(c) ?? 0))
  if (form.id === 'stats') next.stats = { ...s.stats, cells: form.cells.filter((row) => row.some((c) => c !== null)) }
  if (form.id === 'matrix') next.matrices = { ...s.matrices, [form.arg!]: values() }
  if (form.id === 'vector') next.vectors = { ...s.vectors, [form.arg!]: values().map((r) => r[0]!) }
  if (form.id === 'distList') next.dist = { ...s.dist, xs: form.cells.filter((row) => row[0] !== null) }
  return next
}

function advance(form: Form): Form {
  const { row, col } = form.at
  const width = form.columns.length
  if (DOWNWARDS.includes(form.id)) {
    const grows = (form.id === 'stats' || form.id === 'distList') && row === form.cells.length - 1 && row < MAX_ROWS - 1
    const cells = grows ? [...form.cells, statistics.blankRow(width)] : form.cells
    return { ...form, cells, at: { row: Math.min(row + 1, cells.length - 1), col } }
  }
  if (col + 1 < width) return { ...form, at: { row, col: col + 1 } }
  return row + 1 < form.cells.length ? { ...form, at: { row: row + 1, col: 0 } } : form
}

function commit(s: State, form: Form): State {
  const value = realOf(s, form.entry!.root)
  const { row, col } = form.at
  let cells = form.cells.map((r, i) => (i === row ? r.map((c, j) => (j === col ? value : c)) : r))
  if (form.id === 'table') {
    if (col !== 0) return { ...s, view: { v: 'form', form: { ...form, entry: null } } }
    cells = cells.map((r, i) => (i !== row ? r : form.columns[1] === 'P' ? r : solvers.tableRow(s, xOf(value)!)))
  }
  if (form.id === 'stats' && form.columns.at(-1) === 'Freq' && cells[row]!.at(-1) === null) {
    cells = cells.map((r, i) => (i === row ? [...r.slice(0, -1), num(1)] : r))
  }
  return keep(s, advance({ ...form, cells, entry: null }))
}

function leaveForm(s: State, form: Form): State {
  if (form.id === 'stats' || form.id === 'matrix' || form.id === 'vector') return { ...s, view: { v: 'line' }, line: newLine() }
  return home(s)
}

function inForm(s: State, form: Form, p: Press): State {
  const view = (next: Partial<Form>): State => ({ ...s, view: { v: 'form', form: { ...form, ...next } } })
  const { row, col } = form.at
  if (p.key === 'ac') return form.entry ? view({ entry: null }) : leaveForm(s, form)
  if (p.key === 'optn') return { ...s, menu: { id: 'options', at: 0 } }
  if (p.key === 'eq') {
    if (form.entry?.root.length) return commit(s, form)
    const last = row === form.cells.length - 1 && col === form.columns.length - 1
    if (form.id === 'distList' && form.cells[row]![0] === null) return { ...s, view: solvers.parameterForm(form.arg!) }
    if (SOLVED.includes(form.id) && last) return { ...s, view: solvers.solve(s, form, s.view) }
    return view(advance({ ...form, entry: null }))
  }
  if (isArrow(p.key) && !form.entry) {
    const [dr, dc] = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[p.key]!
    const within = (v: number, n: number): number => Math.max(0, Math.min(n - 1, v))
    return view({ at: { row: within(row + dr!, form.cells.length), col: within(col + dc!, form.columns.length) } })
  }
  if (p.key === 'del' && !p.shift && !form.entry) {
    if (form.id === 'stats' || form.id === 'distList') {
      const rest = form.cells.filter((_, i) => i !== row)
      const cells = rest.length ? rest : [statistics.blankRow(form.columns.length)]
      return keep(s, { ...form, cells, at: { row: Math.min(row, cells.length - 1), col } })
    }
    return view({ entry: emptyEdit() })
  }
  return typeIntoEntry(s, p, form.entry, (entry) => view({ entry }))
}

// ---------- other screens ----------

function inFunction(s: State, view: Extract<View, { v: 'function' }>, p: Press): State {
  const at = (edit: Edit): State => ({ ...s, view: { ...view, edit } })
  if (p.key === 'ac') return at(emptyEdit())
  if (p.key === 'optn') return { ...s, menu: { id: 'options', at: 0 } }
  if (p.key === 'eq') {
    const row = view.edit.root
    // Fails now, where it can be put right, rather than when the table is made.
    if (row.length) compileRow(row, context(s))
    const functions: [Row, Row] = view.which === 0 ? [row, s.functions[1]] : [s.functions[0], row]
    const next: State = { ...s, functions }
    if (view.which === 0 && !row.length) return next
    if (view.which === 0 && s.settings.twoFunctions) return { ...next, view: { v: 'function', which: 1, edit: editOf(functions[1]) } }
    return { ...next, view: solvers.rangeForm() }
  }
  if (isArrow(p.key)) return at(move(view.edit, p.key))
  if (p.key === 'del' && !p.shift) return at(del(view.edit))
  const typed = typedBy(s, p.model, p.key, p.shift, p.alpha)
  return typed ? at(typed(view.edit)) : s
}

function inLine(s: State, p: Press): State {
  const { key, shift, alpha } = p
  const { line } = s
  if (s.mode === 'base' && !shift && !alpha && key in BASE_KEYS) return { ...s, base: BASE_KEYS[key]! }
  if (key === 'eq') {
    if (!shift) return execute({ ...s, line: { ...line, value: null } })
    const done = execute({ ...s, line: { ...line, value: null } })
    const all = done.line.value ? forms(done.line.value, formatSettings(done)) : []
    return withLine(done, { show: { as: 'form', index: Math.max(0, all.findIndex((f) => f.id === 'decimal')) } })
  }
  if (key === 'ac') return { ...s, undo: line.edit, recall: null, line: newLine() }
  // Undoing again puts the change back.
  if (key === 'del' && alpha && p.model === 'gcse') return s.undo ? { ...s, undo: line.edit, recall: null, line: newLine(s.undo) } : s
  if (key === 'optn') return { ...s, menu: { id: 'options', at: 0 } }
  if (isArrow(key)) {
    if (line.value || line.error) {
      if (key === 'left') return { ...s, recall: null, line: newLine(editOf(line.edit.root)) }
      if (key === 'right') return { ...s, recall: null, line: newLine(toStart(line.edit)) }
      return line.value ? showHistory(s, key === 'up' ? -1 : 1) : s
    }
    if (!line.edit.root.length && (key === 'up' || key === 'down')) return showHistory(s, key === 'up' ? -1 : 1)
    return withLine(s, { edit: move(line.edit, key) })
  }
  if (key === 'del') {
    if (shift) return { ...s, overwrite: !s.overwrite }
    if (line.value || line.error) return { ...s, recall: null, line: newLine(editOf(line.edit.root)) }
    return { ...withLine(s, { edit: del(line.edit) }), undo: line.edit }
  }
  if (key === 'sd' && !alpha) return toggleForm(s, shift)
  if (key === 'sto' && !alpha) return shift ? { ...s, menu: { id: 'recall', at: 0 } } : { ...s, storing: true }
  if (key === 'mplus' && !alpha) return memory(s, shift ? -1 : 1)
  if (key === 'calc' && !alpha) return shift ? startSolve(s) : startCalc(s)
  if (key === 'eng' && !alpha) {
    if (s.mode === 'complex') return typeIntoLine(s, (e) => insert(e, shift ? '∠' : 'i'), p)
    return engineering(s, shift ? -1 : 1)
  }
  if (key === 'dms' && !alpha && s.mode !== 'base') {
    if (shift) return factors(s)
    if (line.value?.kind === 'num') return withLine(s, { show: line.show.as === 'dms' ? { as: 'form', index: 0 } : { as: 'dms' } })
  }
  const typed = typedBy(s, p.model, key, shift, alpha)
  return typed ? typeIntoLine(s, typed, p) : s
}

// ---------- menus ----------

/** Put something into whatever is being typed, going back to the calculation line if nothing is. */
function typeAnywhere(s: State, typed: Typed): State {
  const { view } = s
  if (view.v === 'form') return { ...s, view: { v: 'form', form: { ...view.form, entry: typed(view.form.entry ?? emptyEdit()) } } }
  if (view.v === 'function') return { ...s, view: { ...view, edit: typed(view.edit) } }
  if (view.v === 'prompt') return { ...s, view: { ...view, entry: typed(view.entry ?? emptyEdit()) } }
  const base = view.v === 'line' ? s : { ...s, view: { v: 'line' as const } }
  const value = base.line.value
  return { ...base, line: value ? newLine(typed(emptyEdit())) : { ...base.line, error: null, edit: typed(base.line.edit) } }
}

const rows = (row: Row): Typed => (e) => row.reduce((edit, n) => (n.t === 'sym' ? insert(edit, n.v) : edit), e)

function act(s: State, action: string): State {
  const [name, ...rest] = action.split(':') as [string, ...string[]]
  const arg = rest.join(':')
  const closed: State = { ...s, menu: null }
  const settings = (next: Partial<State['settings']>): State => ({ ...closed, settings: { ...s.settings, ...next } })
  switch (name) {
    case 'menu': return { ...s, menu: { id: rest[0]!, at: 0, arg: rest[1] === undefined ? undefined : rest.slice(1).join('.') } }
    case 'mode': return enter(closed, arg as ModeId)
    case 'token': return typeAnywhere(closed, (e) => insert(e, arg))
    case 'template': return typeAnywhere(closed, (e) => insertTemplate(e, arg as 'abs'))
    case 'value': return typeAnywhere(closed, rows(numberRow(Number(arg))))
    case 'engineer': return typeAnywhere(closed, rows(fromString(`×10^${ENGINEER_SYMBOLS[Number(arg)]![1]}`)))
    case 'constant': {
      const [group, item] = arg.split('.').map(Number) as [number, number]
      return typeAnywhere(closed, rows(numberRow(CONSTANTS[group]!.items[item]![1])))
    }
    case 'convert': {
      const [group, item] = arg.split('.').map(Number) as [number, number]
      const change = CONVERSIONS[group]!.items[item]![1]
      // The conversion applies to everything typed so far.
      const had = closed.line.value ? fromString('Ans') : closed.line.edit.root
      const open = had.length > 1 || change.includes(')')
      const suffix = fromString(change.replace(')', open ? ')' : ''))
      const root = [...(open ? fromString('(') : []), ...had, ...(open && !change.includes(')') ? fromString(')') : []), ...suffix]
      return { ...closed, view: { v: 'line' }, line: newLine(editOf(root)) }
    }
    case 'show': {
      const next = settings({ complexForm: arg as 'rect' | 'polar' })
      return next.line.edit.root.length ? execute({ ...next, line: { ...next.line, value: null } }) : next
    }
    case 'output': return settings({ mathOutput: arg as 'math' | 'decimal' })
    case 'angle': return settings({ angle: arg as 'deg' })
    case 'fix':
    case 'sci': return settings({ notation: { mode: name, n: Number(arg) } })
    case 'norm': return settings({ notation: { mode: arg === '2' ? 'norm2' : 'norm1' } })
    case 'fraction': return settings({ fraction: arg as 'd/c' })
    case 'complex': return settings({ complexForm: arg as 'rect' })
    case 'functions': return settings({ twoFunctions: arg === '2' })
    case 'frequency': {
      // The columns change, so the data starts again.
      const next = settings({ frequency: arg === 'on' })
      const cleared = { ...next, stats: { ...next.stats, cells: [] } }
      return cleared.mode === 'stats' ? { ...cleared, view: statistics.editor(cleared) } : cleared
    }
    case 'reset': {
      if (arg === 'setup') return { ...closed, settings: DEFAULT_SETTINGS }
      if (arg === 'memory') return { ...closed, vars: {}, ans: null, matrices: {}, vectors: {}, history: [], line: newLine() }
      return initialState()
    }
    case 'matrix': return { ...closed, view: solvers.matrixForm(arg, s.matrices[arg] ?? [[0, 0], [0, 0]]) }
    case 'size': {
      const [matrix, r, c] = arg.split(/[.:]/) as [string, string, string]
      const zero = Array.from({ length: Number(r) }, () => Array<number>(Number(c)).fill(0))
      return { ...closed, matrices: { ...s.matrices, [matrix]: zero }, view: solvers.matrixForm(matrix, zero) }
    }
    case 'vector': return { ...closed, view: solvers.vectorForm(arg, s.vectors[arg] ?? [0, 0]) }
    case 'vectorSize': {
      const [vector, n] = rest as [string, string]
      const zero = Array<number>(Number(n)).fill(0)
      return { ...closed, vectors: { ...s.vectors, [vector]: zero }, view: solvers.vectorForm(vector, zero) }
    }
    case 'type': {
      const next: State = { ...closed, stats: { type: arg as State['stats']['type'], cells: (arg === 'one') === (s.stats.type === 'one') ? s.stats.cells : [] } }
      return { ...next, view: statistics.editor(next) }
    }
    case 'stats': {
      if (arg === 'editor') return { ...closed, view: statistics.editor(closed) }
      const back: View = closed.view.v === 'results' ? closed.view.back : closed.view
      if (arg === 'estimate') return { ...closed, view: { v: 'prompt', kind: 'estimate', names: ['x'], at: 0, entry: null, expr: [], back } }
      return { ...closed, view: statistics.results(closed, arg as 'summary', back) }
    }
    case 'dist': {
      const [kind, how] = arg.split('.') as [string, string]
      return { ...closed, dist: { kind, list: how === 'list', xs: [] }, view: solvers.distributionForm(kind, how === 'list') }
    }
    case 'simultaneous': return { ...closed, view: solvers.simultaneousForm(Number(arg)) }
    case 'polynomial': return { ...closed, view: solvers.polynomialForm(Number(arg)) }
    case 'inequality': {
      const [degree, sign] = arg.split('.').map(Number) as [number, number]
      return { ...closed, view: solvers.inequalityForm(degree, sign) }
    }
    case 'ratio': return { ...closed, view: solvers.ratioForm(arg) }
    default: return closed
  }
}

const LETTER_KEYS: Record<string, string> = { neg: 'A', dms: 'B', inverse: 'C', sin: 'D', cos: 'E', tan: 'F' }

function inMenu(s: State, p: Press): State {
  const menu = menuFor(s, p.model)
  const at = s.menu!.at
  const choose = (i: number): State => (menu.items[i] ? act(s, menu.items[i]!.action) : s)
  if (p.key === 'ac') {
    // A mode that is only its menu keeps it up.
    const stuck = HOME_MENU[s.mode] && s.view.v === 'line'
    return stuck ? home(s) : { ...s, menu: null }
  }
  if (p.key === 'eq') return choose(at)
  if (isArrow(p.key)) {
    const step = { up: -menu.columns, down: menu.columns, left: -1, right: 1 }[p.key]
    return { ...s, menu: { ...s.menu!, at: Math.max(0, Math.min(menu.items.length - 1, at + step)) } }
  }
  // Recall lists letters by name, so their own keys pick them.
  const typed = s.menu!.id === 'recall' ? LETTERS[p.key] : /^[0-9]$/.test(p.key) ? p.key : LETTER_KEYS[p.key]
  const found = menu.items.findIndex((i) => i.key === typed)
  return found < 0 ? s : choose(found)
}

// ---------- the key itself ----------

const HOMES: Record<string, string> = { '7': 'constants', '8': 'conversions' }

function dispatch(s: State, p: Press): State {
  const { key, shift } = p
  if (key === 'menu') return { ...s, storing: false, menu: { id: shift ? 'setup' : 'main', at: 0 } }
  if (shift && key === '9') return { ...s, menu: { id: 'reset', at: 0 } }
  if (s.menu) return inMenu(s, p)
  if (p.model === 'alevel' && shift) {
    if (key in HOMES) return { ...s, menu: { id: HOMES[key]!, at: 0 } }
    if (key === '4' || key === '5') {
      const mode = key === '4' ? 'matrix' : 'vector'
      return s.mode === mode ? { ...s, menu: { id: 'options', at: 0 } } : enter(s, mode)
    }
  }
  const { view } = s
  switch (view.v) {
    case 'line': {
      if (s.storing) {
        const rest = { ...s, storing: false }
        if (key in LETTERS) return store(rest, LETTERS[key]!)
        return key === 'ac' || key === 'sto' ? rest : dispatch(rest, p)
      }
      return inLine(s, p)
    }
    case 'form': return inForm(s, view.form, p)
    case 'function': return inFunction(s, view, p)
    case 'prompt': return prompt(s, view, p)
    case 'results':
    case 'answer': {
      if (key === 'ac') return { ...s, view: view.back }
      if (view.v === 'results') {
        if (key === 'sd') return { ...s, view: { ...view, form: view.form + 1 } }
        if (key === 'up') return { ...s, view: { ...view, at: Math.max(0, view.at - 1) } }
        if (key === 'down' || (key === 'eq' && view.at < view.lines.length - 1)) {
          return { ...s, view: { ...view, at: Math.min(view.lines.length - 1, view.at + 1) } }
        }
        if (key === 'sto') return { ...s, storing: true }
        const stored = s.storing ? LETTERS[key] : undefined
        if (stored) return { ...s, storing: false, vars: { ...s.vars, [stored]: view.lines[view.at]!.value } }
      }
      if (key === 'eq' || isArrow(key)) return { ...s, view: view.back }
      return dispatch({ ...s, view: view.back }, p)
    }
  }
}

/** An error keeps what was being worked on: AC or an arrow goes back to it. */
function failed(before: State, error: CalcError['kind']): State {
  const s: State = { ...before, menu: null, storing: false }
  if (s.view.v === 'line') return { ...s, line: { ...s.line, value: null, error, note: null } }
  if (s.view.v === 'answer') return { ...s, view: { ...s.view, error } }
  const back: View = s.view.v === 'results' ? s.view.back : s.view
  const inputTex = s.view.v === 'function' ? toTex(s.view.edit, { cursor: false }) : ''
  return { ...s, view: { v: 'answer', inputTex, resultTex: null, error, back } }
}

export function press(s: State, model: Model, key: string): State {
  if (!s.on) return key === 'on' ? home({ ...s, on: true, shift: false, alpha: false }) : s
  if (key === 'shift') return { ...s, shift: !s.shift, alpha: false }
  if (key === 'alpha') return { ...s, alpha: !s.alpha, shift: false }
  const p: Press = { model, key, shift: s.shift, alpha: s.alpha }
  const next: State = { ...s, shift: false, alpha: false }
  if (key === 'on') return home(next)
  if (p.shift && key === 'ac') return { ...next, on: false }
  try {
    return budgeted(() => dispatch(next, p))
  } catch (e) {
    if (e instanceof CalcError) return failed(next, e.kind)
    // Too big for the whole-number arithmetic behind the exact forms.
    if (e instanceof RangeError) return failed(next, 'Math ERROR')
    throw e
  }
}
