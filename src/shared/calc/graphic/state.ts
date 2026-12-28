// The graphing model's state (plain JSON) and the data its graph screen draws.

import type { Edit } from '../editor'
import type { AngleUnit, Real, Value } from '../evaluate'
import type { Curve, CurveType, Plot, TRange, Window } from '../graphing'
import type { RegressionKind } from '../stats'

export type AppName = 'home' | 'run' | 'stats' | 'graph' | 'table' | 'equation'

export interface Setup {
  angle: AngleUnit
  notation: 'norm1' | 'norm2' | 'fix' | 'sci'
  digits: number
  complex: boolean
  mixed: boolean
  grid: boolean
  derivative: boolean
}

export interface RunLine {
  edit: Edit
  forms: string[]
}

export type MatrixView =
  | { view: 'list'; at: number }
  | { view: 'size'; name: string; size: number[]; at: number; entry: Edit | null }
  | { view: 'cells'; name: string; row: number; col: number; entry: Edit | null }

export interface RunState {
  edit: Edit
  /** The result on show, or null while typing. */
  done: { value: Value | null; forms: string[]; i: number } | null
  history: RunLine[]
  /** Which history line is on show. */
  at: number
  store: null | { to: string | null }
  solving: boolean
  matrix: MatrixView | null
}

export interface Func {
  type: CurveType
  edit: Edit
  /** y(t) of a parametric pair. */
  edit2: Edit
  on: boolean
  colour: number
}

export type SolveOp = 'root' | 'max' | 'min' | 'yicept' | 'intersect' | 'ycal' | 'xcal' | 'area'

export interface Point {
  x: number
  y: number
}

export type PlotMode =
  | { mode: 'view' }
  | { mode: 'zoom' }
  | { mode: 'sketch' }
  | { mode: 'gsolve'; page: number }
  | { mode: 'trace'; curve: number; at: number; entry: Edit | null }
  | { mode: 'tangent'; normal: boolean; curve: number; at: number }
  | { mode: 'box'; x: number; y: number; first: Point | null }
  | { mode: 'pick'; op: SolveOp; curve: number; first: number | null }
  | { mode: 'found'; curve: number; other: number | null; points: Point[]; i: number }
  | { mode: 'ask'; op: 'ycal' | 'xcal'; curve: number; entry: Edit | null }
  | { mode: 'limits'; curve: number; lower: number | null; at: number; entry: Edit | null }
  | { mode: 'shaded'; curve: number; a: number; b: number; value: number }

export interface Sketch {
  /** The line through (x, y) with this slope; null slope is vertical. */
  x: number
  y: number
  slope: number | null
}

export interface GraphState {
  view: 'list' | 'plot' | 'window'
  funcs: Func[]
  at: number
  /** Which of a parametric pair: 0 is x(t), 1 is y(t). */
  part: number
  draft: Edit | null
  /** The page of function types being offered, or null. */
  types: number | null
  window: Window
  previous: Window | null
  /** null: one turn, in the current angle unit. */
  t: TRange | null
  windowAt: number
  windowEntry: Edit | null
  windowFrom: 'list' | 'plot'
  plot: PlotMode
  sketches: Sketch[]
  message: string | null
}

export interface TableState {
  view: 'list' | 'set' | 'table'
  start: number
  end: number
  step: number
  at: number
  entry: Edit | null
  row: number
  col: number
}

export interface Line {
  nameTex: string
  valueTex: string
}

export type DistKind = 'npd' | 'ncd' | 'invn' | 'bpd' | 'bcd' | 'ppd' | 'pcd'

export interface StatsState {
  view: 'lists' | 'set' | 'results' | 'scatter' | 'form'
  menu: null | 'calc' | 'reg' | 'dist' | 'norm' | 'binm' | 'poisn'
  page: number
  lists: number[][]
  row: number
  col: number
  entry: Edit | null
  /** Which lists are x, y and the frequencies (0: none), counting from 1. */
  use: { x: number; y: number; freq: number }
  at: number
  title: string
  lines: Line[]
  fit: { kind: RegressionKind; a: number; b: number; c: number } | null
  /** The scatter plot is being drawn with the fitted curve. */
  curve: boolean
  dist: { kind: DistKind; values: number[] } | null
}

export interface EquationState {
  view: 'menu' | 'size' | 'grid' | 'results' | 'solver'
  kind: 'siml' | 'poly'
  n: number
  cells: Real[][]
  row: number
  col: number
  entry: Edit | null
  lines: Line[]
  at: number
  back: 'grid' | 'solver'
  equation: Edit
}

export interface State {
  app: AppName
  off: boolean
  shift: boolean
  alpha: boolean
  lock: boolean
  error: string | null
  setup: Setup
  /** SET UP open, at this row. */
  setupAt: number | null
  vars: Partial<Record<string, Value>>
  ans: Value
  matrices: Partial<Record<string, number[][]>>
  optn: null | { group: string | null }
  /** The VARS list open, at this row. */
  varsAt: number | null
  /** SHIFT 2 pressed: waiting for the letter of a matrix. */
  mat: boolean
  home: number
  seed: number
  run: RunState
  graph: GraphState
  table: TableState
  stats: StatsState
  equation: EquationState
}

export interface ListRow {
  name: string
  tex: string
  colour: number
  on: boolean
  current: boolean
}

export type GraphData =
  | { view: 'list'; title: string; rows: ListRow[]; aria: string }
  | (Plot & {
      view: 'plot'
      grid: boolean
      curves: Curve[]
      points: (Point & { colour: number; dot?: boolean })[]
      shade: number[][]
      cursor: Point | null
      /** Zoom box: left, top, right, bottom. */
      box: number[] | null
      heading: { tex: string; colour: number } | null
      readout: string[]
      aria: string
    })
