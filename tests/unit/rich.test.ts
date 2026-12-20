import { describe, expect, it } from 'vitest'
import { tokenize } from '../../src/renderer/src/lib/rich'

describe('rich text tokenizer', () => {
  it('splits inline and display maths and code', () => {
    expect(tokenize('If $x^2$ then `f(x)` and $$\\sum_i i$$.')).toEqual([
      { kind: 'text', value: 'If ' },
      { kind: 'math', value: 'x^2', display: false },
      { kind: 'text', value: ' then ' },
      { kind: 'code', value: 'f(x)' },
      { kind: 'text', value: ' and ' },
      { kind: 'math', value: '\\sum_i i', display: true },
      { kind: 'text', value: '.' }
    ])
  })

  it('keeps unmatched delimiters and escaped dollars as text', () => {
    expect(tokenize('costs $5')).toEqual([{ kind: 'text', value: 'costs $5' }])
    expect(tokenize('a \\$ b')).toEqual([{ kind: 'text', value: 'a $ b' }])
    expect(tokenize('one ` tick')).toEqual([{ kind: 'text', value: 'one ` tick' }])
  })

  it('treats HTML as plain text', () => {
    expect(tokenize('<script>alert(1)</script>')).toEqual([{ kind: 'text', value: '<script>alert(1)</script>' }])
  })

  it('handles an escaped dollar inside maths', () => {
    expect(tokenize('$a \\$ b$')).toEqual([{ kind: 'math', value: 'a \\$ b', display: false }])
  })
})

