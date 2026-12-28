import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { graphic, step, type State } from '../../src/shared/calc/graphic'
import type { GraphData } from '../../src/shared/calc/graphic/state'
import type { Screen } from '../../src/shared/calc/types'

/** Presses the keys named, separated by spaces. A run of digits and points types them. */
function press(keys: string, s: State = graphic.init()): State {
  return keys.split(/\s+/).filter(Boolean).reduce((state, k) => {
    if (/^[0-9.]{2,}$/.test(k)) return [...k].reduce((a, c) => step(a, c === '.' ? 'dot' : c), state)
    return step(state, k === '.' ? 'dot' : k)
  }, s)
}

const screen = (s: State): Screen => graphic.screen(s)
function calc(s: State): Extract<Screen, { kind: 'calc' }> {
  const v = screen(s)
  if (v.kind !== 'calc') throw new Error(`Expected calc, got ${JSON.stringify(v).slice(0, 300)}`)
  return v
}
function data(s: State): GraphData {
  const v = screen(s)
  if (v.kind !== 'graph') throw new Error(`Expected graph, got ${JSON.stringify(v).slice(0, 300)}`)
  return v.plot as GraphData
}
function plot(s: State): Extract<GraphData, { view: 'plot' }> {
  const d = data(s)
  if (d.view !== 'plot') throw new Error('Expected a plot')
  return d
}
const readout = (s: State): string => plot(s).readout.join(' ')
const message = (s: State): string | null => {
  const v = screen(s)
  return v.kind === 'graph' ? v.message : null
}
function results(s: State): string[] {
  const v = screen(s)
  if (v.kind !== 'results') throw new Error(`Expected results, got ${JSON.stringify(v).slice(0, 300)}`)
  return v.lines.map((l) => `${l.nameTex}=${l.valueTex}`)
}
function grid(s: State): Extract<Screen, { kind: 'grid' }> {
  const v = screen(s)
  if (v.kind !== 'grid') throw new Error(`Expected grid, got ${JSON.stringify(v).slice(0, 300)}`)
  return v
}

const RUN = 'menu 1'
const GRAPH = 'menu 3'
/** x² − 5x + 6 */
const QUADRATIC = 'xtt sq minus 5 xtt plus 6 exe'
const drawn = press(`${GRAPH} ${QUADRATIC} f6`)

describe('keys', () => {
  it('has unique ids that fit the grid, and never names a maker', () => {
    const ids = graphic.layout.map((k) => k.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const k of graphic.layout) {
      expect(k.col + (k.w ?? 1)).toBeLessThanOrEqual(graphic.grid.cols + 0.001)
      expect(k.row + (k.h ?? 1)).toBeLessThanOrEqual(graphic.grid.rows)
    }
    expect(JSON.stringify(graphic.layout)).not.toMatch(new RegExp(['cas' + 'io', 'cg-?' + '50', 'class' + 'wiz'].join('|'), 'i'))
  })
  it('takes computer keys', () => {
    const all = graphic.layout.flatMap((k) => k.keys ?? [])
    for (const key of ['0', '9', '+', '-', '*', '/', '.', '(', ')', '^', ',', 'x', 'Enter', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F1', 'F6']) expect(all).toContain(key)
    expect(all).not.toContain('Escape')
  })
  it('does something for every printed shift and alpha legend', () => {
    const base = press(RUN)
    for (const k of graphic.layout) {
      for (const [mod, legend] of [['shift', k.shift], ['alpha', k.alpha]] as const) {
        // ab/c only changes how a result is written; it has its own test.
        if (!legend || (mod === 'shift' && k.id === 'sd')) continue
        const after = press(`${mod} ${k.id}`, k.id === 'exit' ? press('optn', base) : base)
        const before = k.id === 'exit' ? press('optn', base) : base
        expect(JSON.stringify(screen(after)), `${mod} ${k.id}`).not.toBe(JSON.stringify(screen(before)))
      }
    }
  })
  it('switches SHIFT, ALPHA and alpha lock, and turns off and on', () => {
    expect(calc(press(`${RUN} shift`)).indicators).toContain('S')
    expect(calc(press(`${RUN} shift alpha`)).indicators).toContain('A')
    const locked = press(`${RUN} shift alpha xtt log`)
    expect(calc(locked).inputTex.replace(/\\htmlClass.*?\}\}/g, '')).toMatch(/A.*B/)
    expect(screen(press('shift ac')).kind).toBe('off')
    expect(screen(press('shift ac 5')).kind).toBe('off')
    expect(screen(press('shift ac ac')).kind).not.toBe('off')
  })
})

