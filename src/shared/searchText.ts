/**
 * Text for quick search, shared by the search itself and the palette that marks what matched,
 * so both agree on what a match is.
 */

// ---------------------------------------------------------------------------
// Comparing text

const foldedUnits = new Map<string, string>()

/** One UTF-16 unit without its case or accents, always as one unit. */
function foldUnit(c: string): string {
  const known = foldedUnits.get(c)
  if (known !== undefined) return known
  let out = c
  const base = c.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2010-\u2015\u2212]/g, '-')
  // Only letters, figures and spaces lose their marks: ≠ must not become =.
  if (base.length === 1 && (/[\p{L}\p{N}\s-]/u.test(base) || /[\u2070-\u209f]/.test(c))) out = base
  else if (c === '\u2018' || c === '\u2019') out = "'"
  else if (c === '\u201c' || c === '\u201d') out = '"'
  const low = out === 'ς' ? 'σ' : out.toLowerCase()
  if (low.length === 1) out = low
  foldedUnits.set(c, out)
  return out
}

/** Lower case without accents, and never a different length, so places in it are places in `s`. */
export function fold(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[^\x00-\x7f]/g, foldUnit).toLowerCase()
}

// ---------------------------------------------------------------------------
// Maths and Markdown to readable text

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', varrho: 'ρ',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', lt: '<', gt: '>', approx: '≈', equiv: '≡', sim: '∼', cong: '≅', propto: '∝',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '*', circ: '∘', degree: '°', oplus: '⊕', otimes: '⊗',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', longrightarrow: '→', mapsto: '↦', uparrow: '↑', downarrow: '↓',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⇒', iff: '⇔', rightleftharpoons: '⇌',
  neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨', forall: '∀', exists: '∃', nexists: '∄',
  vdash: '⊢', nvdash: '⊬', vDash: '⊨', models: '⊨', nvDash: '⊭', top: '⊤', bot: '⊥', perp: '⊥', therefore: '∴', because: '∵',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖',
  emptyset: '∅', varnothing: '∅', sum: '∑', prod: '∏', int: '∫', oint: '∮', partial: '∂', nabla: '∇', infty: '∞', sqrt: '√',
  ldots: '…', dots: '…', cdots: '…', vdots: '…', ddots: '…', mid: '|', vert: '|', lvert: '|', rvert: '|', Vert: '‖', lVert: '‖', rVert: '‖',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', prime: '′', hbar: 'ℏ', ell: 'ℓ', angle: '∠'
}
// Not from Object: "constructor" is a word like any other.
Object.setPrototypeOf(SYMBOLS, null)
/** Commands that only change how things look or are spaced. */
const SILENT = new Set(
  'left right middle big Big bigg Bigg bigl bigr Bigl Bigr displaystyle textstyle scriptstyle limits nolimits boxed text textbf textit textrm mathrm mathbf mathit mathsf mathtt mathcal mathbb mathfrak mathscr boldsymbol bm operatorname mbox hbox bar hat vec tilde dot ddot overline underline widehat widetilde overrightarrow mathop mathrel mathbin not ce frac dfrac tfrac'.split(' ')
)
const RAISED: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', i: 'ⁱ' }
const LOWERED: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', m: 'ₘ', n: 'ₙ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', x: 'ₓ' }

function script(mark: string, body: string): string {
  const map = mark === '^' ? RAISED : LOWERED
  const s = body.trim()
  if (s && [...s].every((c) => map[c])) return [...s].map((c) => map[c]).join('')
  if (mark === '^' && /^[∘°]$/.test(s)) return '°'
  return s.length > 1 ? `${mark}(${s})` : `${mark}${s}`
}
const wrap = (s: string): string => (/^[\p{L}\p{N}.√]*$/u.test(s.trim()) ? s.trim() : `(${s.trim()})`)

const OPEN = '\uE002'
const SHUT = '\uE003'

