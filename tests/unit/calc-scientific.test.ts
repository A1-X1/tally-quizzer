import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { alevelMachine, gcseMachine } from '../../src/shared/calc/scientific'
import type { Machine, Screen } from '../../src/shared/calc/types'

const SYMBOLS: Record<string, string> = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divide', '.': 'point', '(': 'open', ')': 'close', '=': 'eq' }

/** Space-separated key ids; runs of digits and symbols are spelled out key by key. */
function press<S>(m: Machine<S>, keys: string, from: S = m.init()): S {
  const ids = keys.split(/\s+/).filter(Boolean).flatMap((word) =>
    /^[0-9.+*/()=-]+$/.test(word) ? [...word].map((c) => SYMBOLS[c] ?? c) : [word])
  return ids.reduce((s, id) => {
    expect(m.layout.some((k) => k.id === id), `no key "${id}"`).toBe(true)
    return m.press(s, id)
  }, from)
}

function screen(m: Machine<unknown>, keys: string): Screen {
  return m.screen(press(m, keys))
}
function result(m: Machine<unknown>, keys: string): string {
  const s = screen(m, keys)
  if (s.kind !== 'calc') throw new Error(`${s.kind} screen: ${JSON.stringify(s)}`)
  return s.error ?? s.resultTex ?? ''
}
/** "name = value" for each line of a results screen. */
function lines(m: Machine<unknown>, keys: string): string[] {
  const s = screen(m, keys)
  if (s.kind !== 'results') throw new Error(`${s.kind} screen: ${JSON.stringify(s)}`)
  return s.lines.map((l) => `${l.nameTex}=${l.valueTex}`)
}
function grid(m: Machine<unknown>, keys: string): Extract<Screen, { kind: 'grid' }> {
  const s = screen(m, keys)
  if (s.kind !== 'grid') throw new Error(`${s.kind} screen: ${JSON.stringify(s)}`)
  return s
}
const items = (s: Screen): string[] => (s.kind === 'menu' ? s.items.map((i) => `${i.key}:${i.label}`) : [])

const g = gcseMachine as Machine<unknown>
const a = alevelMachine as Machine<unknown>

