// Pure plot computation for the graphing screen: windows, sampling, axes and ticks. Positions in
// the output are pixels of a PLOT_W × PLOT_H screen, so the result is plain data to draw.
//
// Exports
//   PLOT_W, PLOT_H, INITIAL, STANDARD, trigWindow(angle), autoWindow(window, curves)
//   toPixel(window, x, y), toValue(window, px, py)
//   buildPlot(window, curves, {t?}): Plot {axes, ticks, labels, curves}
//   types Window, CurveType, CurveInput, Curve, Plot, Label

import type { AngleUnit } from './evaluate'

export const PLOT_W = 384
export const PLOT_H = 216

export interface Window {
  xmin: number
  xmax: number
  xscale: number
  ymin: number
  ymax: number
  yscale: number
}

export const INITIAL: Window = { xmin: -6.3, xmax: 6.3, xscale: 1, ymin: -3.1, ymax: 3.1, yscale: 1 }
export const STANDARD: Window = { xmin: -10, xmax: 10, xscale: 1, ymin: -10, ymax: 10, yscale: 1 }

export function trigWindow(angle: AngleUnit): Window {
  const half = angle === 'deg' ? 180 : angle === 'gra' ? 200 : Math.PI
  return { xmin: -3 * half, xmax: 3 * half, xscale: half / 2, ymin: -1.6, ymax: 1.6, yscale: 0.5 }
}

export type CurveType = 'y' | 'x' | 'gt' | 'lt' | 'ge' | 'le' | 'param'

export interface CurveInput {
  type: CurveType
  /** y = f(x); x = f(y); or x = f(t) for a parametric curve. */
  f: (v: number) => number
  /** y = g(t) for a parametric curve. */
  g?: (v: number) => number
  colour: number
  /** Costs a lot to evaluate (integral, sum, derivative): sample it far less. */
  heavy: boolean
}

export interface Curve {
  colour: number
  /** Each an unbroken run: x0, y0, x1, y1, … */
  lines: number[][]
  dashed: boolean
  /** Areas of an inequality, as polygons. */
  fill?: number[][]
}

export interface Label {
  x: number
  y: number
  text: string
}

export interface Plot {
  /** Where the x axis and the y axis are drawn, or null when off screen. */
  axes: { x: number | null; y: number | null }
  ticks: { x: number[]; y: number[] }
  labels: Label[]
  curves: Curve[]
}

export const toPixel = (w: Window, x: number, y: number): { x: number; y: number } => ({
  x: ((x - w.xmin) / (w.xmax - w.xmin)) * PLOT_W,
  y: ((w.ymax - y) / (w.ymax - w.ymin)) * PLOT_H
})

export const toValue = (w: Window, px: number, py: number): { x: number; y: number } => ({
  x: w.xmin + (px / PLOT_W) * (w.xmax - w.xmin),
  y: w.ymax - (py / PLOT_H) * (w.ymax - w.ymin)
})

const round = (v: number): number => Math.round(v * 100) / 100

/** Keeps far-off values from becoming huge numbers in the drawing. */
const clamp = (v: number, size: number): number => Math.max(-2 * size, Math.min(3 * size, v))

/**
 * Samples one coordinate against the other, both in pixels, splitting where the curve moves fast
 * and breaking it where it jumps or has no value. Returns runs of [along, across] pairs.
 */
function sample(f: (u: number) => number, length: number, size: number, heavy: boolean): [number, number][][] {
  const runs: [number, number][][] = []
  let run: [number, number][] = []
  let budget = heavy ? 180 : 8000
  const at = (u: number): number => {
    budget--
    const v = f(u)
    return Number.isFinite(v) ? v : NaN
  }
  const add = (u: number, v: number): void => {
    if (Number.isNaN(v)) return
    const last = run.at(-1)
    if (!last || last[0] !== u) run.push([u, v])
  }
  const cut = (): void => {
    if (run.length > 1) runs.push(run)
    run = []
  }
  /** Draws from a (already added) to b. */
  const join = (a: number, va: number, b: number, vb: number, depth: number): void => {
    const gapA = Number.isNaN(va)
    const gapB = Number.isNaN(vb)
    if (gapA && gapB) return cut()
    if (!gapA && !gapB) {
      const offOneSide = (va < 0 && vb < 0) || (va > size && vb > size)
      if (Math.abs(va - vb) <= 4 || offOneSide) return add(b, vb)
    }
    const limit = gapA || gapB ? 12 : 8
    if (heavy || depth >= limit || budget <= 0) {
      if (gapA || gapB || Math.abs(va - vb) > (heavy ? size / 2 : 2)) cut()
      return add(b, vb)
    }
    const mid = (a + b) / 2
    const vm = at(mid)
    join(a, va, mid, vm, depth + 1)
    join(mid, vm, b, vb, depth + 1)
  }
  const n = heavy ? 64 : length
  let u = 0
  let v = at(0)
  add(u, v)
  for (let i = 1; i <= n; i++) {
    const nextU = (i / n) * length
    const nextV = at(nextU)
    join(u, v, nextU, nextV, 0)
    u = nextU
    v = nextV
  }
  cut()
  return runs
}

export interface TRange {
  min: number
  max: number
  step: number
}

