import { describe, expect, it } from 'vitest'
import { excerpt, fold, highlightParts, plainLine, queryWords } from '../../src/shared/searchText'

const marked = (text: string, q: string): string =>
  highlightParts(text, q)
    .map((p) => (p.hit ? `[${p.text}]` : p.text))
    .join('')

describe('fold', () => {
  it('ignores case and accents without changing the length', () => {
    expect(fold('Café NAÏVE')).toBe('cafe naive')
    for (const s of ['İstanbul', 'ﬁne', 'x² ≤ 𝒜 – “ok”', 'ΟΔΟΣ', 'e\u0301', '漢字 ½ …']) expect(fold(s)).toHaveLength(s.length)
  })
  it('reads raised and lowered figures as figures, and keeps symbols apart', () => {
    expect(fold('H₂O x²')).toBe('h2o x2')
    expect(fold('≠')).not.toBe('=')
    expect(fold('∉')).not.toBe('∈')
  })
})

describe('plainLine', () => {
  it('turns maths into readable text', () => {
    expect(plainLine('Solve $x^2 + 3x \\le 10$ for $\\alpha$')).toBe('Solve x² + 3x ≤ 10 for α')
    expect(plainLine('$\\mathrm{H_2SO_4}$ and $\\frac{1}{2}$ and $\\frac{a+b}{\\sqrt{c}}$')).toBe('H₂SO₄ and 1/2 and (a+b)/√c')
    expect(plainLine('$9.8\\,\\mathrm{m\\,s^{-2}}$')).toBe('9.8 m s⁻²')
    expect(plainLine('$\\det\\begin{pmatrix} 2 & 1 \\\\ 4 & 3 \\end{pmatrix}$')).toBe('det(2 1; 4 3)')
    expect(plainLine('$\\{1, 2\\} \\subseteq \\mathbb{R}$')).toBe('{1, 2} ⊆ R')
  })
  it('drops Markdown marks and drawings, and keeps the words', () => {
    expect(plainLine('## Look\n\n- **the $x$ value** of `my_var` in [notes](https://a.b/c)\n> *yes*')).toBe('Look the x value of my_var in notes yes')
    expect(plainLine('Read it:\n```graph\ny = x^2\n```\nNow answer')).toBe('Read it: Now answer')
    expect(plainLine('Run\n```python\nprint(a*b*c)\n```')).toBe('Run print(a*b*c)')
    expect(plainLine('![A cell](images/cell.svg) Name it')).toBe('A cell Name it')
    expect(plainLine('| a | b |\n|---|:-:|\n| 1 | 2 |')).toBe('a b 1 2')
  })
  it('leaves ordinary characters alone', () => {
    expect(plainLine('It costs \\$5 or $6, 100% of snake_case * 2 <b>x</b>')).toBe('It costs $5 or $6, 100% of snake_case * 2 <b>x</b>')
  })
  it('stays quick on hostile text', () => {
    const t = Date.now()
    for (const s of ['$', '`', '``', '\\frac{', '*', '[', '![', '$$', '`a``', '{', '**a ', '_a ', '|-']) plainLine(s.repeat(20000))
    expect(Date.now() - t).toBeLessThan(1500)
  })
})

describe('highlightParts', () => {
  it('marks every word typed, whatever its case or accents', () => {
    expect(marked('The café in Paris', 'CAFE par')).toBe('The [café] in [Par]is')
    expect(marked('banana', 'ana nan')).toBe('b[anana]')
  })
  it('gives the text back whole', () => {
    const t = 'İ x² <b>x</b> ≤ 𝒜'
    expect(highlightParts(t, 'x b').map((p) => p.text).join('')).toBe(t)
    expect(marked('abc', '')).toBe('abc')
  })
  it('finds x² from x^2, H₂O from H_2O, and α from alpha', () => {
    expect(marked('so x² = 4', 'x^2')).toBe('so [x²] = 4')
    expect(marked('H₂O', 'h_2o')).toBe('[H₂O]')
    expect(marked('the angle α', 'alpha')).toBe('the angle [α]')
    expect(marked('the angle α', '\\alpha')).toBe('the angle [α]')
  })
  it('treats pattern characters as plain ones', () => {
    expect(marked('a.b (c) [d]', '(c) .')).toBe('a[.]b [(c)] [d]')
  })
})

describe('queryWords', () => {
  it('takes words that JavaScript objects have built in as plain words', () => {
    for (const w of ['constructor', '__proto__', '\\constructor']) expect(queryWords(w)[0]).toContain(w)
    expect(marked('A constructor makes an object', 'constructor')).toBe('A [constructor] makes an object')
    expect(plainLine('$\\constructor x$')).toBe('constructor x')
  })
})

describe('excerpt', () => {
  it('keeps short text whole and shows the match in long text', () => {
    expect(excerpt('short', 'x')).toBe('short')
    const long = `${'filler words '.repeat(40)}the mitochondrion ${'more words '.repeat(40)}`
    const e = excerpt(long, 'mitochondrion')
    expect(e.length).toBeLessThan(130)
    expect(e).toMatch(/^….*mitochondrion.*…$/)
    expect(e.indexOf('mitochondrion')).toBeLessThan(40)
  })
})