describe.each([['gcse', g], ['alevel', a]])('%s: everyday calculations', (_, m) => {
  it('works out sums exactly', () => {
    expect(result(m, '2+3=')).toBe('5')
    expect(result(m, 'frac 1 down 3 right + frac 1 down 6 =')).toBe('\\frac{1}{2}')
    expect(result(m, 'sqrt 8 =')).toBe('2\\sqrt{2}')
    expect(result(m, 'sin 30 ) =')).toBe('\\frac{1}{2}')
    expect(result(m, 'neg 3 square =')).toBe('-9')
    expect(result(m, 'tan 90 ) =')).toBe('Math ERROR')
    expect(result(m, '0.1+0.2=')).toBe('0.3')
  })
  it('standard form, powers and inverse trig', () => {
    expect(result(m, '3 exp 4 * 2 exp 3 =')).toBe('60000000')
    expect(result(m, '6 exp 12 * 1 =')).toBe('6{\\times}10^{12}')
    expect(result(m, '2 power 10 =')).toBe('1024')
    expect(result(m, 'shift sin frac 1 down 2 right ) =')).toBe('30')
    expect(result(m, 'shift exp square =')).toBe('9.869604401')
    expect(result(m, 'shift ln 1 right =')).toBe('2.718281828')
  })
  it('keeps Ans, continues from it with an operator, and starts again with a number', () => {
    expect(result(m, '6*7= +8=')).toBe('50')
    expect(result(m, '6*7= 8=')).toBe('8')
    expect(result(m, '6*7= ans *2=')).toBe('84')
    expect(screen(m, '6*7= +')).toMatchObject({ inputTex: expect.stringContaining('\\text{Ans}') })
  })
  it('switches between fraction and decimal', () => {
    expect(result(m, '3/8= ')).toBe('\\frac{3}{8}')
    expect(result(m, '3/8= sd')).toBe('0.375')
    expect(result(m, '3/8= sd sd')).not.toBe('0.375')
    expect(result(m, '7/4= shift sd')).toBe('1\\frac{3}{4}')
  })
  it('stores and recalls memories', () => {
    expect(result(m, '7= sto neg 1= alpha neg *2=')).toBe('14')
    expect(result(m, '5 mplus 7 mplus 2 shift mplus alpha mplus =')).toBe('10')
    expect(items(screen(m, '9 sto dms shift sto'))).toContain('B:B = 9')
    expect(result(m, '9 sto dms ac shift sto dms +1=')).toBe('10')
  })
  it('replays history and reopens the working', () => {
    expect(result(m, '1+1= 2+2= up')).toBe('2')
    expect(result(m, '1+1= 2+2= up down')).toBe('4')
    expect(result(m, '1+2= left del 9 =')).toBe('10')
  })
  it('shows errors and goes back to edit them', () => {
    expect(result(m, '1/0=')).toBe('Math ERROR')
    expect(result(m, '2+*=')).toBe('Syntax ERROR')
    expect(result(m, '1/0= left del 2 =')).toBe('\\frac{1}{2}')
    expect(result(m, '1/0= ac 4=')).toBe('4')
  })
  it('has factors, sexagesimal and engineering forms', () => {
    expect(result(m, '360= shift dms')).toBe('2^{3}{\\times}3^{2}{\\times}5')
    expect(result(m, '2 dms 30 dms *2=')).toBe("5^{\\circ}0'0''")
    expect(result(m, '2.5= dms')).toBe("2^{\\circ}30'0''")
    expect(result(m, '56000= eng')).toBe('56{\\times}10^{3}')
    expect(result(m, '56000= eng eng')).toBe('56000{\\times}10^{0}')
    expect(result(m, '56000= shift eng')).toBe('0.056{\\times}10^{6}')
  })
  it('turns off and wakes', () => {
    expect(screen(m, 'shift ac')).toEqual({ kind: 'off' })
    expect(screen(m, 'shift ac 5')).toEqual({ kind: 'off' })
    expect(result(m, 'shift ac on 5=')).toBe('5')
  })
  it('changes angle unit and number format in set up', () => {
    expect(result(m, 'shift menu 2 2 sin shift exp / 6 ) =')).toBe('\\frac{1}{2}')
    expect(result(m, 'shift menu 3 1 2 2/3= sd')).toBe('0.67')
    expect(result(m, 'shift menu 3 2 3 1234=')).toBe('1.23{\\times}10^{3}')
    expect(result(m, 'shift menu 1 2 3/8=')).toBe('0.375')
  })
  it('shows S and A one shot', () => {
    expect(screen(m, 'shift')).toMatchObject({ indicators: expect.arrayContaining(['S', 'D', 'Math']) })
    expect(screen(m, 'alpha')).toMatchObject({ indicators: expect.arrayContaining(['A']) })
    expect(screen(m, 'shift shift')).toMatchObject({ indicators: ['D', 'Math'] })
  })
  it('solves exam questions', () => {
    // Quadratic formula: 2x² + 3x − 5 = 0
    expect(result(m, 'frac neg 3 + sqrt 3 square - 4*2* open neg 5 ) right down 2*2 =')).toBe('1')
    // Sine rule: 8 sin 40 / sin 65
    expect(Number(result(m, '8 sin 40 ) / sin 65 ) ='))).toBeCloseTo(5.673901, 5)
    // Compound interest: £2500 at 3% for 4 years
    expect(Number(result(m, '2500*1.03 power 4 ='))).toBeCloseTo(2813.772025, 6)
    // Cosine rule side
    expect(result(m, 'sqrt 3 square + 8 square - 2*3*8* cos 60 ) =')).toBe('7')
    // Change x3 to Ran# and RanInt stay in range
    expect(result(m, 'shift point *0=')).toBe('0')
  })
  it('1-variable statistics from a frequency table', () => {
    // Frequency on: x = 1, 2, 3 with frequencies 4, 5, 1
    const stats = m.model === 'gcse' ? '2' : '6'
    const keys = `shift menu ${m.model === 'gcse' ? '5' : '6'} 1 menu ${stats} 1 1= 2= 3= right up up up 4= 5= 1= optn 3`
    const out = lines(m, keys)
    expect(out).toContain('n=10')
    expect(out).toContain('\\bar{x}=1.7')
    expect(out).toContain('\\Sigma x=17')
    expect(out).toContain('\\Sigma x^{2}=33')
  })
  it('linear regression', () => {
    const stats = m.model === 'gcse' ? '2' : '6'
    const out = lines(m, `menu ${stats} 2 1= 2= 3= right up up up 5= 7= 9= optn 4`)
    expect(out).toContain('a=3')
    expect(out).toContain('b=2')
    expect(out).toContain('r=1')
  })
  it('tables of f(x) and g(x)', () => {
    const table = m.model === 'gcse' ? '3' : '9'
    const s = grid(m, `menu ${table} var square = var + 1 = 1= 3= 1= =`)
    expect(s.columns).toEqual(['x', 'f(x)', 'g(x)'])
    expect(s.rows.map((r) => r.cells)).toEqual([['1', '1', '2'], ['2', '4', '3'], ['3', '9', '4']])
    expect(result(m, `menu ${table} var = = 1= 1000= 1= =`)).toBe('Range ERROR')
  })
  it('ratio', () => {
    const ratio = m.model === 'gcse' ? '4' : 'sin'
    expect(lines(m, `menu ${ratio} 1 3= 4= 8= =`)).toEqual(['X=6'])
  })
})

