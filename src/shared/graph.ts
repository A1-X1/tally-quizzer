import { compile, constant, ExprError, type Fn } from './expr'

// Graphs and charts written in quiz text as fenced blocks, drawn by Tally itself so every curve
// is exactly right:
//
//   ```graph                          ```chart
//   x: -1..5                          bar
//   y: -2..8                          categories: Mon, Tue, Wed
//   y = x^2 - 4x + 3 "f"              Sales: 3, 5, 2
//   point (1, 0) "A"                  ylabel: Units sold
//   ```                               ```
//
// This file reads a block into a spec and lays it out as SVG shapes plus text labels. The
// renderer puts the labels over the SVG as HTML so they can hold LaTeX. Nothing here touches
// the DOM, so the import check runs the same parser in the main process.

export type GraphKind = 'graph' | 'chart'

export interface GraphIssue {
  /** Line within the block, from 1; null for the block as a whole. */
  line: number | null
  message: string
  fix: string
}

export interface GraphLabel {
  /** Position in the SVG's own units (viewBox). */
  x: number
  y: number
  text: string
  anchor: 'start' | 'middle' | 'end'
  baseline: 'top' | 'middle' | 'bottom'
  cls: string
}

export interface DrawnGraph {
  svg: string
  labels: GraphLabel[]
  width: number
  height: number
  /** A text description for screen readers. */
  alt: string
  size: GraphSize
}

export type GraphSize = 'small' | 'medium' | 'large'
type Style = 'solid' | 'dashed' | 'dotted'

interface Range {
  min: number
  max: number
  step: number | null
  pi: boolean
}

type Item =
  | { kind: 'fn'; f: Fn; v: 'x' | 'y'; src: string; domain: [number, number] | null; style: Style; label: string | null; thick: boolean }
  | { kind: 'param'; fx: Fn; fy: Fn; src: string; t: [number, number]; style: Style; label: string | null; thick: boolean }
  | { kind: 'point'; x: number; y: number; label: string | null; open: boolean }
  | { kind: 'seg'; a: [number, number]; b: [number, number]; arrow: boolean; infinite: boolean; style: Style; label: string | null }
  | { kind: 'shade'; f: Fn; g: Fn | null; a: number; b: number; src: string }
  | { kind: 'label'; x: number; y: number; text: string }
  | { kind: 'circle'; cx: number; cy: number; r: number; style: Style; label: string | null }
  | { kind: 'polygon'; pts: [number, number][]; label: string | null }

export interface GraphSpec {
  kind: 'graph'
  x: Range | null
  y: Range | null
  grid: boolean
  equal: boolean
  size: GraphSize
  xlabel: string | null
  ylabel: string | null
  items: Item[]
  /** Each item's source line, for the description. */
  lines: string[]
}

type ChartType = 'bar' | 'line' | 'histogram' | 'box'

export interface ChartSpec {
  kind: 'chart'
  type: ChartType
  title: string | null
  xlabel: string | null
  ylabel: string | null
  y: Range | null
  size: GraphSize
  categories: string[]
  series: { name: string | null; values: number[] }[]
  /** Histogram bin edges. */
  bins: number[]
  /** Box plots: one per category: min, Q1, median, Q3, max. */
  boxes: { name: string; v: [number, number, number, number, number] }[]
}

export type AnySpec = GraphSpec | ChartSpec

export const MAX_GRAPH_LINES = 80
const MAX_ITEMS = 40

// ---------------------------------------------------------------------------------------------
// Reading a block
// ---------------------------------------------------------------------------------------------

/** Split on commas that are not inside brackets. */
function splitTop(s: string, sep = ','): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
    if (ch === sep && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

function num(src: string, what: string): number {
  const v = constant(src.trim())
  if (v === null) throw new ExprError(`${what} "${src.trim()}" is not a number.`)
  return v
}

/** "-1..5", "-1 to 5", "[-1, 5]", "-2pi..2pi step pi/2". */
function parseRange(src: string): Range {
  let s = src.trim()
  let step: number | null = null
  const stepM = /\s+step\s+(.+)$/i.exec(s)
  if (stepM) {
    step = num(stepM[1], 'The step')
    if (!(step > 0)) throw new ExprError('The step must be more than 0.')
    s = s.slice(0, stepM.index)
  }
  const pi = /pi|π/i.test(src)
  s = s.replace(/^\[|\]$/g, '').trim()
  let parts = s.split(/\.\.|\s+to\s+/i)
  if (parts.length !== 2) parts = splitTop(s)
  if (parts.length !== 2) throw new ExprError(`"${src.trim()}" is not a range. Write it as -2..5.`)
  const min = num(parts[0], 'The start')
  const max = num(parts[1], 'The end')
  if (!(max > min)) throw new ExprError(`The range ${src.trim()} must go from a smaller number to a larger one.`)
  return { min, max, step, pi }
}

function parsePoint(src: string): [number, number] {
  const m = /^\(\s*(.*)\s*\)$/.exec(src.trim())
  const parts = m ? splitTop(m[1]) : []
  if (parts.length !== 2) throw new ExprError(`"${src.trim()}" is not a point. Write it as (2, 3).`)
  return [num(parts[0], 'The x-coordinate'), num(parts[1], 'The y-coordinate')]
}

/** Every (a, b) in a line, in order. */
function pointsIn(src: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '(') {
      if (depth === 0) start = i
      depth++
    } else if (src[i] === ')') {
      depth--
      if (depth === 0 && start >= 0) out.push(src.slice(start, i + 1))
    }
  }
  return out
}

interface Mods {
  rest: string
  label: string | null
  style: Style
  thick: boolean
  open: boolean
  domain: string | null
}

/** Take a line's label ("A" or label …), style words and domain (for a..b) off its end. */
function takeMods(line: string): Mods {
  let rest = line
  let label: string | null = null
  const q = /\s*"([^"]*)"\s*$/.exec(rest) ?? /\s*“([^”]*)”\s*$/.exec(rest)
  if (q) {
    label = q[1].trim() || null
    rest = rest.slice(0, q.index)
  } else {
    const l = /\s+label\s+(.+)$/i.exec(rest)
    if (l) {
      label = l[1].trim() || null
      rest = rest.slice(0, l.index)
    }
  }
  let style: Style = 'solid'
  let thick = false
  let open = false
  rest = rest.replace(/\s+(dashed|dotted|solid|thick|open|closed|filled)\b/gi, (_, w: string) => {
    const k = w.toLowerCase()
    if (k === 'dashed' || k === 'dotted' || k === 'solid') style = k
    else if (k === 'thick') thick = true
    else if (k === 'open') open = true
    return ''
  })
  let domain: string | null = null
  const d = /\s+(?:for|on|where|when)\s+(?:[a-zθ]\s*(?:in|∈|=)\s*)?(.+)$/i.exec(rest)
  if (d) {
    domain = d[1].trim()
    rest = rest.slice(0, d.index)
  } else {
    // "-2 <= x <= 3" or "0 < x < 4" after a comma.
    const ineq = /\s*,\s*(.+?)\s*(<=|<|≤)\s*[xt]\s*(<=|<|≤)\s*(.+)$/i.exec(rest)
    if (ineq) {
      domain = `${ineq[1]}..${ineq[4]}`
      rest = rest.slice(0, ineq.index)
    }
  }
  return { rest: rest.trim(), label, style, thick, open, domain }
}

