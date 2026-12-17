import katex from 'katex'
import MarkdownIt from 'markdown-it'
import { classifyImage, resolveImage } from '../../../shared/assets'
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
