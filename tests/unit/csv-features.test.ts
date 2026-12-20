import { describe, expect, it } from 'vitest'
import { letterReferences, validateQuizCsv } from '../../src/main/csv/validate'
import { csv } from './helpers'

const H = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks'
const errorsOf = (text: string): { row: number | null; column: string | null; message: string }[] =>
  validateQuizCsv(text).errors.map((e) => ({ row: e.row, column: e.column, message: e.message }))

describe('scoring column', () => {
  const header = `${H},scoring,option_marks`
  it('reads all_or_nothing, partial and custom per question', () => {
    const v = validateQuizCsv(
      csv(
        [
          ['One', 'a', 'b', 'c', '', '', 'multi', 'A;B', '2', 'all_or_nothing', ''],
          ['Two', 'a', 'b', 'c', '', '', 'multi', 'A;B', '2', 'partial', ''],
          ['Three', 'a', 'b', 'c', '', '', 'multi', 'A;B', '', 'custom', '1;1;-1'],
          ['Four', 'a', 'b', 'c', '', '', 'multi', 'A;B', '2', '', '']
        ],
        header
      )
    )
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => q.scoring)).toEqual(['strict', 'moodle', 'custom', null])
  })

  it('rejects unknown modes, custom without option_marks, and option_marks under another mode', () => {
    const errs = errorsOf(
      csv(
        [
          ['One', 'a', 'b', '', '', '', 'single', 'A', '1', 'lenient', ''],
          ['Two', 'a', 'b', '', '', '', 'single', 'A', '1', 'custom', ''],
          ['Three', 'a', 'b', '', '', '', 'single', 'A', '1', 'partial', '1;0'],
          ['Four', '', '', '', '', '', 'short', '4', '1', 'partial', '']
        ],
        header
      )
    )
    expect(errs).toEqual([
      { row: 2, column: 'scoring', message: '"lenient" is not a scoring mode.' },
      { row: 3, column: 'scoring', message: 'Custom scoring needs per-option marks.' },
      { row: 4, column: 'option_marks', message: "option_marks are only used with custom scoring, but this question's scoring is partial." },
      { row: 5, column: 'scoring', message: 'Short-answer questions are not scored by a scoring mode.' }
    ])
  })
})

describe('groups with a shared stem', () => {
  const header = `${H},group,group_stem`
  it('gives every question in a group the stem, wherever it was written', () => {
    const v = validateQuizCsv(
      csv(
        [
          ['First?', 'a', 'b', '', '', '', 'single', 'A', '1', 'trace', '"| i | x |\n|---|---|\n| 1 | 3 |"'],
          ['Second?', 'a', 'b', '', '', '', 'single', 'B', '1', 'trace', ''],
          ['Alone?', 'a', 'b', '', '', '', 'single', 'A', '1', '', '']
        ],
        header
      )
    )
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => [q.group, q.groupStem?.slice(0, 9) ?? null])).toEqual([
      ['trace', '| i | x |'],
      ['trace', '| i | x |'],
      [null, null]
    ])
  })

  it('rejects split groups, different stems and a stem without a group', () => {
    const errs = errorsOf(
      csv(
        [
          ['One', 'a', 'b', '', '', '', 'single', 'A', '1', 'g1', 'Stem one'],
          ['Two', 'a', 'b', '', '', '', 'single', 'A', '1', '', ''],
          ['Three', 'a', 'b', '', '', '', 'single', 'A', '1', 'g1', 'Stem two'],
          ['Four', 'a', 'b', '', '', '', 'single', 'A', '1', '', 'Orphan stem']
        ],
        header
      )
    )
    expect(errs).toEqual([
      { row: 5, column: 'group_stem', message: 'This row has a group stem but no group.' },
      { row: 4, column: 'group', message: 'Group "g1" continues here, but its earlier rows end at row 2.' },
      { row: 4, column: 'group_stem', message: 'This row\'s stem for group "g1" differs from the one on row 2.' }
    ])
  })
})

describe('option feedback', () => {
  const header = `${H},option_feedback`
  it('gives each option its feedback, with \\; for a semicolon and empty entries allowed', () => {
    const v = validateQuizCsv(csv([['Q', 'a', 'b', 'c', '', '', 'single', 'A', '1', 'Right\\; well done;;Close']], header))
    expect(v.errors).toEqual([])
    expect(v.questions[0].options.map((o) => o.feedback)).toEqual(['Right; well done', null, 'Close'])
  })

  it('needs exactly one entry per option, and none on typed questions', () => {
    const errs = errorsOf(
      csv(
        [
          ['Q', 'a', 'b', 'c', '', '', 'single', 'A', '1', 'One;Two'],
          ['Typed', '', '', '', '', '', 'short', '4', '1', 'Nice']
        ],
        header
      )
    )
    expect(errs.map((e) => [e.row, e.column])).toEqual([
      [2, 'option_feedback'],
      [3, 'option_feedback']
    ])
    expect(errs[0].message).toMatch(/gives 2 entries, but the question has 3 options/)
  })
})

