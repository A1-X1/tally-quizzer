// Equations, inequalities, ratios, tables of values and distributions: the forms and their answers.

import { compileRow, outOfTime } from '../evaluate'
import type { Real, Value } from '../evaluate'
import * as X from '../exact'
import { CalcError, type Exact } from '../exact'
import { polyRoots, solveInequality, solveLinear, type Inequality, type Root } from '../numeric'
import * as S from '../stats'
import { DISTRIBUTIONS, INEQUALITY_SIGNS, polynomialText } from './menus'
import type { Cell, Form, FormId, State, View } from './state'
import { context, decimal, exactNum, num, valueTex, xOf } from './values'

const form = (id: FormId, title: string | null, columns: string[], heads: string[] | null, cells: Cell[][], arg?: string): View =>
  ({ v: 'form', form: { id, title, columns, heads, cells, at: { row: 0, col: 0 }, entry: null, arg } })

const zeros = (rows: number, cols: number): Cell[][] => Array.from({ length: rows }, () => Array.from({ length: cols }, () => num(0)))
const letters = 'abcde'

export const matrixForm = (name: string, rows: number[][]): View =>
  form('matrix', `Mat${name}`, rows[0]!.map((_, i) => String(i + 1)), null, rows.map((r) => r.map(num)), name)
export const vectorForm = (name: string, v: number[]): View => form('vector', `Vct${name}`, [name], null, v.map((x) => [num(x)]), name)

export const simultaneousForm = (n: number): View =>
  form('simultaneous', 'Simultaneous equations', [...letters.slice(0, n + 1)], null, zeros(n, n + 1))
export const polynomialForm = (degree: number): View =>
  form('polynomial', `${polynomialText(degree)}=0`, [''], [...letters.slice(0, degree + 1)], zeros(degree + 1, 1))
export function inequalityForm(degree: number, sign: number): View {
  const op = INEQUALITY_SIGNS[sign]!
  return form('inequality', `${polynomialText(degree)}${op.replace('>=', '≥').replace('<=', '≤')}0`, [''], [...letters.slice(0, degree + 1)], zeros(degree + 1, 1), op)
}
export const ratioForm = (kind: string): View =>
  form('ratio', kind === 'xd' ? 'A:B=X:D' : 'A:B=C:X', [''], ['A', 'B', kind === 'xd' ? 'D' : 'C'], zeros(3, 1), kind)
export const rangeForm = (): View => form('range', 'Table range', [''], ['Start', 'End', 'Step'], [[num(1)], [num(5)], [num(1)]])

const PARAMETERS: Record<string, [name: string, start: number][]> = {
  npd: [['x', 0], ['σ', 1], ['μ', 0]],
  ncd: [['Lower', 0], ['Upper', 0], ['σ', 1], ['μ', 0]],
  inv: [['Area', 0], ['σ', 1], ['μ', 0]],
  bpd: [['x', 0], ['N', 0], ['p', 0]],
  bcd: [['x', 0], ['N', 0], ['p', 0]],
  ppd: [['x', 0], ['λ', 0]],
  pcd: [['x', 0], ['λ', 0]]
}
const distName = (kind: string): string => DISTRIBUTIONS.find(([k]) => k === kind)![1]

export function distributionForm(kind: string, list: boolean): View {
  if (list) return form('distList', distName(kind), ['x'], null, [[null]], kind)
  const fields = PARAMETERS[kind]!
  return form('dist', distName(kind), [''], fields.map(([n]) => n), fields.map(([, v]) => [num(v)]), kind)
}
export function parameterForm(kind: string): View {
  const fields = PARAMETERS[kind]!.slice(1)
  return form('distParams', distName(kind), [''], fields.map(([n]) => n), fields.map(([, v]) => [num(v)]), kind)
}

