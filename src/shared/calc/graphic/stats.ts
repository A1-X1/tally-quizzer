// The Statistics application: six lists, 1- and 2-variable results, regressions, the scatter
// plot and the normal, binomial and Poisson distributions.

import * as E from '../editor'
import { CalcError } from '../evaluate'
import { buildPlot, niceStep, PLOT_H, PLOT_W, toPixel, type Window } from '../graphing'
import {
  binomialCD, binomialPD, inverseNormal, normalCD, normalPD, oneVar, poissonCD, poissonPD, predict, regression,
  twoVar, type OneVar, type RegressionKind
} from '../stats'
import type { Screen } from '../types'
import { clampTo, plain, texOf, tidy, typeInto, valueOf, type Press } from './input'
import type { DistKind, GraphData, Line, State, StatsState } from './state'

export const initialStats = (): StatsState => ({
  view: 'lists', menu: null, page: 0, lists: [[], [], [], [], [], []], row: 0, col: 0, entry: null,
  use: { x: 1, y: 2, freq: 0 }, at: 0, title: '', lines: [], fit: null, curve: false, dist: null
})

const MAX_LENGTH = 100

const withStats = (s: State, stats: Partial<StatsState>): State => ({ ...s, stats: { ...s.stats, ...stats } })

/** A result as TeX, with rounding noise taken off. */
export function number(v: number): string {
  if (!Number.isFinite(v)) return '\\text{ERROR}'
  const t = Math.abs(v) < 1e-10 ? 0 : Number(v.toPrecision(10))
  return plain(t).replace(/−/g, '-').replace(/E(-?\d+)/, '{\\times}10^{$1}')
}

const line = (nameTex: string, v: number | null): Line => ({ nameTex, valueTex: v === null ? '\\text{ERROR}' : number(v) })

function data(s: State, two: boolean): { xs: number[]; ys: number[]; freqs?: number[] } {
  const { lists, use } = s.stats
  const xs = lists[use.x - 1]!
  const ys = lists[use.y - 1]!
  if (!xs.length || (two && !ys.length)) throw new CalcError('Math ERROR')
  return { xs, ys, freqs: use.freq ? lists[use.freq - 1]! : undefined }
}

const summary = (v: OneVar, name: string): Line[] => [
  line(`\\bar{${name}}`, v.mean),
  line(`\\Sigma ${name}`, v.sum),
  line(`\\Sigma ${name}^{2}`, v.sumSquares),
  line(`\\sigma ${name}`, v.sigma),
  line(`s${name}`, v.s)
]

function show(s: State, title: string, lines: Line[], extra: Partial<StatsState> = {}): State {
  return withStats(s, { view: 'results', menu: null, at: 0, title, lines, fit: null, dist: null, entry: null, ...extra })
}

function oneVariable(s: State): State {
  const { xs, freqs } = data(s, false)
  const v = oneVar(xs, freqs)
  return show(s, '1-Variable', [
    ...summary(v, 'x'), line('n', v.n), line('\\text{minX}', v.min), line('Q_1', v.q1), line('\\text{Med}', v.median),
    line('Q_3', v.q3), line('\\text{maxX}', v.max)
  ])
}

function twoVariables(s: State): State {
  const { xs, ys, freqs } = data(s, true)
  const v = twoVar(xs, ys, freqs)
  return show(s, '2-Variable', [...summary(v.x, 'x'), line('n', v.n), ...summary(v.y, 'y'), line('\\Sigma xy', v.sumProducts)])
}

