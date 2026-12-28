import { describe, expect, it } from 'vitest'
import { fromString } from '../../src/shared/calc/editor'
import { evaluate, type EvalContext } from '../../src/shared/calc/evaluate'
import { DEFAULT_FORMAT, format } from '../../src/shared/calc/format'

const deg: EvalContext = { angle: 'deg' }
const rad: EvalContext = { angle: 'rad' }
const show = (s: string, ctx = deg): string => format(evaluate(fromString(s), ctx), { ...DEFAULT_FORMAT, angle: ctx.angle })

describe('exact answers', () => {
  it.each([
    ['frac{1}{3}+frac{1}{6}', '\\frac{1}{2}'],
    ['sqrt{8}', '2\\sqrt{2}'],
    ['sin(60)', '\\frac{\\sqrt{3}}{2}'],
    ['sin(30)', '\\frac{1}{2}'],
    ['cos(135)', '-\\frac{\\sqrt{2}}{2}'],
    ['tan(45)', '1'],
    ['tan(15)', '2-\\sqrt{3}'],
    ['sin(15)', '\\frac{\\sqrt{6}-\\sqrt{2}}{4}'],
    ['frac{1}{sqrt{2}}', '\\frac{\\sqrt{2}}{2}'],
    ['frac{1+sqrt{5}}{2}', '\\frac{1+\\sqrt{5}}{2}'],
    ['frac{1}{1+sqrt{2}}', '-1+\\sqrt{2}'],
    ['sqrt{2}sqrt{8}', '4'],
    ['(1+sqrt{2})²', '3+2\\sqrt{2}'],
    ['sqrt{frac{9}{4}}', '\\frac{3}{2}'],
    ['0.1+0.2', '0.3'],
    ['neg3²', '-9'],
    ['1÷3×3', '1'],
    ['2^{neg3}', '\\frac{1}{8}']
  ])('%s is %s', (s, want) => expect(show(s as string)).toBe(want))

  it.each([
    ['frac{π}{6}', '\\frac{1}{6}\\pi'],
    ['2π+π', '3\\pi'],
    ['sin(frac{π}{3})', '\\frac{\\sqrt{3}}{2}'],
    ['asin(frac{1}{2})', '\\frac{1}{6}\\pi'],
    ['sin(π)', '0']
  ])('in radians %s is %s', (s, want) => expect(show(s as string, rad)).toBe(want))

  it('gives inverse trig angles exactly in degrees', () => {
    expect(show('acos(neg frac{sqrt{3}}{2})')).toBe('150')
    expect(show('atan(1)')).toBe('45')
  })

  it('falls back to decimals when there is no tidy form', () => {
    expect(show('sqrt{2}+sqrt{3}+sqrt{5}')).toBe('5.382332347')
    expect(show('π²')).toBe('9.869604401')
    expect(show('sin(1)', rad)).toBe('0.8414709848')
    expect(show('99999999999÷7')).toBe('1.428571429{\\times}10^{10}')
  })

  it('keeps the value JSON safe', () => {
    const v = evaluate(fromString('frac{1}{3}+sqrt{2}'), deg)
    expect(JSON.parse(JSON.stringify(v))).toEqual(v)
  })

  it('does not hang on huge powers', () => {
    const start = Date.now()
    expect(show('1.0000001^{100000000}')).toContain('22026')
    expect(show('2^{300}')).toContain('{\\times}10^{90}')
    expect(show('sqrt{9999999929}')).toMatch(/^99999\.9996\d$/)
    expect(Date.now() - start).toBeLessThan(2000)
  })
})
