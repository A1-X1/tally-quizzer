// Short answers: how an accepted answer and its rules are read, and how a typed answer is
// compared with it. Shared so the CSV check, the marker and the preview agree.
//
// An accepted answer may carry rules after the value, and the answer_rules column gives rules
// for every accepted answer of the question (an answer's own rule wins):
//   73.5 tol=0.05      within ±0.05            73.5 tol=1%     within ±1 %
//   73.5 ns  / 73.5ns  a unit; the student may leave it off, but not give a different one
//   unit=ns            the expected unit, for answers written as a bare number
//   B2 base=16         a number in base 16; 0x, h and _16 markers and spaces between digit
//   0xB2 / B2h / B2_16   groups are ignored, as is case. Bases 2 to 36.
//   zeros=keep         leading zeros count (00101100 ≠ 101100); by default they are ignored
//   logic              logic notation: v ∨ | ; ^ ∧ & ; -> → => ; <-> ↔ <=> ; ~ ! ¬ are each
//                      the same, and spaces are ignored. On by default when the answer uses ∨ ∧ → ↔ ¬.

export interface AnswerRules {
  /** Absolute tolerance, or relative as a fraction (1 % → 0.01). */
  tol: { abs: number } | { rel: number } | null
  unit: string | null
  base: number | null
  zeros: 'ignore' | 'keep'
  logic: boolean
}

export interface AnswerSpec extends AnswerRules {
  /** The value without rules or unit, as written. */
  value: string
}

export interface RulesResult {
  rules: Partial<AnswerRules>
  /** What was wrong with the rules, in words for the validation report. */
  error: string | null
}

const RULE = /^(tol|unit|units|base|zeros|logic|text)(?:=(.*))?$/i

/** Read rules such as "tol=1% base=16" (spaces, commas or semicolons between them). */
export function parseRules(text: string): RulesResult {
  const rules: Partial<AnswerRules> = {}
  for (const tok of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = RULE.exec(tok)
    if (!m) return { rules, error: `"${tok}" is not a rule Tally knows` }
    const err = applyRule(rules, m[1].toLowerCase(), m[2])
    if (err) return { rules, error: err }
  }
  return { rules, error: null }
}

function applyRule(rules: Partial<AnswerRules>, name: string, arg: string | undefined): string | null {
  const v = (arg ?? '').trim()
  switch (name) {
    case 'tol': {
      const pct = /^(\d+\.?\d*|\.\d+)%$/.exec(v)
      if (pct) {
        rules.tol = { rel: Number(pct[1]) / 100 }
        return null
      }
      if (/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(v)) {
        rules.tol = { abs: Number(v) }
        return null
      }
      return `"tol=${v}" needs a number such as tol=0.05, or a percentage such as tol=1%`
    }
    case 'unit':
    case 'units':
      if (!v || /\s/.test(v)) return 'unit= needs one unit, such as unit=ns'
      rules.unit = v
      return null
    case 'base': {
      const b = Number(v)
      if (!Number.isInteger(b) || b < 2 || b > 36) return `"base=${v}" needs a whole number from 2 to 36`
      rules.base = b
      return null
    }
    case 'zeros':
      if (v !== 'keep' && v !== 'ignore') return `"zeros=${v}" must be zeros=keep or zeros=ignore`
      rules.zeros = v
      return null
    case 'logic':
      if (v && v !== 'on' && v !== 'off') return `"logic=${v}" must be logic, logic=on or logic=off`
      rules.logic = v !== 'off'
      return null
    case 'text':
      // Compare as plain text even if it looks like a number.
      rules.base = null
      rules.tol = null
      return null
  }
  return `"${name}" is not a rule Tally knows`
}

const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
// "/s" is a unit, but the "/2" of 1/2 is not: a fraction is compared as written.
const NUM_UNIT = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(?!\/\s*\d)([A-Za-zµμΩ°%/][A-Za-z0-9µμΩ°%/^·.\-²³]*)$/
const LOGIC_SYMBOLS = /[∨∧→↔¬⊕]/

/**
 * Read one accepted answer with its own rules, falling back to the question's rules.
 * Returns an error string when a rule cannot be read or does not fit the value.
 */
