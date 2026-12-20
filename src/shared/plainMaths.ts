// Maths written as plain text (x^2, sqrt(x), x_1, \frac{1}{2} outside $…$, ≤) shows up raw in a
// quiz instead of being typeset. This finds it, and fixes the plain cases by wrapping them in
// $…$ as LaTeX. Code, existing maths, graph blocks, images and links are left alone.

const PROTECTED = /(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]*`|\$\$[\s\S]*?\$\$|\\\$|\$(?:\\.|[^$\\\n])+\$|!?\[[^\]]*\]\([^)]*\)|https?:\/\/\S+/g

/** Split text into prose (to check) and the parts that must not change. */
function segments(text: string): { prose: boolean; s: string }[] {
  const out: { prose: boolean; s: string }[] = []
  let last = 0
  for (const m of text.matchAll(PROTECTED)) {
    if (m.index! > last) out.push({ prose: true, s: text.slice(last, m.index) })
    out.push({ prose: false, s: m[0] })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ prose: true, s: text.slice(last) })
  return out
}

const LATEX_CMD = /\\(frac|dfrac|sqrt|pi|alpha|beta|gamma|delta|Delta|epsilon|theta|lambda|mu|sigma|Sigma|omega|Omega|phi|rho|tau|int|iint|oint|sum|prod|lim|infty|leq?|geq?|neq|approx|to|rightarrow|Rightarrow|iff|times|cdot|div|pm|in|notin|subseteq?|cup|cap|forall|exists|neg|land|lor|mathbf|mathrm|vec|hat|bar|log|ln|sin|cos|tan|partial|nabla)\b/
const POWER = /(?:^|[^\w\\])[a-zA-Z0-9)\]]\^(?:\{|\(|-?\w)/
const SUBSCRIPT = /(?:^|[^\w\\])[a-zA-Z]_(?:\{|\d|[a-z](?![a-z]))/
const SQRT = /\bsqrt\s*\(/i
const INEQ = /[a-zA-Z0-9)]\s*(?:<=|>=|!=)\s*[-a-zA-Z0-9(]/
const UNICODE = /[²³√≤≥≠∫∑∏∞π±∂∇]/

export interface PlainMaths {
  /** The first bit of plain-text maths found, for the message. */
  sample: string
}

/** The first piece of maths written as plain text, or null if all of it is LaTeX. */
export function findPlainMaths(text: string): PlainMaths | null {
  for (const seg of segments(text)) {
    if (!seg.prose) continue
    for (const re of [LATEX_CMD, POWER, SUBSCRIPT, SQRT, INEQ, UNICODE]) {
      const m = re.exec(seg.s)
      if (m) {
        const start = Math.max(0, seg.s.lastIndexOf(' ', m.index) + 1)
        let end = seg.s.indexOf(' ', m.index + m[0].length)
        if (end < 0) end = seg.s.length
        return { sample: seg.s.slice(start, end).replace(/[.,;:?!]+$/, '').slice(0, 40) }
      }
    }
  }
  return null
}

const SYMBOLS: [RegExp, string][] = [
  [/≤|<=/g, '\\le '],
  [/≥|>=/g, '\\ge '],
  [/≠|!=/g, '\\neq '],
  [/±/g, '\\pm '],
  [/×/g, '\\times '],
  [/÷/g, '\\div '],
  [/∞/g, '\\infty '],
  [/π/g, '\\pi '],
  [/∫/g, '\\int '],
  [/∑/g, '\\sum '],
  [/∂/g, '\\partial '],
  [/²/g, '^2'],
  [/³/g, '^3']
]

/** Find the end of a bracket that opens at s[i]. */
function closeOf(s: string, i: number): number {
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '(') depth++
    else if (s[j] === ')' && --depth === 0) return j
  }
  return -1
}

/** Plain maths in one run, as LaTeX: sqrt(x+1) → \sqrt{x+1}, x^10 → x^{10}, ≤ → \le. */
export function toLatex(run: string): string {
  let s = run
  for (const [re, tex] of SYMBOLS) s = s.replace(re, tex)
  // sqrt(…) and √(…) / √x.
  for (let guard = 0; guard < 20; guard++) {
    const m = /(?:\bsqrt\s*|√)(?=\()/i.exec(s)
    if (!m) break
    const open = m.index + m[0].length
    const close = closeOf(s, open)
    if (close < 0) break
    s = `${s.slice(0, m.index)}\\sqrt{${s.slice(open + 1, close)}}${s.slice(close + 1)}`
  }
  s = s.replace(/√\s*([a-zA-Z0-9.]+)/g, '\\sqrt{$1}')
  // Powers and subscripts with more than one character get braces.
  s = s.replace(/([\^_])\(([^()]*)\)/g, '$1{$2}')
  s = s.replace(/([\^_])(-?\d{2,}|-\w|\d+\.\d+)/g, '$1{$2}')
  return s.replace(/\s+$/, '').replace(/\s{2,}/g, ' ')
}

const FUNC_WORDS = new Set(['sin', 'cos', 'tan', 'ln', 'log', 'exp', 'sqrt', 'lim', 'max', 'min'])

/** Whether a word can sit inside a run of maths: x, 2, +, (x+1), sin, x^2. */
function mathsToken(w: string): boolean {
  const core = w.replace(/^[(\[]+|[)\].,;:?!]+$/g, '')
  if (core === '') return /^[()[\]]+$/.test(w)
  if (/^[-+*/=<>≤≥≠±×÷^_|]+$/.test(core)) return true
  if (/^-?\d+(\.\d+)?%?$/.test(core)) return true
  if (/^[a-zA-Z]$/.test(core)) return true
  if (FUNC_WORDS.has(core.toLowerCase())) return true
  if (findPlainMaths(core)) return true
  // A short formula with no word of two letters or more: 2x+1, f(x), (a+b)/2.
  return /^[\w()+\-*/^=.<>|]+$/.test(core) && !/[a-zA-Z]{2,}/.test(core.replace(/sin|cos|tan|ln|log|exp|sqrt/gi, ''))
}

function fixProse(s: string): string {
  const words = s.split(/(\s+)/)
  const out: string[] = []
  let i = 0
  let floor = 0
  while (i < words.length) {
    const w = words[i]
    if (/^\s*$/.test(w) || !(findPlainMaths(w) || /^(<=|>=|!=)$/.test(w))) {
      out.push(w)
      i++
      continue
    }
    // Grow the run back over maths words already passed, and forward over the next ones.
    let start = i
    while (start - 2 >= floor && mathsToken(words[start - 2]) && !/^\s*$/.test(words[start - 2]) && !/[.,;:?!]$/.test(words[start - 2])) start -= 2
    let end = i
    while (end + 2 < words.length && mathsToken(words[end + 2]) && !/[.,;:?!]$/.test(words[end])) end += 2
    // Words already pushed from the run come back off the output.
    out.splice(out.length - (i - start), i - start)
    let run = words.slice(start, end + 1).join('')
    const lead = /^[(\[]*/.exec(run)![0]
    const trail = /[.,;:?!]*$/.exec(run)![0]
    run = run.slice(lead.length, run.length - trail.length)
    // Keep a bracket that wraps the whole run outside it only if it is unbalanced inside.
    const keepLead = lead && (run.match(/\)/g)?.length ?? 0) <= (run.match(/\(/g)?.length ?? 0) ? lead : ''
    if (lead && !keepLead) run = lead + run
    out.push(`${keepLead}$${toLatex(run)}$${trail}`)
    i = end + 1
    floor = i
  }
  return out.join('')
}

/** Wrap plain-text maths in $…$ as LaTeX, leaving code, maths, images and links as they are. */
export function fixPlainMaths(text: string): string {
  if (!findPlainMaths(text)) return text
  return segments(text)
    .map((seg) => (seg.prose ? fixProse(seg.s) : seg.s))
    .join('')
}
