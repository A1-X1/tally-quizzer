import { parseAnswerSpec, parseRules } from './answers'
import { markdownImageSources } from './assets'
import type { ParsedQuestion } from './types'

// A hint nudges a student who is stuck; it must never give the answer away. This is the rule every
// quiz writer is given, and the check on what they write.

export const HINT_MAX = 300

/** What a good hint is, for every prompt that writes quizzes. */
export const HINT_RULE = `a nudge for a student who is stuck, in a sentence or two (at most ${HINT_MAX} characters). Point to the idea, the method or the first step. Never state the answer, never name or quote a right option, never refer to an option by its letter, and never rule an option out. Maths in LaTeX; no pictures.`

/** For Claude: every question needs one, and whether it is shown is not Claude's business. */
export const HINT_FOR_CLAUDE = "Give every question a hint. Tally decides whether to show hints, by the student's own setting, so don't ask the student whether they want them."

// ---------------------------------------------------------------------------
// Comparing text: the hint and each answer are brought to one plain spelling first.

const SYMBOLS: [RegExp, string][] = [
  [/\\(?:leftrightarrow|Leftrightarrow|iff|equiv)(?![A-Za-z])|<->|<=>|⇔|≡/g, '↔'],
  [/\\(?:rightarrow|Rightarrow|to|implies)(?![A-Za-z])|->|=>|⇒/g, '→'],
  [/\\(?:lor|vee)(?![A-Za-z])/g, '∨'],
  [/\\(?:land|wedge)(?![A-Za-z])/g, '∧'],
  [/\\(?:lnot|neg)(?![A-Za-z])/g, '¬'],
  [/\\(?:times|cdot)(?![A-Za-z])|·/g, '×'],
  [/\\div(?![A-Za-z])/g, '÷'],
  [/\\leq?(?![A-Za-z])|<=/g, '≤'],
  [/\\geq?(?![A-Za-z])|>=/g, '≥'],
  [/\\neq?(?![A-Za-z])|!=/g, '≠'],
  [/\\pi(?![A-Za-z])/g, 'π'],
  [/√/g, '\\sqrt']
]

const bracket = (s: string): string => (/^\s*\\?[\w.]+\s*$/.test(s) ? s.trim() : `(${s.trim()})`)

