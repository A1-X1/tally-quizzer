// The Graph application: the function list, the view window and everything on the graph screen.

import * as E from '../editor'
import type { Edit, Node, Row } from '../editor'
import { CalcError, compileRow, compileSlope, outOfTime } from '../evaluate'
import {
  autoWindow, buildPlot, INITIAL, niceStep, PLOT_H, PLOT_W, STANDARD, toPixel, toValue, trigWindow,
  type CurveInput, type CurveType, type Plot, type TRange, type Window
} from '../graphing'
import { findExtrema, findRoots, integrate } from '../numeric'
import type { Screen } from '../types'
import { apply, clampTo, context, cursorKey, opFor, orNaN, plain, rowText, texOf, tidy, typeInto, valueOf, type Press } from './input'
import { isHeavy } from './run'
import type { Func, GraphData, GraphState, PlotMode, Point, SolveOp, State } from './state'

export const FUNCTION_COUNT = 10
export const COLOUR_COUNT = 7

const emptyFunc = (i: number): Func => ({ type: 'y', edit: E.emptyEdit(), edit2: E.emptyEdit(), on: true, colour: i % COLOUR_COUNT })

export const initialGraph = (): GraphState => ({
  view: 'list',
  funcs: Array.from({ length: FUNCTION_COUNT }, (_, i) => emptyFunc(i)),
  at: 0,
  part: 0,
  draft: null,
  types: null,
  window: INITIAL,
  previous: null,
  t: null,
  windowAt: 0,
  windowEntry: null,
  windowFrom: 'list',
  plot: { mode: 'view' },
  sketches: [],
  message: null
})

const withGraph = (s: State, graph: Partial<GraphState>): State => ({ ...s, graph: { ...s.graph, ...graph } })

export const defined = (f: Func): boolean => !E.isEmpty(f.edit) && (f.type !== 'param' || !E.isEmpty(f.edit2))

const TYPE_NAMES: Record<CurveType, string> = { y: 'Y', x: 'X', gt: 'Y', lt: 'Y', ge: 'Y', le: 'Y', param: 'Par' }
const RELATION: Record<CurveType, string> = { y: '=', x: '=', gt: '>', lt: '<', ge: '\\ge ', le: '\\le ', param: '=' }
const isY = (f: Func): boolean => f.type !== 'x' && f.type !== 'param'
const funcName = (s: State, i: number): string => `${TYPE_NAMES[s.graph.funcs[i]!.type]}${i + 1}`

const rename = (row: Row, from: string, to: string): Row =>
  row.map((n): Node => (n.t === 'sym' ? (n.v === from ? { t: 'sym', v: to } : n) : { ...n, slots: n.slots.map((r) => rename(r, from, to)) }))

/** The independent variable is 'x' inside; x = f(y) shows it as Y and a parametric pair as T. */
function shown(f: Func, edit: Edit, cursor: boolean): string {
  const to = f.type === 'x' ? 'Y' : f.type === 'param' ? 'T' : null
  return texOf(to ? { ...edit, root: rename(edit.root, 'x', to) } : edit, cursor)
}

function compile(s: State, f: Func, edit: Edit): (v: number) => number {
  const row = f.type === 'x' ? rename(edit.root, 'y', 'x') : edit.root
  return compileRow(row, context(s, row))
}

const curveInput = (s: State, f: Func): CurveInput => ({
  type: f.type,
  f: orNaN(compile(s, f, f.edit)),
  g: f.type === 'param' ? orNaN(compile(s, f, f.edit2)) : undefined,
  colour: f.colour,
  heavy: isHeavy(f.edit.root) || isHeavy(f.edit2.root)
})

const active = (s: State): number[] => s.graph.funcs.flatMap((f, i) => (f.on && defined(f) ? [i] : []))
/** Curves G-Solve can work on. */
const solvable = (s: State): number[] => active(s).filter((i) => isY(s.graph.funcs[i]!))

const tRange = (s: State): TRange => {
  const turn = s.setup.angle === 'deg' ? 360 : s.setup.angle === 'gra' ? 400 : 2 * Math.PI
  return s.graph.t ?? { min: 0, max: turn, step: turn / 100 }
}

const validWindow = (w: Window): boolean =>
  [w.xmin, w.xmax, w.ymin, w.ymax].every((v) => Math.abs(v) < 1e12) && w.xmax - w.xmin > 1e-9 && w.ymax - w.ymin > 1e-9

// ---------- the function list (Graph and Table share it) ----------

function commit(s: State): State {
  const { draft, at, part, funcs } = s.graph
  if (!draft) return s
  const f = funcs[at]!
  if (!E.isEmpty(draft)) compile(s, f, draft)
  const next = funcs.map((old, i) => (i === at ? { ...old, on: true, [part ? 'edit2' : 'edit']: E.editOf(draft.root) } : old))
  return withGraph(s, { funcs: next, draft: null })
}