const SIZES: GraphSize[] = ['small', 'medium', 'large']

function parseGraphBody(body: string): { spec: GraphSpec; issues: GraphIssue[] } {
  const spec: GraphSpec = { kind: 'graph', x: null, y: null, grid: true, equal: false, size: 'medium', xlabel: null, ylabel: null, items: [], lines: [] }
  const issues: GraphIssue[] = []
  const lines = body.split('\n')
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) return
    const fail = (message: string, fix: string): void => {
      issues.push({ line: lineNo, message, fix })
    }
    try {
      // Settings: "name: value".
      const set = /^(x|y|xrange|yrange|xlabel|ylabel|grid|size|equal|axes)\s*:\s*(.*)$/i.exec(line)
      if (set) {
        const key = set[1].toLowerCase()
        const v = set[2].trim()
        if (key === 'x' || key === 'xrange') spec.x = parseRange(v)
        else if (key === 'y' || key === 'yrange') spec.y = parseRange(v)
        else if (key === 'xlabel') spec.xlabel = v.replace(/^"|"$/g, '') || null
        else if (key === 'ylabel') spec.ylabel = v.replace(/^"|"$/g, '') || null
        else if (key === 'grid') spec.grid = !/^(off|no|false|none|0)$/i.test(v)
        else if (key === 'equal') spec.equal = !/^(off|no|false|0)$/i.test(v)
        else if (key === 'size') {
          const s = v.toLowerCase() as GraphSize
          if (!SIZES.includes(s)) fail(`"${v}" is not a size.`, 'Use small, medium or large.')
          else spec.size = s
        }
        return
      }
      if (/^equal$/i.test(line)) {
        spec.equal = true
        return
      }
      if (spec.items.length >= MAX_ITEMS) {
        fail(`A graph can have at most ${MAX_ITEMS} curves, points and shapes.`, 'Split it into two graphs.')
        return
      }
      const m = takeMods(line)
      const rest = m.rest
      const word = /^([a-z]+)\b\s*(.*)$/i.exec(rest)
      const w = word ? word[1].toLowerCase() : ''
      const after = word ? word[2] : ''
      const add = (item: Item): void => {
        spec.items.push(item)
        spec.lines.push(line)
      }

      if (w === 'point' || w === 'points') {
        const pts = pointsIn(after)
        if (pts.length === 0) return fail('A point needs coordinates.', 'Write it as point (2, 3) "A".')
        pts.forEach((p, i) => {
          const [x, y] = parsePoint(p)
          add({ kind: 'point', x, y, label: pts.length === 1 || i === 0 ? m.label : null, open: m.open })
        })
        return
      }
      if (w === 'segment' || w === 'arrow' || w === 'vector' || w === 'line') {
        const pts = pointsIn(after)
        if (pts.length !== 2) return fail(`${w} needs two points.`, `Write it as ${w} (0, 0) (2, 3).`)
        add({ kind: 'seg', a: parsePoint(pts[0]), b: parsePoint(pts[1]), arrow: w === 'arrow' || w === 'vector', infinite: w === 'line', style: m.style, label: m.label })
        return
      }
      if (w === 'label' || w === 'text') {
        const pts = pointsIn(after)
        const text = m.label ?? after.slice(after.indexOf(pts[0] ?? '') + (pts[0]?.length ?? 0)).trim()
        if (pts.length !== 1 || !text) return fail('A label needs a position and some text.', 'Write it as label (2, 3) "Maximum".')
        const [x, y] = parsePoint(pts[0])
        add({ kind: 'label', x, y, text })
        return
      }
      if (w === 'circle') {
        const pts = pointsIn(after)
        if (pts.length !== 1) return fail('A circle needs a centre and a radius.', 'Write it as circle (0, 0) 2.')
        const r = num(after.slice(after.indexOf(pts[0]) + pts[0].length), 'The radius')
        if (!(r > 0)) return fail('The radius must be more than 0.', 'Write it as circle (0, 0) 2.')
        const [cx, cy] = parsePoint(pts[0])
        add({ kind: 'circle', cx, cy, r, style: m.style, label: m.label })
        return
      }
      if (w === 'polygon' || w === 'triangle') {
        const pts = pointsIn(after).map(parsePoint)
        if (pts.length < 3) return fail('A polygon needs at least three points.', 'Write it as polygon (0, 0) (4, 0) (2, 3).')
        add({ kind: 'polygon', pts, label: m.label })
        return
      }
      if (w === 'asymptote') {
        const e = /^([xy])\s*=\s*(.+)$/i.exec(after.trim())
        if (!e) return fail('An asymptote needs an equation.', 'Write it as asymptote x = 2 or asymptote y = 1.')
        const c = num(e[2], 'The asymptote')
        if (e[1].toLowerCase() === 'x') add({ kind: 'fn', f: () => c, v: 'y', src: after.trim(), domain: null, style: 'dashed', label: m.label, thick: false })
        else add({ kind: 'fn', f: () => c, v: 'x', src: after.trim(), domain: null, style: 'dashed', label: m.label, thick: false })
        return
      }
      if (w === 'shade') {
        if (!m.domain) return fail('Shading needs the x-values it covers.', 'Write it as shade under y = x^2 for 0..2, or shade between y = x and y = x^2 for 0..1.')
        const r = parseRange(m.domain)
        const between = /^between\s+(.+?)\s+and\s+(.+)$/i.exec(after.trim())
        const expr = (s: string): string => s.trim().replace(/^(?:y|[a-z]\(x\))\s*=\s*/i, '')
        if (between) {
          add({ kind: 'shade', f: compile(expr(between[1]), ['x']), g: compile(expr(between[2]), ['x']), a: r.min, b: r.max, src: after.trim() })
        } else {
          const one = after.trim().replace(/^(under|above|below)\s+/i, '')
          add({ kind: 'shade', f: compile(expr(one), ['x']), g: null, a: r.min, b: r.max, src: after.trim() })
        }
        return
      }
      // Parametric: (f(t), g(t)) for 0..2pi, or parametric (…).
      const paramSrc = rest.replace(/^parametric\s*/i, '')
      if (/^\(/.test(paramSrc) && pointsIn(paramSrc)[0] === paramSrc) {
        const inner = splitTop(paramSrc.slice(1, -1))
        if (inner.length !== 2) return fail('A parametric curve needs two formulas in t.', 'Write it as (cos(t), sin(t)) for 0..2pi.')
        const t = m.domain ? parseRange(m.domain) : { min: 0, max: 2 * Math.PI }
        add({ kind: 'param', fx: compile(inner[0], ['t']), fy: compile(inner[1], ['t']), src: rest, t: [t.min, t.max], style: m.style, label: m.label, thick: m.thick })
        return
      }
      // Polar: r = 1 + cos(t).
      const polar = /^r\s*(?:\(\s*(?:t|θ|theta)\s*\))?\s*=\s*(.+)$/i.exec(rest)
      if (polar) {
        const r = compile(polar[1], ['t', 'theta'])
        const t = m.domain ? parseRange(m.domain) : { min: 0, max: 2 * Math.PI }
        add({
          kind: 'param',
          fx: (v) => r({ t: v.t, theta: v.t }) * Math.cos(v.t),
          fy: (v) => r({ t: v.t, theta: v.t }) * Math.sin(v.t),
          src: rest,
          t: [t.min, t.max],
          style: m.style,
          label: m.label,
          thick: m.thick
        })
        return
      }
      // y = f(x), f(x) = …, x = g(y).
      const eq = /^(?:(y)|(x)|([a-zA-Z])\s*\(\s*x\s*\))\s*=\s*(.+)$/.exec(rest)
      if (eq) {
        const v: 'x' | 'y' = eq[2] ? 'y' : 'x'
        const f = compile(eq[4], [v])
        const domain = m.domain ? parseRange(m.domain) : null
        const label = m.label ?? (eq[3] ? eq[3] : null)
        add({ kind: 'fn', f, v: v === 'x' ? 'x' : 'y', src: rest, domain: domain ? [domain.min, domain.max] : null, style: m.style, label, thick: m.thick })
        return
      }
      fail(
        `"${line.length > 50 ? `${line.slice(0, 47)}…` : line}" isn't something Tally can draw.`,
        'Start the line with y =, x =, r =, point, segment, arrow, line, circle, polygon, shade, label or asymptote, or a setting such as x: -2..5.'
      )
    } catch (e) {
      if (e instanceof ExprError) fail(e.message, 'Check the formula on this line.')
      else throw e
    }
  })
  if (spec.items.length === 0 && issues.length === 0) issues.push({ line: null, message: 'The graph has nothing to draw.', fix: 'Add a line such as y = x^2, or point (1, 2).' })
  return { spec, issues }
}

