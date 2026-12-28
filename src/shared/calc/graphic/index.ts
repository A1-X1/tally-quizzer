// The graphing calculator: the main menu, SHIFT and ALPHA, SET UP, OPTN, VARS and which
// application gets each key.

import * as E from '../editor'
import { budgeted, CalcError, numberOf, realValue } from '../evaluate'
import type { Machine, Screen } from '../types'
import { equationScreen, initialEquation, pressEquation } from './equation'
import { graphScreen, initialGraph, pressGraph, shiftedSoft } from './graph'
import { ALPHA, apply, plain, type Op, type Press } from './input'
import { grid, layout } from './layout'
import { initialRun, inserted, insertedToken, MATRIX_NAMES, pressRun, runScreen } from './run'
import type { AppName, Setup, State } from './state'
import { initialStats, pressStats, statsScreen } from './stats'
import { initialTable, pressTable, tableScreen } from './table'

export type { State } from './state'

const APPS: [AppName, string][] = [['run', 'Run-Matrix'], ['stats', 'Statistics'], ['graph', 'Graph'], ['table', 'Table'], ['equation', 'Equation']]
const KEY_IDS = new Set(layout.map((k) => k.id))
const VARIABLES = ['A', 'B', 'C', 'D', 'E', 'F', 'M', 'x', 'y']

function init(): State {
  return {
    app: 'home',
    off: false,
    shift: false,
    alpha: false,
    lock: false,
    error: null,
    setup: { angle: 'deg', notation: 'norm1', digits: 0, complex: false, mixed: false, grid: false, derivative: true },
    setupAt: null,
    vars: {},
    ans: realValue(0),
    matrices: {},
    optn: null,
    varsAt: null,
    mat: false,
    home: 0,
    seed: 1 + Math.floor(Math.random() * 2147483000),
    run: initialRun(),
    graph: initialGraph(),
    table: initialTable(),
    stats: initialStats(),
    equation: initialEquation()
  }
}

// ---------- typing from OPTN and VARS ----------

/** Where an expression can be typed, if anywhere. */
function target(s: State): 'run' | 'list' | 'solver' | null {
  if (s.app === 'run') return s.run.matrix ? null : 'run'
  if (s.app === 'graph') return s.graph.view === 'list' && s.graph.types === null ? 'list' : null
  if (s.app === 'table') return s.table.view === 'list' && s.graph.types === null ? 'list' : null
  return s.app === 'equation' && s.equation.view === 'solver' && s.equation.row === 0 ? 'solver' : null
}

function type(s: State, op: Op): State {
  switch (target(s)) {
    case 'run': return inserted(s, op)
    case 'list': return { ...s, graph: { ...s.graph, draft: apply(s.graph.draft ?? E.emptyEdit(), op) } }
    case 'solver': return { ...s, equation: { ...s.equation, equation: apply(s.equation.equation, op) } }
    default: return s
  }
}

// ---------- OPTN ----------

type Item = [string, Op | 'mat' | 'solven' | null]

const token = (v: string): Op => ({ t: 'token', v })
const fnItem = (name: string): Item => [name, token(`${name}(`)]
const none: Item = ['', null]

function group(s: State, name: string): Item[] {
  const run = target(s) === 'run'
  switch (name) {
    case 'MAT': return [['Mat', 'mat'], fnItem('Det'), fnItem('Trn'), ['Iden', token('Identity(')]]
    case 'CALC': return [
      ['d/dx', { t: 'tpl', kind: 'diff' }], ['∫dx', { t: 'tpl', kind: 'int' }], ['Σ(', { t: 'tpl', kind: 'sum' }],
      run ? ['SolvN', 'solven'] : none, ['logab', { t: 'tpl', kind: 'logb' }]
    ]
    case 'PROB': return [['x!', token('!')], ['nPr', token('nPr')], ['nCr', token('nCr')], ['Ran#', token('Ran#')], ['RanInt', token('RanInt#(')]]
    case 'HYP': return [
      fnItem('sinh'), fnItem('cosh'), fnItem('tanh'),
      ['sinh⁻¹', token('asinh(')], ['cosh⁻¹', token('acosh(')], ['tanh⁻¹', token('atanh(')]
    ]
    case 'NUM': return [fnItem('Abs'), fnItem('Int'), fnItem('Rnd'), fnItem('Intg'), fnItem('GCD'), fnItem('LCM')]
    case 'CPLX': return [['i', token('i')], ['∠', token('∠')], fnItem('Abs'), fnItem('Arg'), ['Conj', token('Conjg(')]]
    default: return []
  }
}

const groups = (s: State): string[] => (target(s) === 'run' ? ['MAT', 'CALC', 'PROB', 'HYP', 'NUM', 'CPLX'] : ['', 'CALC', 'PROB', 'HYP', 'NUM', ''])

function optnSoft(s: State): string[] | undefined {
  if (!s.optn) return undefined
  const labels = s.optn.group ? group(s, s.optn.group).map(([l]) => l) : groups(s)
  return Array.from({ length: 6 }, (_, i) => labels[i] ?? '')
}

