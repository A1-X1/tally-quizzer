// Wrong answers found by an independent review, each reproduced by key presses.

import { describe, expect, it } from 'vitest'
import { alevel, graphing, graphState, said } from './calc-keys'
import { graphic } from '../../src/shared/calc/graphic'
import { determinant, inverse } from '../../src/shared/calc/numeric'

const a = (keys: string): string => said(alevel(keys))
const g = (keys: string): string => said(graphing(keys))
const near = (text: string, want: number, figures = 9): void => {
  const m = /^(-?[\d.]+)(?:\{\\times\}10\^\{(-?\d+)\})?$/.exec(text)
  expect(m, text).not.toBeNull()
  const got = Number(m![1]) * 10 ** Number(m![2] ?? 0)
  expect(Math.abs(got / want - 1), `${text} for ${want}`).toBeLessThan(10 ** -figures)
}

describe('C1: derivatives near poles and corners', () => {
  const ddx = (f: string, at: string): string => a(`shift integral ${f} right ${at} =`)
  it('are right where the function is steep', () => {
    near(a('shift integral tan var ) right 89.99 ='), 572957.800948001)
    near(ddx('frac 1 down var right', '0.0001'), -1e8)
    near(ddx('frac 1 down var right', '0.001'), -1e6)
    near(ddx('frac 1 down var right', '0.0005'), -4e6)
    near(ddx('ln var )', '0.001'), 1000)
    near(ddx('sqrt var right', '0.0001'), 50)
    near(ddx('frac 1 down var - 2 right', '2.001'), -1e6)
  })
  it('refuse where there is none', () => {
    expect(ddx('shift sqrt var right', '0')).toBe('Math ERROR')
    expect(ddx('var power 1 / 3 right', '0')).toBe('Math ERROR')
    expect(ddx('sqrt var right', '0')).toBe('Math ERROR')
    expect(ddx('shift open var right', '0')).toBe('Math ERROR')
    expect(ddx('frac 1 down var right', '0')).toBe('Math ERROR')
  })
  it('keep the ordinary ones', () => {
    expect(ddx('var power 3 right', '2')).toBe('12')
    expect(ddx('var square', '0')).toBe('0')
    expect(ddx('shift sqrt var right', '8')).toBe('0.08333333333')
    near(ddx('shift ln var right', '1'), Math.E)
    near(a('shift integral sin var ) right 60 ='), Math.PI / 360)
  })
  it('on the graph trace', () => {
    expect(g('menu 3 1 divide xtt exe f6 f1 0.0001 exe')).toContain('dY/dX=−100000000')
    expect(g('menu 3 tan xtt exe f6 f1 89.99 exe')).toContain('dY/dX=572957.8009')
    expect(g('menu 3 xtt pow 1 frac 3 exe f6 f1')).not.toContain('dY/dX')
  })
})

describe('C2: simultaneous equations with fractions', () => {
  const two = (cells: string): string => a(`menu neg 1 2 ${cells} =`)
  it('are exact', () => {
    expect(two('1/3= 1= 1= 1= 3= 4=')).toContain('No solution')
    expect(two('1/3= 1= 1= 1= 3= 3=')).toContain('Infinite')
    expect(two('1/7= 1= 1= 1= 7= 4=')).toContain('No solution')
    expect(two('1/7= 1= 1= 1= 7= 7=')).toContain('Infinite')
  })
  it('on the graphing model', () => {
    const solve = (cells: string) => graphState(`menu 5 f1 f1 ${cells} f1`)
    expect(solve('1 divide 3 exe 1 exe 1 exe 1 exe 3 exe 4 exe').error).toBe('No Solution')
    expect(solve('1 divide 3 exe 1 exe 1 exe 1 exe 3 exe 3 exe').error).toBe('Infinitely Many Solutions')
  })
  it('with surds', () => {
    expect(two('sqrt 2 = 1= 1= 2= sqrt 2 = sqrt 2 =')).toContain('Infinite')
    expect(two('sqrt 2 = 1= 1= 2= sqrt 2 = 3=')).toContain('No solution')
  })
})

describe('C3: repeated roots', () => {
  const quartic = (c: string): string => a(`menu neg 2 4 ${c} =`)
  const quad = (c: string): string => a(`menu neg 2 2 ${c} =`)
  it('are clean', () => {
    expect(quartic('1= 0= neg 4= 0= 4=')).toBe('x_{1}=\\sqrt{2}; x_{2}=-\\sqrt{2}')
    expect(quartic('1= 0= 2= 0= 1=')).toBe('x_{1}=i; x_{2}=-i')
    expect(quartic('1= neg 6= 11= neg 6= 1=')).toBe('x_{1}=\\frac{3+\\sqrt{5}}{2}; x_{2}=\\frac{3-\\sqrt{5}}{2}')
    expect(quad('1= neg 2 sqrt 2 right = 2=')).toMatch(/^x=\\sqrt\{2\}; /)
    expect(quad('1= neg 2/3= 1/9=')).toMatch(/^x=\\frac\{1\}\{3\}; /)
  })
  it('in inequalities', () => {
    expect(a('menu dms 4 4 1= neg 2= neg 1= 2= 1= =')).toBe('x=\\frac{1-\\sqrt{5}}{2},\\;x=\\frac{1+\\sqrt{5}}{2}')
    expect(a('menu dms 4 4 1= 0= neg 4= 0= 4= =')).toBe('x=-\\sqrt{2},\\;x=\\sqrt{2}')
    expect(a('menu dms 4 3 1= 0= neg 4= 0= 4= =')).toBe('\\text{All real numbers}')
    expect(a('menu dms 4 1 1= 0= neg 4= 0= 4= =')).toBe('x<-\\sqrt{2},\\;-\\sqrt{2}<x<\\sqrt{2},\\;\\sqrt{2}<x')
  })
  it('on the graphing model', () => {
    expect(g('menu 5 f2 f1 1 exe neg 2 shift sq 2 exe 2 exe f1')).toContain('\\sqrt{2}')
  })
})