describe('pinned options', () => {
  const header = `${H},pin`
  it('pins the listed letters and options that refer to others', () => {
    const v = validateQuizCsv(
      csv(
        [
          ['Explicit', 'a', 'b', 'c', 'd', 'e', 'single', 'A', '1', 'D;E'],
          ['By letter', 'one', 'two', 'three', 'Both A and C', 'four', 'single', 'D', '1', ''],
          ['By position', 'one', 'two', 'three', 'four', 'None of the other answers', 'single', 'E', '1', ''],
          ['Free', 'one', 'two', 'three', 'four', 'five', 'single', 'A', '1', '']
        ],
        header
      )
    )
    expect(v.errors).toEqual([])
    const pins = v.questions.map((q) => q.options.filter((o) => o.pinned).map((o) => o.label).join(''))
    expect(pins).toEqual(['DE', 'ACD', 'E', ''])
  })

  it('rejects letters that are not filled-in options', () => {
    const errs = errorsOf(csv([['Q', 'a', 'b', 'c', '', '', 'single', 'A', '1', 'E']], header))
    expect(errs).toEqual([{ row: 2, column: 'pin', message: '"E" points to option E, which is empty.' }])
  })

  it('finds letter references', () => {
    expect(letterReferences('Both A and C', 5)).toEqual({ refs: [0, 2], positional: false })
    expect(letterReferences('Options A, B or D', 5)).toEqual({ refs: [0, 1, 3], positional: false })
    expect(letterReferences('All of the above', 5).positional).toBe(true)
    expect(letterReferences('None of the other answers', 5).positional).toBe(true)
    expect(letterReferences('A function', 5)).toEqual({ refs: [], positional: false })
  })
})

describe('matching questions: options are the choices, items lists what to match, correct is 1:B;2:A', () => {
  const header = `${H},items`
  it('reads items and matches, and defaults to one mark per item', () => {
    const v = validateQuizCsv(
      csv([['Match each structure to its role', 'Energy', 'Proteins', 'DNA', '', '', 'match', '1:A;2:B;3:C;4:B', '', 'Mitochondrion;Ribosome;Nucleus;Rough ER']], header)
    )
    expect(v.errors).toEqual([])
    const q = v.questions[0]
    expect(q.type).toBe('match')
    expect(q.items).toEqual(['Mitochondrion', 'Ribosome', 'Nucleus', 'Rough ER'])
    expect(q.matches).toEqual(['A', 'B', 'C', 'B'])
    expect(q.marks).toBe(4)
  })

  it('reports every encoding problem', () => {
    const errs = errorsOf(
      csv(
        [
          ['No items', 'x', 'y', '', '', '', 'match', '1:A', '', ''],
          ['Bad pair', 'x', 'y', '', '', '', 'match', '1-A;2:B', '', 'p;q'],
          ['Unknown item', 'x', 'y', '', '', '', 'match', '1:A;3:B', '', 'p;q'],
          ['Twice', 'x', 'y', '', '', '', 'match', '1:A;1:B', '', 'p;q'],
          ['Bad letter', 'x', 'y', '', '', '', 'match', '1:A;2:D', '', 'p;q'],
          ['Missing', 'x', 'y', '', '', '', 'match', '1:A', '', 'p;q']
        ],
        header
      )
    )
    expect(errs.map((e) => `${e.row} ${e.message}`)).toEqual([
      '2 A matching question needs items to match.',
      '3 "1-A" is not an item:letter pair.',
      '4 Item 3 does not exist; there are 2 items.',
      '5 Item 1 is matched twice.',
      '6 "D" is not one of the options (A to B).',
      '7 No match is given for item 2.'
    ])
  })
})

describe('short-answer rules', () => {
  const header = `${H},answer_rules`
  it('accepts rules in correct and in answer_rules', () => {
    const v = validateQuizCsv(
      csv(
        [
          ['Delay?', '', '', '', '', '', 'short', '73.5 ns tol=0.05', '1', ''],
          ['Hex?', '', '', '', '', '', 'short', 'B2', '1', 'base=16'],
          ['Formula?', '', '', '', '', '', 'short', '(p ∧ q) → r', '1', '']
        ],
        header
      )
    )
    expect(v.errors).toEqual([])
    expect(v.questions[1].answerRules).toBe('base=16')
  })

  it('rejects rules it cannot read, and rules on other types', () => {
    const errs = errorsOf(
      csv(
        [
          ['A', '', '', '', '', '', 'short', '5', '1', 'tolerance=1'],
          ['B', '', '', '', '', '', 'short', 'G7', '1', 'base=16'],
          ['C', 'x', 'y', '', '', '', 'single', 'A', '1', 'tol=1']
        ],
        header
      )
    )
    expect(errs).toEqual([
      { row: 2, column: 'answer_rules', message: 'In "tolerance=1", "tolerance=1" is not a rule Tally knows.' },
      { row: 3, column: 'correct', message: 'In the accepted answer "G7", "G7" is not a number in base 16.' },
      { row: 4, column: 'answer_rules', message: 'Only short-answer questions use "answer_rules".' }
    ])
  })
})
