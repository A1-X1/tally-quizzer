import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { fromString } from '../../src/shared/calc/editor'
import { evaluate, type EvalContext } from '../../src/shared/calc/evaluate'
import { DEFAULT_FORMAT, factorise, format, formatDms, formatEng, formatNumber, forms, engExponent, type FormatSettings } from '../../src/shared/calc/format'

const deg: EvalContext = { angle: 'deg' }
const val = (s: string, ctx = deg) => evaluate(fromString(s), ctx)
const set = (p: Partial<FormatSettings>): FormatSettings => ({ ...DEFAULT_FORMAT, ...p })

describe('numbers', () => {
  it.each([
    [1 / 3, '0.3333333333'],
    [2 / 3, '0.6666666667'],
    [-0.5, '-0.5'],
    [1e10, '1{\\times}10^{10}'],
    [1234567890, '1234567890'],
    [0.001, '1{\\times}10^{-3}'],
    [0, '0']
  ])('Norm1 %d', (x, want) => expect(formatNumber(x as number, DEFAULT_FORMAT)).toBe(want))

  it('Norm2, Fix and Sci', () => {
    expect(formatNumber(0.001, set({ notation: { mode: 'norm2' } }))).toBe('0.001')
    expect(formatNumber(2 / 3, set({ notation: { mode: 'fix', n: 3 } }))).toBe('0.667')
    expect(formatNumber(1.005, set({ notation: { mode: 'fix', n: 2 } }))).toBe('1.01')
    expect(formatNumber(1234, set({ notation: { mode: 'sci', n: 3 } }))).toBe('1.23{\\times}10^{3}')
  })

  it('engineering notation and shifts', () => {
    expect(formatEng(123456)).toBe('123.456{\\times}10^{3}')
    expect(formatEng(123456, engExponent(123456) - 3)).toBe('123456{\\times}10^{0}')
    expect(formatEng(123456, engExponent(123456) + 3)).toBe('0.123456{\\times}10^{6}')
    expect(formatEng(0.00047)).toBe('470{\\times}10^{-6}')
  })

  it('degrees, minutes and seconds', () => {
    expect(formatDms(2.5)).toBe("2^{\\circ}30'0''")
    expect(formatDms(-12.582416666666667)).toBe("-12^{\\circ}34'56.7''")
    expect(format(val('1dms30dms+1dms30dms'), DEFAULT_FORMAT)).toBe("3^{\\circ}0'0''")
  })

  it('prime factors', () => {
    expect(factorise(360)).toBe('2^{3}{\\times}3^{2}{\\times}5')
    expect(factorise(97)).toBe('97')
    expect(factorise(1)).toBeNull()
    expect(factorise(2.5)).toBeNull()
    expect(factorise(-4)).toBeNull()
    expect(factorise(9999999967)).toBe('9999999967')
  })
})

describe('S to D forms', () => {
  const texes = (s: string, p: Partial<FormatSettings> = {}) => forms(val(s), set(p)).map((f) => [f.id, f.tex])

  it('cycles fraction, decimal, recurring', () => {
    expect(texes('frac{7}{3}')).toEqual([
      ['improper', '\\frac{7}{3}'],
      ['decimal', '2.333333333'],
      ['recurring', '2.\\dot{3}'],
      ['mixed', '2\\frac{1}{3}']
    ])
    expect(texes('1÷7')[2]).toEqual(['recurring', '0.\\dot{1}4285\\dot{7}'])
  })
  it('puts the mixed number first when set', () => {
    expect(texes('frac{7}{3}', { fraction: 'ab/c' })[0]).toEqual(['mixed', '2\\frac{1}{3}'])
  })
  it('shows decimals first for decimal input or decimal output', () => {
    expect(texes('0.5+0.25')).toEqual([['decimal', '0.75'], ['improper', '\\frac{3}{4}']])
    expect(texes('frac{1}{4}', { mathOutput: 'decimal' })[0]).toEqual(['decimal', '0.25'])
  })
  it('gives surds then decimals', () => {
    expect(texes('sqrt{8}')).toEqual([['exact', '2\\sqrt{2}'], ['decimal', '2.828427125']])
  })
  it('drops fractions too long for the screen', () => {
    expect(texes('frac{123456}{1234567}').map((f) => f[0])).toEqual(['decimal'])
  })
})

describe('other values', () => {
  const cx: EvalContext = { angle: 'deg', complex: true }
  it('complex, both ways', () => {
    expect(format(val('(1+2i)(3-i)', cx), DEFAULT_FORMAT)).toBe('5+5i')
    expect(format(val('sqrt{neg4}', cx), DEFAULT_FORMAT)).toBe('2i')
    expect(format(val('frac{1-i}{2}', cx), DEFAULT_FORMAT)).toBe('\\frac{1}{2}-\\frac{1}{2}i')
    expect(format(val('1+i', cx), set({ complexForm: 'polar' }))).toBe('\\sqrt{2}\\angle 45')
  })
  it('matrices, vectors, bases and pairs, all valid TeX', () => {
    const ctx: EvalContext = { angle: 'deg', matrices: { A: [[0.5, 2], [3, 4]] }, vectors: { A: [1, 2] } }
    const out = [
      format(val('MatA', ctx), DEFAULT_FORMAT),
      format(val('VctA', ctx), DEFAULT_FORMAT),
      format(val('Pol(1,1)'), DEFAULT_FORMAT),
      format(val('Rec(2,60)'), DEFAULT_FORMAT),
      format(val('Neg(1)', { angle: 'deg', base: 'hex' }), set({ base: 'hex' }))
    ]
    expect(out[2]).toContain('\\theta')
    expect(out[4]).toContain('FFFFFFFF')
    for (const t of out) expect(() => katex.renderToString(t, { throwOnError: true, strict: 'ignore' })).not.toThrow()
  })
})
