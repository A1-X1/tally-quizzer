import { describe, expect, it } from 'vitest'
import { effectiveMode, markMatch, markOptionMarks, markQuestion, markShortAnswer } from '../../src/main/marking'
import { describeAnswer, matchesAny, normaliseLogic, parseAnswerSpec, parseRules, readInBase } from '../../src/shared/answers'
import { joinList, splitList } from '../../src/shared/lists'
import { parseScoringWord } from '../../src/shared/types'

// Option ids 1..5 stand for A..E.
const A = 1
const B = 2
const C = 3
const D = 4
const E = 5

describe('scoring modes', () => {
  it('all_or_nothing gives full marks only for exactly the right set', () => {
    expect(markQuestion([A, C], [A, C], 20, 'strict').marksAwarded).toBe(20)
    expect(markQuestion([A, C], [A], 20, 'strict').marksAwarded).toBe(0)
    expect(markQuestion([A, C], [A, C, B], 20, 'strict').marksAwarded).toBe(0)
  })

  it('partial (Moodle-style) gives +marks/k per right tick and −marks/w per wrong tick, floored at 0', () => {
    // k = 2 correct (A, C), w = 3 wrong (B, D, E), 20 marks: +10 per right tick, −6.6667 per wrong one.
    const m = (sel: number[]): number => markQuestion([A, C], sel, 20, 'moodle', 5).marksAwarded
    expect(m([A, C])).toBe(20)
    expect(m([A])).toBe(10)
    expect(m([A, C, B])).toBeCloseTo(13.3333, 4)
    expect(m([A, B])).toBeCloseTo(3.3333, 4)
    expect(m([A, B, D])).toBe(0)
    expect(m([B, D, E])).toBe(0)
    expect(m([])).toBe(0)
    expect(markQuestion([A, C], [A, C, B], 20, 'moodle', 5).isCorrect).toBe(false)
    // 6.67 of 20: one right tick out of three, no wrong ticks.
    expect(markQuestion([A, B, C], [A], 20, 'moodle', 5).marksAwarded).toBeCloseTo(6.6667, 4)
  })

  it('partial on a single-answer question is all or nothing in effect', () => {
    expect(markQuestion([B], [B], 4, 'moodle', 5).marksAwarded).toBe(4)
    expect(markQuestion([B], [C], 4, 'moodle', 5).marksAwarded).toBe(0)
  })

  it('partial with every option correct cannot penalise', () => {
    expect(markQuestion([A, B], [A], 2, 'moodle', 2).marksAwarded).toBe(1)
  })

  it('classic partial is unchanged: (right − wrong) ÷ correct', () => {
    expect(markQuestion([A, C], [A, C, B], 20, 'partial', 5).marksAwarded).toBe(10)
    expect(markQuestion([A, C], [A, B], 20, 'partial', 5).marksAwarded).toBe(0)
  })

  it('custom sums the option marks between 0 and the question marks', () => {
    const marks = new Map([
      [A, 5],
      [B, -5],
      [C, 5],
      [D, -5]
    ])
    expect(markOptionMarks(marks, [A, C], 10).marksAwarded).toBe(10)
    expect(markOptionMarks(marks, [A, B], 10).marksAwarded).toBe(0)
    expect(markOptionMarks(marks, [B, D], 10).marksAwarded).toBe(0)
    expect(markOptionMarks(marks, [A, C, B], 10).marksAwarded).toBe(5)
  })

  it('custom gives full marks when the right options are thirds written as decimals', () => {
    const thirds = (v: number) =>
      new Map([
        [A, v],
        [B, v],
        [C, v],
        [D, -5]
      ])
    for (const v of [3.3333, 3.33]) {
      expect(markOptionMarks(thirds(v), [A, B, C], 10)).toEqual({ marksAwarded: 10, isCorrect: true })
      expect(markOptionMarks(thirds(v), [A, B], 10).isCorrect).toBe(false)
    }
    expect(markOptionMarks(thirds(3.3333), [A, B], 10).marksAwarded).toBe(6.6666)
    expect(markOptionMarks(thirds(3.3), [A, B, C], 10)).toEqual({ marksAwarded: 9.9, isCorrect: false })
  })

  it('a question uses its own scoring, then its option marks, then the attempt’s mode', () => {
    expect(effectiveMode('moodle', false, 'strict')).toBe('moodle')
    expect(effectiveMode('strict', true, 'moodle')).toBe('strict')
    expect(effectiveMode(null, true, 'strict')).toBe('custom')
    expect(effectiveMode(null, false, 'moodle')).toBe('moodle')
    // Custom mode needs option marks; without them the question is all or nothing.
    expect(effectiveMode(null, false, 'custom')).toBe('strict')
    expect(effectiveMode('custom', false, 'moodle')).toBe('strict')
  })

  it('reads the CSV words for each mode', () => {
    expect(parseScoringWord('all_or_nothing')).toBe('strict')
    expect(parseScoringWord('All or nothing')).toBe('strict')
    expect(parseScoringWord('partial')).toBe('moodle')
    expect(parseScoringWord('custom')).toBe('custom')
    expect(parseScoringWord('classic_partial')).toBe('partial')
    expect(parseScoringWord('lenient')).toBeNull()
  })
})

describe('matching questions', () => {
  it('gives one share per item in the partial modes and all or nothing otherwise', () => {
    expect(markMatch([B, A, B], [B, A, B], 3, 'strict')).toEqual({ marksAwarded: 3, isCorrect: true })
    expect(markMatch([B, A, B], [B, A, C], 3, 'strict')).toEqual({ marksAwarded: 0, isCorrect: false })
    expect(markMatch([B, A, B], [B, A, C], 3, 'moodle')).toEqual({ marksAwarded: 2, isCorrect: false })
    expect(markMatch([B, A, B], [B, null, null], 6, 'partial').marksAwarded).toBe(2)
    expect(markMatch([B, A, B], [null, null, null], 3, 'moodle').marksAwarded).toBe(0)
  })
})