function moveRow(s: State, by: 1 | -1): State {
  const { at, part, funcs } = s.graph
  const two = (i: number): boolean => funcs[i]!.type === 'param'
  if (two(at) && part + by >= 0 && part + by <= 1) return withGraph(s, { part: part + by })
  const next = clampTo(at + by, 0, FUNCTION_COUNT - 1)
  return next === at ? s : withGraph(s, { at: next, part: by < 0 && two(next) ? 1 : 0 })
}

const TYPE_PAGES: [string, CurveType][][] = [
  [['Y=', 'y'], ['Par', 'param'], ['X=', 'x'], ['Y>', 'gt'], ['Y<', 'lt']],
  [['Y≥', 'ge'], ['Y≤', 'le']]
]

export function typeSoft(page: number): string[] {
  const labels = TYPE_PAGES[page]!.map(([l]) => l)
  return [...labels, ...Array<string>(5 - labels.length).fill(''), '▷']
}

/** Returns null for keys the list doesn't use, so each application can add its own. */
export function pressList(s: State, k: Press): State | null {
  const g = s.graph
  const f = g.funcs[g.at]!
  const change = (part: Partial<Func>): State => withGraph(s, { funcs: g.funcs.map((old, i) => (i === g.at ? { ...old, ...part } : old)) })

  if (g.types !== null) {
    if (k.id === 'exit' || k.id === 'ac') return withGraph(s, { types: null })
    if (k.id === 'f6') return withGraph(s, { types: 1 - g.types })
    const picked = /^f[1-5]$/.test(k.id) ? TYPE_PAGES[g.types]![Number(k.id[1]) - 1] : undefined
    return picked ? withGraph(change({ type: picked[1] }), { types: null, part: 0 }) : s
  }
  if (g.draft) {
    const moved = cursorKey(g.draft, k)
    // Up and down leave the line when the cursor has nowhere to go inside it.
    if (moved && (moved !== g.draft || (k.id !== 'up' && k.id !== 'down'))) return withGraph(s, { draft: moved })
    if (k.id === 'ac' || k.id === 'exit') return withGraph(s, { draft: null })
  }
  if (k.id === 'exe') {
    if (!g.draft) return moveRow(s, 1)
    return moveRow(commit(s), 1)
  }
  if (k.id === 'up' || k.id === 'down') return moveRow(commit(s), k.id === 'up' ? -1 : 1)
  if (k.id === 'left' || k.id === 'right') {
    const edit = g.part ? f.edit2 : f.edit
    if (E.isEmpty(edit)) return s
    return withGraph(s, { draft: k.id === 'left' ? E.editOf(edit.root) : { root: edit.root, path: [], pos: 0 } })
  }
  if (k.id === 'f1' && !k.shift) return change({ on: !f.on })
  if (k.id === 'f2' && !k.shift) return withGraph(change({ edit: E.emptyEdit(), edit2: E.emptyEdit(), on: true }), { draft: null })
  if (k.id === 'f3' && !k.shift) return withGraph(commit(s), { types: 0 })
  if (k.id === 'f4' && !k.shift) return change({ colour: (f.colour + 1) % COLOUR_COUNT })
  // X,θ,T types the independent variable whatever it is called here.
  const op = opFor(k)
  if (op) return withGraph(s, { draft: apply(g.draft ?? E.emptyEdit(), op) })
  return null
}

export function listData(s: State, title: string): GraphData {
  const g = s.graph
  const rows = g.funcs.flatMap((f, i) =>
    (f.type === 'param' ? [0, 1] : [0]).map((part) => {
      const current = i === g.at && part === g.part
      const edit = current && g.draft ? g.draft : part ? f.edit2 : f.edit
      const name = f.type === 'param' ? `${part ? 'Yt' : 'Xt'}${i + 1}` : `${TYPE_NAMES[f.type]}${i + 1}`
      const body = current || !E.isEmpty(edit) ? shown(f, edit, current) : ''
      return { name: `${name}${RELATION[f.type].replace('\\ge ', '≥').replace('\\le ', '≤')}`, tex: body, colour: f.colour, on: f.on && defined(f), current }
    })
  )
  const listed = g.funcs.flatMap((f, i) => (defined(f) ? [`${funcName(s, i)}${f.on ? ', selected' : ''}`] : []))
  return { view: 'list', title, rows, aria: `${title}. ${listed.length ? listed.join('; ') : 'No functions yet'}.` }
}

// ---------- drawing ----------

/** Selects the graph screen, or says why not. */
export function draw(s: State): State {
  const c = commit(s)
  if (!active(c).length) return withGraph(c, { view: 'list', message: 'No function selected' })
  if (!validWindow(c.graph.window)) throw new CalcError('Range ERROR')
  return withGraph(c, { view: 'plot', plot: { mode: 'view' }, sketches: [], message: null, types: null })
}