describe('main menu', () => {
  it('lists the five applications and opens them by number or arrows', () => {
    const home = screen(press('menu'))
    expect(home.kind === 'menu' && home.items.map((i) => i.label)).toEqual(['Run-Matrix', 'Statistics', 'Graph', 'Table', 'Equation'])
    expect(data(press('menu 3')).view).toBe('list')
    expect(data(press('menu down exe')).view).toBe('list')
    expect(screen(press('menu 2')).kind).toBe('grid')
  })
})

describe('Run-Matrix', () => {
  it('adds fractions exactly and switches to a decimal', () => {
    const s = press(`${RUN} 1 frac 3 right plus 1 frac 6 exe`)
    expect(calc(s).resultTex).toBe('\\frac{1}{2}')
    expect(calc(press('sd', s)).resultTex).toBe('0.5')
  })
  it('switches between improper and mixed fractions', () => {
    const s = press(`${RUN} 7 frac 3 exe`)
    expect(calc(s).resultTex).toBe('\\frac{7}{3}')
    expect(calc(press('shift sd', s)).resultTex).toBe('2\\frac{1}{3}')
  })
  it('carries the answer on, and recalls earlier lines', () => {
    const s = press(`${RUN} 2 plus 3 exe times 4 exe`)
    expect(calc(s).inputTex).toContain('Ans')
    expect(calc(s).resultTex).toBe('20')
    expect(calc(press('up', s)).resultTex).toBe('5')
    expect(calc(press('up down', s)).resultTex).toBe('20')
    const again = press('up left 0 exe', s)
    expect(calc(again).resultTex).toBe('32')
  })
  it('stores a variable and uses it', () => {
    const s = press(`${RUN} 5 store alpha xtt exe ac alpha xtt plus 1 exe`)
    expect(calc(s).resultTex).toBe('6')
  })
  it('reports errors and clears them', () => {
    const s = press(`${RUN} tan 90 exe`)
    expect(calc(s).error).toBe('Math ERROR')
    expect(calc(press('ac', s)).error).toBeNull()
  })
  it('has probability and calculus under OPTN', () => {
    // OPTN, PROB (F3), nCr (F3)
    expect(calc(press(`${RUN} 5 optn f3 f3 2 exe`)).resultTex).toBe('10')
    // OPTN, CALC (F2), integral (F2): ∫₀² x dx
    expect(calc(press(`${RUN} optn f2 f2 xtt right 0 right 2 exe`)).resultTex).toBe('2')
    expect(calc(press(`${RUN} optn f2 f1 xtt sq right 3 exe`)).resultTex).toBe('6')
  })
  it('solves with SolveN', () => {
    const s = press(`${RUN} optn f2 f4 xtt sq minus 5 xtt plus 6 exe`)
    expect(calc(s).resultTex).toBe('x=\\{2,\\,3\\}')
    expect(calc(press(`${RUN} optn f2 f4 xtt sq plus 1 exe`)).error).toBe("Can't solve")
  })
  it('edits a matrix and calculates with it', () => {
    // MAT (F1), Mat A, 2 by 2, then the four entries
    const s = press(`${RUN} f1 exe 2 exe 2 exe 1 exe 2 exe 3 exe 4 exe`)
    expect(grid(s).title).toContain('Mat A')
    expect(grid(s).rows.map((r) => r.cells)).toEqual([['1', '2'], ['3', '4']])
    const run = press('exit exit optn f1 f2 shift 2 alpha xtt rp exe', s)
    expect(calc(run).resultTex).toBe('-2')
  })
})

