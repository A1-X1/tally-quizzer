// Every list the calculator offers: what is on it, and the action each line stands for.

import { CONSTANTS, CONVERSIONS, ENGINEER_SYMBOLS } from './tables'
import { statisticsMenu } from './statistics'
import type { ModeId, Model, State } from './state'

export interface Menu {
  title: string | null
  columns: number
  items: { key: string; label: string; action: string; on?: boolean }[]
}

const NUMBERS = '123456789'
const LETTER_KEYS = 'ABCDEF'

/** Items numbered 1 to 9 then A, B, …, from [label, action] pairs. */
export const numbered = (list: [string, string][]): Menu['items'] =>
  list.map(([label, action], i) => ({ key: (NUMBERS + LETTER_KEYS)[i] ?? '0', label, action }))

const menu = (title: string | null, list: [string, string][], columns = 1): Menu => ({ title, columns, items: numbered(list) })

type ModeEntry = [key: string, label: string, mode: ModeId]
const MODES: Record<Model, ModeEntry[]> = {
  gcse: [['1', 'Calculate', 'calc'], ['2', 'Statistics', 'stats'], ['3', 'Table', 'table'], ['4', 'Ratio', 'ratio']],
  // Numbered as on the real keypad menu, without the two modes this one leaves out.
  alevel: [
    ['1', 'Calculate', 'calc'], ['2', 'Complex', 'complex'], ['3', 'Base-N', 'base'], ['4', 'Matrix', 'matrix'],
    ['5', 'Vector', 'vector'], ['6', 'Statistics', 'stats'], ['7', 'Distribution', 'dist'], ['9', 'Table', 'table'],
    ['A', 'Equation/Func', 'equation'], ['B', 'Inequality', 'inequality'], ['D', 'Ratio', 'ratio']
  ]
}

const HYPERBOLIC: [string, string][] = ['sinh', 'cosh', 'tanh', 'sinh⁻¹', 'cosh⁻¹', 'tanh⁻¹'].map((label, i) =>
  [label, `token:${['sinh(', 'cosh(', 'tanh(', 'asinh(', 'acosh(', 'atanh('][i]}`])
const COMMON: [string, string][] = [['Hyperbolic', 'menu:hyperbolic'], ['Angle unit', 'menu:angleSymbols'], ['Engineer symbol', 'menu:engineer']]

export const DISTRIBUTIONS: [kind: string, label: string][] = [
  ['npd', 'Normal PD'], ['ncd', 'Normal CD'], ['inv', 'Inverse Normal'], ['bpd', 'Binomial PD'],
  ['bcd', 'Binomial CD'], ['ppd', 'Poisson PD'], ['pcd', 'Poisson CD']
]
export const INEQUALITY_SIGNS = ['>', '<', '>=', '<=']

const names = (kind: 'Mat' | 'Vct', act: string): [string, string][] => ['A', 'B', 'C', 'D'].map((n) => [`${kind}${n}`, `${act}:${n}`])
const tokens = (kind: 'Mat' | 'Vct'): [string, string][] => ['A', 'B', 'C', 'D'].map((n) => [`${kind}${n}`, `token:${kind}${n}`])
const sizes = (action: string, from: number, to: number, what: string): Menu['items'] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ key: String(from + i), label: `${from + i} ${what}`, action: `${action}:${from + i}` }))

function options(s: State, model: Model): Menu {
  switch (s.mode) {
    case 'complex':
      return menu(null, [['Argument', 'token:Arg('], ['Conjugate', 'token:Conjg('], ['Real part', 'token:Re('], ['Imaginary part', 'token:Im('], ['▸r∠θ', 'show:polar'], ['▸a+bi', 'show:rect'], ...COMMON], 2)
    case 'base':
      return menu(null, [['and', 'token:and'], ['or', 'token:or'], ['xor', 'token:xor'], ['xnor', 'token:xnor'], ['Not', 'token:Not('], ['Neg', 'token:Neg(']], 2)
    case 'matrix':
      return menu(null, [['Define matrix', 'menu:defineMatrix'], ['Edit matrix', 'menu:editMatrix'], ...tokens('Mat'), ['MatAns', 'token:MatAns'], ['Determinant', 'token:Det('], ['Transpose', 'token:Trn('], ['Identity', 'token:Identity(']], 2)
    case 'vector':
      return menu(null, [['Define vector', 'menu:defineVector'], ['Edit vector', 'menu:editVector'], ...tokens('Vct'), ['VctAns', 'token:VctAns'], ['Dot product', 'token:·'], ['Angle', 'token:Angle('], ['Unit vector', 'token:UnitV(']], 2)
    case 'stats':
      return statisticsMenu(s)
    default:
      return menu(null, model === 'gcse' ? [...COMMON, ['Numeric', 'menu:numeric']] : COMMON)
  }
}

