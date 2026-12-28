// What the display shows for a state.

import { toTex } from '../editor'
import { formatDms, formatEng, forms } from '../format'
import type { Screen } from '../types'
import { menuFor } from './menus'
import type { Line, Model, State } from './state'
import { cellText, formatSettings, valueTex } from './values'

const BASE_NAMES = { dec: 'Dec', hex: 'Hex', bin: 'Bin', oct: 'Oct' }

function indicators(s: State): string[] {
  const m = s.vars.M
  const n = s.settings.notation.mode
  return [
    ...(s.shift ? ['S'] : []),
    ...(s.alpha ? ['A'] : []),
    ...(s.storing ? ['STO'] : []),
    ...(m?.kind === 'num' && (m.re.x !== 0 || m.im) ? ['M'] : []),
    ...(s.overwrite ? ['INS'] : []),
    ...(s.mode === 'base' ? [BASE_NAMES[s.base]] : [{ deg: 'D', rad: 'R', gra: 'G' }[s.settings.angle]]),
    ...(n === 'fix' ? ['FIX'] : n === 'sci' ? ['SCI'] : []),
    ...(s.mode === 'complex' ? ['i'] : []),
    ...(s.mode === 'base' ? [] : ['Math'])
  ]
}

function lineResult(s: State, line: Line): string | null {
  const { value, show } = line
  if (!value) return null
  if (value.kind === 'num') {
    if (show.as === 'eng') return formatEng(value.re.x, show.exponent)
    if (show.as === 'dms') return value.dms ? forms(value, formatSettings(s))[1]!.tex : formatDms(value.re.x)
    if (show.as === 'fact') return show.tex
  }
  const all = forms(value, formatSettings(s))
  return all[show.as === 'form' ? show.index % all.length : 0]!.tex
}

export function screen(s: State, model: Model): Screen {
  if (!s.on) return { kind: 'off' }
  const shared = { indicators: indicators(s) }
  if (s.menu) {
    const menu = menuFor(s, model)
    const at = s.menu.at
    return {
      kind: 'menu', ...shared, title: menu.title, columns: menu.columns,
      items: menu.items.map((item, i) => ({ key: item.key, label: item.label, ...(i === at ? { on: true } : {}) }))
    }
  }
  const calc = (inputTex: string, resultTex: string | null, error: string | null = null): Screen =>
    ({ kind: 'calc', ...shared, inputTex, resultTex, error })
  const { view } = s
  switch (view.v) {
    case 'line': {
      const { line } = s
      const note = line.note ? `\\;\\text{\\tiny ${line.note.replace('→', '}\\tiny\\to\\text{\\tiny ').replace('−', '-')}}` : ''
      return calc(toTex(line.edit, { cursor: !line.value && !line.error }) + note, lineResult(s, line), line.error)
    }
    case 'function':
      return calc(`${view.which ? 'g' : 'f'}(x)=${toTex(view.edit, { cursor: true })}`, null)
    case 'prompt': {
      const name = view.names[view.at]!
      const kept = s.vars[name]
      const typed = view.entry ? toTex(view.entry, { cursor: true }) : kept ? valueTex(s, kept) : '0'
      return calc(view.expr.length ? toTex({ root: view.expr, path: [], pos: 0 }, { cursor: false }) : '', `${name}=${typed}`)
    }
    case 'answer':
      return calc(view.inputTex, view.resultTex, view.error)
    case 'results': {
      const lines = view.lines.map((l) => {
        const all = forms(l.value, formatSettings(s))
        return { nameTex: l.nameTex, valueTex: all[view.form % all.length]!.tex }
      })
      return { kind: 'results', ...shared, title: view.title, lines, at: view.at }
    }
    case 'form': {
      const { form } = view
      const current = form.cells[form.at.row]?.[form.at.col]
      return {
        kind: 'grid', ...shared, title: form.title, columns: form.columns,
        rows: form.cells.map((row, i) => ({ head: form.heads?.[i] ?? String(i + 1), cells: row.map((c) => cellText(s, c)) })),
        at: form.at,
        entryTex: form.entry ? toTex(form.entry, { cursor: true }) : current && current !== 'error' ? valueTex(s, current) : null
      }
    }
  }
}