const FITS: Record<RegressionKind, string> = {
  linear: 'y=ax+b', quadratic: 'y=ax²+bx+c', log: 'y=a+b·ln x', exponential: 'y=ae^bx',
  abExponential: 'y=ab^x', power: 'y=ax^b', inverse: 'y=a+b/x'
}
const FIT_TEX: Record<RegressionKind, string> = {
  linear: 'y=ax+b', quadratic: 'y=ax^{2}+bx+c', log: 'y=a+b\\ln x', exponential: 'y=ae^{bx}',
  abExponential: 'y=ab^{x}', power: 'y=ax^{b}', inverse: 'y=a+\\frac{b}{x}'
}
const FIT_PAGES: [string, RegressionKind][][] = [
  [['X', 'linear'], ['X²', 'quadratic'], ['Log', 'log'], ['Exp', 'exponential'], ['abˣ', 'abExponential']],
  [['Pow', 'power'], ['1/x', 'inverse']]
]

/** The coefficients in the order the screen names them. */
function named(fit: NonNullable<StatsState['fit']>): number[] {
  if (fit.kind === 'linear') return [fit.b, fit.a]
  if (fit.kind === 'quadratic') return [fit.c, fit.b, fit.a]
  return [fit.a, fit.b]
}

function fitted(s: State, kind: RegressionKind): State {
  const { xs, ys, freqs } = data(s, true)
  const out = regression(kind, xs, ys, freqs)
  const fit = { kind, a: out.a, b: out.b, c: out.c ?? 0 }
  const lines = named(fit).map((v, i) => line('abc'[i]!, v))
  if (out.r !== null) lines.push(line('r', out.r), line('r^{2}', out.r * out.r))
  return show(s, FITS[kind], lines, { fit })
}

/** The fitted curve typed out, for the graph list. */
function expression(fit: NonNullable<StatsState['fit']>): E.Row {
  const size = (v: number): string => String(Number(Math.abs(v).toPrecision(10))).replace('e+', '×10^').replace('e-', '×10^-').replace('e', '×10^')
  const first = (v: number): string => `${v < 0 ? 'neg' : ''}${size(v)}`
  const next = (v: number): string => `${v < 0 ? '-' : '+'}${size(v)}`
  const [a, b, c] = named(fit) as [number, number, number?]
  switch (fit.kind) {
    case 'linear': return E.fromString(`${first(a)}x${next(b)}`)
    case 'quadratic': return E.fromString(`${first(a)}x²${next(b)}x${next(c!)}`)
    case 'log': return E.fromString(`${first(a)}${next(b)}ln(x)`)
    case 'exponential': return E.fromString(`${first(a)}pow{e}{${first(b)}x}`)
    case 'abExponential': return E.fromString(`${first(a)}×pow{${size(b)}}{x}`)
    case 'power': return E.fromString(`${first(a)}pow{x}{${first(b)}}`)
    case 'inverse': return E.fromString(`${first(a)}${next(b)}÷x`)
  }
}

function copyFit(s: State): State {
  const i = s.graph.funcs.findIndex((f) => E.isEmpty(f.edit))
  if (i < 0 || !s.stats.fit) return s
  const edit = E.editOf(expression(s.stats.fit))
  const funcs = s.graph.funcs.map((f, j) => (j === i ? { ...f, type: 'y' as const, edit, on: true } : f))
  return withStats({ ...s, graph: { ...s.graph, funcs } }, { title: `Copied to Y${i + 1}` })
}

// ---------- distributions ----------

const DISTS: Record<DistKind, { title: string; names: string[]; start: number[] }> = {
  npd: { title: 'Normal P.D', names: ['x', 'σ', 'μ'], start: [0, 1, 0] },
  ncd: { title: 'Normal C.D', names: ['Lower', 'Upper', 'σ', 'μ'], start: [-1, 1, 1, 0] },
  invn: { title: 'Inverse Normal', names: ['Area (left)', 'σ', 'μ'], start: [0.5, 1, 0] },
  bpd: { title: 'Binomial P.D', names: ['x', 'Numtrial', 'p'], start: [0, 1, 0.5] },
  bcd: { title: 'Binomial C.D', names: ['x', 'Numtrial', 'p'], start: [0, 1, 0.5] },
  ppd: { title: 'Poisson P.D', names: ['x', 'λ'], start: [0, 1] },
  pcd: { title: 'Poisson C.D', names: ['x', 'λ'], start: [0, 1] }
}

