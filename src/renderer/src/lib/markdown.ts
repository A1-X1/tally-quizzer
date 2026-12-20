import katex from 'katex'
import MarkdownIt from 'markdown-it'
import { classifyImage, resolveImage } from '../../../shared/assets'
import { drawGraph, parseGraph, type GraphKind } from '../../../shared/graph'
import type { QuizAssets } from '../../../shared/types'

/**
 * Quiz text is GitHub-flavoured Markdown (tables, line breaks, emphasis, lists, code, images)
 * with LaTeX maths in $…$ and $$…$$. Raw HTML in the text is shown as text, never as HTML.
 *
 * Maths is taken out before Markdown runs, so Markdown never sees (or mangles) a backslash,
 * underscore or | inside a formula, and put back as KaTeX output afterwards. Code spans and
 * fenced code are left alone, so a $ in code stays a $.
 */

export interface RichOptions {
  assets?: QuizAssets
  /** Inline maths at full size (\displaystyle), for questions and options. */
  large?: boolean
}

export interface RichHtml {
  html: string
  /** True when the text has block structure (paragraphs, tables, lists, code blocks). */
  block: boolean
}

const katexCache = new Map<string, string>()

export function renderMath(tex: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}${tex}`
  const hit = katexCache.get(key)
  if (hit !== undefined) return hit
  // KaTeX escapes all text it emits. trust:false disables \href, \url, \htmlClass and friends.
  const html = katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    maxSize: 20,
    maxExpand: 200,
    output: 'htmlAndMathml'
  })
  if (katexCache.size > 2000) katexCache.clear()
  katexCache.set(key, html)
  return html
}

const PH_OPEN = '\uE000'
const PH_CLOSE = '\uE001'
const PH = /\uE000(\d+)\uE001/g

interface Maths {
  tex: string
  display: boolean
}

/** Replace maths with placeholders, leaving code and everything else as written. */
export function protectMaths(input: string): { text: string; maths: Maths[] } {
  const maths: Maths[] = []
  let out = ''
  let i = 0
  const n = input.length
  let lineStart = true
  while (i < n) {
    const ch = input[i]
    // A fenced code block: ``` or ~~~ at the start of a line, up to the matching fence.
    if (lineStart) {
      const fence = /^( {0,3})(`{3,}|~{3,})[^\n]*/.exec(input.slice(i))
      if (fence) {
        const marker = fence[2]
        const re = new RegExp(`\\n {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*(?=\\n|$)`, 'g')
        re.lastIndex = i + fence[0].length
        const close = re.exec(input)
        const end = close ? close.index + close[0].length : n
        out += input.slice(i, end)
        i = end
        lineStart = false
        continue
      }
    }
    if (ch === '\n') {
      out += ch
      i++
      lineStart = true
      continue
    }
    lineStart = false
    if (ch === '\\' && input[i + 1] === '$') {
      // Markdown turns \$ into a literal dollar sign.
      out += '\\$'
      i += 2
      continue
    }
    if (ch === '`') {
      // A code span: a run of backticks up to the same run.
      let run = 1
      while (input[i + run] === '`') run++
      const ticks = '`'.repeat(run)
      const end = input.indexOf(ticks, i + run)
      if (end > i) {
        out += input.slice(i, end + run)
        i = end + run
        continue
      }
      out += ticks
      i += run
      continue
    }
    if (ch === '$') {
      const display = input[i + 1] === '$'
      const open = display ? 2 : 1
      const close = display ? '$$' : '$'
      let j = i + open
      let end = -1
      while (j < n) {
        if (input[j] === '\\') {
          j += 2
          continue
        }
        if (input.startsWith(close, j)) {
          end = j
          break
        }
        j++
      }
      const body = end >= 0 ? input.slice(i + open, end) : ''
      if (end >= 0 && body.trim() !== '') {
        maths.push({ tex: body, display })
        out += `${PH_OPEN}${maths.length - 1}${PH_CLOSE}`
        i = end + close.length
        continue
      }
      // An unmatched $ is a literal dollar sign.
      out += '\\$'
      i++
      continue
    }
    out += ch
    i++
  }
  return { text: out, maths }
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Inline text with $…$ maths: escaped, with the maths typeset. For proof rows. */
function inlineWithMaths(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const start = text.indexOf('$', i)
    if (start < 0 || text[start - 1] === '\\') {
      if (start < 0) {
        out += escapeHtml(text.slice(i))
        break
      }
      out += escapeHtml(text.slice(i, start - 1)) + '$'
      i = start + 1
      continue
    }
    const end = text.indexOf('$', start + 1)
    if (end < 0) {
      out += escapeHtml(text.slice(i))
      break
    }
    out += escapeHtml(text.slice(i, start))
    const tex = text.slice(start + 1, end)
    out += tex.trim() ? `<span class="math">${renderMath(tex, false)}</span>` : '$$'
    i = end + 1
  }
  return out
}