const CHART_TYPES: ChartType[] = ['bar', 'line', 'histogram', 'box']

/** Numbers separated by commas. With gaps, "-" is a missing value (NaN): no bar, a break in the line. */
function numbers(src: string, lineNo: number, issues: GraphIssue[], gaps = false): number[] {
  const out: number[] = []
  for (const part of splitTop(src)) {
    if (gaps && part.trim() === '-') {
      out.push(NaN)
      continue
    }
    const v = constant(part)
    if (v === null) {
      issues.push({ line: lineNo, message: `"${part}" is not a number.`, fix: 'Separate the values with commas, such as 3, 5, 2.' })
      return []
    }
    out.push(v)
  }
  return out
}

function parseChartBody(body: string): { spec: ChartSpec; issues: GraphIssue[] } {
  const spec: ChartSpec = { kind: 'chart', type: 'bar', title: null, xlabel: null, ylabel: null, y: null, size: 'medium', categories: [], series: [], bins: [], boxes: [] }
  const issues: GraphIssue[] = []
  const pairs: { key: string; value: string; line: number }[] = []
  let typed = false
  body.split('\n').forEach((raw, idx) => {
    const line = raw.trim()
    const lineNo = idx + 1
    if (!line || line.startsWith('#')) return
    if (!typed && CHART_TYPES.includes(line.toLowerCase() as ChartType)) {
      spec.type = line.toLowerCase() as ChartType
      typed = true
      return
    }
    const kv = /^([^:]+):\s*(.*)$/.exec(line)
    if (!kv) {
      issues.push({ line: lineNo, message: `"${line}" needs a name and values, such as Mon: 3.`, fix: 'Write each line as name: value, or start the block with bar, line, histogram or box.' })
      return
    }
    pairs.push({ key: kv[1].trim(), value: kv[2].trim(), line: lineNo })
  })
  const rows: typeof pairs = []
  for (const p of pairs) {
    const k = p.key.toLowerCase()
    if (k === 'type') {
      if (!CHART_TYPES.includes(p.value.toLowerCase() as ChartType)) issues.push({ line: p.line, message: `"${p.value}" is not a chart type.`, fix: 'Use bar, line, histogram or box.' })
      else spec.type = p.value.toLowerCase() as ChartType
    } else if (k === 'title') spec.title = p.value || null
    else if (k === 'xlabel') spec.xlabel = p.value || null
    else if (k === 'ylabel') spec.ylabel = p.value || null
    else if (k === 'size') {
      if (SIZES.includes(p.value.toLowerCase() as GraphSize)) spec.size = p.value.toLowerCase() as GraphSize
      else issues.push({ line: p.line, message: `"${p.value}" is not a size.`, fix: 'Use small, medium or large.' })
    } else if (k === 'y') {
      try {
        spec.y = parseRange(p.value)
      } catch (e) {
        issues.push({ line: p.line, message: (e as Error).message, fix: 'Write the range as 0..10.' })
      }
    } else if (k === 'categories') spec.categories = splitTop(p.value).filter(Boolean)
    else if (k === 'bins') spec.bins = numbers(p.value, p.line, issues)
    else rows.push(p)
  }
  if (spec.type === 'box') {
    for (const r of rows) {
      const v = numbers(r.value, r.line, issues)
      if (v.length !== 5) {
        issues.push({ line: r.line, message: `A box plot needs five numbers; "${r.key}" has ${v.length}.`, fix: 'Give the minimum, lower quartile, median, upper quartile and maximum, such as 2, 5, 7, 9, 12.' })
        continue
      }
      if (v.some((x, i) => i > 0 && x < v[i - 1])) {
        issues.push({ line: r.line, message: `The five numbers for "${r.key}" must not go down.`, fix: 'Order them: minimum, lower quartile, median, upper quartile, maximum.' })
        continue
      }
      spec.boxes.push({ name: r.key, v: v as [number, number, number, number, number] })
    }
    if (!spec.boxes.length && !issues.length) issues.push({ line: null, message: 'The box plot has no data.', fix: 'Add a line such as Group A: 2, 5, 7, 9, 12.' })
    return { spec, issues }
  }
  if (spec.type === 'histogram') {
    const counts = rows.find((r) => /^(counts?|frequenc(y|ies)|frequency density|values?)$/i.test(r.key))
    const v = counts ? numbers(counts.value, counts.line, issues) : []
    if (spec.bins.length < 2) issues.push({ line: null, message: 'A histogram needs its bin edges.', fix: 'Add a line such as bins: 0, 10, 20, 30.' })
    else if (spec.bins.some((b, i) => i > 0 && b <= spec.bins[i - 1])) issues.push({ line: null, message: 'The bin edges must go up.', fix: 'Write them in order, such as bins: 0, 10, 20, 30.' })
    else if (v.length !== spec.bins.length - 1) issues.push({ line: counts?.line ?? null, message: `${spec.bins.length - 1} bins need ${spec.bins.length - 1} counts; there are ${v.length}.`, fix: 'Give one count per bin, such as frequency: 3, 5, 2.' })
    spec.series = [{ name: counts && !/^values?$/i.test(counts.key) ? null : null, values: v }]
    return { spec, issues }
  }
  if (spec.categories.length) {
    for (const r of rows) {
      const v = numbers(r.value, r.line, issues, true)
      if (v.length && v.length !== spec.categories.length) {
        issues.push({ line: r.line, message: `"${r.key}" has ${v.length} values but there are ${spec.categories.length} categories.`, fix: 'Give one value per category, in the same order.' })
        continue
      }
      if (v.length) spec.series.push({ name: r.key, values: v })
    }
  } else {
    const values: number[] = []
    for (const r of rows) {
      const v = numbers(r.value, r.line, issues)
      if (v.length !== 1) {
        if (v.length > 1) issues.push({ line: r.line, message: `"${r.key}" has several values.`, fix: 'For several series, add a categories: line and give each series one value per category.' })
        continue
      }
      spec.categories.push(r.key)
      values.push(v[0])
    }
    if (values.length) spec.series.push({ name: null, values })
  }
  if (spec.series.length === 0 && !issues.length) issues.push({ line: null, message: 'The chart has no data.', fix: 'Add lines such as Mon: 3 and Tue: 5.' })
  if (spec.series.length > 6) issues.push({ line: null, message: 'A chart can have at most 6 series.', fix: 'Split it into two charts.' })
  if (spec.categories.length > 30) issues.push({ line: null, message: 'A chart can have at most 30 categories.', fix: 'Group some together.' })
  return { spec, issues }
}