export function menuFor(s: State, model: Model): Menu {
  const { id, arg } = s.menu!
  const set = s.settings
  const on = (items: Menu['items'], action: string): Menu['items'] => items.map((i) => ({ ...i, on: i.action === action }))
  switch (id) {
    case 'main':
      return { title: 'Menu', columns: 2, items: MODES[model].map(([key, label, mode]) => ({ key, label, action: `mode:${mode}` })) }
    case 'setup': {
      const list: [string, string][] = [['Input/Output', 'menu:output'], ['Angle unit', 'menu:angle'], ['Number format', 'menu:format'], ['Fraction result', 'menu:fraction']]
      if (model === 'alevel') list.push(['Complex', 'menu:complex'])
      list.push(['Statistics', 'menu:frequency'], ['Table', 'menu:functions'])
      return menu('Setup', list)
    }
    case 'output':
      return menu('Input/Output', [['MathI/MathO', 'output:math'], ['MathI/DecimalO', 'output:decimal']])
    case 'angle':
      return menu('Angle unit', [['Degree', 'angle:deg'], ['Radian', 'angle:rad'], ['Gradian', 'angle:gra']])
    case 'format':
      return menu('Number format', [['Fix', 'menu:fix'], ['Sci', 'menu:sci'], ['Norm', 'menu:norm']])
    case 'fix':
    case 'sci':
      return { title: id === 'fix' ? 'Fix 0 to 9' : 'Sci 0 to 9', columns: 5, items: Array.from({ length: 10 }, (_, n) => ({ key: String(n), label: '', action: `${id}:${n}` })) }
    case 'norm':
      return menu('Norm 1 or 2', [['Norm1', 'norm:1'], ['Norm2', 'norm:2']])
    case 'fraction':
      return menu('Fraction result', [['ab/c', 'fraction:ab/c'], ['d/c', 'fraction:d/c']])
    case 'complex':
      return menu('Complex', [['a+bi', 'complex:rect'], ['r∠θ', 'complex:polar']])
    case 'frequency': {
      const m = menu('Frequency', [['On', 'frequency:on'], ['Off', 'frequency:off']])
      return { ...m, items: on(m.items, `frequency:${set.frequency ? 'on' : 'off'}`) }
    }
    case 'functions':
      return menu('Table', [['f(x)', 'functions:1'], ['f(x), g(x)', 'functions:2']])
    case 'reset':
      return menu('Reset', [['Setup data', 'menu:confirm:setup'], ['Memory', 'menu:confirm:memory'], ['Initialise all', 'menu:confirm:all']])
    case 'confirm':
      return menu('Reset? AC: cancel', [['Yes', `reset:${arg}`]])
    case 'options':
      return options(s, model)
    case 'hyperbolic':
      return menu(null, HYPERBOLIC, 2)
    case 'angleSymbols':
      return menu(null, [['° (degrees)', 'token:°'], ['r (radians)', 'token:ʳ'], ['g (gradians)', 'token:ᵍ']])
    case 'numeric':
      return menu(null, [['GCD', 'token:GCD('], ['LCM', 'token:LCM('], ['Int', 'token:Int('], ['Intg', 'token:Intg('], ['Abs', 'template:abs']], 2)
    case 'engineer':
      return menu('Engineer symbol', ENGINEER_SYMBOLS.map(([label], i) => [label, `engineer:${i}`]), 3)
    case 'recall':
      return {
        title: 'Recall',
        columns: 1,
        items: ['A', 'B', 'C', 'D', 'E', 'F', 'M', 'x', 'y'].map((name) => ({ key: name, label: `${name} = ${s.vars[name] ? recallText(s, name) : '0'}`, action: `token:${name}` }))
      }
    case 'constants':
      return menu('Constants', CONSTANTS.map((c, i) => [c.title, `menu:constant:${i}`]))
    case 'constant':
      return menu(CONSTANTS[Number(arg)]!.title, CONSTANTS[Number(arg)]!.items.map(([label], i) => [label, `constant:${arg}.${i}`]))
    case 'conversions':
      return menu('Conversions', CONVERSIONS.map((c, i) => [c.title, `menu:conversion:${i}`]))
    case 'conversion':
      return menu(CONVERSIONS[Number(arg)]!.title, CONVERSIONS[Number(arg)]!.items.map(([label], i) => [label, `convert:${arg}.${i}`]), 2)
    case 'defineMatrix':
      return menu('Define matrix', names('Mat', 'menu:rows'))
    case 'editMatrix':
      return menu('Edit matrix', names('Mat', 'matrix'))
    case 'rows':
      return { title: `Mat${arg}: rows`, columns: 2, items: sizes(`menu:cols:${arg}`, 1, 4, 'rows') }
    case 'cols':
      return { title: `Mat${arg!.split('.')[0]}: columns`, columns: 2, items: sizes(`size:${arg}`, 1, 4, 'columns') }
    case 'defineVector':
      return menu('Define vector', names('Vct', 'menu:dimension'))
    case 'editVector':
      return menu('Edit vector', names('Vct', 'vector'))
    case 'dimension':
      return { title: `Vct${arg}: dimension`, columns: 2, items: sizes(`vectorSize:${arg}`, 2, 3, 'entries') }
    case 'statsType': {
      const list: [string, string][] = [['1-Variable', 'type:one'], ['y=a+bx', 'type:linear'], ['y=a+bx+cx²', 'type:quadratic'], ['y=a+b·ln(x)', 'type:log'], ['y=a·e^(bx)', 'type:exponential'], ['y=a·b^x', 'type:abExponential'], ['y=a·x^b', 'type:power'], ['y=a+b/x', 'type:inverse']]
      return menu('Statistics', list, 2)
    }
    case 'statsVariables':
      return statisticsMenu(s, 'variables')
    case 'dist':
      return menu('Distribution', DISTRIBUTIONS.map(([kind, label]) => [label, /^[bp]/.test(kind) ? `menu:distInput:${kind}` : `dist:${kind}.variable`]))
    case 'distInput':
      return menu(DISTRIBUTIONS.find(([k]) => k === arg)![1], [['List', `dist:${arg}.list`], ['Variable', `dist:${arg}.variable`]])
    case 'equation':
      return menu('Equation/Func', [['Simultaneous equations', 'menu:unknowns'], ['Polynomial', 'menu:degree']])
    case 'unknowns':
      return { title: 'Number of unknowns', columns: 1, items: sizes('simultaneous', 2, 4, 'unknowns') }
    case 'degree':
      return { title: 'Polynomial degree', columns: 1, items: sizes('polynomial', 2, 4, '').map((i) => ({ ...i, label: polynomialText(Number(i.key)) })) }
    case 'inequality':
      return { title: 'Inequality degree', columns: 1, items: sizes('menu:sign', 2, 4, '').map((i) => ({ ...i, label: polynomialText(Number(i.key)) })) }
    case 'sign': {
      const lhs = polynomialText(Number(arg))
      return menu(null, INEQUALITY_SIGNS.map((sign, i) => [`${lhs}${sign.replace('>=', '≥').replace('<=', '≤')}0`, `inequality:${arg}.${i}`]))
    }
    case 'ratio':
      return menu('Ratio', [['A:B=X:D', 'ratio:xd'], ['A:B=C:X', 'ratio:cx']])
    default:
      return menu(null, [])
  }

}

export const polynomialText = (degree: number): string => ['ax²+bx+c', 'ax³+bx²+cx+d', 'ax⁴+bx³+cx²+dx+e'][degree - 2]!

function recallText(s: State, name: string): string {
  const v = s.vars[name]!
  if (v.kind !== 'num') return ''
  return String(Number(v.re.x.toPrecision(10))) + (v.im ? ` + ${Number(v.im.x.toPrecision(10))}i` : '')
}