function parametric(w: Window, c: CurveInput, t: TRange): number[][] {
  const span = t.max - t.min
  const count = Math.min(c.heavy ? 64 : 1000, Math.max(1, Math.ceil(span / (t.step > 0 ? t.step : span / 200) - 1e-9)))
  const lines: number[][] = []
  let line: number[] = []
  const cut = (): void => {
    if (line.length > 2) lines.push(line)
    line = []
  }
  for (let i = 0; i <= count; i++) {
    const v = i === count ? t.max : t.min + (span * i) / count
    const p = toPixel(w, c.f(v), c.g?.(v) ?? NaN)
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      cut()
      continue
    }
    if (line.length && Math.hypot(p.x - line.at(-2)!, p.y - line.at(-1)!) > PLOT_W) cut()
    line.push(round(clamp(p.x, PLOT_W)), round(clamp(p.y, PLOT_H)))
  }
  cut()
  return lines
}

function trace(w: Window, c: CurveInput, t: TRange): Curve {
  if (c.type === 'param') return { colour: c.colour, lines: parametric(w, c, t), dashed: false }
  let lines: number[][]
  if (c.type === 'x') {
    const across = (py: number): number => toPixel(w, c.f(toValue(w, 0, py).y), 0).x
    lines = sample(across, PLOT_H, PLOT_W, c.heavy).map((run) => run.flatMap(([py, px]) => [round(clamp(px, PLOT_W)), round(py)]))
  } else {
    const across = (px: number): number => toPixel(w, 0, c.f(toValue(w, px, 0).x)).y
    lines = sample(across, PLOT_W, PLOT_H, c.heavy).map((run) => run.flatMap(([px, py]) => [round(px), round(clamp(py, PLOT_H))]))
  }
  const curve: Curve = { colour: c.colour, lines, dashed: c.type === 'gt' || c.type === 'lt' }
  if (c.type !== 'y' && c.type !== 'x') {
    const edge = c.type === 'gt' || c.type === 'ge' ? 0 : PLOT_H
    curve.fill = lines.map((line) => [...line, line.at(-2)!, edge, line[0]!, edge])
  }
  return curve
}

const MAX_TICKS = 60

function marks(min: number, max: number, scale: number): number[] {
  if (!(scale > 0)) return []
  const first = Math.ceil(min / scale - 1e-9)
  const count = Math.floor(max / scale + 1e-9) - first + 1
  if (!(count > 0 && count <= MAX_TICKS)) return []
  return Array.from({ length: count }, (_, i) => Number(((first + i) * scale).toPrecision(12)) + 0)
}

/** Every nth mark, so the numbers don't run into each other. */
function labelled(values: number[], room: number): number[] {
  const every = Math.max(1, Math.ceil(values.length / room))
  return values.filter((v) => v !== 0 && Math.round(v / (values[1]! - values[0]! || 1)) % every === 0)
}

export function buildPlot(w: Window, curves: CurveInput[], opts: { t?: TRange } = {}): Plot {
  const origin = toPixel(w, 0, 0)
  const axes = {
    x: w.ymin <= 0 && w.ymax >= 0 ? origin.y : null,
    y: w.xmin <= 0 && w.xmax >= 0 ? origin.x : null
  }
  const xs = marks(w.xmin, w.xmax, w.xscale)
  const ys = marks(w.ymin, w.ymax, w.yscale)
  const text = (v: number): string => String(Number(v.toPrecision(4))).replace('-', '−')
  const labels: Label[] = [
    ...labelled(xs, 8).map((v) => ({ x: toPixel(w, v, 0).x, y: axes.x ?? PLOT_H, text: text(v) })),
    ...labelled(ys, 6).map((v) => ({ x: axes.y ?? 0, y: toPixel(w, 0, v).y, text: text(v) }))
  ]
  const t = opts.t ?? { min: 0, max: 2 * Math.PI, step: Math.PI / 50 }
  return {
    axes,
    ticks: { x: xs.map((v) => toPixel(w, v, 0).x), y: ys.map((v) => toPixel(w, 0, v).y) },
    labels,
    curves: curves.map((c) => trace(w, c, t))
  }
}

/** A tidy spacing giving about `parts` divisions. */
export function niceStep(span: number, parts = 10): number {
  const raw = span / parts
  const power = 10 ** Math.floor(Math.log10(raw))
  const lead = raw / power
  return Number(((lead < 1.5 ? 1 : lead < 3.5 ? 2 : lead < 7.5 ? 5 : 10) * power).toPrecision(12))
}

/** The same x range, with y fitted to what the curves do over it. Poles don't stretch it. */
export function autoWindow(w: Window, curves: CurveInput[]): Window {
  const values: number[] = []
  for (const c of curves) {
    if (c.type === 'x' || c.type === 'param') continue
    const n = c.heavy ? 48 : 200
    for (let i = 0; i <= n; i++) {
      const y = c.f(w.xmin + ((w.xmax - w.xmin) * i) / n)
      if (Number.isFinite(y)) values.push(y)
    }
  }
  if (!values.length) return w
  values.sort((a, b) => a - b)
  const at = (q: number): number => values[Math.round(q * (values.length - 1))]!
  let [low, high] = [values[0]!, values.at(-1)!]
  if (high - low > 10 * (at(0.95) - at(0.05))) [low, high] = [at(0.05), at(0.95)]
  if (!(high - low > 1e-9 * Math.max(1, Math.abs(high)))) [low, high] = [low - 1, high + 1]
  const pad = (high - low) * 0.1
  return { ...w, ymin: low - pad, ymax: high + pad, yscale: niceStep(high - low + 2 * pad, 8) }
}