describe('short-answer rules', () => {
  it('numeric tolerance: absolute and percentage', () => {
    expect(matchesAny('73.54', ['73.5 tol=0.05'])).toBe(true)
    expect(matchesAny('73.45', ['73.5 tol=0.05'])).toBe(true)
    expect(matchesAny('73.56', ['73.5 tol=0.05'])).toBe(false)
    expect(matchesAny('74.2', ['73.5 tol=1%'])).toBe(true)
    expect(matchesAny('74.3', ['73.5 tol=1%'])).toBe(false)
    expect(matchesAny('74', ['73.5'], 'tol=1')).toBe(true)
  })

  it('units: optional, with or without a space, but never a different unit', () => {
    for (const typed of ['73.5', '73.5 ns', '73.5ns', '73.50 NS']) expect(matchesAny(typed, ['73.5 ns'])).toBe(true)
    expect(matchesAny('73.5 ms', ['73.5 ns'])).toBe(false)
    expect(matchesAny('73.5ns', ['73.5'], 'unit=ns')).toBe(true)
    expect(matchesAny('73.5 cm', ['73.5'])).toBe(false)
  })

  it('bases: case, 0x / h / _16 markers and digit-group spaces are ignored', () => {
    for (const typed of ['B2', 'b2', '0xB2', '0xb2', 'B2h', 'b2_16', 'B2₁₆', '00B2', 'B 2']) {
      expect(matchesAny(typed, ['B2'], 'base=16')).toBe(true)
    }
    expect(matchesAny('0xB3', ['B2'], 'base=16')).toBe(false)
    expect(matchesAny('B2_8', ['B2'], 'base=16')).toBe(false)
    expect(matchesAny('1011 0010', ['10110010_2'])).toBe(true)
    expect(matchesAny('0b10110010', ['10110010'], 'base=2')).toBe(true)
    // An answer written with a marker sets its base.
    expect(matchesAny('b2', ['0xB2'])).toBe(true)
  })

  it('leading zeros are ignored unless the question keeps them', () => {
    expect(matchesAny('101100', ['00101100'], 'base=2')).toBe(true)
    expect(matchesAny('101100', ['00101100'], 'base=2 zeros=keep')).toBe(false)
    expect(matchesAny('0010 1100', ['00101100 base=2 zeros=keep'])).toBe(true)
  })

  it('decimal answers accept a base-10 subscript', () => {
    expect(matchesAny('178₁₀', ['178'])).toBe(true)
    expect(matchesAny('178_10', ['178'])).toBe(true)
    expect(matchesAny('$178_{10}$', ['178'])).toBe(true)
    expect(matchesAny('178', ['178_10'])).toBe(true)
  })

  it('logic notation: every spelling of each connective is the same, spaces ignored', () => {
    const want = '(p ∧ q) → ¬r'
    for (const typed of ['(p^q)->~r', '(p & q) => !r', '(p∧q)→¬r', '( p /\\ q ) -> ¬ r', '(p ∧ q)→ ~r']) {
      expect(matchesAny(typed, [want])).toBe(true)
    }
    expect(matchesAny('p v q', ['p ∨ q'])).toBe(true)
    expect(matchesAny('pvq', ['p ∨ q'])).toBe(true)
    expect(matchesAny('p | q', ['p ∨ q'])).toBe(true)
    expect(matchesAny('p <-> q', ['p ↔ q'])).toBe(true)
    expect(matchesAny('p ∨ q', ['p ∧ q'])).toBe(false)
    expect(normaliseLogic('~(p v q) <-> (~p ^ ~q)')).toBe('¬(p∨q)↔(¬p∧¬q)')
    // Opt in with "logic" for answers written in ASCII only.
    expect(matchesAny('p∨q', ['p v q logic'])).toBe(true)
  })

  it('plain answers still compare as before: numbers as numbers, text ignoring case and spacing', () => {
    expect(markShortAnswer('0.50', ['0.5'], 1).marksAwarded).toBe(1)
    expect(markShortAnswer('  Paris ', ['paris'], 1).marksAwarded).toBe(1)
    expect(markShortAnswer('1/2', ['0.5'], 1).marksAwarded).toBe(0)
  })

  it('reports rules it cannot read, for the validation report', () => {
    expect(parseRules('tol=1% base=16').error).toBeNull()
    expect(parseRules('tolerance=1').error).toMatch(/not a rule/)
    expect(parseRules('base=40').error).toMatch(/2 to 36/)
    expect(parseAnswerSpec('abc tol=0.1').error).toMatch(/only works with a number/)
    expect(parseAnswerSpec('G7 base=16').error).toMatch(/not a number in base 16/)
    expect(readInBase('0x1F', 16)).toBe('1F')
    expect(describeAnswer('73.5 ns tol=0.05')).toBe('73.5 ns (±0.05)')
    expect(describeAnswer('B2', 'base=16')).toBe('B2 (base 16)')
  })
})

describe('semicolon lists', () => {
  it('splits on semicolons, with \\; for a literal one and maths left whole', () => {
    expect(splitList('Right;;Wrong: see notes')).toEqual(['Right', '', 'Wrong: see notes'])
    expect(splitList('Yes\\; it is;No')).toEqual(['Yes; it is', 'No'])
    expect(splitList('$a\\;b$;$x;y$;z')).toEqual(['$a\\;b$', '$x;y$', 'z'])
    expect(splitList(joinList(['a;b', 'c']))).toEqual(['a;b', 'c'])
  })
})
