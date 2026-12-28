// Where the keys of the GCSE and A Level models sit, what is printed on them and above them,
// and which computer keys press them. Six columns by nine rows; the number rows have five wider keys.

import type { KeyDef } from './types'

export const GRID = { cols: 6, rows: 9 }

type More = Partial<KeyDef>
type Spec = [id: string, label: string, look: KeyDef['look'], more?: More]

const key = (row: number, col: number, [id, label, look, more]: Spec): KeyDef => ({ id, label, name: label, row, col, look, ...more })
/** A row of equal keys sharing the grid's six columns. */
const line = (row: number, w: number, keys: Spec[]): KeyDef[] => keys.map((spec, i) => ({ ...key(row, i * w, spec), w }))

const tex = (shift: string): More => ({ shift, shiftTex: true })

const top: KeyDef[] = [
  key(0, 0, ['shift', 'SHIFT', 'shift', { name: 'shift' }]),
  key(0, 1, ['alpha', 'ALPHA', 'alpha', { name: 'alpha' }]),
  key(0, 2.5, ['up', '▲', 'pad', { name: 'up', keys: ['ArrowUp'] }]),
  key(0.5, 2, ['left', '◀', 'pad', { name: 'left', keys: ['ArrowLeft'] }]),
  key(0.5, 3, ['right', '▶', 'pad', { name: 'right', keys: ['ArrowRight'] }]),
  key(1, 2.5, ['down', '▼', 'pad', { name: 'down', keys: ['ArrowDown'] }]),
  key(0, 4, ['menu', 'MENU', 'menu', { name: 'menu', shift: 'SETUP' }]),
  key(0, 5, ['on', 'ON', 'menu', { name: 'on' }])
]

const fraction: Spec = ['frac', '\\frac{\\square}{\\square}', 'function', { tex: true, name: 'fraction', ...tex('\\square\\frac{\\square}{\\square}') }]
const squared: Spec = ['square', 'x^2', 'function', { tex: true, name: 'squared', ...tex('x^3') }]
const power: Spec = ['power', 'x^{\\square}', 'function', { tex: true, name: 'power', keys: ['^'], ...tex('\\sqrt[\\square]{\\square}') }]
const ln: Spec = ['ln', '\\ln', 'function', { tex: true, name: 'natural log', ...tex('e^{\\square}') }]
const variable: Spec = ['var', 'x', 'function', { tex: true, name: 'x', keys: ['x'] }]
const logBase = '\\log_{\\square}\\square'

const trig = (negShift: More): KeyDef[] => line(3, 1, [
  ['neg', '(−)', 'function', { name: 'negative', alpha: 'A', ...negShift }],
  ['dms', '° ′ ″', 'function', { name: 'degrees, minutes, seconds', shift: 'FACT', alpha: 'B' }],
  ['inverse', 'x^{-1}', 'function', { tex: true, name: 'reciprocal', alpha: 'C', ...tex('x!') }],
  ['sin', '\\sin', 'function', { tex: true, name: 'sine', alpha: 'D', keys: ['s'], ...tex('\\sin^{-1}') }],
  ['cos', '\\cos', 'function', { tex: true, name: 'cosine', alpha: 'E', keys: ['c'], ...tex('\\cos^{-1}') }],
  ['tan', '\\tan', 'function', { tex: true, name: 'tangent', alpha: 'F', keys: ['t'], ...tex('\\tan^{-1}') }]
])

const memory = (engShift: string, engAlpha?: string): KeyDef[] => line(4, 1, [
  ['sto', 'STO', 'function', { name: 'store', shift: 'RECALL' }],
  ['eng', 'ENG', 'function', { name: 'engineering', shift: engShift, alpha: engAlpha }],
  ['open', '(', 'function', { name: 'open bracket', keys: ['('], shift: 'Abs' }],
  ['close', ')', 'function', { name: 'close bracket', keys: [')'], shift: ',', alpha: 'x' }],
  ['sd', 'S⇔D', 'function', { name: 'switch fraction and decimal', shift: 'a b/c', alpha: 'y' }],
  ['mplus', 'M+', 'function', { name: 'add to memory', shift: 'M−', alpha: 'M' }]
])