const cache = new Map<string, Plot>()
/** Plots that are not complete. */
const timedOut = new WeakSet<Plot>()

function sampled(s: State): Plot {
  const g = s.graph
  const funcs = active(s).map((i) => g.funcs[i]!)
  const t = tRange(s)
  const key = JSON.stringify([g.window, funcs.map((f) => [f.type, f.edit.root, f.edit2.root, f.colour]), s.setup.angle, s.setup.complex, s.vars, s.ans, s.matrices, t])
  let plot = cache.get(key)
  if (!plot) {
    plot = buildPlot(g.window, funcs.map((f) => curveInput(s, f)), { t })
    if (outOfTime()) timedOut.add(plot)
    if (cache.size >= 12) cache.delete(cache.keys().next().value!)
    cache.set(key, plot)
  }
  return plot
}

/** f for one curve. The limit on the key press stops any search running for long. */
function fn(s: State, i: number): (x: number) => number {
  const f = s.graph.funcs[i]!
  return compile(s, f, f.edit)
}
/** f′ for one curve of y. */
function slopeOf(s: State, i: number): (x: number) => number {
  const f = s.graph.funcs[i]!
  return compileSlope(f.edit.root, context(s, f.edit.root))
}
const samples = (s: State, i: number): number => (isHeavy(s.graph.funcs[i]!.edit.root) ? 60 : 600)

/** Moves the window, if it must, so that a point can be seen. */
function follow(w: Window, p: Point): Window {
  let { xmin, xmax, ymin, ymax } = w
  const width = xmax - xmin
  const height = ymax - ymin
  if (p.x < xmin || p.x > xmax) [xmin, xmax] = [tidy(p.x - width / 2, width), tidy(p.x + width / 2, width)]
  if (Number.isFinite(p.y) && Math.abs(p.y) < 1e11 && (p.y < ymin || p.y > ymax)) [ymin, ymax] = [tidy(p.y - height / 2, height), tidy(p.y + height / 2, height)]
  return { ...w, xmin, xmax, ymin, ymax }
}

/** How far one press of an arrow moves along a curve: 0.1 on the initial window. */
const traceStep = (s: State, i: number): number => {
  const f = s.graph.funcs[i]!
  const w = s.graph.window
  if (f.type === 'param') return tRange(s).step
  return tidy((f.type === 'x' ? w.ymax - w.ymin : w.xmax - w.xmin) / 126)
}

const traceStart = (s: State, i: number): number => {
  const f = s.graph.funcs[i]!
  const w = s.graph.window
  if (f.type === 'param') return tRange(s).min
  const mid = f.type === 'x' ? (w.ymin + w.ymax) / 2 : (w.xmin + w.xmax) / 2
  return tidy(mid, traceStep(s, i))
}

/** The point on curve i where the independent variable is `at`. */
function pointAt(s: State, i: number, at: number): Point {
  const f = s.graph.funcs[i]!
  const v = tidy(orNaN(compile(s, f, f.edit))(at))
  if (f.type === 'x') return { x: v, y: at }
  if (f.type === 'param') return { x: v, y: tidy(orNaN(compile(s, f, f.edit2))(at)) }
  return { x: at, y: v }
}

function slopeAt(s: State, i: number, x: number): number | null {
  if (!s.setup.derivative || !isY(s.graph.funcs[i]!)) return null
  try {
    return slopeOf(s, i)(x)
  } catch (e) {
    if (e instanceof CalcError) return null
    throw e
  }
}

const setPlot = (s: State, plot: PlotMode, extra: Partial<GraphState> = {}): State => withGraph(s, { plot, message: null, ...extra })

function moveTrace(s: State, i: number, at: number, plot: PlotMode): State {
  const p = pointAt(s, i, at)
  const window = Number.isFinite(p.x) ? follow(s.graph.window, p) : s.graph.window
  return setPlot(s, plot, { window })
}

function startTrace(s: State): State {
  const [first] = active(s)
  if (first === undefined) return s
  return moveTrace(s, first, traceStart(s, first), { mode: 'trace', curve: first, at: traceStart(s, first), entry: null })
}

// ---------- G-Solve ----------

const SOLVE_PAGES: [string, SolveOp][][] = [
  [['ROOT', 'root'], ['MAX', 'max'], ['MIN', 'min'], ['Y-ICPT', 'yicept'], ['INTSECT', 'intersect']],
  [['Y-CAL', 'ycal'], ['X-CAL', 'xcal'], ['∫dx', 'area']]
]

const found = (s: State, curve: number, points: Point[], other: number | null = null): State => {
  if (!points.length) return setPlot(s, { mode: 'view' }, { message: 'Not Found' })
  return setPlot(s, { mode: 'found', curve, other, points, i: 0 }, { window: follow(s.graph.window, points[0]!) })
}

