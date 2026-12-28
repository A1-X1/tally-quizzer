import { describe, expect, it } from 'vitest'
import { fromString } from '../../src/shared/calc/editor'
import { CalcError, compileRow, evaluate, numberOf, type EvalContext, type Value } from '../../src/shared/calc/evaluate'

const deg: EvalContext = { angle: 'deg' }
const rad: EvalContext = { angle: 'rad' }
const num = (s: string, ctx = deg): number => numberOf(evaluate(fromString(s), ctx))
const fails = (s: string, ctx = deg): string => {
  try {
    evaluate(fromString(s), ctx)
  } catch (e) {
    if (e instanceof CalcError) return e.kind
    throw e
  }
  return 'no error'
}

describe('precedence as on an exam calculator', () => {
  it.each([
    ['neg3²', -9],
    ['-3^2', -9],
    ['(-3)²', 9],
    ['2+3×4', 14],
    ['6÷2(1+2)', 1],
    ['1÷2π', 1 / (2 * Math.PI)],
    ['2sqrt{9}', 6],
    ['2(3+4', 14],
    ['sin(30', 0.5],
    ['3!²', 36],
    ['2^{neg1}', 0.5],
    ['50×20%', 10],
    ['5nCr2', 10],
    ['5nPr2', 20],
    ['2×10^3', 2000],
    ['1.5×10^neg3', 0.0015],
    ['8^{frac{1}{3}}', 2],
    ['(neg8)^{frac{1}{3}}', -2],
    ['root{3}{neg27}', -3],
    ['cbrt{64}', 4],
    ['mixed{1}{1}{2}', 1.5],
    ['mixed{neg1}{1}{2}', -1.5],
    ['logb{2}{8}', 3],
    ['log(1000)', 3],
    ['log(2,8)', 3],
    ['ln(e)', 1],
    ['abs{neg5}', 5],
    ['2dms30dms+0', 2.5],
    ['0.1recur{6}', 1 / 6],
    ['sum{x}{1}{100}', 5050],
    ['GCD(12,18)', 6],
    ['LCM(4,6)', 12],
    ['Int(neg3.5)', -3],
    ['Intg(neg3.5)', -4]
  ])('%s', (s, want) => expect(num(s)).toBeCloseTo(want as number, 10))

  it('reads angles in the set unit, and unit marks override it', () => {
    expect(num('sin(π÷2)', rad)).toBe(1)
    expect(num('cos(200)', { angle: 'gra' })).toBe(-1)
    expect(num('sin(90°)', rad)).toBe(1)
    expect(num('asin(0.5)')).toBeCloseTo(30)
  })

  it('does calculus numerically', () => {
    expect(num('int{x^2}{0}{3}', rad)).toBeCloseTo(9, 9)
    expect(num('diff{x^3}{2}', rad)).toBeCloseTo(12, 6)
    expect(num('int{sin(x)}{0}{π}', rad)).toBeCloseTo(2, 9)
  })

  it('uses variables, Ans and the random source', () => {
    const ctx: EvalContext = { angle: 'deg', vars: { A: 3 }, ans: evaluate(fromString('4'), deg), random: () => 0.5 }
    expect(num('AAns', ctx)).toBe(12)
    expect(num('Ran#', ctx)).toBe(0.5)
    expect(num('RanInt#(1,6)', ctx)).toBe(4)
    expect(num('B+1', ctx)).toBe(1)
  })
})

describe('errors', () => {
  it.each([
    ['tan(90)', 'Math ERROR'],
    ['1÷0', 'Math ERROR'],
    ['0^0', 'Math ERROR'],
    ['0^{neg1}', 'Math ERROR'],
    ['sqrt{neg4}', 'Math ERROR'],
    ['ln(0)', 'Math ERROR'],
    ['asin(2)', 'Math ERROR'],
    ['70!', 'Math ERROR'],
    ['2.5!', 'Math ERROR'],
    ['10^{100}', 'Math ERROR'],
    ['9^{9^{9^{9}}}', 'Math ERROR'],
    ['2+', 'Syntax ERROR'],
    ['×3', 'Syntax ERROR'],
    [')', 'Syntax ERROR'],
    ['', 'Syntax ERROR'],
    ['frac{1}{}', 'Syntax ERROR'],
    ['sin(1,2)', 'Syntax ERROR'],
    ['RanInt#(5,1)', 'Argument ERROR'],
    ['sum{x}{5}{1}', 'Math ERROR'],
    ['sum{x}{1}{1×10^9}', 'Time Out']
  ])('%s', (s, kind) => expect(fails(s)).toBe(kind))

  it('accepts 69! and refuses deep nesting', () => {
    expect(num('69!') / 1.711224524e98).toBeCloseTo(1, 8)
    expect(fails('('.repeat(60) + '1')).toBe('Stack ERROR')
    expect(num('('.repeat(10) + '1')).toBe(1)
  })

  it('cannot be made to hang by nested integrals', () => {
    const start = Date.now()
    expect(fails('sum{sum{sum{x}{1}{10000}}{1}{10000}}{1}{10000}')).toBe('Time Out')
    expect(Date.now() - start).toBeLessThan(10000)
  })
})

