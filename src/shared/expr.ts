// A small, safe reader for the maths in graph blocks: y = x^2 - 4x + 3, sin(2t), \frac{1}{x}.
// It never runs code: an expression becomes a tree of known operations, which is evaluated
// for a value of each variable. Unknown names are errors, so a typo is reported, not plotted.

export type Fn = (vars: Record<string, number>) => number

export class ExprError extends Error {}

const FUNCS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  cosec: (x) => 1 / Math.sin(x),
  cot: (x) => 1 / Math.tan(x),
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  sgn: Math.sign,
  min: Math.min,
  max: Math.max
}

const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI }

/** Turn the LaTeX an AI or a person might write into plain maths: \frac{a}{b} → ((a)/(b)). */
export function fromLatex(src: string): string {
  let s = src
    .replace(/\\left|\\right|\\displaystyle|\\,|\\;|\\!|\\quad/g, ' ')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\div/g, '/')
    .replace(/π/g, 'pi')
    .replace(/[−–]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/√/g, 'sqrt')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
  // \frac{a}{b} and \dfrac, innermost first.
  const group = (i: number): [string, number] | null => {
    while (s[i] === ' ') i++
    if (s[i] !== '{') return null
    let depth = 0
    for (let j = i; j < s.length; j++) {
      if (s[j] === '{') depth++
      else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1]
    }
    return null
  }
  for (let guard = 0; guard < 200; guard++) {
    const m = /\\[dt]?frac/.exec(s)
    if (!m) break
    const a = group(m.index + m[0].length)
    const b = a ? group(a[1]) : null
    if (!a || !b) throw new ExprError('\\frac needs two groups, as in \\frac{1}{x}.')
    s = `${s.slice(0, m.index)}((${a[0]})/(${b[0]}))${s.slice(b[1])}`
  }
  for (let guard = 0; guard < 200; guard++) {
    const m = /\\sqrt\s*(\[([^\]]*)\])?/.exec(s)
    if (!m) break
    const a = group(m.index + m[0].length)
    if (!a) throw new ExprError('\\sqrt needs a group, as in \\sqrt{x}.')
    s = `${s.slice(0, m.index)}${m[2] ? `((${a[0]})^(1/(${m[2]})))` : `sqrt(${a[0]})`}${s.slice(a[1])}`
  }
  return s
    .replace(/\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|sec|csc|cot|ln|log|exp|pi|tau|min|max)\b/g, '$1')
    .replace(/\\operatorname\{(\w+)\}/g, '$1')
    .replace(/[{]/g, '(')
    .replace(/[}]/g, ')')
}

type Tok = { k: 'num'; v: number } | { k: 'id'; v: string } | { k: 'op'; v: string }

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    // No 1e5 notation: in maths, 2e is 2 × e.
    const plainNum = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i))
    if (plainNum) {
      out.push({ k: 'num', v: Number(plainNum[0]) })
      i += plainNum[0].length
      continue
    }
    const id = /^[a-zA-Z_θ][a-zA-Z0-9_]*/.exec(src.slice(i))
    if (id) {
      out.push({ k: 'id', v: id[0] === 'θ' ? 'theta' : id[0] })
      i += id[0].length
      continue
    }
    if ('+-*/^(),|!'.includes(c)) {
      out.push({ k: 'op', v: c })
      i++
      continue
    }
    throw new ExprError(`"${c}" can't be used in a formula.`)
  }
  return out
}

/** Split a run of letters such as "xy" or "2pix" into known names: x*y, pi*x. */
function splitName(name: string, vars: readonly string[]): string[] | null {
  const known = [...Object.keys(FUNCS), ...Object.keys(CONSTS), ...vars].sort((a, b) => b.length - a.length)
  const parts: string[] = []
  let rest = name
  while (rest) {
    const k = known.find((n) => rest.startsWith(n))
    if (!k) return null
    parts.push(k)
    rest = rest.slice(k.length)
  }
  return parts
}

/**
 * Compile an expression in the given variables. Implicit multiplication works as written by
 * hand: 2x, 3(x + 1), x(x - 1), 2sin(x), xy. |x| is the absolute value.
 */