function probability(kind: string, v: number[]): number {
  const [a, b, c, d] = v as [number, number, number, number]
  switch (kind) {
    case 'npd': return S.normalPD(a, b, c)
    case 'ncd': return S.normalCD(a, b, c, d)
    case 'inv': return S.inverseNormal(a, b, c)
    case 'bpd': return S.binomialPD(a, b, c)
    case 'bcd': return S.binomialCD(a, b, c)
    case 'ppd': return S.poissonPD(a, b)
    default: return S.poissonCD(a, b)
  }
}

const inputs = (f: Form): number[] => f.cells.map((row) => xOf(row[0]!) ?? 0)
const results = (title: string | null, lines: { nameTex: string; value: Value }[], back: View): View =>
  ({ v: 'results', title, lines, at: 0, form: 0, back })
const answer = (inputTex: string, resultTex: string, back: View): View => ({ v: 'answer', inputTex, resultTex: resultTex, error: null, back })

const realValueOf = (cell: Cell): Real => (cell && cell !== 'error' && cell.kind === 'num' ? cell.re : { x: 0, ex: [] })
const exactly = (ex: Exact | null, x: number): Value => exactNum(ex ? { x: X.toNumber(ex), ex } : (num(x) as { re: Real }).re)

/** a·x^n + … at x, kept exact where it can be. */
function horner(coefficients: Real[], x: Real): Value {
  let ex: Exact | null = []
  let value = 0
  for (const c of coefficients) {
    value = value * x.x + c.x
    const scaled: Exact | null = ex && x.ex ? X.mul(ex, x.ex) : null
    ex = scaled && c.ex ? X.add(scaled, c.ex) : null
  }
  return exactly(ex, value)
}

const rootValue = (r: Root): Value => (r.im.x === 0 ? exactNum(r.re) : { kind: 'num', re: r.re, im: r.im })

function polynomial(f: Form, back: View): View {
  const cells = f.cells.map((row) => realValueOf(row[0]!))
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a))
  const roots = polyRoots(cells).filter((r, i, all) =>
    all.findIndex((o) => same(o.re.x, r.re.x) && same(o.im.x, r.im.x)) === i)
  const lines = roots.map((r, i) => ({ nameTex: roots.length > 1 ? `x_{${i + 1}}` : 'x', value: rootValue(r) }))
  const degree = cells.length - 1
  if (degree <= 3) {
    const slope = cells.slice(0, -1).map((c, i): Real => {
      const ex = c.ex && X.mul(c.ex, X.rational(degree - i)!)
      return ex ? { x: c.x * (degree - i), ex } : { x: c.x * (degree - i) }
    })
    const turning = polyRoots(slope).filter((r) => r.im.x === 0).map((r) => r.re).sort((a, b) => a.x - b.x)
    const up = cells[0]!.x > 0
    const flat = turning.length === 2 && Math.abs(turning[1]!.x - turning[0]!.x) < 1e-9
    const points: [string, Real][] = degree === 2 ? [[up ? 'Min' : 'Max', turning[0]!]]
      : turning.length === 2 && !flat ? [[up ? 'Max' : 'Min', turning[0]!], [up ? 'Min' : 'Max', turning[1]!]] : []
    for (const [kind, x] of points) {
      lines.push({ nameTex: `\\text{${kind} }x`, value: exactNum(x) }, { nameTex: `\\text{${kind} }y`, value: horner(cells, x) })
    }
  }
  return results(f.title, lines, back)
}