/** One spelling for text and maths: lower case, no Markdown or $, LaTeX as plain characters, single spaces. */
function plain(text: string): string {
  let s = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .normalize('NFKC')
    .replace(/⁄/g, '/')
    .replace(/\\(?:text|mathrm|mathbf|mathit|mathsf|operatorname|textbf|boxed)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, a: string, b: string) => `${bracket(a)}/${bracket(b)}`)
    .replace(/\\(?:left|right|displaystyle|quad|qquad)(?![A-Za-z])/g, ' ')
    .replace(/\\[,;:! ]/g, ' ')
  for (const [re, to] of SYMBOLS) s = s.replace(re, to)
  return s
    .replace(/(?<=\d)\s*\*\s*(?=\d)/g, '×')
    // \sqrt 2 is \sqrt{2}.
    .replace(/(\\[A-Za-z]+)\s+(?=[\w({])/g, '$1')
    .replace(/[$*_`{}"“”]/g, '')
    .replace(/\b0x(?=[\da-f])/gi, '')
    .replace(/[‘’]/g, "'")
    .replace(/[−–]/g, '-')
    .toLowerCase()
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
    .replace(/(?<=\p{L}{2})-(?=\p{L}{2})/gu, ' ')
    .replace(/\s*([=+\-×÷/^<>≤≥≠→↔∧∨])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/
const FUNCTIONS = /\b(?:sin|cos|tan|ln|log|exp|lim|mod|sqrt)\b/g

/**
 * Ordinary words that are also answers ("True", "Increases", `for`). A hint uses them in passing,
 * so they only count when the hint says they are the answer.
 */
const COMMON = new Set(
  (
    'true false yes no none all both neither either always never sometimes same different more less fewer most least equal ' +
    'and or not if for while then else when this that these those with from into the one two three ' +
    'up down left right in out on off high low higher lower larger smaller greater bigger longer shorter faster slower first second last next ' +
    'before after above below increase increases increasing decrease decreases decreasing rises falls stays constant positive negative even odd ' +
    'number value set question answer idea step method first example time start end other return break case class'
  ).split(' ')
)

interface Answer {
  /** In its plain spelling. */
  text: string
  /** As the question writes it, for the message. */
  shown: string
  kind: 'number' | 'maths' | 'words'
  unit: string
  /** How far a number may be from it and still be right. */
  tol: number
  /** Too short or too common for a mention of it to mean anything. */
  common: boolean
}

function toAnswer(raw: string, unit: string | null = null, tol = 0): Answer | null {
  const text = plain(raw)
    .replace(/^(?:a|an|the) (?=.{3})/, '')
    .replace(/[.,;:!?]+$/, '')
  if (!/[\p{L}\p{N}]/u.test(text)) return null
  const letters = text.replace(FUNCTIONS, ' ')
  const kind = NUMBER.test(text) ? 'number' : !/\p{L}{2}/u.test(letters) ? 'maths' : 'words'
  const symbols = text.replace(/[^\p{L}\p{N}]/gu, '')
  const common =
    kind === 'number'
      ? (Number.isInteger(Number(text)) && Math.abs(Number(text)) < 10) || /^10+$/.test(text)
      : // A lone variable or symbol, such as $x$ or $\sigma$.
        symbols.length <= (kind === 'words' ? 2 : 1) || /^\s*\$?\\[A-Za-z]+\$?\s*$/.test(raw) || COMMON.has(text)
  return { text, shown: raw.trim().replace(/\s+/g, ' ').slice(0, 80), kind, unit: unit ? plain(unit) : '', tol, common }
}

/** Whether what is on either side of text[at..end] leaves it standing on its own, not part of something longer. */
function standsAlone(text: string, at: number, end: number, a: Answer): boolean {
  const before = text.slice(0, at)
  let after = text.slice(end)
  if (a.kind === 'words') {
    if (/[\p{L}\p{N}]$/u.test(before)) return false
    // "Ribosomes" says "Ribosome".
    if (a.text.length >= 4 && /\p{L}$/u.test(a.text)) after = after.replace(/^e?s(?![\p{L}\p{N}])/u, '')
    return !/^[\p{L}\p{N}]/u.test(after)
  }
  if (a.unit && after.startsWith(a.unit)) after = after.slice(a.unit.length)
  // Part of a longer number, name or expression: 12 in x^12, 2x in 2x + 1, f(2x).
  if (/[\p{L}\p{N}^+\-×÷/\\¬∧∨→↔]$/u.test(before) || /[\p{L}\p{N}']\($/u.test(before) || /\d[.,]$/.test(before) || (a.kind === 'number' && /\.$/.test(before))) return false
  return !/^(?:[\p{L}\p{N}^+×÷/(%∧∨→↔]|-|[.,]\d)/u.test(after)
}

/** Whether the text mentions an answer on its own. */
function mentions(text: string, a: Answer): boolean {
  if (a.kind === 'number') {
    // 0.50 says 0.5, and so does any number that would be marked right.
    const want = Number(a.text)
    for (const m of text.matchAll(/\d+(?:\.\d+)?|\.\d+/g)) {
      let at = m.index
      if (want < 0) {
        if (text[at - 1] !== '-') continue
        at--
      }
      if (Math.abs(Number(m[0]) - Math.abs(want)) <= a.tol + 1e-12 && standsAlone(text, at, m.index + m[0].length, a)) return true
    }
    return false
  }
  for (let i = text.indexOf(a.text); i >= 0; i = text.indexOf(a.text, i + 1)) {
    if (standsAlone(text, i, i + a.text.length, a)) return true
  }
  return false
}

const NUMBER_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ')
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "when the answer is 0", "whether it is true": the hint supposes it rather than saying it. */
const SUPPOSED = /\b(?:if|when|whenever|whether|where|suppose|assume|imagine|unless|until|while|how|what|why|which|does)\b/

/**
 * Whether the hint says outright that this is the answer: "the answer is 4", "so x = 4", "4 is
 * right", or "the limit is 4" when the question asks about a limit.
 */
function states(text: string, a: Answer, question: string): boolean {
  if (text.replace(/[.!?]+$/, '').replace(/^[a-z]=/, '') === a.text) return true
  const word = a.kind === 'number' ? NUMBER_WORDS[Number(a.text)] : undefined
  const it = `(?:a |an |the |[a-z]=)?(?:${escape(a.text)}${a.unit ? `(?: ?${escape(a.unit)})?` : ''}${word ? `|${word}` : ''})`
  const end = '(?=\\s*(?:$|[;:!)]|[.,](?!\\d)|(?:and|because|since|as|so|but|not|for (?:all|every|any))\\b))'
  const soft = '(?:just |simply |exactly |probably |always )?'
  const is = "(?: is| are|'s|=| equals| will be| would be| must be| should be| has to be| comes to| works out (?:as|at|to)|:)"
  const forms = [
    `\\b(answers?|solutions?|result|total|output|value|(?<=\\bthe )\\p{L}{3,})(?: here| of [^,.;]{1,20}?)?${is}\\s*${soft}${it}${end}`,
    `\\b(?:so|therefore|thus|hence|gives?|giving|makes|get|gets|leaves)(?: it| you| you get)?(?: is)? ${it}${end}`,
    `(?:^|[,;:] |\\b(?:so|because|that) )(?:it|this|(?:the|this) statement)(?:'s| is| are| will be| must be)? ${soft}${it}${end}`,
    `\\bthere(?:'s| is| are) ${soft}${it}${end}`,
    // A sum worked out to the end: 2^3=8.
    `[\\d)][×÷/^+-]\\(?[\\d.()×÷/^+-]*=${it}${end}`,
    `(?:^|[\\s(])${it} (?:is|are) (?:the )?(?:(?:only )?(?:correct|right)(?: (?:answer|option|choice|one))?${end}|answer\\b)`
  ].map((f) => new RegExp(f, 'u'))
  return text.split(/(?<=[.!?])\s+/).some(
    (sentence) =>
      !sentence.endsWith('?') &&
      forms.some((re) => {
        const m = re.exec(sentence)
        // "The gradient is 0" only answers a question about the gradient.
        const noun = m?.[1]
        if (noun && !/^(?:answers?|solutions?|result|total|output|value)$/.test(noun) && !new RegExp(`\\b${noun}\\b`).test(question)) return false
        return m !== null && !SUPPOSED.test(sentence.slice(0, m.index + 1))
      })
  )
}

/**
 * An option named by its letter. Tally shuffles the letters, so even a wrong one misleads. "a" and
 * "I" are also words, so they only count where the phrase ends.
 */
function optionLetter(hint: string, asked: string, labels: readonly string[]): string | null {
  const text = hint.replace(/[$*_`"“”]/g, '')
  if (!labels.length) return null
  const only = /^\s*\(?([A-Za-z])\)?[.!]?\s*$/.exec(text)
  if (only && labels.includes(only[1].toUpperCase())) return only[1].toUpperCase()
  const LETTER = "\\(?([A-Za-z])\\)?(?![\\w'’^=+*/-])"
  const IS = "\\s+(?:is|are|isn['’]t|aren['’]t|is not|are not|must be|should be|would be|has to be|can['’]t be|cannot be)"
  const forms = [
    { re: new RegExp(`\\b(?:options?|choices?|answers?)(?:${IS}\\s+|\\s*[:=]\\s*|\\s+)(?:options?\\s+|choices?\\s+|letters?\\s+)?${LETTER}`, 'gi'), endOnly: false },
    { re: new RegExp(`\\b(?:(?:pick|choose|select|tick|go for|not)\\s+|correct\\s*[:=]\\s*)${LETTER}`, 'gi'), endOnly: true },
    { re: new RegExp(`(?:^|[\\s(])${LETTER}\\s+(?:is|are)\\s+(?:both\\s+|all\\s+|the\\s+)?(?:correct|right|wrong|incorrect)\\b`, 'gi'), endOnly: false }
  ]
  for (const { re, endOnly } of forms) {
    for (const m of text.matchAll(re)) {
      const letter = m[1]
      if (!labels.includes(letter.toUpperCase())) continue
      const ends = /^\s*(?:$|[.,;:!?)])/.test(text.slice(m.index + m[0].length))
      if (!ends && (endOnly || /^[aiI]$/.test(letter))) continue
      // "P but not B" in a question about B.
      if (endOnly && new RegExp(`\\b${letter}\\b`).test(asked)) continue
      // The question itself speaks of "Option B".
      if (asked.toLowerCase().includes(m[0].trim().toLowerCase())) continue
      return letter.toUpperCase()
    }
  }
  return null
}

/** Whether a hint pairs an item of a matching question with its choice: by letter, or in one sentence. */
function givesMatch(text: string, q: ParsedQuestion): boolean {
  const items = (q.items ?? []).map((t) => toAnswer(t))
  const options = q.options.map((o) => toAnswer(o.text))
  const right = (i: number): number => q.options.findIndex((o) => o.label === q.matches?.[i])
  for (const m of text.matchAll(/(?<![\w.])(\d+)\s*(?:[:=→]|-| goes with | matches | is )\s*(?:option )?([a-z])(?!\w)/g)) {
    if (q.matches?.[Number(m[1]) - 1] === m[2].toUpperCase()) return true
  }
  // "The nucleus is DNA storage", "ribosome → proteins".
  const says = (i: number): boolean => {
    const [item, option] = [items[i], options[right(i)]]
    if (!item || !option || item.common || option.common) return false
    return new RegExp(`(?<![\\p{L}\\p{N}])${escape(item.text)}(?: is | are | means | matches | goes with |[=→:-] ?)(?:a |an |the )?${escape(option.text)}(?![\\p{L}\\p{N}])`, 'u').test(text)
  }
  if (items.some((_, i) => says(i))) return true
  // Naming one item and only its own choice pairs them; several of either is a comparison.
  return text.split(/(?<=[.!?;])\s+/).some((s) => {
    if (s.endsWith('?')) return false
    const named = (list: (Answer | null)[]): number[] => list.flatMap((a, i) => (a && !a.common && mentions(s, a) ? [i] : []))
    const [i, ...moreItems] = named(items)
    const [o, ...moreOptions] = named(options)
    return i !== undefined && o !== undefined && !moreItems.length && !moreOptions.length && right(i) === o
  })
}

/** The answers a hint must not contain: right options, accepted answers, or the model answer and its marking points. */
function answersOf(q: ParsedQuestion): (Answer | null)[] {
  if (q.type === 'written') {
    const points = (q.markScheme ?? [])
      .map((p) => p.text.replace(/\((?:accept|do not accept)[^)]*\)/gi, '').trim())
      // One or two words ("Defines even") are too little to go by.
      .filter((t) => t.split(/\s+/).length >= 3)
    return [q.modelAnswer ?? '', ...points].map((t) => toAnswer(t))
  }
  if (q.type === 'short') {
    const { rules } = parseRules(q.answerRules ?? '')
    return (q.answers ?? []).map((a) => {
      const { spec } = parseAnswerSpec(a, rules)
      const tol = !spec.tol ? 0 : 'abs' in spec.tol ? spec.tol.abs : Math.abs(Number(spec.value)) * spec.tol.rel
      return toAnswer(spec.value, spec.unit, tol)
    })
  }
  return q.options.filter((o) => o.isCorrect).map((o) => toAnswer(o.text))
}

/** What is wrong with a question's hint, in words for whoever wrote it; null when it is fine or there is none. */
export function hintProblem(q: ParsedQuestion): string | null {
  const hint = q.hint?.trim() ?? ''
  if (!hint) return null
  if (hint.length > HINT_MAX) return `The hint is ${hint.length} characters long; the most is ${HINT_MAX}.`
  if (markdownImageSources(hint).length) return "A hint can't have a picture."
  const asked = `${q.groupStem ?? ''}\n${q.prompt}`
  const letter = optionLetter(hint, asked, q.options.map((o) => o.label))
  if (letter) return `The hint points to option ${letter}. Tally shuffles the option letters, and a hint must not single out or rule out an option.`

  const text = plain(hint)
  if (q.type === 'match') return givesMatch(text, q) ? 'The hint gives away the answer: it pairs an item with its match.' : null

  const question = plain(asked)
  const options = q.options.map((o) => toAnswer(o.text))
  // Naming every option compares them; it doesn't single one out.
  const all = options.length > 1 && options.every((o) => o !== null && !o.common && mentions(text, o))
  for (const a of answersOf(q)) {
    if (!a) continue
    // A wrong option can hold the right one: "Reverse osmosis" isn't "Osmosis".
    let rest = text
    q.options.forEach((o, i) => {
      const other = options[i]
      if (!o.isCorrect && other && other.text !== a.text && other.text.includes(a.text)) rest = rest.replaceAll(other.text, '…')
    })
    const inPassing = a.common || all || mentions(question, a)
    if ((!inPassing && mentions(rest, a)) || states(rest, a, question)) return `The hint gives away the answer: it says "${a.shown}".`
  }
  return null
}