function distribution(s: State): State {
  const { kind, values } = s.stats.dist!
  const [a, b, c, d] = values as [number, number, number, number]
  const p = {
    npd: () => normalPD(a, b, c),
    ncd: () => normalCD(a, b, c, d),
    invn: () => inverseNormal(a, b, c),
    bpd: () => binomialPD(a, b, c),
    bcd: () => binomialCD(a, b, c),
    ppd: () => poissonPD(a, b),
    pcd: () => poissonCD(a, b)
  }[kind]()
  return withStats(s, { view: 'results', at: 0, title: DISTS[kind].title, lines: [line(kind === 'invn' ? 'x' : 'p', p)], fit: null, entry: null })
}

// ---------- keys ----------

function menuItems(s: State): [string, ((s: State) => State) | null][] {
  const { menu, page } = s.stats
  const open = (next: StatsState['menu']) => (t: State): State => withStats(t, { menu: next, page: 0 })
  const form = (kind: DistKind) => (t: State): State =>
    withStats(t, { view: 'form', menu: null, at: 0, entry: null, dist: { kind, values: [...DISTS[kind].start] } })
  switch (menu) {
    case 'calc': return [['1VAR', oneVariable], ['2VAR', twoVariables], ['REG', open('reg')], ['', null], ['', null], ['SET', openSet]]
    case 'reg': {
      const labels = FIT_PAGES[page]!.map(([l, kind]): [string, (s: State) => State] => [l, (t) => fitted(t, kind)])
      const blank = Array<[string, null]>(5 - labels.length).fill(['', null])
      return [...labels, ...blank, ['▷', (t) => withStats(t, { page: 1 - page })]]
    }
    case 'dist': return [['NORM', open('norm')], ['BINM', open('binm')], ['POISN', open('poisn')]]
    case 'norm': return [['Npd', form('npd')], ['Ncd', form('ncd')], ['InvN', form('invn')]]
    case 'binm': return [['Bpd', form('bpd')], ['Bcd', form('bcd')]]
    case 'poisn': return [['Ppd', form('ppd')], ['Pcd', form('pcd')]]
    case null: return []
  }
}

const openSet = (s: State): State => withStats(s, { view: 'set', menu: null, at: 0, entry: null })

function deleteCell(s: State): State {
  const { lists, col, row } = s.stats
  return withStats(s, { lists: lists.map((l, i) => (i === col ? l.filter((_, j) => j !== row) : l)), entry: null })
}

function pressLists(s: State, k: Press): State {
  const st = s.stats
  const typed = typeInto(st.entry, k)
  if (typed !== undefined) return withStats(s, { entry: typed })
  const list = st.lists[st.col]!
  if (k.id === 'exe') {
    if (!st.entry || st.row >= MAX_LENGTH) return withStats(s, { row: clampTo(st.row + 1, 0, list.length) })
    const v = valueOf(s, st.entry)
    const next = [...list]
    next[st.row] = v
    return withStats(s, { lists: st.lists.map((l, i) => (i === st.col ? next : l)), row: Math.min(st.row + 1, MAX_LENGTH - 1), entry: null })
  }
  if (k.id === 'up' || k.id === 'down') return withStats(s, { row: clampTo(st.row + (k.id === 'up' ? -1 : 1), 0, Math.min(list.length, MAX_LENGTH - 1)) })
  if (k.id === 'left' || k.id === 'right') {
    const col = clampTo(st.col + (k.id === 'left' ? -1 : 1), 0, 5)
    return withStats(s, { col, row: Math.min(st.row, st.lists[col]!.length) })
  }
  if (k.id === 'del') return deleteCell(s)
  if (k.id === 'f1') return scatter(s)
  if (k.id === 'f2') return withStats(s, { menu: 'calc' })
  if (k.id === 'f3') return withStats(s, { menu: 'dist' })
  if (k.id === 'f4') return deleteCell(s)
  if (k.id === 'f5') return withStats(s, { lists: st.lists.map((l, i) => (i === st.col ? [] : l)), row: 0, entry: null })
  if (k.id === 'f6') return openSet(s)
  return s
}

