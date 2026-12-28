// The whole of a GCSE or A Level calculator, JSON-serialisable.

import { emptyEdit, type Edit, type Row } from '../editor'
import type { CalcErrorKind } from '../exact'
import type { AngleUnit, Value } from '../evaluate'
import type { FormatSettings } from '../format'
import type { Base } from '../numeric'
import type { RegressionKind } from '../stats'

export type Model = 'gcse' | 'alevel'

export type ModeId =
  | 'calc' | 'complex' | 'base' | 'matrix' | 'vector' | 'stats' | 'dist' | 'table' | 'equation' | 'inequality' | 'ratio'

export interface Settings {
  angle: AngleUnit
  notation: FormatSettings['notation']
  mathOutput: 'math' | 'decimal'
  fraction: 'd/c' | 'ab/c'
  complexForm: 'rect' | 'polar'
  frequency: boolean
  twoFunctions: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  angle: 'deg', notation: { mode: 'norm1' }, mathOutput: 'math', fraction: 'd/c', complexForm: 'rect',
  frequency: false, twoFunctions: true
}

/** How the answer on the calculation line is being shown. */
export type Show =
  | { as: 'form'; index: number }
  | { as: 'eng'; exponent: number }
  | { as: 'fact'; tex: string }
  | { as: 'dms' }

export interface Line {
  edit: Edit
  value: Value | null
  error: CalcErrorKind | null
  show: Show
  /** Said under the working, e.g. "Ans→A". */
  note: string | null
}

export const newLine = (edit: Edit = emptyEdit()): Line => ({ edit, value: null, error: null, show: { as: 'form', index: 0 }, note: null })

/** 'error' marks a table entry with no value. */
export type Cell = Value | 'error' | null

export type FormId =
  | 'stats' | 'matrix' | 'vector' | 'simultaneous' | 'polynomial' | 'inequality' | 'ratio'
  | 'range' | 'table' | 'dist' | 'distList' | 'distParams'

export interface Form {
  id: FormId
  title: string | null
  columns: string[]
  /** Row names; rows are numbered when null. */
  heads: string[] | null
  cells: Cell[][]
  at: { row: number; col: number }
  entry: Edit | null
  /** Which matrix, inequality sign and so on. */
  arg?: string
}

export type View =
  | { v: 'line' }
  | { v: 'form'; form: Form }
  | { v: 'results'; title: string | null; lines: { nameTex: string; value: Value }[]; at: number; form: number; back: View }
  | { v: 'answer'; inputTex: string; resultTex: string | null; error: CalcErrorKind | null; back: View }
  | { v: 'function'; which: 0 | 1; edit: Edit }
  | { v: 'prompt'; kind: 'calc' | 'solve' | 'estimate'; names: string[]; at: number; entry: Edit | null; expr: Row; back: View }

export interface State {
  on: boolean
  shift: boolean
  alpha: boolean
  /** STO has been pressed and a letter is awaited. */
  storing: boolean
  /** Typing replaces what is after the cursor (SHIFT DEL). */
  overwrite: boolean
  /** The working before the last change to it, for ALPHA DEL. */
  undo: Edit | null
  mode: ModeId
  settings: Settings
  base: Base
  vars: Record<string, Value>
  ans: Value | null
  matrices: Record<string, number[][]>
  vectors: Record<string, number[]>
  line: Line
  history: { row: Row; value: Value }[]
  /** Which history entry is showing. */
  recall: number | null
  menu: { id: string; at: number; arg?: string } | null
  view: View
  stats: { type: RegressionKind | 'one'; cells: Cell[][] }
  functions: [Row, Row]
  dist: { kind: string; list: boolean; xs: Cell[][] }
}

export function initialState(): State {
  return {
    on: true, shift: false, alpha: false, storing: false, overwrite: false, undo: null,
    mode: 'calc', settings: DEFAULT_SETTINGS, base: 'dec',
    vars: {}, ans: null, matrices: {}, vectors: {},
    line: newLine(), history: [], recall: null, menu: null, view: { v: 'line' },
    stats: { type: 'one', cells: [] }, functions: [[], []],
    dist: { kind: 'npd', list: false, xs: [] }
  }
}