describe('matrices E and F', () => {
  it('can be used like the others', () => {
    // Mat F, 1 by 1, holding 7
    const s = press(`${RUN} f1 up exe 1 exe 1 exe 7 exe exit exit shift 2 alpha tan times 2 exe`)
    expect(calc(s).resultTex).toContain('14')
  })
})

describe('graph list', () => {
  it('takes a function, and can switch it off, recolour and delete it', () => {
    const s = press(`${GRAPH} ${QUADRATIC}`)
    let d = data(s)
    if (d.view !== 'list') throw new Error('list')
    expect(d.rows).toHaveLength(10)
    expect(d.rows[0]!.tex).toContain('x')
    expect(d.rows[0]!.on).toBe(true)
    expect(d.rows[1]!.current).toBe(true)
    d = data(press('up f1', s)) as typeof d
    expect(d.rows[0]!.on).toBe(false)
    const colour = d.rows[0]!.colour
    d = data(press('up f4', s)) as typeof d
    expect(d.rows[0]!.colour).not.toBe(colour)
    d = data(press('up f2', s)) as typeof d
    expect(d.rows[0]!.tex).not.toContain('x')
  })
  it('offers the other function types', () => {
    const s = press(`${GRAPH} f3`)
    expect(screen(s).kind === 'graph' && (screen(s) as { soft?: string[] }).soft).toContain('X=')
    // X = 3
    const x = press(`${GRAPH} f3 f3 3 exe f6`)
    expect(plot(x).curves[0]!.lines[0]![0]).toBeGreaterThan(192)
    // Y > x is shaded and dashed
    const gt = press(`${GRAPH} f3 f4 xtt exe f6`)
    expect(plot(gt).curves[0]!.dashed).toBe(true)
    expect(plot(gt).curves[0]!.fill).toBeDefined()
    // parametric: Xt = 2cos T, Yt = 2sin T in radians
    const par = press(`shift menu f2 exit ${GRAPH} f3 f2 2 cos xtt exe 2 sin xtt exe f6`)
    expect(plot(par).curves[0]!.lines).toHaveLength(1)
  })
  it('says so when there is nothing to draw or the function makes no sense', () => {
    expect(message(press(`${GRAPH} f6`))).toBe('No function selected')
    expect(calc(press(`${GRAPH} plus exe`)).error).toBe('Syntax ERROR')
  })
})