function solveFor(s: State, op: SolveOp, curve: number, other: number | null): State {
  const w = s.graph.window
  const f = fn(s, curve)
  const n = samples(s, curve)
  const x = (v: number): number => tidy(v, w.xmax - w.xmin)
  const y = (v: number): number => tidy(v, w.ymax - w.ymin)
  switch (op) {
    case 'root': return found(s, curve, findRoots(f, w.xmin, w.xmax, n).map((r) => ({ x: x(r), y: 0 })))
    case 'max': case 'min': return found(s, curve, findExtrema(f, w.xmin, w.xmax, n)[op].map((p) => ({ x: x(p.x), y: y(p.y) })))
    case 'yicept': {
      const v = f(0)
      return found(s, curve, Number.isFinite(v) ? [{ x: 0, y: y(v) }] : [])
    }
    case 'intersect': {
      const g = fn(s, other!)
      return found(s, curve, findRoots((t) => f(t) - g(t), w.xmin, w.xmax, Math.min(n, samples(s, other!))).map((r) => ({ x: x(r), y: y(f(r)) })), other)
    }
    case 'ycal': case 'xcal': return setPlot(s, { mode: 'ask', op, curve, entry: null })
    case 'area': {
      const at = traceStart(s, curve)
      return setPlot(s, { mode: 'limits', curve, lower: null, at, entry: null })
    }
  }
}

function chooseSolve(s: State, op: SolveOp): State {
  const curves = solvable(s)
  if (!curves.length || (op === 'intersect' && curves.length < 2)) return setPlot(s, { mode: 'view' }, { message: 'Not Found' })
  if (op === 'intersect' && curves.length === 2) return solveFor(s, op, curves[0]!, curves[1]!)
  if (curves.length === 1) return solveFor(s, op, curves[0]!, null)
  return setPlot(s, { mode: 'pick', op, curve: curves[0]!, first: null }, { message: 'Select curve, then EXE' })
}

// ---------- zoom ----------

function rescaled(w: Window): Window {
  const scale = (span: number, old: number): number => (old > 0 && span / old >= 2 && span / old <= 30 ? old : old === 0 ? 0 : niceStep(span, 8))
  return { ...w, xscale: scale(w.xmax - w.xmin, w.xscale), yscale: scale(w.ymax - w.ymin, w.yscale) }
}

function zoomed(w: Window, factor: number): Window {
  const around = (lo: number, hi: number): [number, number] => {
    const mid = (lo + hi) / 2
    const half = ((hi - lo) / 2) * factor
    return [tidy(mid - half, half), tidy(mid + half, half)]
  }
  const [xmin, xmax] = around(w.xmin, w.xmax)
  const [ymin, ymax] = around(w.ymin, w.ymax)
  return rescaled({ ...w, xmin, xmax, ymin, ymax })
}

function toWindow(s: State, window: Window): State {
  if (!validWindow(window)) throw new CalcError('Range ERROR')
  return setPlot(s, { mode: 'view' }, { window, previous: s.graph.window })
}

function zoom(s: State, id: string): State {
  const w = s.graph.window
  switch (id) {
    case 'f1': return setPlot(s, { mode: 'box', x: PLOT_W / 2, y: PLOT_H / 2, first: null })
    case 'f2': return toWindow(s, STANDARD)
    case 'f3': return toWindow(s, zoomed(w, 0.5))
    case 'f4': return toWindow(s, zoomed(w, 2))
    case 'f5': return toWindow(s, autoWindow(w, active(s).map((i) => curveInput(s, s.graph.funcs[i]!))))
    case 'f6': return s.graph.previous ? toWindow(s, s.graph.previous) : s
    default: return s
  }
}

// ---------- the graph screen ----------

const PAN: Record<string, [number, number]> = { left: [-0.1, 0], right: [0.1, 0], up: [0, 0.1], down: [0, -0.1] }

function softMenu(s: State, id: string): State | null {
  if (id === 'f1') return startTrace(s)
  if (id === 'f2') return setPlot(s, { mode: 'zoom' })
  if (id === 'f3') return openWindow(s)
  if (id === 'f4') return setPlot(s, { mode: 'sketch' })
  if (id === 'f5') return setPlot(s, { mode: 'gsolve', page: 0 })
  if (id === 'f6') return withGraph(s, { view: 'list', message: null })
  return null
}