describe('Markdown with LaTeX', () => {
  // Imported lazily so the tokenizer tests above stay independent of KaTeX.
  const load = () => import('../../src/renderer/src/lib/markdown')

  it('keeps plain one-line text inline, as before', async () => {
    const { renderRich } = await load()
    expect(renderRich('Which connective is false?')).toEqual({ html: 'Which connective is false?', block: false })
  })

  it('escapes HTML instead of rendering it', async () => {
    const { renderRich } = await load()
    const { html } = renderRich('<img src=x onerror=alert(1)> <script>x</script>')
    expect(html).not.toMatch(/<img|<script/)
    expect(html).toMatch(/&lt;img/)
  })

  it('renders maths inside Markdown, including in table cells with |', async () => {
    const { renderRich } = await load()
    const text = 'Truth table for $P \\lor Q$:\n\n| $P$ | $Q$ | $|P \\lor Q|$ |\n|---|---|---|\n| T | F | T |'
    const out = renderRich(text)
    expect(out.block).toBe(true)
    expect(out.html).toMatch(/<div class="rich-table"><table>/)
    expect((out.html.match(/<td>/g) ?? []).length).toBe(3)
    expect((out.html.match(/class="katex"/g) ?? []).length).toBe(4)
    expect(out.html).not.toMatch(/\uE000/)
  })

  it('does not let Markdown mangle maths underscores and asterisks', async () => {
    const { renderRich } = await load()
    const { html } = renderRich('$a_1 * b_2 * c_3$ and _emphasis_')
    expect(html).toMatch(/<em>emphasis<\/em>/)
    expect(html).toMatch(/class="katex"/)
    expect(html).not.toMatch(/<em>1/)
  })

  it('turns newlines inside a field into line breaks', async () => {
    const { renderRich } = await load()
    expect(renderRich('line one\nline two').html).toMatch(/line one<br>\s*line two/)
  })

  it('leaves $ alone inside code, and treats an unmatched or escaped $ as text', async () => {
    const { renderRich } = await load()
    expect(renderRich('`echo $HOME` costs \\$5 or $6').html).toBe('<code>echo $HOME</code> costs $5 or $6')
    const fenced = renderRich('```\nmov $1, %eax\n```')
    expect(fenced.html).toMatch(/<pre class="rich-code" tabindex="0"><code>mov \$1, %eax<\/code><\/pre>/)
  })

  it('keeps code blocks exactly: spaces, tabs, blank lines and the numbers in a listing', async () => {
    const { renderRich } = await load()
    const src = '10  LOAD  R1, #5\n20  \tADD   R1, R2   ; x <- x + y\n\n30  HALT'
    const html = renderRich('```asm\n' + src + '\n```').html
    expect(html).toContain('class="rich-code language-asm"')
    // Nothing collapsed or reflowed, and the text is escaped rather than read as HTML.
    expect(html).toContain('10  LOAD  R1, #5\n20  \tADD   R1, R2   ; x &lt;- x + y\n\n30  HALT')
    expect(html).not.toMatch(/<(strong|em|br)/)
  })

  it('adds a line-number gutter only when the fence asks for one', async () => {
    const { renderRich } = await load()
    const html = renderRich('```python lines\nx = 1\n  y = 2\n```').html
    expect(html).toContain('class="rich-code is-numbered language-python"')
    expect(html).toContain('<span class="code-line">x = 1</span>\n<span class="code-line">  y = 2</span>')
    expect(renderRich('```lines\na\n```').html).toContain('class="rich-code is-numbered"')
  })

  it('reads proof blocks: numbers, formulas, justifications and nesting', async () => {
    const { parseProof } = await load()
    const rows = parseProof(
      ['1 | $p \\to q$ | premise', '  2 | $p$ | assumption', '  3 | $q$ | →E 1, 2', '4 | $p \\to q$ | →I 2–3'].join('\n')
    )
    expect(rows.map((r) => [r.n, r.depth, r.opens])).toEqual([
      ['1', 0, false],
      ['2', 1, true],
      ['3', 1, false],
      ['4', 0, false]
    ])
    expect(rows[1].starts).toEqual([true])
    expect(rows[2].closes).toEqual([true])
    expect(rows[2].why).toBe('→E 1, 2')
    // > and tabs nest too; --- ends a box so the next line opens a fresh one at the same depth.
    const two = parseProof('> 1 | p | assumption\n> ---\n> 2 | q | assumption\n\t>> 3 | r | assumption')
    expect(two.map((r) => [r.depth, r.opens])).toEqual([
      [1, true],
      [1, true],
      [3, true]
    ])
    expect(two[0].closes).toEqual([true])
    // A | inside maths is part of the formula, not a new cell.
    expect(parseProof('1 | $|x| \\geq 0$ | lemma')[0]).toMatchObject({ formula: '$|x| \\geq 0$', why: 'lemma' })
  })

  it('passes logic and set symbols through untouched, and renders subscript bases', async () => {
    const { renderRich } = await load()
    const symbols = '⊢ ⊨ ⊭ ≡ ∀ ∃ ↔ → ¬ ∧ ∨ ∅ ∈ ∉ ⊆ ∪ ∩ × ε μ 178₁₀'
    expect(renderRich(symbols).html).toBe(symbols)
    const base = renderRich('$178_{10}$ = $B2_{16}$').html
    expect(base.match(/class="katex"/g)).toHaveLength(2)
    expect(base).toContain('<msub>')
  })

  it('renders a proof as boxed rows with visible line numbers', async () => {
    const { renderRich } = await load()
    const html = renderRich('```proof\n1 | $p$ | premise\n  2 | $q$ | assumption\n  3 | $p \\land q$ | ∧I 1, 2\n```').html
    expect(html).toContain('<div class="proof" role="group" aria-label="Proof">')
    expect(html.match(/class="proof-row"/g)).toHaveLength(3)
    expect(html).toContain('<span class="proof-n">2</span>')
    expect(html).toMatch(/class="proof-box is-top"><span class="proof-f proof-assume">/)
    expect(html).toMatch(/class="proof-box is-bottom"><span class="proof-f">/)
    expect(html).toContain('class="katex"')
    expect(html).toContain('∧I 1, 2')
  })

  it('resolves bundled images and refuses unsafe ones', async () => {
    const { renderRich } = await load()
    const assets = { 'images/a.png': 'data:image/png;base64,AAAA' }
    expect(renderRich('![tree](images/a.png)', { assets }).html).toMatch(/<img class="rich-img" src="data:image\/png;base64,AAAA" alt="tree"/)
    expect(renderRich('![tree](images/missing.png)', { assets }).html).toMatch(/image not available: tree/)
    expect(renderRich('![x](https://example.org/a.png)').html).toMatch(/src="https:\/\/example.org\/a.png"/)
    expect(renderRich('![x](javascript:alert(1))').html).not.toMatch(/<img/)
    expect(renderRich('[click](javascript:alert(1))').html).not.toMatch(/href="javascript/)
  })

  it('keeps maths in an image alt as its source text', async () => {
    const { renderRich } = await load()
    const { html } = renderRich('![graph of $y=x^2$](https://example.org/a.png)')
    expect(html).toMatch(/alt="graph of \$y=x\^2\$"/)
  })
})