/** LaTeX as one line of readable text: x^2 as x², \frac{1}{2} as 1/2. Not exact, only recognisable. */
function mathsToText(tex: string): string {
  let t = tex
    .replace(/\\{/g, OPEN)
    .replace(/\\}/g, SHUT)
    .replace(/\\begin\{([a-zA-Z]*)\*?\}(?:\{[lcr| ]*\})?/g, (_, e: string) => (/matrix$|^array$/.test(e) ? '(' : ''))
    .replace(/\\end\{([a-zA-Z]*)\*?\}/g, (_, e: string) => (/matrix$|^array$/.test(e) ? ')' : ''))
    .replace(/\\\\(?:\[[^\]]*\])?/g, '; ')
    .replace(/\\(?:quad|qquad|[,;: ])/g, ' ')
    .replace(/\\[!%#$&_]/g, (m) => (m === '\\!' ? '' : m[1]))
    .replace(/&/g, ' ')
    .replace(/~/g, ' ')
  // Symbols first, so what is inside braces is already short when a fraction or power is made of it.
  t = t.replace(/\\([a-zA-Z]+)/g, (m, name: string) => (name === 'sqrt' || SILENT.has(name) ? m : (SYMBOLS[name] ?? `${name} `)))
  // Braces from the inside out. Each pass deals with one level; deeper than this is not text to read.
  for (let i = 0; i < 12 && t.includes('{'); i++) {
    const before = t
    t = t
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => `${wrap(a)}/${wrap(b)}`)
      .replace(/([\^_])\{([^{}]*)\}/g, (_, m: string, b: string) => script(m, b))
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, b: string) => `√${wrap(b)}`)
      .replace(/\\([a-zA-Z]+)\s*\{([^{}]*)\}/g, (m, name: string, b: string) => (/frac$/.test(name) ? m : b))
      .replace(/(^|[^\\a-zA-Z}^_])\{([^{}]*)\}/g, '$1$2')
    if (t === before) break
  }
  return t
    .replace(/([\^_])([^\s{}\\])/g, (_, m: string, b: string) => script(m, b))
    .replace(/\\([a-zA-Z]+)/g, (_, name: string) => SYMBOLS[name] ?? '')
    .replace(/[{}\\]/g, '')
    .replace(new RegExp(OPEN, 'g'), '{')
    .replace(new RegExp(SHUT, 'g'), '}')
    .replace(/\s+/g, ' ')
    .replace(/([([|]) | (?=[)\],;|])/g, '$1')
    .replace(/(\p{L}) \(/gu, '$1(')
    .trim()
}

/** Longest text read for one line: far past any real question, and a limit on hostile ones. */
const MAX_CHARS = 20_000

/** Quiz text (Markdown with $maths$) as one line of plain text. Never HTML. */
export function plainLine(input: string): string {
  const src = input.slice(0, MAX_CHARS).normalize('NFC').replace(/[\uE000-\uE003]/g, '')
  if (!/[$`*_\\[\]#>|~&\n\t-]| {2}|^\s|\s$|^\d+[.)]/.test(src)) return src
  // Maths and code are set aside, so Markdown marks inside them stay as written.
  const kept: string[] = []
  const keep = (s: string): string => `\uE000${kept.push(s) - 1}\uE001`
  let t = src
    .replace(/(^|\n) {0,3}(```|~~~)([^\n]*)\n([\s\S]*?)(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$)/g, (_, a: string, _f, info: string, body: string) =>
      // A drawing has no words to read.
      /^\s*(graph|chart|proof|svg)\b/i.test(info) ? `${a} ` : `${a}${keep(body)}`
    )
    .replace(/\\\$/g, () => keep('$'))
    .replace(/(`{1,3})(?!`)([^`]+)\1(?!`)/g, (_, _t, body: string) => keep(body))
    .replace(/\$\$([^$]+)\$\$|\$([^$]+)\$/g, (m, a: string | undefined, b: string | undefined) => {
      const tex = a ?? b ?? ''
      return tex.trim() ? keep(mathsToText(tex)) : m
    })
  t = t
    .replace(/!\[([^[\]]*)\]\([^()\n]*\)/g, '$1 ')
    .replace(/\[([^[\]]*)\]\([^()\n]*\)/g, '$1')
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/gm, ' ')
    .replace(/^[ \t]*(?:>[ \t]?|#{1,6}[ \t]+|[-*+][ \t]+|\d{1,3}[.)][ \t]+(?=\S))/gm, '')
    .replace(/(?<!\\)\|/g, ' ')
    .replace(/\*\*(?=\S)([^*\n]*[^*\s])\*\*/g, '$1')
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]*[^*\s])\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])__?(?=[^\s_])([^_\n]*[^_\s])__?(?![\w_])/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
  return t
    .replace(/\uE000(\d+)\uE001/g, (_, i: string) => kept[Number(i)] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------------
// What was typed

/** The most words taken from what was typed. */
const MAX_WORDS = 10

/** Each word typed, with the other ways text may write it: x^2 as x2 (how x² is compared), alpha as α. */
export function queryWords(query: string): string[][] {
  const words = fold(query.normalize('NFC')).split(/\s+/).filter(Boolean)
  return [...new Set(words)].slice(0, MAX_WORDS).map((w) => {
    const bare = w.replace(/^\$+|\$+$/g, '')
    const flat = bare.replace(/\^/g, '').replace(/(?<=[a-z)}])_(?=[{\d])/g, '').replace(/^([a-z])_([a-z])$/, '$1$2').replace(/[{}]/g, '')
    const symbol = SYMBOLS[bare.replace(/^\\/, '')]
    return [...new Set([w, bare, flat, ...(symbol && (/\p{L}/u.test(symbol) || bare.startsWith('\\')) ? [fold(symbol)] : [])])].filter(Boolean)
  })
}