function pressPlot(s: State, k: Press): State {
  const g = s.graph
  const m = g.plot
  const back = (): State => setPlot(s, { mode: 'view' })
  if (k.id === 'exit' || k.id === 'ac') {
    if ((m.mode === 'trace' || m.mode === 'ask' || m.mode === 'limits') && m.entry) return setPlot(s, { ...m, entry: null })
    if (m.mode !== 'view') return back()
    return g.message ? back() : withGraph(s, { view: 'list', message: null })
  }
  const f = /^f[1-6]$/.test(k.id)
  switch (m.mode) {
    case 'view': {
      if (f) return softMenu(s, k.id)!
      const pan = PAN[k.id]
      if (!pan) return s
      const w = g.window
      const dx = pan[0] * (w.xmax - w.xmin)
      const dy = pan[1] * (w.ymax - w.ymin)
      return toWindow(s, { ...w, xmin: tidy(w.xmin + dx, dx), xmax: tidy(w.xmax + dx, dx), ymin: tidy(w.ymin + dy, dy), ymax: tidy(w.ymax + dy, dy) })
    }
    case 'zoom': return f ? zoom(s, k.id) : s
    case 'sketch':
      if (k.id === 'f1') return setPlot(s, { mode: 'view' }, { sketches: [] })
      if (k.id === 'f2' || k.id === 'f3') {
        const [curve] = solvable(s)
        if (curve === undefined) return setPlot(s, { mode: 'view' }, { message: 'Not Found' })
        return setPlot(s, { mode: 'tangent', normal: k.id === 'f3', curve, at: traceStart(s, curve) })
      }
      return s
    case 'gsolve': {
      if (k.id === 'f6') return setPlot(s, { ...m, page: 1 - m.page })
      const picked = f ? SOLVE_PAGES[m.page]![Number(k.id[1]) - 1] : undefined
      return picked ? chooseSolve(s, picked[1]) : s
    }
    case 'trace': {
      if (f) return softMenu(s, k.id)!
      const typed = typeInto(m.entry, k)
      if (typed !== undefined) return setPlot(s, { ...m, entry: typed })
      if (k.id === 'exe') {
        if (!m.entry) return s
        const at = valueOf(s, m.entry)
        return moveTrace(s, m.curve, at, { ...m, at, entry: null })
      }
      if (k.id === 'left' || k.id === 'right') {
        const step = traceStep(s, m.curve) * (k.id === 'left' ? -1 : 1)
        const at = tidy(m.at + step, step)
        return moveTrace(s, m.curve, at, { ...m, at })
      }
      if (k.id === 'up' || k.id === 'down') {
        const curves = active(s)
        const next = curves[(curves.indexOf(m.curve) + (k.id === 'down' ? 1 : curves.length - 1)) % curves.length]!
        const same = (g.funcs[next]!.type === 'param') === (g.funcs[m.curve]!.type === 'param') && (g.funcs[next]!.type === 'x') === (g.funcs[m.curve]!.type === 'x')
        const at = same ? m.at : traceStart(s, next)
        return moveTrace(s, next, at, { ...m, curve: next, at })
      }
      return s
    }
    case 'tangent': {
      if (k.id === 'left' || k.id === 'right') {
        const step = traceStep(s, m.curve) * (k.id === 'left' ? -1 : 1)
        const at = tidy(m.at + step, step)
        return moveTrace(s, m.curve, at, { ...m, at })
      }
      if (k.id !== 'exe') return s
      const p = pointAt(s, m.curve, m.at)
      const slope = tidy(slopeOf(s, m.curve)(m.at))
      const line = { x: p.x, y: p.y, slope: m.normal ? (slope === 0 ? null : -1 / slope) : slope }
      return setPlot(s, { mode: 'view' }, { sketches: [...g.sketches.slice(-4), line] })
    }
    case 'box': {
      const by: Record<string, [number, number]> = { left: [-8, 0], right: [8, 0], up: [0, -8], down: [0, 8] }
      const d = by[k.id]
      if (d) return setPlot(s, { ...m, x: clampTo(m.x + d[0], 0, PLOT_W), y: clampTo(m.y + d[1], 0, PLOT_H) })
      if (k.id !== 'exe') return s
      if (!m.first) return setPlot(s, { ...m, first: { x: m.x, y: m.y } })
      if (m.first.x === m.x || m.first.y === m.y) return s
      const a = toValue(g.window, Math.min(m.x, m.first.x), Math.max(m.y, m.first.y))
      const b = toValue(g.window, Math.max(m.x, m.first.x), Math.min(m.y, m.first.y))
      return toWindow(s, rescaled({ ...g.window, xmin: tidy(a.x), xmax: tidy(b.x), ymin: tidy(a.y), ymax: tidy(b.y) }))
    }
    case 'pick': {
      const curves = solvable(s).filter((i) => i !== m.first)
      if (k.id === 'up' || k.id === 'down') {
        const next = curves[(curves.indexOf(m.curve) + (k.id === 'down' ? 1 : curves.length - 1)) % curves.length]!
        return withGraph(s, { plot: { ...m, curve: next } })
      }
      if (k.id !== 'exe') return s
      if (m.op !== 'intersect') return solveFor(s, m.op, m.curve, null)
      if (m.first !== null) return solveFor(s, m.op, m.first, m.curve)
      return withGraph(s, { plot: { ...m, first: m.curve, curve: curves.find((i) => i !== m.curve)! }, message: 'Select second curve, then EXE' })
    }
    case 'found': {
      if (f) return softMenu(s, k.id)!
      if (k.id !== 'left' && k.id !== 'right') return s
      const i = clampTo(m.i + (k.id === 'left' ? -1 : 1), 0, m.points.length - 1)
      return setPlot(s, { ...m, i }, { window: follow(g.window, m.points[i]!) })
    }
    case 'ask': {
      const typed = typeInto(m.entry, k)
      if (typed !== undefined) return setPlot(s, { ...m, entry: typed })
      if (k.id !== 'exe' || !m.entry) return s
      const v = valueOf(s, m.entry)
      const h = fn(s, m.curve)
      const w = g.window
      if (m.op === 'ycal') {
        const y = h(v)
        return found(s, m.curve, Number.isFinite(y) ? [{ x: v, y: tidy(y) }] : [])
      }
      return found(s, m.curve, findRoots((x) => h(x) - v, w.xmin, w.xmax, samples(s, m.curve)).map((x) => ({ x: tidy(x, w.xmax - w.xmin), y: v })))
    }
    case 'limits': {
      const typed = typeInto(m.entry, k)
      if (typed !== undefined) return setPlot(s, { ...m, entry: typed })
      if (k.id === 'left' || k.id === 'right') {
        const step = traceStep(s, m.curve) * (k.id === 'left' ? -1 : 1)
        const at = tidy(m.at + step, step)
        return moveTrace(s, m.curve, at, { ...m, at })
      }
      if (k.id !== 'exe') return s
      const at = m.entry ? valueOf(s, m.entry) : m.at
      if (m.lower === null) return moveTrace(s, m.curve, at, { ...m, lower: at, at, entry: null })
      const value = integrate(fn(s, m.curve), m.lower, at, isHeavy(g.funcs[m.curve]!.edit.root) ? 1e-6 : 1e-10)
      return setPlot(s, { mode: 'shaded', curve: m.curve, a: m.lower, b: at, value: tidy(value) })
    }
    case 'shaded': return f ? softMenu(s, k.id)! : s
  }
}