describe('graph screen', () => {
  it('draws with a description', () => {
    expect(plot(drawn).curves).toHaveLength(1)
    expect(plot(drawn).aria).toContain('Y1')
    expect((screen(drawn) as { soft?: string[] }).soft).toEqual(['Trace', 'Zoom', 'V-Win', 'Sketch', 'G-Solv', 'G↔T'])
  })
  it('finds both roots, stepping with the arrows', () => {
    const s = press('f5 f1', drawn)
    expect(readout(s)).toContain('X=2 ')
    expect(readout(s)).toContain('Y=0')
    expect(readout(press('right', s))).toContain('X=3 ')
    expect(readout(press('right right', s))).toContain('X=3 ')
    expect(readout(press('right left', s))).toContain('X=2 ')
    expect(plot(s).cursor).not.toBeNull()
  })
  it('works with SHIFT and the F-key too', () => {
    expect(readout(press('shift f5 f1', drawn))).toContain('X=2 ')
    expect(readout(press(`${GRAPH} ${QUADRATIC} shift f5 f1`))).toContain('X=2 ')
  })
  it('finds the minimum, the y-intercept, and says Not Found', () => {
    expect(readout(press('f5 f3', drawn))).toBe('X=2.5 Y=−0.25')
    expect(readout(press('f5 f4', drawn))).toBe('X=0 Y=6')
    expect(message(press('f5 f2', drawn))).toBe('Not Found')
    expect(message(press(`${GRAPH} xtt sq plus 1 exe f6 f5 f1`))).toBe('Not Found')
  })
  it('finds where two curves meet', () => {
    const s = press(`${GRAPH} ${QUADRATIC} xtt exe f6 f5 f5`)
    expect(readout(s)).toContain('X=1.267949192')
    expect(readout(press('right', s))).toContain('X=4.732050808')
  })
  it('asks which curve when there are several', () => {
    const two = press(`${GRAPH} ${QUADRATIC} xtt exe f6 f5 f4`)
    expect(message(two)).toContain('Select')
    expect(readout(press('down exe', two))).toBe('X=0 Y=0')
  })
  it('works out y from x and x from y', () => {
    expect(readout(press('f5 f6 f1 4 exe', drawn))).toBe('X=4 Y=2')
    const s = press('f5 f6 f2 2 exe', drawn)
    expect(readout(s)).toBe('X=1 Y=2')
    expect(readout(press('right', s))).toBe('X=4 Y=2')
  })
  it('shades and measures an area', () => {
    const s = press('f5 f6 f3 0 exe 2 exe', drawn)
    expect(readout(s)).toBe('∫dx=4.666666667')
    expect(plot(s).shade.length).toBeGreaterThan(0)
  })
  it('chooses area limits with the arrows', () => {
    const s = press('f5 f6 f3 exe right right exe', drawn)
    expect(readout(s)).toContain('∫dx=')
  })
  it('traces along the curve with the slope, and between curves', () => {
    const s = press('f1', drawn)
    expect(readout(s)).toBe('X=0 Y=6 dY/dX=−5')
    expect(readout(press('right', s))).toBe('X=0.1 Y=5.51 dY/dX=−4.8')
    const two = press(`${GRAPH} ${QUADRATIC} xtt exe f6 f1 down`)
    expect(readout(two)).toContain('Y=0')
    expect(readout(press('2 exe', s))).toContain('X=2 Y=0')
  })
  it('keeps the trace on screen by moving the window', () => {
    let s = press('f1', drawn)
    for (let i = 0; i < 70; i++) s = step(s, 'right')
    const cursor = plot(s).cursor!
    expect(cursor.x).toBeGreaterThanOrEqual(0)
    expect(cursor.x).toBeLessThanOrEqual(384)
  })
  it('zooms, fits, pans and goes back', () => {
    const axis = (s: State): number => plot(s).ticks.x.length
    expect(axis(press('f2 f3', drawn))).toBeLessThan(axis(drawn))
    expect(axis(press('f2 f4', drawn))).toBeGreaterThan(axis(drawn))
    expect(JSON.stringify(plot(press('f2 f3 f2 f6', drawn)).curves)).toBe(JSON.stringify(plot(drawn).curves))
    expect(plot(press('f2 f5', drawn)).curves[0]!.lines).not.toEqual(plot(drawn).curves[0]!.lines)
    expect(plot(press('right', drawn)).axes.y).toBeLessThan(plot(drawn).axes.y!)
    expect(plot(press('up', drawn)).axes.x).toBeGreaterThan(plot(drawn).axes.x!)
  })
  it('zooms into a box', () => {
    const s = press('f2 f1 exe right right right down down down exe', drawn)
    expect(plot(s).ticks.x.length).toBeLessThan(plot(drawn).ticks.x.length)
  })
  it('sketches a tangent', () => {
    const s = press('f4 f2 exe', drawn)
    expect(plot(s).curves).toHaveLength(2)
    expect(plot(press('f4 f1', s)).curves).toHaveLength(1)
  })
  it('sets the view window', () => {
    const w = press('shift f3', drawn)
    expect(grid(w).title).toBe('View Window')
    expect(grid(w).rows[0]!.cells).toEqual(['−6.3'])
    const s = press('neg 2 exe 8 exe 2 exe exit', w)
    expect(plot(s).ticks.x).toHaveLength(6)
    expect(grid(press('f1', w)).rows[1]!.cells).toEqual(['6.3'])
    expect(grid(press('f3', w)).rows[1]!.cells).toEqual(['10'])
    expect(grid(press('f2', w)).rows[1]!.cells).toEqual(['540'])
    expect(calc(press('1 0 exe 5 exe', w)).error).toBe('Range ERROR')
  })
  it('breaks tan x at its asymptotes', () => {
    const s = press(`${GRAPH} tan xtt exe f6 shift f3 f2 exit`)
    expect(plot(s).curves[0]!.lines.length).toBeGreaterThanOrEqual(6)
  })
  it('goes back to the list with F6, EXIT and AC', () => {
    for (const k of ['f6', 'exit', 'ac']) expect(data(press(k, drawn)).view).toBe('list')
  })
  it('stays quick with an integral as the function', () => {
    const start = Date.now()
    const s = press(`${GRAPH} optn f2 f2 xtt right 0 right xtt exe f6 f5 f1`)
    screen(s)
    expect(Date.now() - start).toBeLessThan(2000)
  })
})