/** Read a ```graph or ```chart block. */
export function parseGraph(kind: GraphKind, body: string): { spec: AnySpec | null; issues: GraphIssue[] } {
  const lineCount = body.split('\n').length
  if (lineCount > MAX_GRAPH_LINES) return { spec: null, issues: [{ line: null, message: `The ${kind} has ${lineCount} lines; the most is ${MAX_GRAPH_LINES}.`, fix: 'Simplify it.' }] }
  const r = kind === 'graph' ? parseGraphBody(body) : parseChartBody(body)
  return r.issues.length ? { spec: r.spec, issues: r.issues } : { spec: r.spec, issues: [] }
}

/** Every ```graph and ```chart block in some quiz text. */
export function graphBlocks(text: string): { kind: GraphKind; body: string }[] {
  const out: { kind: GraphKind; body: string }[] = []
  const re = /^ {0,3}(`{3,}|~{3,})[ \t]*(graph|chart|plot)\b[^\n]*\n([\s\S]*?)\n {0,3}\1[ \t]*$/gim
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) out.push({ kind: m[2].toLowerCase() === 'chart' ? 'chart' : 'graph', body: m[3] })
  return out
}

/** Problems with the graphs and charts in some quiz text, each as one sentence and a fix. */
export function graphProblems(text: string): { message: string; fix: string }[] {
  const out: { message: string; fix: string }[] = []
  for (const b of graphBlocks(text)) {
    const { spec, issues } = parseGraph(b.kind, b.body)
    for (const i of issues) out.push({ message: `In the ${b.kind}${i.line ? `, line ${i.line}` : ''}: ${i.message}`, fix: i.fix })
    if (spec && !issues.length) {
      try {
        drawGraph(spec)
      } catch (e) {
        out.push({ message: `The ${b.kind} can't be drawn: ${(e as Error).message}`, fix: 'Check its ranges and step.' })
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Laying out
// ---------------------------------------------------------------------------------------------

const W = 560
const H = 380
const PAD = { left: 44, right: 18, top: 16, bottom: 34 }

const f2 = (n: number): string => (Math.round(n * 100) / 100).toString()

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const r = raw / mag
  return (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag
}

function piStep(span: number, target: number): number {
  const raw = span / Math.max(1, target) / Math.PI
  const options = [1 / 12, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1, 2, 4, 8]
  return (options.find((o) => o >= raw) ?? 8) * Math.PI
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : Math.abs(a)
}

/** A tick's text: 2.5, −3, or π/2 as LaTeX. */
function tickText(v: number, step: number, pi: boolean): string {
  if (Math.abs(v) < step * 1e-6) return '0'
  if (pi) {
    // v = (num/den) π
    for (const den of [1, 2, 3, 4, 6, 12]) {
      const n = (v / Math.PI) * den
      if (Math.abs(n - Math.round(n)) < 1e-6) {
        let nn = Math.round(n)
        let dd = den
        const g = gcd(nn, dd)
        nn /= g
        dd /= g
        const sign = nn < 0 ? '-' : ''
        const a = Math.abs(nn)
        const top = a === 1 ? '\\pi' : `${a}\\pi`
        return dd === 1 ? `$${sign}${top}$` : `$${sign}\\frac{${top}}{${dd}}$`
      }
    }
  }
  const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)))
  const s = v.toFixed(decimals)
  return s.startsWith('-') ? `−${s.slice(1)}` : s
}