function scatter(s: State): State {
  const { xs, ys } = data(s, true)
  if (xs.length !== ys.length) throw new CalcError('Dimension ERROR')
  return withStats(s, { view: 'scatter', menu: null, curve: false, entry: null })
}

const SET_ROWS: [string, 'x' | 'y' | 'freq'][] = [['XList', 'x'], ['YList', 'y'], ['Freq', 'freq']]

export function pressStats(s: State, k: Press): State {
  const st = s.stats
  const back = k.id === 'exit' || k.id === 'ac'
  const f = /^f[1-6]$/.test(k.id)
  if (st.menu) {
    if (back) return withStats(s, { menu: st.menu === 'reg' ? (st.view === 'lists' ? 'calc' : null) : null })
    if (f) return menuItems(s)[Number(k.id[1]) - 1]?.[1]?.(s) ?? s
    if (st.view === 'lists') return pressLists(withStats(s, { menu: null }), k)
    return s
  }
  switch (st.view) {
    case 'lists': return pressLists(s, k)
    case 'set': {
      if (back || (k.id === 'exe' && !st.entry)) return withStats(s, { view: 'lists', entry: null })
      if (k.id === 'up' || k.id === 'down') return withStats(s, { at: (st.at + (k.id === 'up' ? 2 : 1)) % 3, entry: null })
      const typed = typeInto(st.entry, k)
      if (typed !== undefined) return withStats(s, { entry: typed })
      if (k.id !== 'exe') return s
      const name = SET_ROWS[st.at]![1]
      const v = valueOf(s, st.entry!)
      if (!Number.isInteger(v) || v < (name === 'freq' ? 0 : 1) || v > 6) throw new CalcError('Argument ERROR')
      return withStats(s, { use: { ...st.use, [name]: v }, at: Math.min(2, st.at + 1), entry: null })
    }
    case 'scatter':
      if (back) return withStats(s, { view: 'lists', curve: false })
      return k.id === 'f1' ? withStats(s, { menu: 'reg', page: 0 }) : s
    case 'form': {
      if (back && !st.entry) return withStats(s, { view: 'lists' })
      const typed = typeInto(st.entry, k)
      if (typed !== undefined) return withStats(s, { entry: typed })
      const dist = st.dist!
      const count = dist.values.length
      if (k.id === 'up' || k.id === 'down') return withStats(s, { at: (st.at + (k.id === 'up' ? count - 1 : 1)) % count, entry: null })
      const keep = (): State =>
        st.entry ? withStats(s, { dist: { ...dist, values: dist.values.map((v, i) => (i === st.at ? valueOf(s, st.entry!) : v)) }, entry: null }) : s
      if (k.id === 'f1') return distribution(keep())
      if (k.id !== 'exe') return s
      if (!st.entry && st.at === count - 1) return distribution(s)
      return withStats(keep(), { at: Math.min(count - 1, st.at + 1) })
    }
    case 'results': {
      if (back) return withStats(s, { view: st.dist ? 'form' : st.curve ? 'scatter' : 'lists' })
      if (k.id === 'up' || k.id === 'down') return withStats(s, { at: clampTo(st.at + (k.id === 'up' ? -1 : 1), 0, st.lines.length - 1) })
      if (st.fit && k.id === 'f5') return copyFit(s)
      if (st.fit && k.id === 'f6') return withStats(s, { view: 'scatter', curve: true })
      return s
    }
  }
}

// ---------- screens ----------