describe('gcse only', () => {
  it('lists only the modes it has', () => {
    expect(items(screen(g, 'menu'))).toEqual(['1:Calculate', '2:Statistics', '3:Table', '4:Ratio'])
  })
  it('takes recurring decimals', () => {
    expect(result(g, '0. shift square 3 right =')).toBe('\\frac{1}{3}')
  })
  it('has a cube key', () => {
    expect(result(g, '2 cube =')).toBe('8')
    expect(result(g, '3= cube =')).toBe('27')
  })
  it('undoes the last edit, and again puts it back', () => {
    expect(result(g, '12 del alpha del =')).toBe('12')
    expect(result(g, '1+2 alpha del =')).toBe('Syntax ERROR')
    expect(result(g, '12 ac alpha del =')).toBe('12')
    expect(result(g, '12 del alpha del alpha del =')).toBe('1')
  })
  it('has hyperbolics under OPTN 1 and angle units under OPTN 2', () => {
    expect(result(g, 'optn 1 1 0 ) =')).toBe('0')
    expect(items(screen(g, 'optn 2')).map((i) => i.split(':')[1]![0])).toEqual(['°', 'r', 'g'])
    expect(result(g, 'shift exp optn 2 2 =')).toBe('180')
  })
  it('has GCD and LCM', () => {
    expect(result(g, 'alpha times 12 shift close 18 ) =')).toBe('6')
    expect(result(g, 'alpha divide 4 shift close 6 ) =')).toBe('12')
  })
})