/** Split a proof row on | that are not inside $…$ maths or escaped as \|. */
function proofCells(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let maths = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '$') {
      maths = !maths
      cur += ch
    } else if (ch === '|' && !maths) {
      cells.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  cells.push(cur.trim())
  return cells
}

interface ProofRow {
  depth: number
  n: string
  formula: string
  why: string
  /** Opens a box at its depth (the assumption of a subproof). */
  opens: boolean
  /** The last row of the box at each depth it is in, outermost first. */
  closes: boolean[]
  starts: boolean[]
}

/**
 * A natural-deduction proof, written in a \`\`\`proof block one line per step:
 *   number | formula | justification
 * Each level of nesting (a subproof) is two spaces, a tab or a > in front of the line, and is
 * drawn as a box; --- on its own line ends a box so the next line at that depth opens a new one.
 */
export function parseProof(body: string): ProofRow[] {
  const rows: ProofRow[] = []
  let breakAt = -1
  for (const raw of body.split('\n')) {
    if (raw.trim() === '') continue
    const lead = /^[ \t>]*/.exec(raw)![0]
    let depth = 0
    let spaces = 0
    for (const ch of lead) {
      if (ch === '>' || ch === '\t') depth++
      else if (++spaces === 2) {
        depth++
        spaces = 0
      }
    }
    const rest = raw.slice(lead.length)
    if (/^-{3,}\s*$/.test(rest)) {
      breakAt = depth
      continue
    }
    const cells = proofCells(rest)
    const [n, formula, ...why] = cells.length >= 2 ? cells : ['', cells[0]]
    const prev = rows[rows.length - 1]
    const opens = depth > 0 && (!prev || prev.depth < depth || breakAt === depth)
    breakAt = -1
    rows.push({ depth, n, formula: formula ?? '', why: why.join(' | '), opens, closes: [], starts: [] })
  }
  // Which boxes each row starts and ends, level by level.
  rows.forEach((r, i) => {
    for (let level = 1; level <= r.depth; level++) {
      const prev = rows[i - 1]
      const next = rows[i + 1]
      const startsHere = !prev || prev.depth < level || (r.opens && r.depth === level)
      const nextOpensSame = next && next.opens && next.depth === level
      const endsHere = !next || next.depth < level || !!nextOpensSame
      r.starts.push(startsHere)
      r.closes.push(endsHere)
    }
  })
  return rows
}

function renderProof(body: string): string {
  const rows = parseProof(body)
  const html = rows
    .map((r) => {
      let inner = `<span class="proof-f${r.opens ? ' proof-assume' : ''}">${inlineWithMaths(r.formula)}</span>`
      for (let level = r.depth; level >= 1; level--) {
        const cls = ['proof-box', r.starts[level - 1] ? 'is-top' : '', r.closes[level - 1] ? 'is-bottom' : ''].filter(Boolean).join(' ')
        inner = `<span class="${cls}">${inner}</span>`
      }
      return `<div class="proof-row"><span class="proof-n">${escapeHtml(r.n)}</span><span class="proof-body">${inner}</span><span class="proof-j">${inlineWithMaths(r.why)}</span></div>`
    })
    .join('')
  return `<div class="proof" role="group" aria-label="Proof">${html}</div>\n`
}

/**
 * A ```graph or ```chart block, drawn by Tally: SVG shapes with the text laid over them as
 * HTML, positioned in percentages so it stays put as the picture scales. Text can hold $maths$.
 * A block Tally can't read shows what is wrong and the source, rather than a wrong picture.
 */
function renderGraph(kind: GraphKind, body: string): string {
  const { spec, issues } = parseGraph(kind, body)
  if (!spec || issues.length) {
    const list = issues.map((i) => `<li>${i.line ? `Line ${i.line}: ` : ''}${escapeHtml(i.message)} ${escapeHtml(i.fix)}</li>`).join('')
    return `<div class="graph-error" role="note"><p>This ${kind} can't be drawn:</p><ul>${list}</ul><pre class="rich-code"><code>${escapeHtml(body)}</code></pre></div>\n`
  }
  let g
  try {
    g = drawGraph(spec)
  } catch (e) {
    return `<div class="graph-error" role="note"><p>This ${kind} can't be drawn: ${escapeHtml((e as Error).message)}</p></div>\n`
  }
  const labels = g.labels
    .map((l) => {
      const tx = l.anchor === 'start' ? '0' : l.anchor === 'end' ? '-100%' : '-50%'
      const ty = l.baseline === 'top' ? '0' : l.baseline === 'bottom' ? '-100%' : '-50%'
      const style = `left:${((l.x / g.width) * 100).toFixed(3)}%;top:${((l.y / g.height) * 100).toFixed(3)}%;transform:translate(${tx},${ty})${l.cls.includes('g-vertical') ? ' rotate(-90deg)' : ''}`
      return `<span class="g-label ${l.cls}" style="${style}">${inlineWithMaths(l.text)}</span>`
    })
    .join('')
  return `<figure class="graph graph-${g.size}" role="img" aria-label="${escapeHtml(g.alt)}"><div class="graph-canvas" style="aspect-ratio:${g.width}/${g.height.toFixed(2)}">${g.svg}<div class="graph-labels" aria-hidden="true">${labels}</div></div></figure>\n`
}