export function parseAnswerSpec(raw: string, questionRules: Partial<AnswerRules> = {}): { spec: AnswerSpec; error: string | null } {
  const tokens = raw.trim().split(/\s+/)
  const own: Partial<AnswerRules> = {}
  const valueTokens: string[] = []
  let error: string | null = null
  for (const tok of tokens) {
    const m = RULE.exec(tok)
    // A rule is "name=value" or the bare word logic; anything else is part of the value.
    if (m && (m[2] !== undefined || m[1].toLowerCase() === 'logic')) {
      error ??= applyRule(own, m[1].toLowerCase(), m[2])
    } else valueTokens.push(tok)
  }
  let value = valueTokens.join(' ')
  const merged = { ...questionRules, ...own }
  let unit = merged.unit ?? null
  const nu = NUMBER_RE.test(value) ? null : NUM_UNIT.exec(value)
  if (nu && merged.base == null && !/^0x/i.test(value)) {
    value = nu[1]
    unit = nu[2]
  }
  const spec: AnswerSpec = {
    value,
    tol: merged.tol ?? null,
    unit,
    base: merged.base ?? detectBase(value),
    zeros: merged.zeros ?? 'ignore',
    logic: merged.logic ?? LOGIC_SYMBOLS.test(value)
  }
  if (!error && value === '') error = 'the answer has rules but no value'
  if (!error && spec.tol && !NUMBER_RE.test(value)) error = `tol= only works with a number, but "${value}" is not one`
  if (!error && spec.base !== null && readInBase(value, spec.base, spec.zeros) === null) {
    error = `"${value}" is not a number in base ${spec.base}`
  }
  return { spec, error }
}

/** A base written into the answer itself: 0x…, …h, …_16, …₁₆, 0b…, 0o…. */
function detectBase(value: string): number | null {
  const v = value.trim()
  if (/^[+-]?0x[0-9a-f][0-9a-f _]*$/i.test(v)) return 16
  if (/^[+-]?0b[01][01 _]*$/i.test(v)) return 2
  if (/^[+-]?0o[0-7][0-7 _]*$/i.test(v)) return 8
  if (/^[0-9][0-9a-f _]*h$/i.test(v)) return 16
  const sub = /(?:_\{?(\d{1,2})\}?|\((\d{1,2})\)|([₀-₉]{1,2}))$/.exec(v)
  if (sub && !/^\$/.test(v)) {
    const b = Number(sub[1] ?? sub[2] ?? [...sub[3]].map((c) => c.charCodeAt(0) - 0x2080).join(''))
    if (b >= 2 && b <= 36) return b
  }
  return null
}

const SUBSCRIPT_DIGITS = /[₀-₉]/g

/**
 * Read a number written in a base, ignoring case, spaces or underscores between digit groups,
 * and the markers 0x/0b/0o, a trailing h (hex) or a base suffix _16 / ₁₆ / (16) when it names
 * this base. Returns the canonical digits (upper case, leading zeros dropped unless kept), or
 * null when it is not such a number or names another base.
 */
export function readInBase(input: string, base: number, zeros: 'ignore' | 'keep' = 'ignore'): string | null {
  // A subscript base (B2₁₆) reads like B2_16.
  let s = input
    .trim()
    .replace(/^\$(.*)\$$/, '$1')
    .replace(/([₀-₉]+)$/, '_$1')
    .replace(SUBSCRIPT_DIGITS, (d) => String(d.charCodeAt(0) - 0x2080))
  let sign = ''
  if (/^[+-]/.test(s)) {
    sign = s[0] === '-' ? '-' : ''
    s = s.slice(1).trim()
  }
  const suffix = /(?:_\{?(\d{1,2})\}?|\((\d{1,2})\))$/.exec(s)
  if (suffix) {
    if (Number(suffix[1] ?? suffix[2]) !== base) return null
    s = s.slice(0, suffix.index)
  }
  const prefix = /^0([xbo])/i.exec(s)
  if (prefix) {
    const want = { x: 16, b: 2, o: 8 }[prefix[1].toLowerCase() as 'x' | 'b' | 'o']
    if (want !== base) return null
    s = s.slice(2)
  } else if (base === 16 && /h$/i.test(s)) {
    s = s.slice(0, -1)
  }
  s = s.replace(/[\s_]+/g, '').toUpperCase()
  if (s === '') return null
  for (const ch of s) {
    const d = Number.parseInt(ch, 36)
    if (Number.isNaN(d) || d >= base) return null
  }
  if (zeros === 'ignore') s = s.replace(/^0+(?=.)/, '')
  return sign + s
}