function around(values: number[]): [number, number, number] {
  const low = Math.min(...values)
  const high = Math.max(...values)
  const pad = high > low ? (high - low) * 0.1 : 1
  return [low - pad, high + pad, niceStep(high - low + 2 * pad, 8)]
}

function scatterData(s: State): GraphData {
  const { xs, ys } = data(s, true)
  const n = Math.min(xs.length, ys.length)
  const [xmin, xmax, xscale] = around(xs.slice(0, n))
  const [ymin, ymax, yscale] = around(ys.slice(0, n))
  const w: Window = { xmin, xmax, xscale, ymin, ymax, yscale }
  const fit = s.stats.curve ? s.stats.fit : null
  const plot = buildPlot(w, fit ? [{ type: 'y', f: (x) => predict({ ...fit, r: null }, x), colour: 1, heavy: false }] : [])
  const points = xs.slice(0, n).map((x, i) => ({ ...toPixel(w, x, ys[i]!), colour: 0, dot: true }))
  const pairs = xs.slice(0, Math.min(n, 12)).map((x, i) => `(${plain(x)}, ${plain(tidy(ys[i]!))})`)
  return {
    view: 'plot', ...plot, grid: s.setup.grid, points: points.filter((p) => p.x >= 0 && p.x <= PLOT_W && p.y >= 0 && p.y <= PLOT_H),
    shade: [], cursor: null, box: null,
    heading: fit ? { tex: FIT_TEX[fit.kind], colour: 1 } : null,
    readout: [], aria: `Scatter plot of ${n} points: ${pairs.join(', ')}${fit ? `. Fitted curve ${FITS[fit.kind]}` : ''}`
  }
}

export function statsScreen(s: State, indicators: string[]): Screen {
  const st = s.stats
  const softOf = (own: string[]): string[] => (st.menu ? Array.from({ length: 6 }, (_, i) => menuItems(s)[i]?.[0] ?? '') : own)
  switch (st.view) {
    case 'lists': {
      const first = clampTo(st.col - 1, 0, 2)
      const shown = [0, 1, 2, 3].map((i) => first + i)
      const length = Math.min(MAX_LENGTH, Math.max(6, ...st.lists.map((l) => l.length + 1)))
      const rows = Array.from({ length }, (_, r) => ({
        head: String(r + 1),
        cells: shown.map((c) => (st.lists[c]![r] === undefined ? '' : plain(st.lists[c]![r]!)))
      }))
      return {
        kind: 'grid', indicators, title: null, columns: shown.map((c) => `List ${c + 1}`), rows,
        at: { row: st.row, col: st.col - first }, entryTex: st.entry ? texOf(st.entry, true) : null,
        soft: softOf(['GRPH', 'CALC', 'DIST', 'DEL', 'DEL-A', 'SET'])
      }
    }
    case 'set': {
      const rows = SET_ROWS.map(([head, name]) => ({ head, cells: [st.use[name] ? `List ${st.use[name]}` : 'None (1)'] }))
      return { kind: 'grid', indicators, title: 'Calculation lists', columns: [''], rows, at: { row: st.at, col: 0 }, entryTex: st.entry ? texOf(st.entry, true) : null }
    }
    case 'scatter':
      return { kind: 'graph', indicators, plot: scatterData(s), message: null, soft: softOf(['CALC', '', '', '', '', '']) }
    case 'form': {
      const { kind, values } = st.dist!
      const rows = DISTS[kind].names.map((head, i) => ({ head, cells: [plain(values[i]!)] }))
      return { kind: 'grid', indicators, title: DISTS[kind].title, columns: [''], rows, at: { row: st.at, col: 0 }, entryTex: st.entry ? texOf(st.entry, true) : null, soft: ['CALC', '', '', '', '', ''] }
    }
    case 'results':
      return { kind: 'results', indicators, title: st.title, lines: st.lines, at: st.at, soft: st.fit ? ['', '', '', '', 'COPY', 'DRAW'] : undefined }
  }
}
