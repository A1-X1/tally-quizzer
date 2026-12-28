// Key places of the graphing model. A shifted or ALPHA legend is printed only when it does something.

import type { KeyDef } from '../types'

type More = Partial<KeyDef>

const key = (id: string, label: string, name: string, row: number, col: number, look: KeyDef['look'], more: More = {}): KeyDef => ({
  id, label, name, row, col, look, ...more
})

const line = (row: number, w: number, keys: [string, string, string, KeyDef['look'], More?][]): KeyDef[] =>
  keys.map(([id, label, name, look, more], i) => key(id, label, name, row, i * w, look, { w, ...more }))

const soft: KeyDef[] = (['Trace', 'Zoom', 'V-Win', 'Sketch', 'G-Solv', 'G↔T'] as const).map((shift, i) =>
  key(`f${i + 1}`, `F${i + 1}`, `F${i + 1}`, 0, i, 'soft', { shift, keys: [`F${i + 1}`] })
)

const pad = (id: string, row: number, col: number, arrow: string): KeyDef =>
  key(id, id, id, row, col, 'pad', { keys: [arrow] })

const digit = (d: string, more: More = {}): [string, string, string, KeyDef['look'], More] => [d, d, d, 'number', { keys: [d], ...more }]

const tex = (more: More = {}): More => ({ tex: true, ...more })

export const layout: KeyDef[] = [
  ...soft,
  key('shift', 'SHIFT', 'shift', 1, 0, 'shift'),
  key('optn', 'OPTN', 'options', 1, 1, 'function'),
  key('vars', 'VARS', 'variables', 1, 2, 'function'),
  key('menu', 'MENU', 'main menu', 1, 3, 'menu', { shift: 'SET UP' }),
  pad('up', 1, 4.5, 'ArrowUp'),
  pad('left', 1.5, 4, 'ArrowLeft'),
  pad('right', 1.5, 5, 'ArrowRight'),
  pad('down', 2, 4.5, 'ArrowDown'),
  key('alpha', 'ALPHA', 'alpha', 2, 0, 'alpha', { shift: 'A-LOCK' }),
  key('sq', 'x^2', 'squared', 2, 1, 'function', tex({ shift: '\\sqrt{\\square}', shiftTex: true })),
  key('pow', '\\wedge', 'power', 2, 2, 'function', tex({ shift: '\\sqrt[x]{\\square}', shiftTex: true, keys: ['^'] })),
  key('exit', 'EXIT', 'exit', 2, 3, 'menu', { shift: 'QUIT' }),
  ...line(3, 1, [
    ['xtt', 'X,θ,T', 'variable X, theta or T', 'function', { shift: '∠', alpha: 'A', keys: ['x'] }],
    ['log', '\\log', 'log', 'function', tex({ shift: '10^x', shiftTex: true, alpha: 'B' })],
    ['ln', '\\ln', 'natural log', 'function', tex({ shift: 'e^x', shiftTex: true, alpha: 'C' })],
    ['sin', '\\sin', 'sine', 'function', tex({ shift: '\\sin^{-1}', shiftTex: true, alpha: 'D' })],
    ['cos', '\\cos', 'cosine', 'function', tex({ shift: '\\cos^{-1}', shiftTex: true, alpha: 'E' })],
    ['tan', '\\tan', 'tangent', 'function', tex({ shift: '\\tan^{-1}', shiftTex: true, alpha: 'F' })]
  ]),
  ...line(4, 1, [
    ['frac', '\\frac{\\square}{\\square}', 'fraction', 'function', tex({ shift: '\\square\\frac{\\square}{\\square}', shiftTex: true })],
    ['sd', 'S⇔D', 'switch fraction and decimal', 'function', { shift: 'ab/c' }],
    ['lp', '(', 'open bracket', 'function', { shift: '\\sqrt[3]{\\square}', shiftTex: true, keys: ['('] }],
    ['rp', ')', 'close bracket', 'function', { shift: 'x^{-1}', shiftTex: true, keys: [')'] }],
    ['comma', ',', 'comma', 'function', { keys: [','] }],
    ['store', '→', 'store', 'function']
  ]),
  ...line(5, 1.2, [
    digit('7', { alpha: 'M' }), digit('8'), digit('9'),
    ['del', 'DEL', 'delete', 'delete', { keys: ['Backspace'] }],
    ['ac', 'AC/ON', 'all clear and on', 'delete', { shift: 'OFF', keys: ['Delete'] }]
  ]),
  ...line(6, 1.2, [
    digit('4'), digit('5'), digit('6'),
    ['times', '×', 'times', 'operator', { keys: ['*'] }],
    ['divide', '÷', 'divide', 'operator', { keys: ['/'] }]
  ]),
  ...line(7, 1.2, [
    digit('1'), digit('2', { shift: 'Mat' }), digit('3'),
    ['plus', '+', 'plus', 'operator', { alpha: 'X', keys: ['+'] }],
    ['minus', '−', 'minus', 'operator', { alpha: 'Y', keys: ['-'] }]
  ]),
  ...line(8, 1.2, [
    digit('0', { shift: 'i' }),
    ['dot', '.', 'point', 'number', { shift: '=', keys: ['.'] }],
    ['exp', 'EXP', 'times ten to the power', 'number', { shift: 'π' }],
    ['neg', '(−)', 'negative', 'number', { shift: 'Ans' }],
    ['exe', 'EXE', 'execute', 'equals', { keys: ['Enter'] }]
  ])
]

export const grid = { cols: 6, rows: 9 }
