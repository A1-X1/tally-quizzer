import { describe, expect, it } from 'vitest'
import { findPlainMaths, fixPlainMaths } from '../../src/shared/plainMaths'

describe('maths written as plain text', () => {
  it('finds maths that would show up raw', () => {
    expect(findPlainMaths('Solve x^2 - 4 = 0.')?.sample).toBe('x^2')
    expect(findPlainMaths('What is sqrt(16)?')?.sample).toBe('sqrt(16)?'.replace('?', ''))
    expect(findPlainMaths('Find v_0 from the graph.')?.sample).toBe('v_0')
    expect(findPlainMaths('Simplify \\frac{1}{2} + 1')).not.toBeNull()
    expect(findPlainMaths('For which x is x <= 3?')).not.toBeNull()
    expect(findPlainMaths('Area is πr²')).not.toBeNull()
  })

  it('leaves LaTeX, code, graphs, images, links and ordinary words alone', () => {
    for (const ok of [
      'Solve $x^2 - 4 = 0$.',
      'What does `x**2` print, and `a_b`?',
      'Read the graph.\n\n```graph\ny = x^2\n```',
      '![a plot of y=x^2](images/p.svg)',
      'See https://example.com/a_b?x^2',
      'The snake_case name, the year 2024, a cost of \\$5 and 3/4 of the class.',
      '$$\\int_0^1 x\\,dx$$'
    ])
      expect(findPlainMaths(ok)).toBeNull()
  })

  it('wraps the plain cases in $…$ as LaTeX', () => {
    expect(fixPlainMaths('Solve x^2 - 4x + 3 = 0 for x.')).toBe('Solve $x^2 - 4x + 3 = 0$ for x.')
    expect(fixPlainMaths('What is sqrt(x + 1) when x = 3?')).toBe('What is $\\sqrt{x + 1}$ when x = 3?')
    expect(fixPlainMaths('Evaluate 2^10.')).toBe('Evaluate $2^{10}$.')
    expect(fixPlainMaths('If a <= b, then')).toBe('If $a \\le b$, then')
    expect(fixPlainMaths('The area is πr².')).toBe('The area is $\\pi r^2$.')
    expect(fixPlainMaths('Use \\frac{1}{2} here')).toBe('Use $\\frac{1}{2}$ here')
    expect(fixPlainMaths('Already $x^2$ and y^2 too')).toBe('Already $x^2$ and $y^2$ too')
    expect(fixPlainMaths('Nothing to do here.')).toBe('Nothing to do here.')
  })
})