describe('Table', () => {
  it('lists values of the chosen functions', () => {
    const s = press(`menu 4 xtt sq exe f5 1 exe 5 exe 1 exe exit f6`)
    expect(grid(s).columns).toEqual(['X', 'Y1'])
    expect(grid(s).rows.map((r) => r.cells)).toEqual([['1', '1'], ['2', '4'], ['3', '9'], ['4', '16'], ['5', '25']])
    expect(data(press('f6', s)).view).toBe('plot')
    expect(data(press('f1', s)).view).toBe('list')
  })
  it('refuses a table that is too long', () => {
    expect(calc(press('menu 4 xtt exe f5 0 exe 1000 exe 1 exe exit f6')).error).toBe('Range ERROR')
  })
})

describe('Statistics', () => {
  const lists = press('menu 2 1 exe 2 exe 3 exe 4 exe right up up up up 2 exe 5 exe 10 exe 17 exe')
  it('keeps lists', () => {
    expect(grid(lists).rows.slice(0, 4).map((r) => r.cells.slice(0, 2))).toEqual([['1', '2'], ['2', '5'], ['3', '10'], ['4', '17']])
  })
  it('gives one- and two-variable results', () => {
    expect(results(press('f2 f1', lists))[0]).toBe('\\bar{x}=2.5')
    expect(results(press('f2 f2', lists)).join(' ')).toContain('\\bar{y}=8.5')
  })
  it('fits a quadratic, draws it, and copies it to the graph list', () => {
    const fit = press('f2 f3 f2', lists)
    expect(results(fit).slice(0, 3)).toEqual(['a=1', 'b=0', 'c=1'])
    const d = plot(press('f6', fit))
    expect(d.points).toHaveLength(4)
    expect(d.curves).toHaveLength(1)
    const list = data(press('f5 menu 3', fit))
    expect(list.view === 'list' && list.rows[0]!.tex).toContain('x')
  })
  it('draws a scatter plot, then offers the fits', () => {
    const s = press('f1', lists)
    expect(plot(s).points).toHaveLength(4)
    expect(results(press('f1 f1', s))[0]).toBe('a=5')
  })
  it('gives distributions', () => {
    // DIST, NORM, Ncd: lower, upper, sigma, mu
    expect(results(press('menu 2 f3 f1 f2 neg 1 exe 1 exe 1 exe 0 exe f1'))[0]).toBe('p=0.6826894921')
    expect(results(press('menu 2 f3 f2 f2 2 exe 10 exe 0.5 exe f1'))[0]).toBe('p=0.0546875')
    expect(results(press('menu 2 f3 f3 f1 2 exe 3 exe f1'))[0]).toBe('p=0.2240418077')
  })
  it('says when there is no data', () => {
    expect(calc(press('menu 2 f2 f1')).error).not.toBeNull()
  })
})