function ticks(min: number, max: number, step: number): number[] {
  const out: number[] = []
  const first = Math.ceil(min / step - 1e-9) * step
  for (let v = first; v <= max + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v)
    if (out.length > 60) throw new Error('the step is too small for the range')
  }
  return out
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const DASH: Record<Style, string> = { solid: '', dashed: ' stroke-dasharray="9 6"', dotted: ' stroke-dasharray="2 5"' }

function arrowHead(x1: number, y1: number, x2: number, y2: number, cls: string, size = 9): string {
  const a = Math.atan2(y2 - y1, x2 - x1)
  const p = (da: number): string => `${f2(x2 - size * Math.cos(a + da))},${f2(y2 - size * Math.sin(a + da))}`
  return `<polygon class="${cls}" points="${f2(x2)},${f2(y2)} ${p(0.42)} ${p(-0.42)}"/>`
}

/** Sample a curve into SVG path data, breaking it where it leaves the plot or jumps. */
function curvePath(points: [number, number][], top: number, bottom: number): string {
  const lim = (bottom - top) * 3
  let d = ''
  let pen = false
  let prev: [number, number] | null = null
  for (const p of points) {
    const [x, y] = p
    if (!Number.isFinite(y) || !Number.isFinite(x)) {
      pen = false
      prev = null
      continue
    }
    const cy = Math.max(top - lim, Math.min(bottom + lim, y))
    if (prev) {
      const jump = Math.abs(cy - prev[1])
      const outside = (prev[1] < top && cy > bottom) || (prev[1] > bottom && cy < top)
      if (outside && jump > bottom - top) pen = false
    }
    d += `${pen ? 'L' : 'M'}${f2(x)},${f2(cy)}`
    pen = true
    prev = [x, cy]
  }
  return d
}

function robustSpan(values: number[]): [number, number] | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const lo = v[Math.floor(v.length * 0.03)]
  const hi = v[Math.min(v.length - 1, Math.ceil(v.length * 0.97) - 1)]
  return [lo, hi]
}

let uid = 0

