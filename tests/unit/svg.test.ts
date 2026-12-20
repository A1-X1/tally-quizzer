import { describe, expect, it } from 'vitest'
import { normaliseSvg, svgAssets, svgProblem } from '../../src/main/csv/svg'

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
