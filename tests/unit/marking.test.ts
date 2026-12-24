import { describe, expect, it } from 'vitest'
import { answerMatches, markOptionMarks, markQuestion, markShortAnswer, percentage, shuffle } from '../../src/main/marking'

describe('strict marking', () => {
  it('gives full marks only for the exact selection', () => {
    expect(markQuestion([1], [1], 1, 'strict')).toEqual({ marksAwarded: 1, isCorrect: true })
    expect(markQuestion([1], [2], 1, 'strict')).toEqual({ marksAwarded: 0, isCorrect: false })
    expect(markQuestion([1, 3, 5], [1, 3, 5], 2, 'strict')).toEqual({ marksAwarded: 2, isCorrect: true })
    expect(markQuestion([1, 3, 5], [1, 3], 2, 'strict').marksAwarded).toBe(0)
    expect(markQuestion([1, 3, 5], [1, 3, 5, 2], 2, 'strict').marksAwarded).toBe(0)
  })

  it('scores an unanswered question as zero', () => {
    expect(markQuestion([1], [], 3, 'strict')).toEqual({ marksAwarded: 0, isCorrect: false })
  })

  it('ignores selection order and duplicates', () => {
    expect(markQuestion([1, 3], [3, 1, 3], 1, 'strict').isCorrect).toBe(true)
  })
})

describe('partial marking', () => {
  // max(0, (correct selected - incorrect selected) / total correct) × marks
  it('follows the formula', () => {
    expect(markQuestion([1, 3, 5], [1, 3, 5], 3, 'partial')).toEqual({ marksAwarded: 3, isCorrect: true })
    expect(markQuestion([1, 3, 5], [1, 3], 3, 'partial').marksAwarded).toBe(2)
    expect(markQuestion([1, 3, 5], [1, 3, 2], 3, 'partial').marksAwarded).toBe(1)
    expect(markQuestion([1, 3, 5], [1], 2, 'partial').marksAwarded).toBeCloseTo(0.6667, 4)
    expect(markQuestion([1, 3], [1, 2], 2, 'partial').marksAwarded).toBe(0)
  })

  it('never goes below zero', () => {
    expect(markQuestion([1], [2, 3, 4], 2, 'partial').marksAwarded).toBe(0)
  })

  it('marks only an exact selection as correct', () => {
    expect(markQuestion([1, 3, 5], [1, 3], 3, 'partial').isCorrect).toBe(false)
  })

  it('reduces to strict marking for single-answer questions', () => {
    expect(markQuestion([2], [2], 1, 'partial').marksAwarded).toBe(1)
    expect(markQuestion([2], [1], 1, 'partial').marksAwarded).toBe(0)
  })

  it('handles all five options correct', () => {
    expect(markQuestion([1, 2, 3, 4, 5], [1, 2, 3, 4], 5, 'partial').marksAwarded).toBe(4)
  })
})

describe('helpers', () => {
  it('computes percentages to one decimal place', () => {
    expect(percentage(2, 3)).toBe(66.7)
    expect(percentage(0, 0)).toBe(0)
    expect(percentage(13, 13)).toBe(100)
  })

  it('shuffles without losing items and is deterministic with a seeded source', () => {
    let seed = 42
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647
      return (seed - 1) / 2147483646
    }
    const out = shuffle([1, 2, 3, 4, 5, 6], rand)
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5, 6])
    expect(out).not.toEqual([1, 2, 3, 4, 5, 6])
  })
})

describe('per-option marks', () => {
  // Options 1..4 worth 5, 5, -5, -5; the question is out of 10.
  const om = new Map([
    [1, 5],
    [2, 5],
    [3, -5],
    [4, -5]
  ])
  it('sums the marks of the ticked options', () => {
    expect(markOptionMarks(om, [1, 2], 10)).toEqual({ marksAwarded: 10, isCorrect: true })
    expect(markOptionMarks(om, [1], 10)).toEqual({ marksAwarded: 5, isCorrect: false })
    expect(markOptionMarks(om, [1, 2, 3], 10)).toEqual({ marksAwarded: 5, isCorrect: false })
  })

  it('never goes below zero', () => {
    expect(markOptionMarks(om, [1, 3, 4], 10).marksAwarded).toBe(0)
    expect(markOptionMarks(om, [3], 10).marksAwarded).toBe(0)
    expect(markOptionMarks(om, [], 10)).toEqual({ marksAwarded: 0, isCorrect: false })
  })

  it("never goes above the question's marks", () => {
    expect(markOptionMarks(om, [1, 2], 6)).toEqual({ marksAwarded: 6, isCorrect: true })
  })

  it('counts a repeated tick once and ignores unknown ids', () => {
    expect(markOptionMarks(om, [1, 1, 99], 10).marksAwarded).toBe(5)
  })

  it('handles fractional marks', () => {
    const m = new Map([
      [1, 0.5],
      [2, 0.25],
      [3, -0.25]
    ])
    expect(markOptionMarks(m, [1, 2, 3], 0.75).marksAwarded).toBe(0.5)
  })
})

describe('short answers', () => {
  it('ignores surrounding whitespace and case', () => {
    expect(answerMatches(' Paris ', 'paris')).toBe(true)
    expect(answerMatches('NEW   york', 'New York')).toBe(true)
    expect(answerMatches('Pariss', 'Paris')).toBe(false)
  })

  it('compares numbers numerically when both sides are numbers', () => {
    expect(answerMatches(' 145152 ', '145152')).toBe(true)
    expect(answerMatches('0.50', '0.5')).toBe(true)
    expect(answerMatches('.5', '0.5')).toBe(true)
    expect(answerMatches('+3', '3')).toBe(true)
    expect(answerMatches('1e3', '1000')).toBe(true)
    expect(answerMatches('-2', '2')).toBe(false)
    expect(answerMatches('145153', '145152')).toBe(false)
  })

  it('compares as text when either side is not a number', () => {
    expect(answerMatches('1/2', '0.5')).toBe(false)
    expect(answerMatches('1/2', '1/2')).toBe(true)
    // A fraction is not a number with a unit, so its top half alone is wrong.
    expect(answerMatches('1', '1/2')).toBe(false)
    expect(answerMatches('3', '3/4')).toBe(false)
    expect(answerMatches('5', '5 /s')).toBe(true)
    expect(answerMatches('5 cm', '5')).toBe(false)
  })

  it('never matches an empty answer', () => {
    expect(answerMatches('   ', '')).toBe(false)
    expect(answerMatches('', '0')).toBe(false)
  })

  it('gives full marks for any accepted answer and zero otherwise', () => {
    expect(markShortAnswer('1/2', ['0.5', '1/2'], 2)).toEqual({ marksAwarded: 2, isCorrect: true })
    expect(markShortAnswer('0.500', ['0.5', '1/2'], 2)).toEqual({ marksAwarded: 2, isCorrect: true })
    expect(markShortAnswer('0.4', ['0.5', '1/2'], 2)).toEqual({ marksAwarded: 0, isCorrect: false })
  })
})