function pressOptn(s: State, k: Press): State | null {
  const open = s.optn!
  if (k.id === 'exit') return { ...s, optn: open.group ? { group: null } : null }
  if (k.id === 'optn' || k.id === 'ac') return { ...s, optn: null }
  if (!/^f[1-6]$/.test(k.id) || k.shift) return null
  const i = Number(k.id[1]) - 1
  if (!open.group) return groups(s)[i] ? { ...s, optn: { group: groups(s)[i]! } } : s
  const what = group(s, open.group)[i]?.[1]
  if (!what) return s
  const closed: State = { ...s, optn: null }
  if (what === 'mat') return { ...closed, mat: true }
  if (what === 'solven') return { ...closed, run: { ...closed.run, solving: true, done: null, edit: closed.run.done ? E.emptyEdit() : closed.run.edit } }
  return type(closed, what)
}

// ---------- SET UP ----------

interface SetupRow {
  name: string
  options: string[]
  value(s: Setup): number
  set(i: number): Partial<Setup>
}

const ANGLES = ['deg', 'rad', 'gra'] as const
const NOTATIONS = ['norm1', 'norm2', 'fix', 'sci'] as const
const toggle = (name: string, key: 'complex' | 'grid' | 'derivative', options = ['Off', 'On']): SetupRow => ({
  name, options, value: (s) => Number(s[key]), set: (i) => ({ [key]: i === 1 })
})

const SETUP_ROWS: SetupRow[] = [
  { name: 'Angle', options: ['Deg', 'Rad', 'Gra'], value: (s) => ANGLES.indexOf(s.angle), set: (i) => ({ angle: ANGLES[i]! }) },
  { name: 'Display', options: ['Norm1', 'Norm2', 'Fix', 'Sci'], value: (s) => NOTATIONS.indexOf(s.notation), set: (i) => ({ notation: NOTATIONS[i]! }) },
  toggle('Complex mode', 'complex', ['Real', 'a+bi']),
  toggle('Grid', 'grid'),
  toggle('Derivative', 'derivative')
]

function pressSetup(s: State, k: Press): State {
  const at = s.setupAt!
  const row = SETUP_ROWS[at]!
  if (k.id === 'exit' || k.id === 'exe' || k.id === 'ac') return { ...s, setupAt: null }
  if (k.id === 'up' || k.id === 'down') return { ...s, setupAt: (at + (k.id === 'up' ? SETUP_ROWS.length - 1 : 1)) % SETUP_ROWS.length }
  const i = /^f[1-6]$/.test(k.id) ? Number(k.id[1]) - 1 : -1
  if (i >= 0 && i < row.options.length) return { ...s, setup: { ...s.setup, ...row.set(i) } }
  if (/^[0-9]$/.test(k.id) && row.name === 'Display') return { ...s, setup: { ...s.setup, digits: Number(k.id) } }
  return s
}

// ---------- keys ----------

function quit(s: State): State {
  return {
    ...s,
    optn: null,
    setupAt: null,
    varsAt: null,
    mat: false,
    run: { ...s.run, matrix: null, store: null, solving: false },
    graph: { ...s.graph, view: 'list', types: null, draft: null, message: null, windowEntry: null },
    table: { ...s.table, view: 'list', entry: null },
    stats: { ...s.stats, view: 'lists', menu: null, entry: null },
    equation: { ...s.equation, view: 'menu', entry: null, at: 0, row: 0 }
  }
}

function open(s: State, i: number): State {
  return { ...quit(s), app: APPS[i]![0], home: i }
}

function pressHome(s: State, k: Press): State {
  if (/^[1-5]$/.test(k.id) && !k.shift) return open(s, Number(k.id) - 1)
  if (k.id === 'exe') return open(s, s.home)
  const by: Record<string, number> = { left: -1, right: 1, up: -3, down: 3 }
  const d = by[k.id]
  return d === undefined ? s : { ...s, home: Math.max(0, Math.min(APPS.length - 1, s.home + d)) }
}