export interface Place {
  at: number
  end: number
  /** Whether it starts a word there. */
  start: boolean
}

const LETTER = /[\p{L}\p{N}]/u
/** Chinese, Japanese and Korean are written without spaces, so any character may start a word. */
export const isUnspaced = (c: string): boolean => c >= '\u3000' && c < '\ud800'

function startsWord(folded: string, at: number): boolean {
  if (at === 0) return true
  const before = folded.charCodeAt(at - 1)
  if (before < 128) return !((before >= 97 && before <= 122) || (before >= 48 && before <= 57))
  return isUnspaced(folded[at]) || !LETTER.test(folded[at - 1])
}

/** Where a word is in folded text: where it first starts a word, or failing that anywhere. */
export function findWord(folded: string, forms: string[], startsOnly = false): Place | null {
  let loose: Place | null = null
  for (const w of forms) {
    for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + 1)) {
      if (startsWord(folded, at) || !LETTER.test(w[0])) return { at, end: at + w.length, start: true }
      if (!startsOnly) loose ??= { at, end: at + w.length, start: false }
    }
  }
  return loose
}

/** `text` in pieces, saying which were typed. Joined together they are `text` again. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const folded = fold(text)
  const on = new Uint8Array(text.length)
  for (const forms of queryWords(query)) {
    for (const w of forms) {
      const starts = w.length > 1 && folded.includes(w) ? false : LETTER.test(w[0])
      for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + 1)) {
        // One letter is in nearly every word: mark it only where it starts one.
        if (!starts || startsWord(folded, at)) on.fill(1, at, at + w.length)
      }
    }
  }
  const out: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; ) {
    let j = i + 1
    while (j < text.length && on[j] === on[i]) j++
    out.push({ text: text.slice(i, j), hit: on[i] === 1 })
    i = j
  }
  return out
}

/** Part of a long line with the first match near its start, where a narrow list still shows it. */
export function excerpt(text: string, query: string, max = 120): string {
  if (text.length <= max && text.length <= 60) return text
  const folded = fold(text)
  const at = Math.min(...queryWords(query).map((forms) => findWord(folded, forms)?.at ?? Infinity))
  let from = 0
  if (Number.isFinite(at) && at > 45) {
    const space = text.indexOf(' ', at - 28)
    from = space >= 0 && space < at ? space + 1 : at - 20
    if (/[\udc00-\udfff]/.test(text[from])) from--
  }
  let to = Math.min(text.length, from + max)
  if (to < text.length) {
    const space = text.lastIndexOf(' ', to)
    if (space > from + max / 2) to = space
    else if (/[\udc00-\udfff]/.test(text[to])) to--
  }
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}
