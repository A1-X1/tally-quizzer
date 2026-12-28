import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { del, emptyEdit, fromString, insert, insertTemplate, isEmpty, move, toTex, type Edit, type TemplateKind } from '../../src/shared/calc/editor'

const type = (...tokens: string[]): Edit => tokens.reduce((e, t) => insert(e, t), emptyEdit())
const render = (tex: string): string =>
  katex.renderToString(tex, { throwOnError: true, strict: 'ignore', trust: (c) => c.command === '\\htmlClass' })

describe('expression editor', () => {
  it('starts empty and inserts at the cursor', () => {
    expect(isEmpty(emptyEdit())).toBe(true)
    let e = type('1', '3')
    e = insert(move(e, 'left'), '2')
    expect(e.root).toEqual(fromString('123'))
    expect(isEmpty(e)).toBe(false)
  })

  it('a fraction takes the number before it and puts the cursor underneath', () => {
    const e = insert(insertTemplate(type('2', '+', '1', '2'), 'frac'), '5')
    expect(e.root).toEqual(fromString('2+frac{12}{5}'))
  })

  it('a fraction with nothing before it starts on top', () => {
    let e = insert(insertTemplate(emptyEdit(), 'frac'), '1')
    e = insert(move(e, 'down'), '3')
    expect(e.root).toEqual(fromString('frac{1}{3}'))
  })

  it('a power takes a whole bracketed or function operand', () => {
    expect(insert(insertTemplate(type('2', '×', 'sin(', '3', '0', ')'), 'pow'), '2').root).toEqual(fromString('2×pow{sin(30)}{2}'))
    expect(insert(insertTemplate(type('neg', '3'), 'pow'), '2').root).toEqual(fromString('neg pow{3}{2}'))
  })

  it('moves in and out of slots', () => {
    let e = insertTemplate(emptyEdit(), 'sqrt')
    e = insert(e, '8')
    e = insert(move(e, 'right'), '+')
    expect(e.root).toEqual(fromString('sqrt{8}+'))
    e = move(move(e, 'left'), 'left')
    e = insert(e, '1')
    expect(e.root).toEqual(fromString('sqrt{81}+'))
  })

  it('goes up and down in fractions and limits', () => {
    let e = insertTemplate(emptyEdit(), 'int')
    e = insert(e, 'x')
    e = insert(move(e, 'right'), '0')
    e = insert(move(e, 'up'), '1')
    expect(e.root).toEqual(fromString('int{x}{0}{1}'))
  })

  it('wraps from one end to the other', () => {
    const e = insert(move(type('1', '2'), 'right'), '0')
    expect(e.root).toEqual(fromString('012'))
  })

  it('deletes symbols and empty templates, and unwraps from the start of a slot', () => {
    expect(del(type('1', '2')).root).toEqual(fromString('1'))
    expect(del(insertTemplate(emptyEdit(), 'sqrt')).root).toEqual([])
    const e = insert(insertTemplate(type('7'), 'frac'), '2')
    expect(del(move(e, 'left')).root).toEqual(fromString('72'))
    expect(del(e).root).toEqual(fromString('frac{7}{}'))
    expect(del(move(e, 'right'))).toEqual(e)
    expect(del(emptyEdit())).toEqual(emptyEdit())
  })

  it('stays JSON serialisable and caps its size', () => {
    let e = emptyEdit()
    for (let i = 0; i < 100; i++) e = insertTemplate(e, 'sqrt')
    for (let i = 0; i < 1000; i++) e = insert(e, '1')
    expect(JSON.parse(JSON.stringify(e))).toEqual(e)
    expect(JSON.stringify(e).length).toBeLessThan(20000)
  })

  it('writes TeX that KaTeX accepts, with a cursor and empty boxes', () => {
    const kinds: TemplateKind[] = ['frac', 'mixed', 'sqrt', 'cbrt', 'root', 'pow', 'logb', 'abs', 'int', 'diff', 'sum', 'recur']
    for (const kind of kinds) {
      const e = insertTemplate(type('2', '+'), kind)
      const tex = toTex(e, { cursor: true })
      expect(tex).toContain('\\htmlClass{calc-cursor}')
      expect(tex, kind).toContain('\\square')
      expect(render(tex)).toContain('calc-cursor')
      expect(toTex(e, { cursor: false })).not.toContain('calc-cursor')
    }
    const all = ['sin(', 'asin(', 'sinh(', 'log(', 'ln(', 'π', 'e', 'i', 'Ans', 'Ran#', 'RanInt#(', '%', '!', '°', 'dms', '²', '³', '⁻¹', 'nPr', 'nCr', '×10^', '2', '∠', 'MatA', 'VctB', 'Det(', '·', 'and', '×', '÷', '-', 'neg', '(', ')', ',', 'x', 'M']
    expect(() => render(toTex(type(...all), { cursor: true }))).not.toThrow()
    expect(toTex(emptyEdit(), { cursor: false })).toBe('')
  })
})
