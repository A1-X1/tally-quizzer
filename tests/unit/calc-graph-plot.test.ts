import { describe, expect, it } from 'vitest'
import { compileRow } from '../../src/shared/calc/evaluate'
import { fromString } from '../../src/shared/calc/editor'
import { autoWindow, buildPlot, INITIAL, PLOT_H, PLOT_W, STANDARD, toPixel, toValue, trigWindow, type CurveInput } from '../../src/shared/calc/graphing'

const curve = (text: string, over: Partial<CurveInput> = {}): CurveInput => ({
  type: 'y',
  f: compileRow(fromString(text), { angle: 'rad' }),
  colour: 0,
  heavy: false,
  ...over
})

const points = (line: number[]): [number, number][] => Array.from({ length: line.length / 2 }, (_, i) => [line[2 * i]!, line[2 * i + 1]!])

describe('pixels', () => {
  it('maps the window corners to the corners of the plot, and back', () => {
    expect(toPixel(STANDARD, -10, 10)).toEqual({ x: 0, y: 0 })
    expect(toPixel(STANDARD, 10, -10)).toEqual({ x: PLOT_W, y: PLOT_H })
    const v = toValue(STANDARD, PLOT_W / 2, PLOT_H / 2)
    expect(v.x).toBeCloseTo(0)
    expect(v.y).toBeCloseTo(0)
  })
})

describe('sampling', () => {
  it('draws a parabola as one unbroken line through the right places', () => {
    const [c] = buildPlot(STANDARD, [curve('x^2-4')]).curves
    expect(c!.lines).toHaveLength(1)
    const root = toPixel(STANDARD, 2, 0)
    expect(points(c!.lines[0]!).some(([x, y]) => Math.hypot(x - root.x, y - root.y) < 2)).toBe(true)
  })

  it('breaks tan x at every asymptote instead of joining across', () => {
    const w = trigWindow('rad')
    const [c] = buildPlot(w, [curve('tan(x)')]).curves
    expect(c!.lines.length).toBeGreaterThanOrEqual(6)
    for (const line of c!.lines) {
      const ys = points(line).map((p) => p[1])
      // tan only rises on a branch, so the pixel y only falls
      for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeLessThanOrEqual(ys[i - 1]! + 0.2)
    }
  })

  it('breaks 1/x at zero', () => {
    const [c] = buildPlot(STANDARD, [curve('1÷x')]).curves
    expect(c!.lines).toHaveLength(2)
  })

  it('starts √x and ln x where they are first defined', () => {
    const [sqrt, ln] = buildPlot(STANDARD, [curve('sqrt{x}'), curve('ln(x)')]).curves
    const zero = toPixel(STANDARD, 0, 0)
    expect(sqrt!.lines).toHaveLength(1)
    expect(sqrt!.lines[0]![0]!).toBeCloseTo(zero.x, 0)
    expect(sqrt!.lines[0]![1]!).toBeCloseTo(zero.y, 0)
    expect(ln!.lines[0]![0]!).toBeCloseTo(zero.x, 0)
    expect(ln!.lines[0]![1]!).toBeGreaterThan(PLOT_H)
  })

  it('draws x = f(y) sideways', () => {
    const [c] = buildPlot(STANDARD, [curve('3', { type: 'x' })]).curves
    for (const [x] of points(c!.lines[0]!)) expect(x).toBeCloseTo(toPixel(STANDARD, 3, 0).x, 0)
  })

  it('shades above or below an inequality, and dashes a strict one', () => {
    const [above, below] = buildPlot(STANDARD, [curve('x', { type: 'gt' }), curve('x', { type: 'le' })]).curves
    expect(above!.dashed).toBe(true)
    expect(above!.fill![0]).toContain(0)
    expect(below!.dashed).toBe(false)
    expect(below!.fill![0]).toContain(PLOT_H)
  })

  it('draws a parametric circle that closes on itself', () => {
    const g = compileRow(fromString('5sin(x)'), { angle: 'rad' })
    const [c] = buildPlot(STANDARD, [curve('5cos(x)', { type: 'param', g })], { t: { min: 0, max: 2 * Math.PI, step: Math.PI / 50 } }).curves
    const all = points(c!.lines[0]!)
    expect(all[0]![0]).toBeCloseTo(all.at(-1)![0], 0)
    expect(all[0]![1]).toBeCloseTo(all.at(-1)![1], 0)
  })

  it('evaluates a heavy expression only a few times', () => {
    let calls = 0
    buildPlot(STANDARD, [{ type: 'y', colour: 0, heavy: true, f: (x) => (calls++, x) }])
    expect(calls).toBeLessThan(200)
  })

  it('is quick for several wild curves', () => {
    const start = Date.now()
    buildPlot(STANDARD, [curve('sin(100x)'), curve('tan(5x)'), curve('1÷sin(x)'), curve('x^3-x')])
    expect(Date.now() - start).toBeLessThan(400)
  })
})

describe('axes and windows', () => {
  it('places the axes and ticks, and drops an axis that is off screen', () => {
    const plot = buildPlot(STANDARD, [])
    expect(plot.axes.x).toBeCloseTo(PLOT_H / 2)
    expect(plot.axes.y).toBeCloseTo(PLOT_W / 2)
    expect(plot.ticks.x).toHaveLength(21)
    expect(buildPlot({ ...STANDARD, xmin: 5, xmax: 25 }, []).axes.y).toBeNull()
  })
  it('gives no ticks when there would be too many, or the scale is zero', () => {
    expect(buildPlot({ ...STANDARD, xscale: 0.001 }, []).ticks.x).toEqual([])
    expect(buildPlot({ ...STANDARD, xscale: 0 }, []).ticks.x).toEqual([])
  })
  it('has the usual presets', () => {
    expect([INITIAL.xmin, INITIAL.xmax, INITIAL.ymin, INITIAL.ymax]).toEqual([-6.3, 6.3, -3.1, 3.1])
    expect(trigWindow('deg').xmax).toBe(540)
    expect(trigWindow('rad').xmax).toBeCloseTo(3 * Math.PI)
  })
  it('auto-fits y to the curves over the present x range', () => {
    const w = autoWindow(STANDARD, [curve('x^2+100')])
    expect(w.xmin).toBe(-10)
    expect(w.ymin).toBeLessThan(100)
    expect(w.ymax).toBeGreaterThan(195)
  })
})
