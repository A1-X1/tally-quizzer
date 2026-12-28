// The calculator behind each model. The machine here is a small stand-in (four operations and
// one screen of each kind behind MENU) until the real ones replace it in `machineFor`.
import { alevelMachine, gcseMachine } from '../../../../shared/calc/scientific'
import { CURSOR_CLASS, type CalcModel, type KeyDef, type Machine, type Screen } from '../../../../shared/calc/types'

interface Demo {
  input: string
  result: string | null
  error: string | null
  shift: boolean
  view: number
}

const k = (id: string, label: string, row: number, col: number, look: KeyDef['look'], more: Partial<KeyDef> = {}): KeyDef => ({
  id,
  label,
  name: label,
  row,
  col,
  look,
  ...more
})

/** A row of equal keys sharing the grid's six columns. */
const line = (row: number, w: number, keys: [string, string, KeyDef['look'], Partial<KeyDef>?][]): KeyDef[] =>
  keys.map(([id, label, look, more], i) => k(id, label, row, i * w, look, { w, ...more }))

const digit = (d: string, shift?: string): [string, string, KeyDef['look'], Partial<KeyDef>] => [d, d, 'number', { keys: [d], shift }]

const functions: KeyDef[] = [
  k('shift', 'SHIFT', 0, 0, 'shift', { name: 'shift' }),
  k('alpha', 'ALPHA', 0, 1, 'alpha', { name: 'alpha' }),
  k('up', '▲', 0, 2.5, 'pad', { name: 'up', keys: ['ArrowUp'] }),
  k('left', '◀', 0.5, 2, 'pad', { name: 'left', keys: ['ArrowLeft'] }),
  k('right', '▶', 0.5, 3, 'pad', { name: 'right', keys: ['ArrowRight'] }),
  k('down', '▼', 1, 2.5, 'pad', { name: 'down', keys: ['ArrowDown'] }),
  k('menu', 'MENU', 0, 4, 'menu', { name: 'menu', shift: 'SET UP' }),
  k('on', 'ON', 0, 5, 'menu', { name: 'on' }),
  k('optn', 'OPTN', 1, 0, 'function', { name: 'options', shift: 'QR' }),
  k('calc', 'CALC', 1, 1, 'function', { name: 'calculate', shift: 'SOLVE' }),
  k('integral', '\\int_{\\square}^{\\square}', 1, 4, 'function', { tex: true, name: 'integral', shift: '\\frac{d}{dx}', shiftTex: true }),
  k('var', 'x', 1, 5, 'function', { tex: true, name: 'x', shift: '\\Sigma', shiftTex: true }),
  ...line(2, 1, [
    ['frac', '\\frac{\\square}{\\square}', 'function', { tex: true, name: 'fraction', shift: 'a b/c' }],
    ['sqrt', '\\sqrt{\\square}', 'function', { tex: true, name: 'square root', shift: '\\sqrt[3]{\\square}', shiftTex: true }],
    ['square', 'x^2', 'function', { tex: true, name: 'squared', shift: 'x^3', shiftTex: true }],
    ['power', 'x^{\\square}', 'function', { tex: true, name: 'power', shift: '\\sqrt[\\square]{\\square}', shiftTex: true }],
    ['log', '\\log', 'function', { tex: true, name: 'log', shift: '10^x', shiftTex: true }],
    ['ln', '\\ln', 'function', { tex: true, name: 'natural log', shift: 'e^x', shiftTex: true, alpha: 't' }]
  ]),
  ...line(3, 1, [
    ['neg', '(-)', 'function', { name: 'negative', shift: 'log', alpha: 'A' }],
    ['dms', '° ′ ″', 'function', { name: 'degrees, minutes, seconds', shift: 'FACT', alpha: 'B' }],
    ['inverse', 'x^{-1}', 'function', { tex: true, name: 'reciprocal', shift: 'x!', shiftTex: true, alpha: 'C' }],
    ['sin', '\\sin', 'function', { tex: true, name: 'sine', shift: '\\sin^{-1}', shiftTex: true, alpha: 'D' }],
    ['cos', '\\cos', 'function', { tex: true, name: 'cosine', shift: '\\cos^{-1}', shiftTex: true, alpha: 'E' }],
    ['tan', '\\tan', 'function', { tex: true, name: 'tangent', shift: '\\tan^{-1}', shiftTex: true, alpha: 'F' }]
  ]),
  ...line(4, 1, [
    ['sto', 'STO', 'function', { name: 'store', shift: 'RECALL' }],
    ['eng', 'ENG', 'function', { name: 'engineering', shift: '←' }],
    ['open', '(', 'function', { name: 'open bracket', keys: ['('] }],
    ['close', ')', 'function', { name: 'close bracket', keys: [')'], alpha: 'x' }],
    ['sd', 'S⇔D', 'function', { name: 'switch fraction and decimal', alpha: 'y' }],
    ['mplus', 'M+', 'function', { name: 'add to memory', shift: 'M−', alpha: 'M' }]
  ])
]