describe('complex, matrices, vectors, base-n', () => {
  const cx: EvalContext = { angle: 'deg', complex: true }
  const parts = (s: string, ctx = cx): [number, number] => {
    const v = evaluate(fromString(s), ctx)
    if (v.kind !== 'num') throw new Error(v.kind)
    return [v.re.x, v.im?.x ?? 0]
  }
  it('works with i', () => {
    expect(parts('(1+2i)(3-i)')).toEqual([5, 5])
    expect(parts('sqrt{neg4}')).toEqual([0, 2])
    expect(parts('i²')).toEqual([-1, 0])
    expect(parts('Conjg(2+3i)')).toEqual([2, -3])
    expect(parts('abs{3+4i}')).toEqual([5, 0])
    expect(parts('Arg(1+i)')).toEqual([45, 0])
    const [a, b] = parts('2∠90')
    expect([a, b]).toEqual([0, 2])
    expect(fails('i', deg)).toBe('Syntax ERROR')
  })
  it('works with matrices and vectors', () => {
    const ctx: EvalContext = { angle: 'deg', matrices: { A: [[1, 2], [3, 4]], B: [[1, 2, 3]] }, vectors: { A: [1, 0, 0], B: [0, 1, 0] } }
    const of = (s: string): Value => evaluate(fromString(s), ctx)
    expect(of('MatA×MatA')).toEqual({ kind: 'matrix', rows: [[7, 10], [15, 22]] })
    expect(numberOf(of('Det(MatA)'))).toBeCloseTo(-2)
    expect(of('2MatA-MatA')).toEqual({ kind: 'matrix', rows: [[1, 2], [3, 4]] })
    expect(of('Trn(MatB)')).toEqual({ kind: 'matrix', rows: [[1], [2], [3]] })
    expect(of('MatA²')).toEqual({ kind: 'matrix', rows: [[7, 10], [15, 22]] })
    expect(of('VctA×VctB')).toEqual({ kind: 'vector', v: [0, 0, 1] })
    expect(numberOf(of('VctA·VctB'))).toBe(0)
    expect(numberOf(of('Angle(VctA,VctB)'))).toBeCloseTo(90)
    expect(fails('MatA+MatB', ctx)).toBe('Dimension ERROR')
    expect(fails('MatC', ctx)).toBe('Dimension ERROR')
  })
  it('works in other bases', () => {
    expect(num('1F+1', { angle: 'deg', base: 'hex' })).toBe(32)
    expect(num('1010and0110', { angle: 'deg', base: 'bin' })).toBe(2)
    expect(num('7÷2', { angle: 'deg', base: 'dec' })).toBe(3)
    expect(num('Neg(1)', { angle: 'deg', base: 'hex' })).toBe(-1)
    expect(fails('2', { angle: 'deg', base: 'bin' })).toBe('Syntax ERROR')
  })
})

describe('compileRow', () => {
  it('gives a fast function of x that yields NaN where undefined', () => {
    const f = compileRow(fromString('x²-1÷x'), rad)
    expect(f(2)).toBe(3.5)
    expect(f(0)).toBeNaN()
    const g = compileRow(fromString('sqrt{x}'), rad)
    expect(g(-1)).toBeNaN()
    const start = Date.now()
    for (let i = 0; i < 50000; i++) f(i / 100 + 1)
    expect(Date.now() - start).toBeLessThan(2000)
  })
  it('throws on bad syntax at once', () => {
    expect(() => compileRow(fromString('x+'), rad)).toThrow(CalcError)
  })
})

describe('plain numbers in variables', () => {
  it('keeps tiny and long values as they are', () => {
    expect(num('A', { angle: 'deg', vars: { A: 1.5e-20 } })).toBe(1.5e-20)
    expect(num('A', { angle: 'deg', vars: { A: 1 / 3 } })).toBeCloseTo(1 / 3, 14)
    expect(num('Rnd(A)', { angle: 'deg', vars: { A: 1.23456e-20 } }) / 1.23456e-20).toBeCloseTo(1, 14)
  })
  it('keeps short decimals and whole numbers exact', () => {
    const v = evaluate(fromString('A+B'), { angle: 'deg', vars: { A: 0.1, B: -0.2 } })
    expect(v.kind === 'num' && v.re.ex).toEqual([{ n: '-1', d: '10', r: 1, p: 0 }])
  })
})