/** Logic notation in one spelling: ∨ ∧ → ↔ ¬, no spaces, lower case. */
export function normaliseLogic(input: string): string {
  let s = input.trim().replace(/^\$(.*)\$$/, '$1')
  // LaTeX names first, then ASCII spellings; longest first so <-> is not read as < and ->.
  const pairs: [RegExp, string][] = [
    [/\\(?:leftrightarrow|iff|Leftrightarrow|equiv)\b/g, '↔'],
    [/\\(?:rightarrow|to|implies|Rightarrow)\b/g, '→'],
    [/\\(?:lor|vee)\b/g, '∨'],
    [/\\(?:land|wedge)\b/g, '∧'],
    [/\\(?:lnot|neg)\b/g, '¬'],
    [/<->|<=>|⇔|≡/g, '↔'],
    [/->|=>|⇒|⊃/g, '→'],
    [/\\\/|\|\||\|/g, '∨'],
    [/\/\\|&&|&|\^|·/g, '∧'],
    [/~|!|−(?=\s*[A-Za-z(¬])/g, '¬']
  ]
  for (const [re, sym] of pairs) s = s.replace(re, sym)
  // A lone v between operands is "or": p v q, pvq, (p)v(q).
  s = s.replace(/(?<=[A-Za-z0-9)\]⊤⊥])\s*v\s*(?=[A-Za-z0-9(\[¬⊤⊥])/g, '∨')
  s = s.replace(/\s+v\s+/g, '∨')
  return s.replace(/\s+/g, '').toLowerCase()
}

function asNumber(s: string): number | null {
  if (!NUMBER_RE.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Case-insensitive, with surrounding whitespace removed and inner runs of spaces collapsed. */
export function normaliseText(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Whether a typed answer matches one accepted answer, under its rules. */
export function matchesSpec(input: string, spec: AnswerSpec): boolean {
  const typed = input.trim()
  if (typed === '' || spec.value.trim() === '') return false

  if (spec.base !== null) {
    const want = readInBase(spec.value, spec.base, spec.zeros)
    const got = readInBase(typed, spec.base, spec.zeros)
    return want !== null && got !== null && want === got
  }

  if (spec.logic) return normaliseLogic(typed) === normaliseLogic(spec.value)

  const want = asNumber(spec.value)
  if (want !== null) {
    // A decimal answer may be written with its base: 178₁₀, 178_10, $178_{10}$.
    let body = typed.replace(/^\$(.*)\$$/, '$1').replace(/\s*(?:₁₀|_\{?10\}?|\(10\))$/, '')
    // The unit may be left off, but a different unit is wrong.
    const nu = NUMBER_RE.test(body) ? null : NUM_UNIT.exec(body)
    if (nu) {
      if (!spec.unit || nu[2].toLowerCase() !== spec.unit.toLowerCase()) return false
      body = nu[1]
    }
    const got = asNumber(body)
    if (got === null) return false
    if (spec.tol && 'abs' in spec.tol) return Math.abs(got - want) <= spec.tol.abs + 1e-12
    if (spec.tol && 'rel' in spec.tol) return Math.abs(got - want) <= Math.abs(want) * spec.tol.rel + 1e-12
    return got === want || Math.abs(got - want) <= 1e-12 * Math.max(Math.abs(got), Math.abs(want))
  }

  const a = normaliseText(typed)
  const b = normaliseText(spec.unit ? `${spec.value} ${spec.unit}` : spec.value)
  return a === b || (spec.unit !== null && a.replace(/\s+/g, '') === b.replace(/\s+/g, ''))
}

/** Whether a typed answer matches any accepted answer of a question. */
export function matchesAny(input: string, accepted: readonly string[], rules: string | null = null): boolean {
  const q = rules ? parseRules(rules).rules : {}
  return accepted.some((a) => matchesSpec(input, parseAnswerSpec(a, q).spec))
}

/** An accepted answer as a person would read it: "73.5 ns (±0.05)", "B2 (base 16)". */
export function describeAnswer(raw: string, rules: string | null = null): string {
  const { spec } = parseAnswerSpec(raw, rules ? parseRules(rules).rules : {})
  let out = spec.unit ? `${spec.value} ${spec.unit}` : spec.value
  const notes: string[] = []
  if (spec.tol) notes.push('abs' in spec.tol ? `±${spec.tol.abs}` : `±${Math.round(spec.tol.rel * 10000) / 100}%`)
  if (spec.base !== null && spec.base !== 10) notes.push(`base ${spec.base}`)
  if (spec.base !== null && spec.zeros === 'keep') notes.push('leading zeros count')
  if (notes.length) out += ` (${notes.join(', ')})`
  return out
}
