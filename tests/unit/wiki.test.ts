import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildWiki, pageFile, PAGES, slug } from '../../scripts/build-wiki.mjs'

const root = join(__dirname, '..', '..')
const readme = readFileSync(join(root, 'README.md'), 'utf8')
const wikiDir = join(root, 'docs', 'wiki')
const handwritten = Object.fromEntries(readdirSync(wikiDir).map((f) => [f, readFileSync(join(wikiDir, f), 'utf8')]))

describe('wiki', () => {
  const { files, problems } = buildWiki(readme, handwritten)

  it('puts every README section on a page, and every link between sections finds its heading', () => {
    expect(problems).toEqual([])
  })

  it('makes a home page, a sidebar, every page and the hand-written ones', () => {
    expect(Object.keys(files).sort()).toEqual(
      ['Home.md', '_Sidebar.md', ...PAGES.map((p) => `${pageFile(p.name)}.md`), ...Object.keys(handwritten)].sort(),
    )
    for (const p of PAGES) expect(files['_Sidebar.md']).toContain(`(${pageFile(p.name)})`)
  })

  it('links only to pages and headings that exist', () => {
    const headings = new Map<string, Set<string>>()
    for (const [f, text] of Object.entries(files)) {
      const set = new Set<string>()
      let inCode = false
      for (const line of text.split('\n')) {
        if (/^ {0,3}(```|~~~)/.test(line)) inCode = !inCode
        const h = !inCode && /^#{1,6} (.+)$/.exec(line)
        if (h) set.add(slug(h[1]))
      }
      headings.set(f.replace(/\.md$/, ''), set)
    }
    for (const [f, text] of Object.entries(files)) {
      const prose = text.replace(/^ {0,3}(`{3,})[^]*?^ {0,3}\1\s*$/gm, '').replace(/`[^`]*`/g, '')
      for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^https?:/.test(target)) continue
        const [page, anchor] = target.split('#')
        const onPage = page === '' ? f.replace(/\.md$/, '') : page
        expect(headings.has(onPage), `${f} links to missing page ${target}`).toBe(true)
        if (anchor) expect(headings.get(onPage)!.has(anchor), `${f} links to missing heading ${target}`).toBe(true)
      }
    }
  })

  it('points links to repository files at GitHub and leaves code alone', () => {
    const csv = files['Quiz-CSV-format.md']
    expect(csv).toContain('](https://github.com/aditya-66s/tally-quizzer/blob/main/samples/template.csv)')
    expect(csv).toContain('`![alt](images/diagram.png)`')
    expect(csv).toContain('1 | $p \\to q$ | premise')
  })

  it('reports a README section no page takes', () => {
    const { problems } = buildWiki(`${readme}\n## Something new\n\nText.\n`, handwritten)
    expect(problems).toEqual([expect.stringContaining('"Something new" is on no wiki page')])
  })
})
