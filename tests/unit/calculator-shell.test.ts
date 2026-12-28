import { describe, expect, it } from 'vitest'
import { settingsSchema } from '../../src/main/ipc/attemptSettings'
import * as attempts from '../../src/main/services/attempts'
import { texToSpeech } from '../../src/renderer/src/components/calc/speech'
import { clampPosition, dockPosition, fitScale, keyFor, padDirection, roomFor } from '../../src/renderer/src/components/calc/geometry'
import { retrySettings } from '../../src/shared/cram'
import type { AttemptSettings } from '../../src/shared/types'
import type { KeyDef } from '../../src/shared/calc/types'
import { freshDb, seedQuiz } from './helpers'

const bounds = { left: 0, top: 64, width: 1100, height: 700 }
const size = { width: 300, height: 500 }

describe('keeping the calculator on screen', () => {
  it('leaves a position inside the window alone', () => {
    expect(clampPosition({ x: 100, y: 100 }, size, bounds)).toEqual({ x: 100, y: 100 })
  })
  it('pulls it back from every edge, and never under the quiz bar', () => {
    expect(clampPosition({ x: -500, y: -500 }, size, bounds)).toEqual({ x: 0, y: 64 })
    expect(clampPosition({ x: 5000, y: 5000 }, size, bounds)).toEqual({ x: 800, y: 200 })
  })
  it('keeps the top edge reachable when the window is smaller than it', () => {
    expect(clampPosition({ x: 50, y: 300 }, { width: 2000, height: 2000 }, bounds)).toEqual({ x: 0, y: 64 })
  })
  it('opens at the bottom right', () => {
    expect(dockPosition(size, bounds)).toEqual({ x: 788, y: 188 })
  })
  it('asks the quiz to move over only when the margin is too narrow and the question stays readable', () => {
    expect(roomFor(340, 1100)).toBe(340)
    expect(roomFor(340, 1800)).toBe(0)
    expect(roomFor(400, 900)).toBe(0)
  })
  it('scales down to fit a short window, and never up past the chosen size', () => {
    expect(fitScale(1, size, { width: 1100, height: 700 })).toBe(1)
    expect(fitScale(1.15, { width: 340, height: 720 }, { width: 1100, height: 636 })).toBeCloseTo((636 - 24) / 720)
    expect(fitScale(0.85, size, { width: 1100, height: 700 })).toBe(0.85)
  })
})

const key = (id: string, keys?: string[], extra: Partial<KeyDef> = {}): KeyDef => ({ id, label: id, name: id, row: 0, col: 0, look: 'number', keys, ...extra })

describe('computer keys', () => {
  it('finds the key a computer key presses', () => {
    const layout = [key('d5', ['5']), key('eq', ['Enter', '='])]
    expect(keyFor(layout, '=')).toBe('eq')
    expect(keyFor(layout, '5')).toBe('d5')
    expect(keyFor(layout, 'f')).toBeNull()
  })
  it('works out which way each D-pad key points from where it sits', () => {
    const pads = [
      key('u', [], { look: 'pad', row: 0, col: 2.5 }),
      key('l', [], { look: 'pad', row: 0.5, col: 2 }),
      key('r', [], { look: 'pad', row: 0.5, col: 3 }),
      key('d', [], { look: 'pad', row: 1, col: 2.5 })
    ]
    expect(pads.map((p) => padDirection(p, pads))).toEqual(['up', 'left', 'right', 'down'])
  })
})

describe('reading a result aloud', () => {
  it('says TeX in words', () => {
    expect(texToSpeech('\\frac{1}{2}')).toBe('1 over 2')
    expect(texToSpeech('2\\sqrt{2}')).toBe('2 square root of 2')
    expect(texToSpeech('-3.5\\times10^{-4}')).toBe('minus 3.5 times 10 to the power of minus 4')
    expect(texToSpeech('x_{1}=\\pi')).toBe('x sub 1 equals pi')
  })
})

const base: AttemptSettings = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' }

describe('the calculator setting', () => {
  const start = (db: ReturnType<typeof freshDb>['db'], quizId: number, settings: AttemptSettings, from: number | null = null) =>
    attempts.getSession(db, attempts.startAttempt(db, { quizId, settings, practiceFromAttemptId: from, replaceInProgress: true }))

  it('is accepted from the interface, and only for a model there is', () => {
    expect(settingsSchema.parse({ ...base, calculator: 'graphic' }).calculator).toBe('graphic')
    expect(settingsSchema.safeParse({ ...base, calculator: 'abacus' }).success).toBe(false)
  })

  it('is kept with the attempt and with a retry of what was missed', () => {
    const { db } = freshDb()
    const { quizId } = seedQuiz(db)
    const first = start(db, quizId, { ...base, calculator: 'alevel' })
    expect(first.settings.calculator).toBe('alevel')
    attempts.submitAttempt(db, first.id)
    expect(start(db, quizId, retrySettings(first.settings), first.id).settings.calculator).toBe('alevel')
  })

  it('is missing when the attempt has none', () => {
    const { db } = freshDb()
    const { quizId } = seedQuiz(db)
    attempts.setCalculatorChoice(db, { on: true, model: 'gcse' })
    expect('calculator' in start(db, quizId, base).settings).toBe(false)
  })

  it('remembers the last choice on this computer, off at first', () => {
    const { db } = freshDb()
    expect(attempts.calculatorChoice(db)).toEqual({ on: false, model: 'gcse' })
    attempts.setCalculatorChoice(db, { on: true, model: 'graphic' })
    expect(attempts.calculatorChoice(db)).toEqual({ on: true, model: 'graphic' })
    attempts.setCalculatorChoice(db, { on: false, model: 'graphic' })
    expect(attempts.calculatorChoice(db)).toEqual({ on: false, model: 'graphic' })
  })
})