describe('alevel', () => {
  it('lists the modes it has', () => {
    expect(items(screen(a, 'menu')).map((i) => i.split(':')[1])).toEqual(['Calculate', 'Complex', 'Base-N', 'Matrix', 'Vector', 'Statistics', 'Distribution', 'Table', 'Equation/Func', 'Inequality', 'Ratio'])
  })
  it('calculus, sums and counting', () => {
    expect(result(a, 'integral var square right 0 right 3 =')).toBe('9')
    expect(result(a, 'shift integral var power 3 right right 2 =')).toBe('12')
    expect(result(a, 'shift var var right 1 right 100 =')).toBe('5050')
    expect(result(a, '10 shift divide 3 =')).toBe('120')
    expect(result(a, 'log 2 right 8 =')).toBe('3')
    expect(result(a, 'shift neg 1000 ) =')).toBe('3')
  })
  it('CALC asks for each variable', () => {
    expect(result(a, 'var square + alpha neg calc 3= 1= =')).toBe('10')
  })
  it('SOLVE finds x', () => {
    expect(lines(a, 'var square alpha calc 2 shift calc 1= =')[0]).toBe('x=1.414213562')
    expect(lines(a, '2 var + 1 alpha calc 7 shift calc 0= =')[0]).toBe('x=3')
  })
  it('complex numbers', () => {
    expect(result(a, 'menu 2 open 1+2 eng ) * open 3-4 eng ) =')).toBe('11+2i')
    expect(result(a, 'menu 2 3+4 eng = optn 5')).toBe('5\\angle 53.13010235')
    expect(result(a, 'menu 2 sqrt neg 4 =')).toBe('2i')
  })
  it('base-n', () => {
    expect(result(a, 'menu 3 255 = ln')).toBe('\\text{377}')
    expect(result(a, 'menu 3 255 = power')).toBe('\\text{FF}')
    expect(result(a, 'menu 3 log 1010 + 1 =')).toBe('\\text{1011}')
    expect(result(a, 'menu 3 power tan tan =')).toBe('\\text{FF}')
  })
  it('matrices', () => {
    const def = 'menu 4 1 2 2 1= 2= 3= 4= ac'
    expect(result(a, `${def} optn 3 times optn 3 =`)).toBe('\\begin{bmatrix}7&10\\\\15&22\\end{bmatrix}')
    expect(result(a, `${def} optn 8 optn 3 ) =`)).toBe('-2')
  })
  it('vectors', () => {
    const def = 'menu 5 1 2 3= 4= ac optn 1 2 2 1= 2= ac'
    expect(result(a, `${def} optn 3 optn 8 optn 4 =`)).toBe('11')
  })
  it('simultaneous equations and polynomials', () => {
    expect(lines(a, 'menu neg 1 2 2= 3= 13= 1= neg 1= neg 1= =')).toEqual(['x=2', 'y=3'])
    const quad = lines(a, 'menu neg 2 2 1= neg 5= 6= =')
    expect(quad).toEqual(['x_{1}=3', 'x_{2}=2', '\\text{Min }x=\\frac{5}{2}', '\\text{Min }y=-\\frac{1}{4}'])
    const cubic = lines(a, 'menu neg 2 3 1= 0= neg 3= 2= =')
    expect(cubic).toEqual(['x_{1}=1', 'x_{2}=-2', '\\text{Max }x=-1', '\\text{Max }y=4', '\\text{Min }x=1', '\\text{Min }y=0'])
    expect(lines(a, 'menu neg 2 2 1= 0= 1= =')).toContain('x_{1}=i')
  })
  it('inequalities', () => {
    expect(result(a, 'menu dms 2 1 1= neg 1= neg 6= =')).toBe('x<-2,\\;3<x')
    expect(result(a, 'menu dms 2 4 1= neg 1= neg 6= =')).toBe('-2\\le x\\le 3')
  })
  it('distributions', () => {
    // Binomial CD: X ~ B(20, 0.3), P(X ≤ 5)
    expect(lines(a, 'menu 7 5 2 5= 20= 0.3= =')).toEqual(['p=0.4163708294'])
    expect(lines(a, 'menu 7 4 2 5= 20= 0.3= =')).toEqual(['p=0.1788630506'])
    // Inverse normal: area 0.975
    expect(lines(a, 'menu 7 3 0.975= 1= 0= =')).toEqual(['xInv=1.959963985'])
    expect(lines(a, 'menu 7 2 neg 1= 1= 1= 0= =')).toEqual(['p=0.6826894921'])
    expect(lines(a, 'menu 7 6 2 2= 3= =')).toEqual(['p=0.2240418077'])
    const list = grid(a, 'menu 7 5 1 0= 10= = 10= 0.5= =')
    expect(list.rows[0]!.cells).toEqual(['0', '9.765625×10⁻⁴'])
    expect(list.rows[1]!.cells).toEqual(['10', '1'])
  })
  it('constants and conversions', () => {
    expect(result(a, 'shift 7 1 3 =')).toBe('299792458')
    expect(result(a, '5 shift 8 1 1 =')).toBe('12.7')
  })
})

const tex = (t: string): void => {
  katex.renderToString(t, { throwOnError: true, strict: 'ignore', trust: (c) => c.command === '\\htmlClass', maxExpand: 200 })
}

function check(s: Screen): void {
  if (s.kind === 'calc') {
    tex(s.inputTex)
    if (s.resultTex !== null) tex(s.resultTex)
  } else if (s.kind === 'grid' && s.entryTex !== null) tex(s.entryTex)
  else if (s.kind === 'results') for (const l of s.lines) tex(`${l.nameTex}=${l.valueTex}`)
}

describe.each([['gcse', g], ['alevel', a]])('%s: any keys in any order', (_, m) => {
  it('never throws, always renders and stays quick', () => {
    let seed = 12345
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647
    const ids = m.layout.map((k) => k.id)
    // Weighted towards the keys that lead somewhere.
    const often = ['eq', 'eq', 'eq', 'menu', 'optn', 'shift', '1', '2', '3', '4', '5', '0', 'left', 'down'].filter((i) => ids.includes(i))
    let slowest = 0
    let state = m.init()
    for (let i = 0; i < 12000; i++) {
      const id = random() < 0.5 ? often[Math.floor(random() * often.length)]! : ids[Math.floor(random() * ids.length)]!
      const from = performance.now()
      state = m.press(state, id)
      const shown = m.screen(state)
      slowest = Math.max(slowest, performance.now() - from)
      check(shown)
      if (i % 101 === 0) state = JSON.parse(JSON.stringify(state)) as typeof state
      if (i % 400 === 399) state = m.init()
    }
    expect(slowest).toBeLessThan(1500)
  }, 120_000)
})