// ---------- the view window ----------

function openWindow(s: State): State {
  const from = s.graph.view === 'window' ? s.graph.windowFrom : s.graph.view
  return withGraph(s, { view: 'window', windowFrom: from, windowAt: 0, windowEntry: null, draft: null, types: null, message: null })
}

const WINDOW_ROWS: [string, keyof Window][] = [
  ['Xmin', 'xmin'], ['max', 'xmax'], ['scale', 'xscale'], ['Ymin', 'ymin'], ['max', 'ymax'], ['scale', 'yscale']
]
const T_ROWS: [string, keyof TRange][] = [['T min', 'min'], ['max', 'max'], ['pitch', 'step']]

const windowCount = (s: State): number => WINDOW_ROWS.length + (s.graph.funcs.some((f) => f.type === 'param') ? T_ROWS.length : 0)

function pressWindow(s: State, k: Press): State {
  const g = s.graph
  const typed = typeInto(g.windowEntry, k)
  if (typed !== undefined) return withGraph(s, { windowEntry: typed })
  const count = windowCount(s)
  if (k.id === 'up' || k.id === 'down') return withGraph(s, { windowAt: (g.windowAt + (k.id === 'up' ? count - 1 : 1)) % count, windowEntry: null })
  const preset = (window: Window): State => withGraph(s, { window, previous: g.window, windowEntry: null })
  if (k.id === 'f1') return preset(INITIAL)
  if (k.id === 'f2') return preset(trigWindow(s.setup.angle))
  if (k.id === 'f3') return preset(STANDARD)
  const leave = (): State => {
    if (g.windowFrom === 'list') return withGraph(s, { view: 'list', windowEntry: null })
    if (!validWindow(g.window)) throw new CalcError('Range ERROR')
    return withGraph(s, { view: 'plot', plot: { mode: 'view' }, sketches: [], windowEntry: null })
  }
  if (k.id === 'exit' || k.id === 'ac') return leave()
  if (k.id !== 'exe') return s
  if (!g.windowEntry) return leave()
  const v = valueOf(s, g.windowEntry)
  if (Math.abs(v) >= 1e12) throw new CalcError('Range ERROR')
  const next = { windowAt: Math.min(count - 1, g.windowAt + 1), windowEntry: null }
  const row = WINDOW_ROWS[g.windowAt]
  if (row) {
    const name = row[1]
    if ((name === 'xmax' && v <= g.window.xmin) || (name === 'ymax' && v <= g.window.ymin) || (name.endsWith('scale') && v < 0)) throw new CalcError('Range ERROR')
    return withGraph(s, { ...next, window: { ...g.window, [name]: v }, previous: g.window })
  }
  const name = T_ROWS[g.windowAt - WINDOW_ROWS.length]![1]
  const t = { ...tRange(s), [name]: v }
  if (!(t.step > 0) || (name === 'max' && v <= t.min)) throw new CalcError('Range ERROR')
  return withGraph(s, { ...next, t })
}