function dispatch(s: State, k: Press): State {
  if (k.id === 'menu') {
    if (k.shift) return { ...s, setupAt: 0, optn: null, varsAt: null }
    return { ...quit(s), app: 'home' }
  }
  if (k.id === 'ac' && k.shift) return { ...quit(s), off: true, lock: false, alpha: false }
  if (k.id === 'exit' && k.shift) return quit(s)
  if (s.setupAt !== null) return pressSetup(s, k)
  if (k.shift && /^f[1-6]$/.test(k.id)) return shiftedSoft({ ...s, optn: null, varsAt: null, mat: false }, k.id)
  if (s.varsAt !== null) {
    if (k.id === 'up' || k.id === 'down') return { ...s, varsAt: (s.varsAt + (k.id === 'up' ? VARIABLES.length - 1 : 1)) % VARIABLES.length }
    if (k.id === 'exe') return type({ ...s, varsAt: null }, token(VARIABLES[s.varsAt]!))
    if (k.id === 'exit' || k.id === 'ac' || k.id === 'vars') return { ...s, varsAt: null }
    return dispatch({ ...s, varsAt: null }, k)
  }
  if (s.mat) {
    const letter = ALPHA[k.id]
    const cleared: State = { ...s, mat: false }
    if (letter && MATRIX_NAMES.includes(letter) && s.app === 'run') return insertedToken(cleared, `Mat${letter}`)
    return dispatch(cleared, k)
  }
  if (s.optn) {
    const out = pressOptn(s, k)
    if (out) return out
  }
  if (k.id === 'optn') return target(s) ? { ...s, optn: { group: null } } : s
  if (k.id === 'vars') return target(s) ? { ...s, varsAt: 0, optn: null } : s
  if (k.id === '2' && k.shift) return target(s) === 'run' ? { ...s, mat: true } : s
  switch (s.app) {
    case 'home': return pressHome(s, k)
    case 'run': return pressRun(s, k)
    case 'graph': return pressGraph(s, k)
    case 'table': return pressTable(s, k)
    case 'stats': return pressStats(s, k)
    case 'equation': return pressEquation(s, k)
  }
}

const CLEARS = new Set(['ac', 'exit', 'exe', 'up', 'down', 'left', 'right'])

/** One key. Calculation errors are shown; anything else is a bug and is thrown. */
export function step(s: State, id: string): State {
  if (!KEY_IDS.has(id)) return s
  if (s.off) return id === 'ac' && !s.shift ? { ...s, off: false, app: 'home' } : s
  if (id === 'shift') return { ...s, shift: !s.shift, alpha: false, lock: false }
  if (id === 'alpha') {
    if (s.shift) return { ...s, shift: false, alpha: true, lock: true }
    return { ...s, alpha: !s.alpha, lock: false }
  }
  const k: Press = { id, shift: s.shift, alpha: s.alpha }
  const used: State = { ...s, shift: false, alpha: s.lock, error: null }
  if (s.error !== null && CLEARS.has(id)) {
    return id === 'ac' && s.app === 'run' ? pressRun(used, k) : used
  }
  try {
    return budgeted(() => dispatch(used, k))
  } catch (e) {
    if (e instanceof CalcError) return { ...used, error: e.kind }
    throw e
  }
}

// ---------- screen ----------

function screen(s: State): Screen {
  if (s.off) return { kind: 'off' }
  const angle = { deg: 'Deg', rad: 'Rad', gra: 'Gra' }[s.setup.angle]
  const indicators = [...(s.shift ? ['S'] : []), ...(s.alpha ? ['A'] : []), angle]
  const soft = optnSoft(s)
  const failed = (error: string): Screen => ({ kind: 'calc', indicators, inputTex: '', resultTex: null, error })
  if (s.error !== null) return failed(s.error)
  if (s.setupAt !== null) {
    const items = SETUP_ROWS.map((r, i) => ({
      key: r.name,
      label: `${r.options[r.value(s.setup)]}${r.name === 'Display' && s.setup.notation !== 'norm1' && s.setup.notation !== 'norm2' ? ` ${s.setup.digits}` : ''}`,
      on: i === s.setupAt
    }))
    const options = SETUP_ROWS[s.setupAt]!.options
    return { kind: 'menu', indicators, title: 'Set Up', items, columns: 1, soft: Array.from({ length: 6 }, (_, i) => options[i] ?? '') }
  }
  if (s.varsAt !== null) {
    const items = VARIABLES.map((name, i) => {
      const v = s.vars[name]
      return { key: name, label: !v ? '0' : v.kind === 'num' && !v.im ? plain(numberOf(v)) : '…', on: i === s.varsAt }
    })
    return { kind: 'menu', indicators, title: 'Variables', items, columns: 3 }
  }
  try {
    switch (s.app) {
      case 'home': {
        const items = APPS.map(([, label], i) => ({ key: String(i + 1), label, on: i === s.home }))
        return { kind: 'menu', indicators, title: 'Main Menu', items, columns: 3 }
      }
      case 'run': return runScreen(s, indicators, soft ?? ['MAT', '', '', '', '', ''])
      case 'graph': return graphScreen(s, indicators, soft)
      case 'table': return tableScreen(s, indicators, soft)
      case 'stats': return statsScreen(s, indicators)
      case 'equation': return equationScreen(s, indicators, soft)
    }
  } catch (e) {
    if (e instanceof CalcError) return failed(e.kind)
    throw e
  }
}

export const graphic: Machine<State> = {
  model: 'graphic',
  layout,
  grid,
  init,
  // The quiz must not fall over if a key ever finds a fault in here.
  press(s, key) {
    try {
      return step(s, key)
    } catch {
      return { ...s, shift: false, error: 'Math ERROR' }
    }
  },
  screen: (s) => budgeted(() => screen(s))
}
