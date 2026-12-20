import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compile, constant, fromLatex } from '../../src/shared/expr'
import { drawGraph, graphBlocks, graphProblems, parseGraph } from '../../src/shared/graph'
import { renderRich } from '../../src/renderer/src/lib/markdown'
import { validateQuizCsv } from '../../src/main/csv/validate'

const at = (src: string, x: number, vars = ['x']): number => compile(src, vars)({ x, t: x, y: x })

describe('formulas in graphs', () => {
  it('reads formulas as written by hand', () => {
    expect(at('x^2 - 4x + 3', 1)).toBe(0)
    expect(at('2x(x - 1)', 3)).toBe(12)
    expect(at('3sin(x)', Math.PI / 2)).toBeCloseTo(3)
    expect(at('sin^2 x + cos^2 x', 0.7)).toBeCloseTo(1)
    expect(at('|x - 2|', -1)).toBe(3)
    expect(at('-x^2', 3)).toBe(-9)
    expect(at('2^-1', 0)).toBe(0.5)
    expect(at('e^x', 1)).toBeCloseTo(Math.E)
    expect(at('ln x', Math.E)).toBeCloseTo(1)
    expect(at('2pi x', 1)).toBeCloseTo(2 * Math.PI)
    expect(at('3!', 0)).toBe(6)
    expect(at('1/(x - 1)', 1)).toBe(Infinity)
  })

  it('reads the LaTeX an AI writes', () => {
    expect(fromLatex('\\frac{1}{x}')).toBe('((1)/(x))')
    expect(at('\\frac{x^2}{2}', 4)).toBe(8)
    expect(at('\\sqrt{x}', 9)).toBe(3)
    expect(at('\\sqrt[3]{x}', 27)).toBeCloseTo(3)
    expect(at('2\\sin\\left(x\\right)', Math.PI / 6)).toBeCloseTo(1)
    expect(at('x \\cdot 3', 2)).toBe(6)
    expect(at('e^{-x}', 0)).toBe(1)
    expect(constant('\\frac{\\pi}{2}')).toBeCloseTo(Math.PI / 2)
  })

  it('refuses names it does not know instead of guessing', () => {
    expect(() => compile('foo(x)', ['x'])).toThrow(/isn't a variable or function/)
    expect(() => compile('x +', ['x'])).toThrow(/ends too soon/)
    expect(() => compile('(x + 1', ['x'])).toThrow(/not closed/)
    expect(() => compile('alert(1)', ['x'])).toThrow()
    expect(() => compile('x; 1', ['x'])).toThrow(/can't be used/)
  })
})

describe('graph blocks', () => {
  it('reads ranges, curves, points, shading and labels', () => {
    const { spec, issues } = parseGraph(
      'graph',
      ['x: -1..5', 'y: -2..8 step 2', 'xlabel: $x$', 'y = x^2 - 4x + 3 "f"', 'point (1, 0) "A"', 'point (3, 0) open', 'shade under y = x^2 - 4x + 3 for 1..3', 'x = 2 dashed', 'label (4, 6) "rising"'].join('\n')
    )
    expect(issues).toEqual([])
    expect(spec).toMatchObject({ kind: 'graph', x: { min: -1, max: 5 }, y: { min: -2, max: 8, step: 2 }, xlabel: '$x$' })
    const kinds = spec!.kind === 'graph' ? spec!.items.map((i) => i.kind) : []
    expect(kinds).toEqual(['fn', 'point', 'point', 'shade', 'fn', 'label'])
  })

  it('draws an exact curve: the parabola passes through its roots', () => {
    const { spec } = parseGraph('graph', 'x: 0..4\ny: -1..3\ny = x^2 - 4x + 3')
    const g = drawGraph(spec!)
    // x from 0 to 4 over a 498-unit-wide plot starting at 44; y = 0 at 16 + 314·3/4.
    const path = /class="g-curve g-c1" d="([^"]+)"/.exec(g.svg)![1]
    const pts = path.split(/[ML]/).filter(Boolean).map((p) => p.split(',').map(Number))
    const x1 = 44 + 498 / 4
    const near = pts.reduce((best, p) => (Math.abs(p[0] - x1) < Math.abs(best[0] - x1) ? p : best))
    expect(near[1]).toBeCloseTo(16 + 330 * 0.75, 0)
  })

  it('breaks a curve at an asymptote instead of joining across it', () => {
    const { spec } = parseGraph('graph', 'x: -3..3\ny: -5..5\ny = 1/x')
    const d = /class="g-curve g-c1" d="([^"]+)"/.exec(drawGraph(spec!).svg)![1]
    expect(d.match(/M/g)!.length).toBeGreaterThanOrEqual(2)
  })

  it('labels trig axes in multiples of pi', () => {
    const { spec } = parseGraph('graph', 'x: -2pi..2pi step pi/2\ny = sin(x)')
    const texts = drawGraph(spec!).labels.map((l) => l.text)
    expect(texts).toContain('$\\frac{\\pi}{2}$')
    expect(texts).toContain('$-2\\pi$')
    expect(texts).toContain('$\\pi$')
  })

  it('reads parametric and polar curves, vectors, circles and polygons', () => {
    const { spec, issues } = parseGraph(
      'graph',
      ['equal', '(cos(t), sin(t)) for 0..2pi', 'r = 1 + cos(t)', 'arrow (0, 0) (2, 1) "v"', 'circle (0, 0) 2', 'polygon (0,0) (2,0) (1,1.5)', 'line (0, 1) (1, 2)', 'segment (0,0) (1,1) dotted', 'asymptote y = 1'].join('\n')
    )
    expect(issues).toEqual([])
    expect(() => drawGraph(spec!)).not.toThrow()
  })

  it('explains what is wrong, line by line', () => {
    const { issues } = parseGraph('graph', 'x: 5..1\ny = sinn(x)\nwibble\nsize: huge')
    expect(issues.map((i) => i.line)).toEqual([1, 2, 3, 4])
    expect(issues[0].message).toMatch(/smaller number to a larger one/)
    expect(issues[1].message).toMatch(/sinn/)
    expect(issues[2].message).toMatch(/isn't something Tally can draw/)
    expect(parseGraph('graph', '').issues[0].message).toMatch(/nothing to draw/)
  })

  it('reads bar, line, histogram and box charts', () => {
    const bar = parseGraph('chart', 'bar\ntitle: Sales\ncategories: Mon, Tue, Wed\nShop A: 3, 5, 2\nShop B: 1, 2, 4')
    expect(bar.issues).toEqual([])
    expect(bar.spec).toMatchObject({ type: 'bar', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Shop A' }, { name: 'Shop B' }] })
    const simple = parseGraph('chart', 'Mon: 3\nTue: 5')
    expect(simple.spec).toMatchObject({ type: 'bar', categories: ['Mon', 'Tue'], series: [{ name: null, values: [3, 5] }] })
    const hist = parseGraph('chart', 'histogram\nbins: 0, 10, 20, 40\nfrequency: 3, 5, 2')
    expect(hist.issues).toEqual([])
    const box = parseGraph('chart', 'box\nClass A: 2, 5, 7, 9, 12\nClass B: 1, 3, 4, 8, 10')
    expect(box.issues).toEqual([])
    for (const r of [bar, simple, hist, box]) expect(drawGraph(r.spec!).alt.length).toBeGreaterThan(10)
    expect(parseGraph('chart', 'categories: a, b\nX: 1, 2, 3').issues[0].message).toMatch(/3 values but there are 2 categories/)
    expect(parseGraph('chart', 'box\nA: 5, 4, 3, 2, 1').issues[0].message).toMatch(/must not go down/)
    expect(parseGraph('chart', 'histogram\nbins: 0, 10\nfrequency: 1, 2').issues[0].message).toMatch(/1 bins need 1 counts/)
  })

  it('finds blocks in quiz text and reports their problems', () => {
    const text = 'Look:\n\n```graph\ny = x^2\n```\n\nand\n\n```chart\nbar\nA: x\n```'
    expect(graphBlocks(text).map((b) => b.kind)).toEqual(['graph', 'chart'])
    expect(graphProblems(text)).toEqual([{ message: 'In the chart, line 2: "x" is not a number.', fix: 'Separate the values with commas, such as 3, 5, 2.' }])
  })

  it('renders as a figure with an SVG, labels over it and a description, never raw HTML', () => {
    const html = renderRich('Find the root.\n\n```graph\nx: -1..3\ny = x - 1 "$f$"\npoint (1, 0) "<b>A</b>"\n```').html
    expect(html).toContain('<figure class="graph graph-medium" role="img" aria-label="Graph.')
    expect(html).toContain('<svg viewBox=')
    expect(html).toContain('class="katex"')
    expect(html).toContain('&lt;b&gt;A&lt;/b&gt;')
    expect(html).not.toContain('<b>A</b>')
    const bad = renderRich('```graph\ny = nope(x)\n```').html
    expect(bad).toContain('graph-error')
    expect(bad).toContain('nope')
  })

  it('an import refuses a quiz whose graph has a mistake, naming the row and column', () => {
    const good = 'question,option_a,option_b,type,correct\n"Where does the graph cross the x-axis?\n\n```graph\nx: -1..3\ny = x - 1\n```",x = 1,x = -1,single,A\n'
    expect(validateQuizCsv(good).errors).toEqual([])
    const v = validateQuizCsv(good.replace('y = x - 1', 'y = x -'))
    expect(v.errors[0]).toMatchObject({ row: 2, column: 'question' })
    expect(v.errors[0].message).toMatch(/graph, line 2/)
  })
})

// Writes every example to an HTML page for a visual check: TALLY_GRAPH_PREVIEW=out.html npm test -- graph
describe.runIf(!!process.env.TALLY_GRAPH_PREVIEW)('preview', () => {
  it('writes the preview page', () => {
    const examples = [
      'x: -1..5\ny: -2..8\nxlabel: $x$\nylabel: $y$\ny = x^2 - 4x + 3 "$f$"\npoint (1, 0) "A"\npoint (3, 0) "B"\npoint (2, -1) "min"\nshade under y = x^2 - 4x + 3 for 1..3',
      'x: -2pi..2pi step pi/2\ny: -2..2\ny = sin(x) "$\\sin x$"\ny = cos(x) dashed "$\\cos x$"',
      'x: -4..4\ny: -4..4\ny = 1/x\nasymptote x = 0\nasymptote y = 0',
      'equal\nx: -3..3\ny: -3..3\ncircle (0, 0) 2 "$x^2+y^2=4$"\narrow (0, 0) (1.5, 1) "$\\mathbf{v}$"\npolygon (-2, -2) (-0.5, -2) (-1.2, -0.8)',
      'x: 0..10\ny = 3 for 0..4\ny = x - 1 for 4..10\npoint (4, 3)\npoint (4, 3) open',
      'bar\ntitle: Rainfall\ncategories: Jan, Feb, Mar, Apr\nLondon: 55, 41, 42, 44\nParis: 47, 41, 48, 52\nylabel: mm',
      'histogram\nbins: 0, 10, 20, 30, 50\nfrequency: 4, 9, 6, 3\nxlabel: Time (minutes)\nylabel: Frequency',
      'box\nClass A: 32, 48, 61, 70, 88\nClass B: 40, 52, 58, 66, 79\nylabel: Score',
      'line\ncategories: W1, W2, W3, W4, W5\nCalculus: 52, 60, 58, 71, 80\nAlgebra: 70, 68, 75, 74, 82',
      'line\ny: 0..100\nylabel: Score (%)\ncategories: 2 Mar, 3 Mar, 5 Mar, 9 Mar, 12 Mar, 16 Mar\nVectors and matri…: 40, -, 55, 70, -, 85\nLimits: 20, 35, -, 50, 65, 60\nIntegration: -, 70, 72, -, 90, 88\nDifferential equa…: 30, 30, 45, -, -, 75'
    ]
    const body = examples
      .map((e, i) => renderRich(`\`\`\`${i >= 5 ? 'chart' : 'graph'}\n${e}\n\`\`\``).html)
      .map((h) => `<div class="card">${h}</div>`)
      .join('')
    const css = ['tokens.css', 'base.css'].map((f) => fs.readFileSync(`src/renderer/src/styles/${f}`, 'utf8')).join('\n')
    const katex = fs.readFileSync('node_modules/katex/dist/katex.min.css', 'utf8').replace(/url\(fonts\//g, 'url(file://' + process.cwd() + '/node_modules/katex/dist/fonts/')
    const page = (theme: string): string =>
      `<html data-theme="${theme}"><head><meta charset="utf-8"><style>${katex}${css}body{background:var(--bg);color:var(--ink);font-family:system-ui;padding:16px}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.card{background:var(--surface);padding:12px;border-radius:10px}</style></head><body><div class="cards">${body}</div></body></html>`
    fs.writeFileSync(process.env.TALLY_GRAPH_PREVIEW!, page('light'))
    fs.writeFileSync(process.env.TALLY_GRAPH_PREVIEW!.replace(/\.html$/, '-dark.html'), page('dark'))
  })
})

describe('chart gaps', () => {
  it('a "-" value is missing: the line breaks and the bar is left out', () => {
    const line = parseGraph('chart', 'line\ncategories: a, b, c, d\nX: 1, -, 3, 4')
    expect(line.issues).toEqual([])
    const d = drawGraph(line.spec!)
    const path = d.svg.match(/class="g-curve[^"]*" d="([^"]+)"/)![1]
    expect(path.match(/M/g)).toHaveLength(2)
    expect(d.svg).toMatch(/g-bridge" stroke-dasharray="9 6" d="M[^"]+"/)
    expect(d.svg.match(/g-dot/g)).toHaveLength(3)
    expect(d.alt).toContain('b no data')
    const bar = drawGraph(parseGraph('chart', 'bar\ncategories: a, b\nX: -, 2').spec!)
    expect(bar.svg.match(/g-bar/g)).toHaveLength(1)
    expect(parseGraph('chart', 'Mon: -').issues.length).toBeGreaterThan(0)
  })
})