function drawPlot(spec: GraphSpec): DrawnGraph {
  const items = spec.items
  // x range: as given, else from domains and points, else −5..5.
  let xr = spec.x
  if (!xr) {
    const xs: number[] = []
    for (const it of items) {
      if (it.kind === 'fn' && it.v === 'x' && it.domain) xs.push(...it.domain)
      if (it.kind === 'point' || it.kind === 'label') xs.push(it.x)
      if (it.kind === 'seg') xs.push(it.a[0], it.b[0])
      if (it.kind === 'circle') xs.push(it.cx - it.r, it.cx + it.r)
      if (it.kind === 'polygon') xs.push(...it.pts.map((p) => p[0]))
      if (it.kind === 'shade') xs.push(it.a, it.b)
      if (it.kind === 'param') {
        for (let k = 0; k <= 200; k++) xs.push(it.fx({ t: it.t[0] + ((it.t[1] - it.t[0]) * k) / 200 }))
      }
      if (it.kind === 'fn' && it.v === 'y') xs.push(it.f({ y: 0 }))
    }
    const fin = xs.filter(Number.isFinite)
    let min = fin.length ? Math.min(...fin) : -5
    let max = fin.length ? Math.max(...fin) : 5
    const onlyFns = items.every((it) => it.kind === 'fn' && !it.domain)
    if (onlyFns || max - min < 1e-9) {
      min = Math.min(min, -5)
      max = Math.max(max, 5)
    } else {
      const pad = (max - min) * 0.1
      min -= pad
      max += pad
      if (min > 0 && min < (max - min) * 0.4) min = 0
      if (max < 0 && -max < (max - min) * 0.4) max = 0
    }
    xr = { min, max, step: null, pi: items.some((it) => (it.kind === 'fn' || it.kind === 'param') && /pi|π|sin|cos|tan/i.test(it.src)) && max - min >= Math.PI }
  }
  // y range: as given, else from the curves (ignoring spikes near asymptotes) and the points.
  let yr = spec.y
  if (!yr) {
    const ys: number[] = []
    const pts: number[] = []
    for (const it of items) {
      if (it.kind === 'fn' && it.v === 'x') {
        const [a, b] = it.domain ? [Math.max(it.domain[0], xr.min), Math.min(it.domain[1], xr.max)] : [xr.min, xr.max]
        for (let k = 0; k <= 400; k++) ys.push(it.f({ x: a + ((b - a) * k) / 400 }))
      }
      if (it.kind === 'fn' && it.v === 'y' && it.domain) pts.push(...it.domain)
      if (it.kind === 'param') for (let k = 0; k <= 400; k++) ys.push(it.fy({ t: it.t[0] + ((it.t[1] - it.t[0]) * k) / 400 }))
      if (it.kind === 'point' || it.kind === 'label') pts.push(it.y)
      if (it.kind === 'seg') pts.push(it.a[1], it.b[1])
      if (it.kind === 'circle') pts.push(it.cy - it.r, it.cy + it.r)
      if (it.kind === 'polygon') pts.push(...it.pts.map((p) => p[1]))
    }
    const span = robustSpan(ys)
    const all = [...(span ?? []), ...pts.filter(Number.isFinite)]
    let min = all.length ? Math.min(...all) : -5
    let max = all.length ? Math.max(...all) : 5
    if (max - min < 1e-9) {
      min -= 1
      max += 1
    }
    const pad = (max - min) * 0.1
    min -= pad
    max += pad
    if (min > 0 && min < (max - min) * 0.35) min = 0
    if (max < 0 && -max < (max - min) * 0.35) max = 0
    yr = { min, max, step: null, pi: false }
  }
  const pw = W - PAD.left - PAD.right
  let ph = H - PAD.top - PAD.bottom
  let height = H
  if (spec.equal) {
    // Same scale on both axes: grow the shorter range to fit the plot's shape.
    const sx = pw / (xr.max - xr.min)
    const sy = ph / (yr.max - yr.min)
    if (sx < sy) {
      const want = ph / sx
      const mid = (yr.min + yr.max) / 2
      if (spec.y) {
        ph = (yr.max - yr.min) * sx
        height = ph + PAD.top + PAD.bottom
      } else yr = { ...yr, min: mid - want / 2, max: mid + want / 2 }
    } else {
      const want = pw / sy
      const mid = (xr.min + xr.max) / 2
      if (!spec.x) xr = { ...xr, min: mid - want / 2, max: mid + want / 2 }
      else {
        ph = (yr.max - yr.min) * sx
        height = ph + PAD.top + PAD.bottom
      }
    }
  }
  const X = (x: number): number => PAD.left + ((x - xr!.min) / (xr!.max - xr!.min)) * pw
  const Y = (y: number): number => PAD.top + ph - ((y - yr!.min) / (yr!.max - yr!.min)) * ph
  const top = PAD.top
  const bottom = PAD.top + ph
  const left = PAD.left
  const right = PAD.left + pw

  const xs = xr.step ?? (xr.pi ? piStep(xr.max - xr.min, pw / 70) : niceStep(xr.max - xr.min, pw / 64))
  const ysStep = yr.step ?? (yr.pi ? piStep(yr.max - yr.min, ph / 46) : niceStep(yr.max - yr.min, ph / 44))
  const xt = ticks(xr.min, xr.max, xs)
  const yt = ticks(yr.min, yr.max, ysStep)
  const axisY = yr.min <= 0 && yr.max >= 0 ? Y(0) : bottom
  const axisX = xr.min <= 0 && xr.max >= 0 ? X(0) : left

  const id = `g${++uid}`
  const parts: string[] = []
  const labels: GraphLabel[] = []
  parts.push(`<defs><clipPath id="${id}"><rect x="${left}" y="${top}" width="${pw}" height="${ph}"/></clipPath></defs>`)
  if (spec.grid) {
    const g = [
      ...xt.map((v) => `M${f2(X(v))},${top}V${f2(bottom)}`),
      ...yt.map((v) => `M${left},${f2(Y(v))}H${f2(right)}`)
    ].join('')
    parts.push(`<path class="g-grid" d="${g}"/>`)
  }
  // Axes, with arrows at the positive ends.
  parts.push(`<path class="g-axis" d="M${left},${f2(axisY)}H${right + 8}M${f2(axisX)},${f2(bottom)}V${top - 8}"/>`)
  parts.push(arrowHead(left, axisY, right + 12, axisY, 'g-axis-head', 8))
  parts.push(arrowHead(axisX, bottom, axisX, top - 12, 'g-axis-head', 8))
  const tickD = [...xt.map((v) => `M${f2(X(v))},${f2(axisY - 4)}v8`), ...yt.map((v) => `M${f2(axisX - 4)},${f2(Y(v))}h8`)].join('')
  parts.push(`<path class="g-tick" d="${tickD}"/>`)
  const origin = axisX === X(0) && axisY === Y(0)
  for (const v of xt) {
    if (origin && v === 0) continue
    labels.push({ x: X(v), y: axisY + 7, text: tickText(v, xs, xr.pi), anchor: 'middle', baseline: 'top', cls: 'g-tick-label' })
  }
  for (const v of yt) {
    if (origin && v === 0) continue
    labels.push({ x: axisX - 7, y: Y(v), text: tickText(v, ysStep, yr.pi), anchor: 'end', baseline: 'middle', cls: 'g-tick-label' })
  }
  if (origin) labels.push({ x: axisX - 6, y: axisY + 6, text: '0', anchor: 'end', baseline: 'top', cls: 'g-tick-label' })
  if (spec.xlabel) labels.push({ x: right + 10, y: axisY - 8, text: spec.xlabel, anchor: 'end', baseline: 'bottom', cls: 'g-axis-label' })
  if (spec.ylabel) labels.push({ x: axisX + 10, y: top - 6, text: spec.ylabel, anchor: 'start', baseline: 'top', cls: 'g-axis-label' })

  const shapes: string[] = []
  let series = 0
  const nextColour = (): number => (series++ % 6) + 1
  const N = 900
  for (const it of items) {
    if (it.kind === 'shade') {
      const a = Math.max(it.a, xr.min)
      const b = Math.min(it.b, xr.max)
      const up: string[] = []
      const down: string[] = []
      for (let k = 0; k <= 200; k++) {
        const x = a + ((b - a) * k) / 200
        const fy = it.f({ x })
        const gy = it.g ? it.g({ x }) : 0
        if (!Number.isFinite(fy) || !Number.isFinite(gy)) continue
        const clampY = (y: number): number => Math.max(top - 2, Math.min(bottom + 2, Y(y)))
        up.push(`${f2(X(x))},${f2(clampY(fy))}`)
        down.unshift(`${f2(X(x))},${f2(clampY(gy))}`)
      }
      if (up.length > 1) shapes.push(`<polygon class="g-shade" points="${[...up, ...down].join(' ')}"/>`)
    }
  }
  for (const it of items) {
    if (it.kind === 'fn') {
      const c = nextColour()
      const pts: [number, number][] = []
      if (it.v === 'x') {
        const [a, b] = it.domain ? [Math.max(it.domain[0], xr.min), Math.min(it.domain[1], xr.max)] : [xr.min, xr.max]
        if (b <= a) continue
        for (let k = 0; k <= N; k++) {
          const x = a + ((b - a) * k) / N
          pts.push([X(x), Y(it.f({ x }))])
        }
      } else {
        const [a, b] = it.domain ? [Math.max(it.domain[0], yr.min), Math.min(it.domain[1], yr.max)] : [yr.min, yr.max]
        if (b <= a) continue
        for (let k = 0; k <= N; k++) {
          const y = a + ((b - a) * k) / N
          const x = it.f({ y })
          pts.push([Number.isFinite(x) ? X(x) : NaN, Y(y)])
        }
      }
      shapes.push(`<path class="g-curve g-c${c}${it.thick ? ' g-thick' : ''}" d="${curvePath(pts, top, bottom)}"${DASH[it.style]}/>`)
      if (it.label) {
        // Label the curve at the last point it shows inside the plot.
        const inside = pts.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && y >= top + 4 && y <= bottom - 4 && x >= left && x <= right)
        const at = inside[Math.max(0, Math.floor(inside.length * 0.94) - 1)]
        if (at) labels.push({ x: Math.min(at[0] + 6, right - 2), y: at[1] - 6, text: it.label, anchor: at[0] > right - 40 ? 'end' : 'start', baseline: 'bottom', cls: `g-curve-label g-t${c}` })
      }
    } else if (it.kind === 'param') {
      const c = nextColour()
      const pts: [number, number][] = []
      for (let k = 0; k <= N; k++) {
        const t = it.t[0] + ((it.t[1] - it.t[0]) * k) / N
        pts.push([X(it.fx({ t })), Y(it.fy({ t }))])
      }
      shapes.push(`<path class="g-curve g-c${c}${it.thick ? ' g-thick' : ''}" d="${curvePath(pts, top, bottom)}"${DASH[it.style]}/>`)
      if (it.label) {
        const at = pts[Math.floor(pts.length / 8)]
        if (at && Number.isFinite(at[0]) && Number.isFinite(at[1])) labels.push({ x: at[0] + 6, y: at[1] - 6, text: it.label, anchor: 'start', baseline: 'bottom', cls: `g-curve-label g-t${c}` })
      }
    } else if (it.kind === 'seg') {
      let [x1, y1, x2, y2] = [X(it.a[0]), Y(it.a[1]), X(it.b[0]), Y(it.b[1])]
      if (it.infinite) {
        const dx = x2 - x1
        const dy = y2 - y1
        const k = 4000 / Math.max(1e-9, Math.hypot(dx, dy))
        ;[x1, y1, x2, y2] = [x1 - dx * k, y1 - dy * k, x2 + dx * k, y2 + dy * k]
      }
      const c = it.arrow ? 0 : nextColour()
      const cls = it.arrow ? 'g-vector' : `g-curve g-c${c}`
      shapes.push(`<path class="${cls}" d="M${f2(x1)},${f2(y1)}L${f2(x2)},${f2(y2)}"${DASH[it.style]}/>`)
      if (it.arrow) shapes.push(arrowHead(x1, y1, x2, y2, 'g-vector-head', 11))
      if (it.label) {
        const mx = it.infinite ? X(it.b[0]) : (x1 + x2) / 2
        const my = it.infinite ? Y(it.b[1]) : (y1 + y2) / 2
        labels.push({ x: mx + 6, y: my - 6, text: it.label, anchor: 'start', baseline: 'bottom', cls: `g-curve-label${c ? ` g-t${c}` : ''}` })
      }
    } else if (it.kind === 'circle') {
      const c = nextColour()
      const rx = Math.abs(X(it.cx + it.r) - X(it.cx))
      const ry = Math.abs(Y(it.cy + it.r) - Y(it.cy))
      shapes.push(`<ellipse class="g-curve g-c${c}" cx="${f2(X(it.cx))}" cy="${f2(Y(it.cy))}" rx="${f2(rx)}" ry="${f2(ry)}"${DASH[it.style]}/>`)
      if (it.label) labels.push({ x: X(it.cx) + rx * 0.72 + 4, y: Y(it.cy) - ry * 0.72 - 4, text: it.label, anchor: 'start', baseline: 'bottom', cls: `g-curve-label g-t${c}` })
    } else if (it.kind === 'polygon') {
      shapes.push(`<polygon class="g-polygon" points="${it.pts.map(([x, y]) => `${f2(X(x))},${f2(Y(y))}`).join(' ')}"/>`)
      if (it.label) {
        const cx = it.pts.reduce((s, p) => s + p[0], 0) / it.pts.length
        const cy = it.pts.reduce((s, p) => s + p[1], 0) / it.pts.length
        labels.push({ x: X(cx), y: Y(cy), text: it.label, anchor: 'middle', baseline: 'middle', cls: 'g-curve-label' })
      }
    }
  }
  const marks: string[] = []
  for (const it of items) {
    if (it.kind === 'point') {
      const px = X(it.x)
      const py = Y(it.y)
      marks.push(`<circle class="${it.open ? 'g-point g-open' : 'g-point'}" cx="${f2(px)}" cy="${f2(py)}" r="4.5"/>`)
      if (it.label) labels.push({ x: px + 7, y: py - 6, text: it.label, anchor: px > right - 30 ? 'end' : 'start', baseline: 'bottom', cls: 'g-point-label' })
    } else if (it.kind === 'label') {
      labels.push({ x: X(it.x), y: Y(it.y), text: it.text, anchor: 'middle', baseline: 'middle', cls: 'g-text' })
    }
  }
  parts.push(`<g clip-path="url(#${id})">${shapes.join('')}</g>`)
  parts.push(marks.join(''))
  const svg = `<svg viewBox="0 0 ${W} ${f2(height)}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${parts.join('')}</svg>`
  const alt = `Graph. ${spec.lines.join('; ')}. x from ${f2(xr.min)} to ${f2(xr.max)}, y from ${f2(yr.min)} to ${f2(yr.max)}.`
  return { svg, labels: labels.filter((l) => l.y >= -10 && l.y <= height + 10), width: W, height, alt, size: spec.size }
}

