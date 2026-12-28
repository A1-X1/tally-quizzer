// What the parts of the on-screen calculator agree on. Everything in src/shared/calc is pure:
// a calculator is a state, and pressing a key gives the next one.

/** gcse: scientific. alevel: advanced scientific. graphic: graphing. */
export type CalcModel = 'gcse' | 'alevel' | 'graphic'

export const CALC_MODELS: { id: CalcModel; label: string; description: string }[] = [
  { id: 'gcse', label: 'GCSE scientific', description: 'Fractions, surds, trig, statistics and tables.' },
  { id: 'alevel', label: 'A Level scientific', description: 'Adds calculus, equations, complex numbers, matrices and distributions.' },
  { id: 'graphic', label: 'Graphing', description: 'Colour screen for graphs, with roots, intersections and areas.' }
]

/** A key as printed. `row` and `col` place it on the model's grid, in key widths; fractions are allowed. */
export interface KeyDef {
  id: string
  /** What is printed on it: plain text, or TeX when `tex` is set. */
  label: string
  tex?: boolean
  /** For screen readers, e.g. "square root". */
  name: string
  /** Printed above it: after SHIFT and after ALPHA. */
  shift?: string
  alpha?: string
  shiftTex?: boolean
  row: number
  col: number
  w?: number
  h?: number
  /** How it looks: number keys, function keys, DEL and AC, SHIFT, ALPHA, arrows, soft keys, = or EXE. */
  look: 'number' | 'function' | 'delete' | 'shift' | 'alpha' | 'pad' | 'soft' | 'equals' | 'operator' | 'menu'
  /** Computer keys that press it, as KeyboardEvent.key. */
  keys?: string[]
}

/** What is on the display. */
export type Screen =
  /** Natural display: the working in TeX (with a cursor), and the answer. */
  | { kind: 'calc'; indicators: string[]; inputTex: string; resultTex: string | null; error: string | null; soft?: string[] }
  /** A list to choose from, or lines of text. */
  | { kind: 'menu'; indicators: string[]; title: string | null; items: { key: string; label: string; on?: boolean }[]; columns: number; soft?: string[] }
  /** Boxes to fill: table ranges, statistics lists, matrices, coefficients. */
  | {
      kind: 'grid'
      indicators: string[]
      title: string | null
      columns: string[]
      rows: { head: string; cells: string[] }[]
      at: { row: number; col: number } | null
      /** What is being typed into the cell, in TeX. */
      entryTex: string | null
      soft?: string[]
    }
  /** Named results, such as x₁ = 2, in TeX. */
  | { kind: 'results'; indicators: string[]; title: string | null; lines: { nameTex: string; valueTex: string }[]; at: number; soft?: string[] }
  /** The graphing model's plot, drawn by GraphScreen. `plot` is that module's own data. */
  | { kind: 'graph'; indicators: string[]; plot: unknown; message: string | null; soft?: string[] }
  | { kind: 'off' }

export interface Machine<S> {
  model: CalcModel
  layout: KeyDef[]
  /** Size of the key grid, in key widths and rows. */
  grid: { cols: number; rows: number }
  init(): S
  press(s: S, key: string): S
  screen(s: S): Screen
}

/** The class on the cursor inside inputTex, written as \htmlClass{calc-cursor}{…}. */
export const CURSOR_CLASS = 'calc-cursor'