const digit = (d: string, shift?: string): Spec => [d, d, 'number', { keys: [d], shift }]

const numbers = (undo?: string, seven?: string, eight?: string, four?: string, five?: string): KeyDef[] => [
  ...line(5, 1.2, [
    digit('7', seven), digit('8', eight), digit('9', 'RESET'),
    ['del', 'DEL', 'delete', { name: 'delete', keys: ['Backspace'], shift: 'INS', alpha: undo }],
    ['ac', 'AC', 'delete', { name: 'all clear', keys: ['Delete'], shift: 'OFF' }]
  ]),
  ...line(6, 1.2, [
    digit('4', four), digit('5', five), digit('6'),
    ['times', '×', 'operator', { name: 'times', keys: ['*'], shift: 'nPr', alpha: 'GCD' }],
    ['divide', '÷', 'operator', { name: 'divide', keys: ['/'], shift: 'nCr', alpha: 'LCM' }]
  ]),
  ...line(7, 1.2, [
    digit('1'), digit('2'), digit('3'),
    ['plus', '+', 'operator', { name: 'plus', keys: ['+'], shift: 'Pol', alpha: 'Int' }],
    ['minus', '−', 'operator', { name: 'minus', keys: ['-'], shift: 'Rec', alpha: 'Intg' }]
  ]),
  ...line(8, 1.2, [
    digit('0', 'Rnd'),
    ['point', '.', 'number', { name: 'point', keys: ['.'], shift: 'Ran#', alpha: 'RanInt' }],
    ['exp', '×10ˣ', 'number', { name: 'times ten to the power', shift: 'π', alpha: 'e' }],
    ['ans', 'Ans', 'number', { name: 'last answer', shift: '%' }],
    ['eq', '=', 'equals', { name: 'equals', keys: ['Enter', '='], shift: '≈' }]
  ])
]

export const gcseLayout: KeyDef[] = [
  ...top,
  key(1, 0, ['optn', 'OPTN', 'function', { name: 'options' }]),
  key(1, 1, ['cube', 'x^3', 'function', { tex: true, name: 'cubed' }]),
  key(1, 4, ['logb', logBase, 'function', { tex: true, name: 'log to a base' }]),
  key(1, 5, variable),
  ...line(2, 1, [
    fraction,
    ['sqrt', '\\sqrt{\\square}', 'function', { tex: true, name: 'square root', ...tex('\\sqrt[3]{\\square}') }],
    // SHIFT on this one types a recurring decimal; there is a key of its own for cubes.
    ['square', 'x^2', 'function', { tex: true, name: 'squared', shift: 'recur' }],
    power,
    ['log', '\\log', 'function', { tex: true, name: 'log', ...tex('10^{\\square}') }],
    ln
  ]),
  ...trig({}),
  ...memory('←'),
  ...numbers('UNDO')
]

export const alevelLayout: KeyDef[] = [
  ...top,
  key(1, 0, ['optn', 'OPTN', 'function', { name: 'options' }]),
  key(1, 1, ['calc', 'CALC', 'function', { name: 'calculate', shift: 'SOLVE', alpha: '=' }]),
  key(1, 4, ['integral', '\\int_{\\square}^{\\square}', 'function', { tex: true, name: 'integral', ...tex('\\frac{d}{dx}') }]),
  key(1, 5, [variable[0], variable[1], variable[2], { ...variable[3], ...tex('\\Sigma') }]),
  ...line(2, 1, [
    fraction,
    ['sqrt', '\\sqrt{\\square}', 'function', { tex: true, name: 'square root', ...tex('\\sqrt[3]{\\square}') }],
    squared,
    power,
    ['log', logBase, 'function', { tex: true, name: 'log', ...tex('10^{\\square}') }],
    ln
  ]),
  ...trig({ shift: 'log' }),
  ...memory('∠ ←', 'i'),
  ...numbers(undefined, 'CONST', 'CONV', 'MATRIX', 'VECTOR')
]