export function pressGraph(s: State, k: Press): State {
  const g = s.graph
  if (k.shift && /^f[1-6]$/.test(k.id)) return shiftedSoft(s, k.id)
  if (g.view === 'window') return pressWindow(s, k)
  if (g.view === 'plot') return pressPlot(s, k)
  const cleared = g.message ? withGraph(s, { message: null }) : s
  if (k.id === 'f6' && g.types === null) return draw(cleared)
  return pressList(cleared, k) ?? cleared
}

/** SHIFT with an F-key: Trace, Zoom, V-Window, Sketch, G-Solve and G↔T from anywhere. */
export function shiftedSoft(s: State, id: string): State {
  const inGraph: State = { ...s, app: 'graph' }
  if (id === 'f3') return openWindow(commit(inGraph))
  if (id === 'f6') {
    return inGraph.graph.view === 'plot' && s.app === 'graph' ? withGraph(inGraph, { view: 'list', message: null }) : draw(inGraph)
  }
  const drawn = inGraph.graph.view === 'plot' && s.app === 'graph' ? inGraph : draw(inGraph)
  return drawn.graph.view === 'plot' ? softMenu(drawn, id)! : drawn
}

// ---------- screen ----------

const PLOT_SOFT = ['Trace', 'Zoom', 'V-Win', 'Sketch', 'G-Solv', 'G↔T']

function plotSoft(s: State): string[] {
  const m = s.graph.plot
  switch (m.mode) {
    case 'zoom': return ['Box', 'STD', 'In', 'Out', 'Auto', 'Prev']
    case 'sketch': return ['Cls', 'Tang', 'Norm', '', '', '']
    case 'gsolve': {
      const labels = SOLVE_PAGES[m.page]!.map(([l]) => l)
      return [...labels, ...Array<string>(5 - labels.length).fill(''), '▷']
    }
    case 'box': case 'pick': case 'ask': case 'limits': case 'tangent': return ['', '', '', '', '', '']
    default: return PLOT_SOFT
  }
}

/** The line through a sketched point, as a polyline across the window. */
function sketchLine(w: Window, x: number, y: number, slope: number | null): number[] {
  const ends = slope === null
    ? [toPixel(w, x, w.ymin), toPixel(w, x, w.ymax)]
    : [toPixel(w, w.xmin, y + slope * (w.xmin - x)), toPixel(w, w.xmax, y + slope * (w.xmax - x))]
  return ends.flatMap((p) => [clampTo(p.x, -PLOT_W, 2 * PLOT_W), clampTo(p.y, -40 * PLOT_H, 40 * PLOT_H)])
}

function shading(s: State, curve: number, a: number, b: number): number[] {
  const w = s.graph.window
  const f = orNaN(fn(s, curve))
  const [lo, hi] = [Math.max(w.xmin, Math.min(a, b)), Math.min(w.xmax, Math.max(a, b))]
  if (!(hi > lo)) return []
  const n = isHeavy(s.graph.funcs[curve]!.edit.root) ? 40 : 160
  const points = [toPixel(w, lo, 0)]
  for (let i = 0; i <= n; i++) {
    const x = lo + ((hi - lo) * i) / n
    const y = f(x)
    if (Number.isFinite(y)) points.push(toPixel(w, x, y))
  }
  points.push(toPixel(w, hi, 0))
  return points.flatMap((p) => [p.x, clampTo(p.y, -PLOT_H, 2 * PLOT_H)])
}

const coords = (p: Point): string[] => [`X=${plain(p.x)}`, `Y=${plain(p.y)}`]