function drawChart(spec: ChartSpec): DrawnGraph {
  const titleH = spec.title ? 22 : 0
  const legend = spec.series.length > 1
  const left = PAD.left + (spec.ylabel ? 18 : 0)
  const right = W - PAD.right
  // Legend entries flow left to right and wrap, sized by an estimate of their text width.
  const legendAt: { x: number; row: number }[] = []
  if (legend) {
    let x = left + 4
    let row = 0
    for (const ser of spec.series) {
      const w = 26 + (ser.name ?? '').length * 8.6
      if (x > left + 4 && x + w > right) {
        x = left + 4
        row++
      }
      legendAt.push({ x, row })
      x += w + 14
    }
  }
  const legendRows = legendAt.length ? legendAt[legendAt.length - 1].row + 1 : 0
  const top = PAD.top + titleH + legendRows * 20
  const bottom = H - PAD.bottom - (spec.xlabel ? 18 : 0)
  const pw = right - left
  const ph = bottom - top
  const labels: GraphLabel[] = []
  const parts: string[] = []
  if (spec.title) labels.push({ x: W / 2, y: PAD.top - 6, text: spec.title, anchor: 'middle', baseline: 'top', cls: 'g-title' })
  if (spec.ylabel) labels.push({ x: PAD.left - 30, y: (top + bottom) / 2, text: spec.ylabel, anchor: 'middle', baseline: 'middle', cls: 'g-axis-label g-vertical' })
  if (spec.xlabel) labels.push({ x: (left + right) / 2, y: H - PAD.bottom + 6, text: spec.xlabel, anchor: 'middle', baseline: 'top', cls: 'g-axis-label' })

  // The value axis.
  const values = (spec.type === 'box' ? spec.boxes.flatMap((b) => b.v) : spec.series.flatMap((s) => s.values)).filter(Number.isFinite)
  let vmin = spec.y?.min ?? Math.min(0, ...values)
  let vmax = spec.y?.max ?? Math.max(...values, 0)
  if (spec.type === 'box' && !spec.y) {
    const span = vmax - vmin
    vmin = Math.min(...values) - span * 0.1
    vmax = Math.max(...values) + span * 0.1
  }
  if (vmax - vmin < 1e-9) vmax = vmin + 1
  const step = spec.y?.step ?? niceStep(vmax - vmin, ph / 44)
  if (!spec.y) {
    vmax = Math.ceil(vmax / step - 1e-9) * step
    vmin = Math.floor(vmin / step + 1e-9) * step
  }
  const V = (v: number): number => bottom - ((v - vmin) / (vmax - vmin)) * ph
  const vt = ticks(vmin, vmax, step)
  parts.push(`<path class="g-grid" d="${vt.map((v) => `M${left},${f2(V(v))}H${right}`).join('')}"/>`)
  for (const v of vt) labels.push({ x: left - 7, y: V(v), text: tickText(v, step, false), anchor: 'end', baseline: 'middle', cls: 'g-tick-label' })
  const base = V(Math.max(vmin, Math.min(vmax, 0)))
  const altBits: string[] = []

  if (spec.type === 'histogram') {
    const [b0, bn] = [spec.bins[0], spec.bins[spec.bins.length - 1]]
    const Xh = (x: number): number => left + ((x - b0) / (bn - b0)) * pw
    const vals = spec.series[0]?.values ?? []
    vals.forEach((v, i) => {
      const x1 = Xh(spec.bins[i])
      const x2 = Xh(spec.bins[i + 1])
      parts.push(`<rect class="g-bar g-f1" x="${f2(x1)}" y="${f2(Math.min(V(v), base))}" width="${f2(x2 - x1)}" height="${f2(Math.abs(base - V(v)))}"/>`)
      altBits.push(`${spec.bins[i]} to ${spec.bins[i + 1]}: ${v}`)
    })
    const bstep = niceStep(bn - b0, 12)
    const edges = spec.bins.length <= 14 ? spec.bins : ticks(b0, bn, bstep)
    for (const e of edges) labels.push({ x: Xh(e), y: bottom + 7, text: tickText(e, Math.min(...spec.bins.slice(1).map((b, i) => b - spec.bins[i])), false), anchor: 'middle', baseline: 'top', cls: 'g-tick-label' })
  } else if (spec.type === 'box') {
    const n = spec.boxes.length
    const band = pw / n
    spec.boxes.forEach((b, i) => {
      const cx = left + band * (i + 0.5)
      const w = Math.min(70, band * 0.5)
      const [mn, q1, md, q3, mx] = b.v.map(V)
      parts.push(`<path class="g-whisker" d="M${f2(cx)},${f2(mn)}V${f2(q1)}M${f2(cx)},${f2(q3)}V${f2(mx)}M${f2(cx - w / 4)},${f2(mn)}h${f2(w / 2)}M${f2(cx - w / 4)},${f2(mx)}h${f2(w / 2)}"/>`)
      parts.push(`<rect class="g-box g-f${(i % 6) + 1}" x="${f2(cx - w / 2)}" y="${f2(q3)}" width="${f2(w)}" height="${f2(q1 - q3)}"/>`)
      parts.push(`<path class="g-median" d="M${f2(cx - w / 2)},${f2(md)}h${f2(w)}"/>`)
      labels.push({ x: cx, y: bottom + 7, text: b.name, anchor: 'middle', baseline: 'top', cls: 'g-tick-label' })
      altBits.push(`${b.name}: minimum ${b.v[0]}, lower quartile ${b.v[1]}, median ${b.v[2]}, upper quartile ${b.v[3]}, maximum ${b.v[4]}`)
    })
  } else {
    const n = spec.categories.length
    const band = pw / Math.max(1, n)
    const s = spec.series.length
    spec.categories.forEach((cat, i) => {
      labels.push({ x: left + band * (i + 0.5), y: bottom + 7, text: cat, anchor: 'middle', baseline: 'top', cls: 'g-tick-label' })
    })
    spec.series.forEach((ser, si) => {
      const c = (si % 6) + 1
      if (spec.type === 'bar') {
        const groupW = band * 0.74
        const bw = groupW / s
        ser.values.forEach((v, i) => {
          if (!Number.isFinite(v)) return
          const x = left + band * i + (band - groupW) / 2 + bw * si
          parts.push(`<rect class="g-bar g-f${c}" x="${f2(x + 1)}" y="${f2(Math.min(V(v), base))}" width="${f2(Math.max(1, bw - 2))}" height="${f2(Math.abs(base - V(v)))}"/>`)
        })
      } else {
        // A missing value breaks the line; each run of values is drawn on its own.
        const pts = ser.values.map((v, i) => [left + band * (i + 0.5), Number.isFinite(v) ? V(v) : NaN] as const)
        // Missing values are bridged by a dashed line, so the trend still reads.
        let d = ''
        let bridge = ''
        let prev: readonly [number, number] | null = null
        pts.forEach(([x, y], i) => {
          if (Number.isNaN(y)) return
          const joined = i > 0 && !Number.isNaN(pts[i - 1][1])
          if (!joined && prev) bridge += `M${f2(prev[0])},${f2(prev[1])}L${f2(x)},${f2(y)}`
          d += `${joined ? 'L' : 'M'}${f2(x)},${f2(y)}`
          prev = [x, y]
        })
        if (bridge) parts.push(`<path class="g-curve g-c${c} g-bridge"${DASH.dashed} d="${bridge}"/>`)
        if (d) parts.push(`<path class="g-curve g-c${c}" d="${d}"/>`)
        for (const [x, y] of pts) if (!Number.isNaN(y)) parts.push(`<circle class="g-dot g-f${c}" cx="${f2(x)}" cy="${f2(y)}" r="4"/>`)
      }
      altBits.push(`${ser.name ? `${ser.name}: ` : ''}${spec.categories.map((cat, i) => `${cat} ${Number.isFinite(ser.values[i]) ? ser.values[i] : 'no data'}`).join(', ')}`)
      if (legend) labels.push({ x: legendAt[si].x, y: PAD.top + titleH + legendAt[si].row * 20, text: ser.name ?? '', anchor: 'start', baseline: 'top', cls: `g-legend g-t${c}` })
    })
  }
  parts.push(`<path class="g-axis" d="M${left},${f2(base)}H${right}M${left},${bottom}V${top}"/>`)
  const svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${parts.join('')}</svg>`
  const kind = spec.type === 'box' ? 'Box plot' : spec.type === 'histogram' ? 'Histogram' : spec.type === 'line' ? 'Line chart' : 'Bar chart'
  const alt = `${kind}${spec.title ? `: ${spec.title}` : ''}. ${altBits.join('; ')}.`
  return { svg, labels, width: W, height: H, alt, size: spec.size }
}

/** Lay a spec out as SVG shapes and labels. */
export function drawGraph(spec: AnySpec): DrawnGraph {
  return spec.kind === 'graph' ? drawPlot(spec) : drawChart(spec)
}

/** Escape text for an SVG attribute or HTML. */
export { esc as escapeGraphText }