describe('Equation', () => {
  it('solves simultaneous equations', () => {
    const s = press('menu 5 f1 f1 1 exe 1 exe 3 exe 1 exe neg 1 exe 1 exe f1')
    expect(results(s)).toEqual(['x=2', 'y=1'])
  })
  it('solves a quadratic', () => {
    expect(results(press('menu 5 f2 f1 1 exe neg 5 exe 6 exe f1'))).toEqual(['x_{1}=3', 'x_{2}=2'])
  })
  it('keeps complex roots for a+bi mode', () => {
    expect(calc(press('menu 5 f2 f1 1 exe 0 exe 1 exe f1')).error).toBe('No Real Roots')
    const s = press('shift menu down down f2 exit menu 5 f2 f1 1 exe 0 exe 1 exe f1')
    expect(results(s)).toEqual(['x_{1}=i', 'x_{2}=-i'])
  })
  it('solves a typed equation', () => {
    // x² = 9, starting from x = 1
    const s = press('menu 5 f3 xtt sq shift dot 9 exe 1 exe up f6')
    expect(results(s)[0]).toBe('x=3')
  })
})

describe('SET UP', () => {
  it('changes the angle unit', () => {
    expect(calc(press(`${RUN} shift menu f2 exit sin shift exp exe`)).resultTex).toBe('0')
    expect(calc(press(`${RUN} shift menu f2 exit`)).indicators).toContain('Rad')
  })
})

// ---------- fuzz ----------

function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const checked = new Set<string>()
function checkTex(tex: string): void {
  if (checked.has(tex)) return
  checked.add(tex)
  katex.renderToString(tex, { throwOnError: true, trust: true, strict: 'ignore' })
}

function check(v: Screen): void {
  if (v.kind === 'calc') {
    checkTex(v.inputTex)
    if (v.resultTex !== null) checkTex(v.resultTex)
  } else if (v.kind === 'results') for (const l of v.lines) checkTex(`${l.nameTex}=${l.valueTex}`)
  else if (v.kind === 'grid' && v.entryTex !== null) checkTex(v.entryTex)
  else if (v.kind === 'graph') {
    const d = v.plot as GraphData
    if (d.view === 'list') for (const r of d.rows) checkTex(r.tex)
    else {
      if (d.heading) checkTex(d.heading.tex)
      for (const c of d.curves) for (const line of c.lines) expect(line.every(Number.isFinite)).toBe(true)
    }
  }
}

describe('fuzz', () => {
  it('never throws, stays quick and writes valid TeX', () => {
    const ids = graphic.layout.map((k) => k.id)
    const extra = ['menu', 'shift', 'alpha', 'exe', 'exe', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f5', 'f6', 'xtt', 'xtt', 'exit']
    const pool = [...ids, ...extra]
    let slowest = 0
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed)
      // Start in each application in turn.
      let s = press(`menu ${(seed % 5) + 1}`)
      const history: string[] = []
      for (let i = 0; i < 150; i++) {
        const key = pool[Math.floor(next() * pool.length)]!
        history.push(key)
        try {
          const start = Date.now()
          s = step(s, key)
          const view = graphic.screen(s)
          slowest = Math.max(slowest, Date.now() - start)
          if (i % 3 === 0) check(view)
        } catch (e) {
          throw new Error(`seed ${seed}: ${history.join(' ')}\n${(e as Error).stack}`)
        }
      }
      expect(JSON.parse(JSON.stringify(s))).toEqual(s)
    }
    expect(slowest).toBeLessThan(2500)
  }, 120_000)
})