describe('I1: one key press never takes long', () => {
  const heavy = 'optn f2 f3 xtt right 1 right 100000'
  const quick = (run: () => unknown): void => {
    const from = performance.now()
    run()
    expect(performance.now() - from).toBeLessThan(1000)
  }
  it('table, graph and SolveN of a long sum', () => {
    quick(() => graphing(`menu 4 ${heavy} exe f5 1 exe 200 exe 1 exe exit f6`))
    const table = graphState(`menu 4 ${heavy} exe f5 1 exe 200 exe 1 exe exit f6`)
    graphic.screen(table)
    const from = performance.now()
    graphic.screen(table)
    expect(performance.now() - from).toBeLessThan(50)
    quick(() => graphing(`menu 3 ${heavy} exe f6`))
    quick(() => expect(g(`menu 1 optn f2 f4 xtt minus optn f2 f3 xtt right 1 right 100000 exe`)).toBe('Time Out'))
  })
  it('SOLVE with a long sum', () => {
    // 4 999 950 000 is the right answer, if there is time for it.
    quick(() => expect(a('var - shift var var right 1 right 99999 right shift calc 0= =')).toMatch(/^(Time Out|x=4999950000;.*)$/))
  })
})

describe('I2 and I3: roots and intersections', () => {
  const draw = 'menu 3'
  it('finds close roots', () => {
    const quad = 'lp xtt minus 0.5 rp lp xtt minus 0.51 rp'
    expect(g(`${draw} ${quad} exe f6 f5 f1`)).toContain('X=0.5 ')
    expect(g(`${draw} ${quad} exe f6 f5 f1 right`)).toContain('X=0.51 ')
    expect(g(`menu 1 optn f2 f4 lp xtt minus 1 rp lp xtt minus 1.001 rp exe`)).toBe('x=\\{1,\\,1.001\\}')
  })
  it('puts tangent points exactly', () => {
    expect(g(`${draw} xtt sq exe 2 xtt minus 1 exe f6 f5 f5`)).toBe('X=1 Y=1')
    expect(g(`${draw} xtt sq exe 4 xtt minus 4 exe f6 f5 f5`)).toBe('X=2 Y=4')
  })
})

describe('I4: SOLVE only claims roots that are there', () => {
  it('refuses e^x = 0 and friends', () => {
    expect(a('shift ln var right alpha calc 0 shift calc 0= =')).toBe("Can't solve")
    expect(a('frac 1 down var right alpha calc 0 shift calc 1= =')).toBe("Can't solve")
    expect(g('menu 5 f3 shift ln xtt right shift dot 0 exe exe f6')).toBe("Can't solve")
    expect(g('menu 1 optn f2 f4 shift ln neg xtt sq right exe')).toBe("Can't solve")
  })
  it('still finds double roots and steep ones', () => {
    expect(a('( var - 1 ) square shift calc 0= =')).toContain('x=1;')
    expect(a('1000000000 * ( var - 3 ) shift calc 0= =')).toContain('x=3;')
  })
})

describe('I5 and the small ones', () => {
  it('quadratic regression on small x', () => {
    expect(a('menu 6 3 .001= .002= .003= .004= right up up up up 1= 4= 9= 16= optn 4')).toBe('a=0; b=0; c=1000000')
  })
  it('M1: tiny and lopsided matrices', () => {
    expect(determinant([[1e-13, 0], [0, 1e-13]])).toBe(1e-26)
    expect(determinant([[1e13, 0], [0, 1]])).toBe(1e13)
    expect(inverse([[1e13, 0], [0, 1]])).toEqual([[1e-13, 0], [0, 1]])
    expect(determinant([[1, 2, 3], [4, 5, 6], [7, 8, 9]])).toBe(0)
    expect(determinant([[1 / 3, 1], [1, 3]])).toBe(0)
  })
  it('M2: narrow peaks in wide ranges', () => {
    near(a('integral shift ln neg ( var - 3.3 ) square * 100000 right right 0 right 1000 ='), 0.00560499121639793, 6)
    near(a('integral shift ln neg var square right right neg 10000 right 10000 ='), 1.77245385090552, 8)
  })
  it('M3: polar form of a negative number', () => {
    expect(a('menu 2 neg 1 = optn 5')).toBe('1\\angle 180')
    expect(a('menu 2 neg 1 = optn 5 menu 1 neg 1 =')).toBe('-1')
  })
})

describe('ill-conditioned roots', () => {
  it('are right to the figures shown', () => {
    expect(a('menu neg 2 3 1= neg 3= 3= neg 1.000000000001= =')).toBe('x_{1}=1.0001; x_{2}=0.99995+8.660254038{\\times}10^{-5}i; x_{3}=0.99995-8.660254038{\\times}10^{-5}i')
  })
})