function plotData(s: State): GraphData {
  const g = s.graph
  const m = g.plot
  const w = g.window
  const base = sampled(s)
  const points: (Point & { colour: number })[] = []
  let shade: number[][] = []
  let cursor: Point | null = null
  let box: number[] | null = null
  let readout: string[] = []
  let curve: number | null = null

  const place = (p: Point): Point | null => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
    const q = toPixel(w, p.x, p.y)
    return q.x >= -1 && q.x <= PLOT_W + 1 && q.y >= -1 && q.y <= PLOT_H + 1 ? q : null
  }
  const entry = (e: Edit): string => rowText(e.root)

  switch (m.mode) {
    case 'trace': case 'tangent': {
      curve = m.curve
      const p = pointAt(s, m.curve, m.at)
      cursor = place(p)
      readout = coords(p)
      if (g.funcs[m.curve]!.type === 'param') readout = [`T=${plain(m.at)}`, ...readout]
      const slope = slopeAt(s, m.curve, p.x)
      if (slope !== null) readout.push(`dY/dX=${plain(slope)}`)
      if (m.mode === 'trace' && m.entry) readout = [`X=${entry(m.entry)}▏`]
      break
    }
    case 'pick': {
      curve = m.curve
      const at = traceStart(s, m.curve)
      cursor = place(pointAt(s, m.curve, at))
      break
    }
    case 'found': {
      curve = m.curve
      const p = m.points[m.i]!
      cursor = place(p)
      readout = coords(p)
      for (const other of m.points) {
        const q = place(other)
        if (q) points.push({ ...q, colour: -1 })
      }
      break
    }
    case 'ask': {
      curve = m.curve
      readout = [`${m.op === 'ycal' ? 'X' : 'Y'}:${m.entry ? entry(m.entry) : ''}▏`]
      break
    }
    case 'limits': {
      curve = m.curve
      cursor = place(pointAt(s, m.curve, m.at))
      readout = [`${m.lower === null ? 'LOWER' : 'UPPER'}: X=${m.entry ? `${entry(m.entry)}▏` : plain(m.at)}`]
      break
    }
    case 'shaded': {
      curve = m.curve
      shade = [shading(s, m.curve, m.a, m.b)].filter((p) => p.length)
      readout = [`∫dx=${plain(m.value)}`]
      break
    }
    case 'box': {
      cursor = { x: m.x, y: m.y }
      if (m.first) box = [Math.min(m.x, m.first.x), Math.min(m.y, m.first.y), Math.max(m.x, m.first.x), Math.max(m.y, m.first.y)]
      const v = toValue(w, m.x, m.y)
      readout = coords({ x: tidy(v.x), y: tidy(v.y) })
      break
    }
    default:
      break
  }

  const sketches = g.sketches.map((l) => ({ colour: -1, lines: [sketchLine(w, l.x, l.y, l.slope)], dashed: false }))
  const names = active(s).map((i) => `${funcName(s, i)} ${TYPE_NAMES[g.funcs[i]!.type] === 'Par' ? 'parametric' : ''}`.trim())
  const range = `x from ${plain(w.xmin)} to ${plain(w.xmax)}, y from ${plain(w.ymin)} to ${plain(w.ymax)}`
  const heading = curve === null ? null : {
    tex: `\\text{${funcName(s, curve)}}${RELATION[g.funcs[curve]!.type]}${shown(g.funcs[curve]!, g.funcs[curve]!.edit, false)}`,
    colour: g.funcs[curve]!.colour
  }
  const aria = [`Graph of ${names.join(', ')}`, range, ...(readout.length ? [readout.join(', ')] : []), ...(g.message ? [g.message] : [])].join('. ')
  return { view: 'plot', ...base, grid: s.setup.grid, curves: [...base.curves, ...sketches], points, shade, cursor, box, heading, readout, aria }
}

/** The plot screen is worked out once for a state, however often it is drawn. */
const drawings = new Map<string, { plot: GraphData; late: boolean }>()

function drawing(s: State): { plot: GraphData; late: boolean } {
  const key = JSON.stringify([s.graph, s.setup, s.vars, s.ans, s.matrices, s.seed])
  let out = drawings.get(key)
  if (!out) {
    const plot = plotData(s)
    out = { plot, late: outOfTime() || timedOut.has(sampled(s)) }
    if (drawings.size >= 6) drawings.delete(drawings.keys().next().value!)
    drawings.set(key, out)
  }
  return out
}

export function windowScreen(s: State, indicators: string[]): Screen {
  const g = s.graph
  const t = tRange(s)
  const rows = [
    ...WINDOW_ROWS.map(([head, name]) => ({ head, cells: [plain(g.window[name])] })),
    ...(windowCount(s) > WINDOW_ROWS.length ? T_ROWS.map(([head, name]) => ({ head, cells: [plain(t[name])] })) : [])
  ]
  return {
    kind: 'grid', indicators, title: 'View Window', columns: [''], rows,
    at: { row: g.windowAt, col: 0 },
    entryTex: g.windowEntry ? texOf(g.windowEntry, true) : null,
    soft: ['INITIAL', 'TRIG', 'STD', '', '', '']
  }
}

export function graphScreen(s: State, indicators: string[], soft: string[] | undefined): Screen {
  const g = s.graph
  if (g.view === 'window') return windowScreen(s, indicators)
  if (g.view === 'plot') {
    const { plot, late } = drawing(s)
    return { kind: 'graph', indicators, plot, message: g.message ?? (late ? 'Time Out' : null), soft: soft ?? plotSoft(s) }
  }
  const listSoft = g.types !== null ? typeSoft(g.types) : ['SEL', 'DEL', 'TYPE', 'COL', '', 'DRAW']
  return { kind: 'graph', indicators, plot: listData(s, 'Graph Func'), message: g.message, soft: soft ?? listSoft }
}

