import { describe, expect, it } from 'vitest'
import { normaliseSvg, svgAssets, svgProblem, svgSyntaxProblem } from '../../src/main/csv/svg'

const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"/><marker id="m"/></defs><rect fill="url(#g)" width="10" height="10"/><use href="#m"/></svg>'

describe('SVG drawings from Claude', () => {
  it('accepts self-contained drawings, with an XML declaration or comment first', () => {
    expect(svgProblem(ok)).toBeNull()
    expect(svgProblem(`<?xml version="1.0"?>\n<!-- a graph -->\n${ok}`)).toBeNull()
  })

  it('refuses anything that runs, links out or is not one svg element', () => {
    expect(svgProblem('')).toMatch(/empty/)
    expect(svgProblem('<div>hi</div>')).toMatch(/not one <svg>/)
    expect(svgProblem('<svg onload="x()"></svg>')).toMatch(/event attribute/)
    expect(svgProblem('<svg><foreignObject><div/></foreignObject></svg>')).toMatch(/foreignObject/)
    expect(svgProblem('<!DOCTYPE svg [<!ENTITY a "b">]><svg></svg>')).toMatch(/DOCTYPE/)
    expect(svgProblem('<svg><a xlink:href="javascript:alert(1)">x</a></svg>')).toMatch(/javascript|links to/)
    expect(svgProblem('<svg><rect style="fill:url(https://x.test/a.png)"/></svg>')).toMatch(/url\(/)
    expect(svgProblem('<svg><style>@import "x.css";</style></svg>')).toMatch(/stylesheet/)
    expect(svgProblem(`<svg>${'a'.repeat(210 * 1024)}</svg>`)).toMatch(/larger than 200 KB/)
  })

  it('adds the SVG namespace when it is missing, and checks paths', () => {
    expect(normaliseSvg('<svg viewBox="0 0 1 1"></svg>')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>')
    expect(normaliseSvg(ok)).toBe(ok)
    const r = svgAssets([
      { path: 'images/a.svg', svg: ok },
      { path: 'images/a.svg', svg: ok },
      { path: 'images/b.png', svg: ok }
    ])
    expect(Object.keys(r.assets)).toEqual(['images/a.svg'])
    expect(r.assets['images/a.svg']).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(r.problems).toHaveLength(2)
  })
})

describe('SVG that an <img> could not read', () => {
  const svg = (body: string) => `<svg viewBox="0 0 1 1">${body}</svg>`

  it('accepts well-formed drawings', () => {
    expect(svgSyntaxProblem(ok)).toBeNull()
    expect(svgSyntaxProblem(`<?xml version="1.0"?>\n<!-- a < b & c -->\n${svg('<text x=\'1\'>&#949; &#x3b5; ε &lt; &amp; &gt;</text>')}`)).toBeNull()
    expect(svgSyntaxProblem(svg('<style><![CDATA[ a > b { fill: red } ]]></style><g\n  fill="a>b"\n/>'))).toBeNull()
    expect(svgSyntaxProblem('<svg xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>')).toBeNull()
  })

  it('refuses HTML entities, bare & and <, and tags or quotes that do not match', () => {
    expect(svgSyntaxProblem(svg('<text>&epsilon;</text>'))).toMatch(/&epsilon;.*&#949;/)
    expect(svgSyntaxProblem(svg('<text>A & B</text>'))).toMatch(/&amp;/)
    expect(svgSyntaxProblem(svg('<text>a < b</text>'))).toMatch(/&lt;/)
    expect(svgSyntaxProblem(svg('<text aria-label="a<b">x</text>'))).toMatch(/&lt;/)
    expect(svgSyntaxProblem(svg('<g><rect/>'))).toMatch(/<g>.*closed/)
    expect(svgSyntaxProblem(svg('<text>x</g>'))).toMatch(/closed/)
    expect(svgSyntaxProblem(svg('<rect width=1/>'))).toMatch(/quote/)
    expect(svgSyntaxProblem(svg('<rect width="1/>'))).toMatch(/quote/)
    expect(svgSyntaxProblem(svg('<rect width="1" width="2"/>'))).toMatch(/twice/)
    expect(svgSyntaxProblem(svg('<use xlink:href="#a"/>'))).toMatch(/xmlns:xlink/)
    expect(svgSyntaxProblem('<svg></svg><svg></svg>')).toMatch(/one <svg>/)
  })

  it('is checked when a quiz’s drawings are saved, but not on drawings already stored', () => {
    const bad = svg('<text>&epsilon;</text>')
    expect(svgAssets([{ path: 'a.svg', svg: bad }]).problems[0]).toMatch(/a\.svg.*&epsilon;/)
    expect(svgProblem(bad)).toBeNull()
  })
})