function inequality(s: State, f: Form, back: View): View {
  const op = f.arg as Inequality
  const spans = solveInequality(f.cells.map((row) => realValueOf(row[0]!)), op)
  const t = (r: Real): string => valueTex(s, exactNum(r))
  const less = (closed: boolean): string => (closed ? '\\le ' : '<')
  const parts = spans.map(({ from, to, fromClosed, toClosed }) => {
    if (from && to && from.x === to.x) return `x=${t(from)}`
    if (from && to) return `${t(from)}${less(fromClosed)}x${less(toClosed)}${t(to)}`
    if (to) return `x${less(toClosed)}${t(to)}`
    if (from) return `${t(from)}${less(fromClosed)}x`
    return '\\text{All real numbers}'
  })
  const degree = f.cells.length - 1
  const terms = Array.from({ length: degree + 1 }, (_, i) => `${letters[i]}${i === degree ? '' : degree - i === 1 ? 'x' : `x^{${degree - i}}`}`)
  const sign = { '>': '>', '<': '<', '>=': '\\ge ', '<=': '\\le ' }[op]
  return answer(`${terms.join('+')}${sign}0`, parts.join(',\\;') || '\\text{No solution}', back)
}

export function table(s: State, start: number, end: number, step: number): View {
  const g = s.functions[1]
  const both = s.settings.twoFunctions && g.length > 0
  const count = Math.floor((end - start) / step + 1e-9) + 1
  if (!(count >= 1 && count <= (both ? 30 : 45))) throw new CalcError('Range ERROR')
  const xs = Array.from({ length: count }, (_, i) => Number((start + i * step).toPrecision(14)))
  const cells = xs.map((x) => tableRow(s, x))
  return form('table', null, ['x', 'f(x)', ...(both ? ['g(x)'] : [])], null, cells)
}

export function tableRow(s: State, x: number): Cell[] {
  const [f, g] = s.functions
  const rows = s.settings.twoFunctions && g.length > 0 ? [f, g] : [f]
  return [num(x), ...rows.map((row): Cell => {
    let y = NaN
    try {
      if (!outOfTime()) y = compileRow(row, context(s))(x)
    } catch (e) {
      if (!(e instanceof CalcError)) throw e
    }
    return Number.isFinite(y) && Math.abs(y) < 1e100 ? num(y) : 'error'
  })]
}

/** The answer to a filled form. */
export function solve(s: State, f: Form, back: View): View {
  switch (f.id) {
    case 'simultaneous': {
      const solved = solveLinear(f.cells.map((row) => row.map(realValueOf)))
      if (solved.kind !== 'unique') return answer('\\text{Simultaneous equations}', `\\text{${solved.kind === 'none' ? 'No solution' : 'Infinite solutions'}}`, back)
      return results(null, solved.values.map((v, i) => ({ nameTex: 'xyzt'[i]!, value: exactNum(v) })), back)
    }
    case 'polynomial':
      return polynomial(f, back)
    case 'inequality':
      return inequality(s, f, back)
    case 'ratio': {
      const [a, b, other] = f.cells.map((row) => realValueOf(row[0]!)) as [Real, Real, Real]
      const [top, under] = f.arg === 'xd' ? [a, b] : [b, a]
      if (under.x === 0) throw new CalcError('Math ERROR')
      const product = top.ex && other.ex ? X.mul(top.ex, other.ex) : null
      const value = exactly(product && under.ex ? X.div(product, under.ex) : null, (top.x * other.x) / under.x)
      return results(f.title, [{ nameTex: 'X', value }], back)
    }
    case 'range': {
      const [start, end, step] = inputs(f) as [number, number, number]
      return table(s, start, end, step)
    }
    case 'dist': {
      const kind = f.arg!
      return results(f.title, [{ nameTex: kind === 'inv' ? 'xInv' : 'p', value: decimal(probability(kind, inputs(f))) }], back)
    }
    case 'distParams': {
      const kind = f.arg!
      const given = inputs(f)
      const cells = s.dist.xs.map((row): Cell[] => {
        const x = row[0]!
        try {
          return [x, decimal(probability(kind, [xOf(x) ?? 0, ...given]))]
        } catch (e) {
          if (!(e instanceof CalcError)) throw e
          return [x, 'error']
        }
      })
      return form('table', f.title, ['x', 'P'], null, cells.length ? cells : [[null, null]], kind)
    }
    default:
      return back
  }
}