const numbers: KeyDef[] = [
  ...line(5, 1.2, [digit('7', 'CONST'), digit('8', 'CONV'), digit('9', 'RESET'), ['del', 'DEL', 'delete', { name: 'delete', keys: ['Backspace'], shift: 'INS' }], ['ac', 'AC', 'delete', { name: 'all clear', keys: ['Delete'], shift: 'OFF' }]]),
  ...line(6, 1.2, [digit('4'), digit('5'), digit('6'), ['times', '×', 'operator', { name: 'times', keys: ['*', 'x'], shift: 'nPr' }], ['divide', '÷', 'operator', { name: 'divide', keys: ['/'], shift: 'nCr' }]]),
  ...line(7, 1.2, [digit('1'), digit('2'), digit('3'), ['plus', '+', 'operator', { name: 'plus', keys: ['+'], shift: 'Pol' }], ['minus', '−', 'operator', { name: 'minus', keys: ['-'], shift: 'Rec' }]]),
  ...line(8, 1.2, [digit('0', 'Rnd'), ['point', '.', 'number', { name: 'point', keys: ['.'], shift: 'Ran#' }], ['exp', '×10ˣ', 'number', { name: 'times ten to the power', shift: 'π', alpha: 'e' }], ['ans', 'Ans', 'number', { name: 'last answer', shift: '%' }], ['eq', '=', 'equals', { name: 'equals', keys: ['Enter', '='], shift: '≈' }]])
]

const soft: KeyDef[] = [1, 2, 3, 4, 5, 6].map((n) => k(`f${n}`, `F${n}`, 0, n - 1, 'soft', { keys: [`F${n}`] }))

const SIGNS: Record<string, string> = { plus: '+', minus: '-', times: '×', divide: '÷', point: '.', neg: '-', open: '(', close: ')' }

/** Sums of products of numbers: enough to show the screen working. */
function solve(input: string): number | null {
  const terms = input.match(/[+-]?[^+-]+/g)
  if (!terms || terms.join('') !== input) return null
  let sum = 0
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1
    const parts = term.replace(/^[+-]/, '').split(/([×÷])/)
    let value = Number(parts[0])
    for (let i = 1; i < parts.length; i += 2) value = parts[i] === '×' ? value * Number(parts[i + 1]) : value / Number(parts[i + 1])
    sum += sign * value
  }
  return Number.isFinite(sum) ? sum : null
}

function press(s: Demo, key: string): Demo {
  if (key === 'shift') return { ...s, shift: !s.shift }
  const next = { ...s, shift: false }
  if (key === 'menu') return { ...next, view: (s.view + 1) % 5 }
  if (key === 'ac' || key === 'on') return { ...next, input: '', result: null, error: null, view: 0 }
  if (key === 'del') return { ...next, input: s.input.slice(0, -1), result: null, error: null }
  if (key === 'eq') {
    const value = solve(s.input)
    return value === null ? { ...next, result: null, error: 'Syntax ERROR' } : { ...next, result: String(Number(value.toPrecision(10))), error: null }
  }
  const typed = /^[0-9]$/.test(key) ? key : SIGNS[key]
  if (!typed) return next
  const fresh = s.result !== null && /^[0-9.]$/.test(typed)
  return { ...next, input: (fresh ? '' : s.input) + typed, result: null, error: null }
}

function screen(s: Demo, softLabels?: string[]): Screen {
  const indicators = [...(s.shift ? ['S'] : []), 'D', 'Math']
  const common = { indicators, soft: softLabels }
  if (s.view === 1) {
    const items = ['Calculate', 'Statistics', 'Table', 'Equation'].map((label, i) => ({ key: String(i + 1), label, on: i === 0 }))
    return { kind: 'menu', ...common, title: 'Main menu', items, columns: 2 }
  }
  if (s.view === 2) {
    const rows = ['1', '2', '3'].map((head, i) => ({ head, cells: [String(i + 1), String((i + 1) ** 2)] }))
    return { kind: 'grid', ...common, title: null, columns: ['x', 'f(x)'], rows, at: { row: 1, col: 0 }, entryTex: '2' }
  }
  if (s.view === 3) {
    const lines = [
      { nameTex: 'x_1', valueTex: '2' },
      { nameTex: 'x_2', valueTex: '-\\frac{3}{2}' }
    ]
    return { kind: 'results', ...common, title: 'ax² + bx + c = 0', lines, at: 0 }
  }
  if (s.view === 4) return { kind: 'graph', ...common, plot: null, message: null }
  const tex = s.input.replace(/×/g, '\\times ').replace(/÷/g, '\\div ')
  return {
    kind: 'calc',
    ...common,
    inputTex: `${tex}\\htmlClass{${CURSOR_CLASS}}{\\vert}`,
    resultTex: s.result,
    error: s.error
  }
}

function demo(model: CalcModel): Machine<Demo> {
  const graphic = model === 'graphic'
  const layout = [...functions, ...numbers]
  return {
    model,
    layout: graphic ? [...soft, ...layout.map((key) => ({ ...key, row: key.row + 1 }))] : layout,
    grid: { cols: 6, rows: graphic ? 10 : 9 },
    init: () => ({ input: '', result: null, error: null, shift: false, view: 0 }),
    press,
    screen: (s) => screen(s, graphic ? ['SEL', 'DEL', 'TYPE', 'STYL', 'GMEM', 'DRAW'] : undefined)
  }
}

const machines: Partial<Record<CalcModel, Machine<unknown>>> = {
  gcse: gcseMachine as Machine<unknown>,
  alevel: alevelMachine as Machine<unknown>
}

export function machineFor(model: CalcModel): Machine<unknown> {
  return (machines[model] ??= demo(model))
}
