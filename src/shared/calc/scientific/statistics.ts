// Statistics mode: the data editor, its options menu and the results.

import { CalcError } from '../exact'
import type { Value } from '../evaluate'
import { oneVar, predict, regression, twoVar, type Fit, type RegressionKind } from '../stats'
import { numbered, type Menu } from './menus'
import type { Cell, Form, State, View } from './state'
import { decimal, xOf } from './values'

const MAX_ROWS = 80

export const twoVariable = (s: State): boolean => s.stats.type !== 'one'

export const columnsFor = (s: State): string[] => ['x', ...(twoVariable(s) ? ['y'] : []), ...(s.settings.frequency ? ['Freq'] : [])]

export const blankRow = (width: number): Cell[] => Array<Cell>(width).fill(null)

/** The editor over the data kept, with room to add to it. */
export function editor(s: State): View {
  const columns = columnsFor(s)
  const kept = s.stats.cells.filter((row) => row.length === columns.length && row.some((c) => c !== null))
  const cells = [...kept, blankRow(columns.length)].slice(0, MAX_ROWS)
  const form: Form = { id: 'stats', title: null, columns, heads: null, cells, at: { row: 0, col: 0 }, entry: null }
  return { v: 'form', form }
}

interface Data {
  xs: number[]
  ys: number[]
  freqs: number[] | undefined
}

function data(s: State): Data {
  const width = columnsFor(s).length
  const rows = s.stats.cells.filter((row) => row.length === width && row[0] !== null)
  if (!rows.length) throw new CalcError('Math ERROR')
  const column = (i: number, missing: number): number[] => rows.map((row) => xOf(row[i]!) ?? missing)
  return {
    xs: column(0, 0),
    ys: twoVariable(s) ? column(1, 0) : [],
    freqs: s.settings.frequency ? column(width - 1, 1) : undefined
  }
}

const fit = (s: State): Fit => {
  const d = data(s)
  return regression(s.stats.type as RegressionKind, d.xs, d.ys, d.freqs)
}

type Named = [label: string, tex: string, value: number | null]

function summary(s: State): Named[] {
  const d = data(s)
  const one = (name: 'x' | 'y', o: ReturnType<typeof oneVar>): Named[] => [
    [`x̄`.replace('x', name), `\\bar{${name}}`, o.mean], [`Σ${name}`, `\\Sigma ${name}`, o.sum], [`Σ${name}²`, `\\Sigma ${name}^{2}`, o.sumSquares],
    [`σ${name}`, `\\sigma ${name}`, o.sigma], [`s${name}`, `s${name}`, o.s]
  ]
  if (!twoVariable(s)) {
    const o = oneVar(d.xs, d.freqs)
    const [mean, sum, squares, sigma, sample] = one('x', o) as [Named, Named, Named, Named, Named]
    return [mean, sum, squares, sigma, sample, ['n', 'n', o.n], ['min(x)', '\\text{min}(x)', o.min], ['Q₁', 'Q_{1}', o.q1], ['Med', '\\text{Med}', o.median], ['Q₃', 'Q_{3}', o.q3], ['max(x)', '\\text{max}(x)', o.max]]
  }
  const t = twoVar(d.xs, d.ys, d.freqs)
  return [['n', 'n', t.n], ...one('x', t.x), ...one('y', t.y), ['Σxy', '\\Sigma xy', t.sumProducts], ['Σx³', '\\Sigma x^{3}', t.sumCubes], ['Σx²y', '\\Sigma x^{2}y', t.sumSquaresY], ['Σx⁴', '\\Sigma x^{4}', t.sumFourths], ['min(x)', '\\text{min}(x)', t.x.min], ['max(x)', '\\text{max}(x)', t.x.max], ['min(y)', '\\text{min}(y)', t.y.min], ['max(y)', '\\text{max}(y)', t.y.max]]
}

function coefficients(s: State): Named[] {
  const f = fit(s)
  const list: Named[] = [['a', 'a', f.a], ['b', 'b', f.b]]
  if (f.c !== undefined) list.push(['c', 'c', f.c])
  if (f.r !== null) list.push(['r', 'r', f.r])
  return list
}

const lines = (list: Named[]): { nameTex: string; value: Value }[] =>
  list.flatMap(([, nameTex, v]) => (v === null ? [] : [{ nameTex, value: decimal(v) }]))

export function results(s: State, which: 'summary' | 'regression', back: View): View {
  const title = which === 'regression' ? 'Regression' : twoVariable(s) ? '2-Variable' : '1-Variable'
  return { v: 'results', title, lines: lines(which === 'regression' ? coefficients(s) : summary(s)), at: 0, form: 0, back }
}

export function estimate(s: State, x: number): number {
  return predict(fit(s), x)
}

export function statisticsMenu(s: State, which: 'options' | 'variables' = 'options'): Menu {
  if (which === 'variables') {
    let list: Named[] = []
    try {
      list = [...summary(s), ...(twoVariable(s) ? coefficients(s) : [])]
    } catch (e) {
      if (!(e instanceof CalcError)) throw e
    }
    const items = list.flatMap(([label, , v]) => (v === null ? [] : [{ label, v }]))
    return {
      title: items.length ? 'Variables' : 'No data',
      columns: 2,
      items: items.map(({ label, v }, i) => ({ key: i < 9 ? String(i + 1) : '·', label, action: `value:${v}` }))
    }
  }
  const list: [string, string][] = [['Select type', 'menu:statsType'], ['Editor', 'stats:editor'], [twoVariable(s) ? '2-Variable calc' : '1-Variable calc', 'stats:summary']]
  if (twoVariable(s)) list.push(['Regression calc', 'stats:regression'])
  list.push(['Variables', 'menu:statsVariables'])
  if (twoVariable(s)) list.push(['Estimate ŷ', 'stats:estimate'])
  return { title: 'Statistics', columns: 1, items: numbered(list) }
}