/** Code exactly as written: every space, tab and line kept, long lines scrolling sideways. */
function renderCode(content: string, info: string): string {
  const lang = info.split(/\s+/)[0] ?? ''
  const numbered = /(^|\s)(lines|numbered|linenos)(\s|$)/.test(info)
  const text = content.replace(/\n$/, '')
  const body = numbered
    ? text
        .split('\n')
        .map((l) => `<span class="code-line">${escapeHtml(l)}</span>`)
        .join('\n')
    : escapeHtml(text)
  const cls = ['rich-code', numbered ? 'is-numbered' : '', lang && !/^(lines|numbered|linenos)$/.test(lang) ? `language-${lang.replace(/[^\w-]/g, '')}` : '']
    .filter(Boolean)
    .join(' ')
  return `<pre class="${cls}" tabindex="0"><code>${body}</code></pre>\n`
}

function makeMarkdown(): MarkdownIt {
  const md = new MarkdownIt('default', { html: false, linkify: false, breaks: true, typographer: false })
  // Links and images may point at the web, at a bundled image or at a data: image; nothing else.
  md.validateLink = (url: string): boolean => {
    const c = classifyImage(url)
    if (c.kind === 'invalid') return /^https?:\/\//i.test(url.trim())
    return true
  }
  const env = (e: unknown): { assets?: QuizAssets } => (e && typeof e === 'object' ? (e as { assets?: QuizAssets }) : {})
  md.renderer.rules.image = (tokens, idx, _opts, e) => {
    const t = tokens[idx]
    const raw = t.attrGet('src') ?? ''
    const alt = md.renderer.renderInlineAsText(t.children ?? [], md.options, e)
    const src = resolveImage(raw, env(e).assets)
    if (!src) return `<span class="rich-img-missing">[image not available${alt ? `: ${escapeHtml(alt)}` : ''}]</span>`
    const title = t.attrGet('title')
    return `<img class="rich-img" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy" decoding="async">`
  }
  md.renderer.rules.fence = (tokens, idx) => {
    const t = tokens[idx]
    const info = t.info.trim()
    if (/^proof\b/i.test(info)) return renderProof(t.content)
    const g = /^(graph|plot|chart)\b/i.exec(info)
    if (g) return renderGraph(g[1].toLowerCase() === 'chart' ? 'chart' : 'graph', t.content.replace(/\n$/, ''))
    return renderCode(t.content, info)
  }
  md.renderer.rules.code_block = (tokens, idx) => renderCode(tokens[idx].content, '')
  // Wide tables scroll sideways instead of squeezing the page.
  md.renderer.rules.table_open = () => '<div class="rich-table"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'
  // Links cannot leave the app; show where they go.
  const linkOpen = md.renderer.rules.link_open ?? ((tokens, idx, opts, _e, self) => self.renderToken(tokens, idx, opts))
  md.renderer.rules.link_open = (tokens, idx, opts, e, self) => {
    const t = tokens[idx]
    t.attrSet('title', t.attrGet('href') ?? '')
    t.attrSet('rel', 'noreferrer')
    return linkOpen(tokens, idx, opts, e, self)
  }
  return md
}

const md = makeMarkdown()
const cache = new Map<string, RichHtml>()

/** Render quiz text to HTML that is safe to insert. */
export function renderRich(text: string, opts: RichOptions = {}): RichHtml {
  const assetKey = opts.assets ? Object.keys(opts.assets).length : -1
  const key = `${opts.large ? 'L' : 'S'}${assetKey}\u0000${text}`
  const hit = cache.get(key)
  if (hit && !opts.assets) return hit

  const { text: protectedText, maths } = protectMaths(text)
  const env = { assets: opts.assets }
  const tokens = md.parse(protectedText, env)
  const inline = tokens.length === 3 && tokens[0].type === 'paragraph_open' && tokens[1].type === 'inline'
  let html = inline ? md.renderer.render(tokens[1].children ?? [], md.options, env) : md.renderer.render(tokens, md.options, env)
  const tex = (n: string): Maths | undefined => maths[Number(n)]
  // Inside a tag (an alt or title), maths stays as its source text.
  html = html.replace(/<[^>]*>/g, (tag) => tag.replace(PH, (_, n: string) => escapeHtml(tex(n) ? `$${tex(n)!.tex}$` : '')))
  html = html.replace(PH, (_, n: string) => {
    const m = tex(n)
    if (!m) return ''
    const body = renderMath(opts.large && !m.display ? `\\displaystyle ${m.tex}` : m.tex, m.display)
    return `<span class="${m.display ? 'math math-display' : 'math'}">${body}</span>`
  })
  const out = { html, block: !inline && tokens.length > 0 }
  if (!opts.assets) {
    if (cache.size > 2000) cache.clear()
    cache.set(key, out)
  }
  return out
}