export function compile(source: string, vars: readonly string[]): Fn {
  const raw = tokenize(fromLatex(source))
  // Expand letter runs into known names.
  const toks: Tok[] = []
  for (const t of raw) {
    if (t.k !== 'id' || vars.includes(t.v) || t.v in FUNCS || t.v in CONSTS || t.v === 'theta') {
      toks.push(t)
      continue
    }
    const parts = splitName(t.v, vars)
    if (!parts) throw new ExprError(`"${t.v}" isn't a variable or function Tally knows. Use ${vars.join(' or ')}, numbers, pi, e and functions such as sin, sqrt, ln.`)
    for (const p of parts) toks.push({ k: 'id', v: p })
  }
  let i = 0
  let absDepth = 0
  const peek = (): Tok | undefined => toks[i]
  const isOp = (v: string): boolean => peek()?.k === 'op' && peek()!.v === v
  const startsOperand = (t: Tok | undefined): boolean =>
    !!t && (t.k === 'num' || t.k === 'id' || (t.k === 'op' && (t.v === '(' || (t.v === '|' && absDepth === 0))))

  const expr = (): Fn => {
    let left = term()
    while (isOp('+') || isOp('-')) {
      const op = toks[i++].v
      const a = left
      const b = term()
      left = op === '+' ? (v) => a(v) + b(v) : (v) => a(v) - b(v)
    }
    return left
  }
  const term = (): Fn => {
    let left = unary()
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = toks[i++].v
        const a = left
        const b = unary()
        left = op === '*' ? (v) => a(v) * b(v) : (v) => a(v) / b(v)
      } else if (startsOperand(peek())) {
        // Implicit multiplication: 2x, x(x-1), 3sin(x).
        const a = left
        const b = power()
        left = (v) => a(v) * b(v)
      } else return left
    }
  }
  const unary = (): Fn => {
    if (isOp('-')) {
      i++
      const a = unary()
      return (v) => -a(v)
    }
    if (isOp('+')) {
      i++
      return unary()
    }
    return power()
  }
  const power = (): Fn => {
    let base = postfix()
    if (isOp('^')) {
      i++
      const exp = unary()
      const b = base
      base = (v) => Math.pow(b(v), exp(v))
    }
    return base
  }
  const postfix = (): Fn => {
    let a = atom()
    while (isOp('!')) {
      i++
      const f = a
      a = (v) => factorial(f(v))
    }
    return a
  }
  const atom = (): Fn => {
    const t = toks[i++]
    if (!t) throw new ExprError('The formula ends too soon.')
    if (t.k === 'num') return () => t.v
    if (t.k === 'op' && t.v === '(') {
      const e = expr()
      if (!isOp(')')) throw new ExprError('A bracket is not closed.')
      i++
      return e
    }
    if (t.k === 'op' && t.v === '|') {
      absDepth++
      const e = expr()
      absDepth--
      if (!isOp('|')) throw new ExprError('An absolute value |…| is not closed.')
      i++
      return (v) => Math.abs(e(v))
    }
    if (t.k === 'id') {
      const name = t.v
      if (name in FUNCS) {
        const f = FUNCS[name]
        // sin^2(x) means (sin x)^2.
        let pow: Fn | null = null
        if (isOp('^')) {
          i++
          pow = postfix()
        }
        let args: Fn[]
        if (isOp('(')) {
          i++
          args = [expr()]
          while (isOp(',')) {
            i++
            args.push(expr())
          }
          if (!isOp(')')) throw new ExprError(`The bracket after ${name} is not closed.`)
          i++
        } else {
          // sin x, ln 2x: the next factor is the argument.
          if (!startsOperand(peek())) throw new ExprError(`${name} needs something to work on, as in ${name}(x).`)
          args = [power()]
        }
        const call: Fn = args.length === 1 ? (v) => f(args[0](v)) : (v) => f(...args.map((a) => a(v)))
        if (!pow) return call
        const p = pow
        return (v) => Math.pow(call(v), p(v))
      }
      if (name in CONSTS) {
        const c = CONSTS[name]
        return () => c
      }
      const varName = name === 'theta' && vars.includes('t') && !vars.includes('theta') ? 't' : name
      if (vars.includes(varName)) return (v) => v[varName] ?? NaN
      throw new ExprError(`"${name}" isn't a variable Tally knows here. Use ${vars.join(' or ')}.`)
    }
    throw new ExprError(`"${t.v}" is in the wrong place.`)
  }

  if (toks.length === 0) throw new ExprError('The formula is empty.')
  const f = expr()
  if (i < toks.length) throw new ExprError(`"${toks[i].k === 'num' ? toks[i].v : (toks[i] as { v: string }).v}" is in the wrong place.`)
  return f
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) return NaN
  if (n > 170) return Infinity
  let r = 1
  for (let k = 2; k <= n; k++) r *= k
  return r
}

/** A constant expression such as 2pi, -3/2 or \frac{\pi}{2}, or null if it isn't one. */
export function constant(source: string): number | null {
  try {
    const v = compile(source, [])({})
    return Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}
