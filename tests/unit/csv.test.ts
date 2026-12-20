import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesAny } from '../../src/shared/answers'
import { parseCsv, toCsv } from '../../src/main/csv/parse'
import { normaliseForHash, suggestTitle, validateQuizCsv } from '../../src/main/csv/validate'
import { csv, readSample } from './helpers'

const HEADER = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic'
const row = (over: Partial<Record<string, string>> = {}): string[] => {
  const base: Record<string, string> = {
    question: 'Q?',
    option_a: 'a',
    option_b: 'b',
    option_c: 'c',
    option_d: 'd',
    option_e: 'e',
    type: 'single',
    correct: 'A',
    marks: '1',
    explanation: '',
    topic: ''
  }
  const merged = { ...base, ...over }
  return HEADER.split(',').map((h) => merged[h] ?? '')
}
const errorsFor = (text: string) => validateQuizCsv(text).errors

describe('parseCsv', () => {
  it('parses simple records and strips a BOM', () => {
    const r = parseCsv('﻿a,b\r\n1,2\r\n')
    expect(r.error).toBeNull()
    expect(r.records.map((x) => x.fields)).toEqual([
      ['a', 'b'],
      ['1', '2']
    ])
  })

  it('handles quoted commas, doubled quotes and multi-line fields', () => {
    const r = parseCsv('a,b\n"x, y","he said ""hi"""\n"line 1\nline 2",z\n')
    expect(r.records[1].fields).toEqual(['x, y', 'he said "hi"'])
    expect(r.records[2].fields).toEqual(['line 1\nline 2', 'z'])
    expect(r.records[2].line).toBe(3)
  })

  it('normalises CRLF inside quoted fields and handles a lone CR', () => {
    const r = parseCsv('a\r"x\r\ny"\r')
    expect(r.records.map((x) => x.fields[0])).toEqual(['a', 'x\ny'])
  })

  it('skips blank lines and keeps empty fields', () => {
    const r = parseCsv('a,b,c\n\n1,,3\n\n')
    expect(r.records.map((x) => x.fields)).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3']
    ])
  })

  it('reports an unclosed quote with its starting line', () => {
    const r = parseCsv('a,b\n1,"never closed\n2,3')
    expect(r.error?.line).toBe(2)
  })

  it('reports text after a closing quote', () => {
    expect(parseCsv('"a"b,c').error).not.toBeNull()
  })

  it('round-trips through toCsv', () => {
    const rows = [['a,b', 'c"d', 'e\nf', ' lead']]
    const back = parseCsv(toCsv(rows)).records[0].fields
    expect(back).toEqual(rows[0])
  })
})

describe('validateQuizCsv', () => {
  it('accepts the shipped template and example quiz', () => {
    const t = validateQuizCsv(readSample('template.csv'))
    expect(t.errors).toEqual([])
    expect(t.questions.map((q) => q.type)).toEqual(['single', 'multi', 'multi', 'short', 'short', 'match'])
    expect(t.questions[2].options.map((o) => o.marks)).toEqual([5, -5, 5, -5])
    expect(t.questions[3].answers).toEqual(['16'])
    expect(t.questions[1]).toMatchObject({ type: 'multi', marks: 2, topic: 'Propositional logic' })
    expect(t.questions[1].options.filter((o) => o.isCorrect).map((o) => o.label)).toEqual(['A', 'C', 'E'])

    const e = validateQuizCsv(readSample('example_quiz.csv'))
    expect(e.errors).toEqual([])
    expect(e.questions).toHaveLength(12)
    expect(e.questions.some((q) => q.type === 'single')).toBe(true)
    expect(e.questions.some((q) => q.type === 'multi')).toBe(true)
  })

  it('accepts CRLF and a BOM', () => {
    const text = '﻿' + readSample('template.csv').replace(/\n/g, '\r\n')
    expect(validateQuizCsv(text).ok).toBe(true)
  })

  it('accepts only the required columns, in any order, with any header case', () => {
    const text = 'TYPE,Correct,question,option_e,option_d,option_c,option_b,option_a\nsingle,b,Q?,e,d,c,b,a\n'
    const v = validateQuizCsv(text)
    expect(v.errors).toEqual([])
    expect(v.questions[0].options.find((o) => o.isCorrect)?.text).toBe('b')
    expect(v.questions[0].marks).toBe(1)
    expect(v.questions[0].topic).toBeNull()
  })

  it('rejects an empty file and a header-only file', () => {
    expect(errorsFor('')[0].message).toMatch(/empty/)
    expect(errorsFor(HEADER)[0].message).toMatch(/no questions/)
  })

  it('reports each missing required column', () => {
    const errs = errorsFor('question,option_a,option_b\nQ,a,b')
    const cols = errs.map((e) => e.column)
    expect(cols).toEqual(['type', 'correct'])
    expect(errs.every((e) => e.row === 1)).toBe(true)
    expect(errs[0].fix).toMatch(/question, type and correct/)
  })

  it('rejects unknown and duplicate columns with a suggestion', () => {
    const errs = errorsFor(`${HEADER},explaination\n${row().join(',')},x`)
    expect(errs[0].column).toBe('explaination')
    expect(errs[0].fix).toMatch(/explanation/)
    const dup = errorsFor(`${HEADER},topic\n${row().join(',')},x`)
    expect(dup[0].message).toMatch(/more than once/)
  })

  it('reports rows with too many or too few fields', () => {
    const many = errorsFor(csv([[...row(), 'extra']]))
    expect(many[0]).toMatchObject({ row: 2 })
    expect(many[0].fix).toMatch(/comma/)
    const few = errorsFor(csv([row().slice(0, 5)]))
    expect(few[0].row).toBe(2)
  })

  it('requires question text', () => {
    expect(errorsFor(csv([row({ question: '' })]))[0]).toMatchObject({ row: 2, column: 'question' })
  })

  it('rejects an empty option followed by a filled one, but not empty trailing options', () => {
    const errs = errorsFor(csv([row({ option_c: '', option_e: '  ' })]))
    expect(errs.map((e) => e.column)).toEqual(['option_c'])
    expect(errs[0]).toMatchObject({ row: 2 })
    expect(errs[0].message).toMatch(/Option C is empty, but option D after it is filled in/)
    expect(errs[0].fix).toMatch(/no gaps/)
  })

  it('requires options to be distinct (case and spacing insensitive)', () => {
    const errs = errorsFor(csv([row({ option_d: ' B ' })]))
    expect(errs[0]).toMatchObject({ row: 2, column: 'option_d' })
    expect(errs[0].message).toMatch(/same as option B/)
  })

  it('validates the type column', () => {
    expect(errorsFor(csv([row({ type: '' })]))[0].column).toBe('type')
    expect(errorsFor(csv([row({ type: 'multiple' })]))[0].message).toMatch(/not a valid type/)
    expect(validateQuizCsv(csv([row({ type: ' Multi ', correct: 'a' })])).ok).toBe(true)
  })

  it('parses correct letters case-insensitively and validates them', () => {
    const ok = validateQuizCsv(csv([row({ type: 'multi', correct: 'a; c ;E' })]))
    expect(ok.ok).toBe(true)
    expect(ok.questions[0].options.filter((o) => o.isCorrect).map((o) => o.label)).toEqual(['A', 'C', 'E'])

    expect(errorsFor(csv([row({ correct: '' })]))[0].column).toBe('correct')
    expect(errorsFor(csv([row({ correct: 'F' })]))[0].message).toMatch(/not an option letter/)
    expect(errorsFor(csv([row({ type: 'multi', correct: 'A;A' })]))[0].message).toMatch(/twice/)
    expect(errorsFor(csv([row({ type: 'multi', correct: 'A;;C' })]))[0].message).toMatch(/empty entry/)
    expect(errorsFor(csv([row({ type: 'multi', correct: '"A,C"' })]))[0].fix).toMatch(/semicolons/)
  })

  it('requires exactly one correct letter for single questions', () => {
    const e = errorsFor(csv([row({ type: 'single', correct: 'A;B' })]))
    expect(e[0].message).toMatch(/exactly one/)
    expect(e[0].fix).toMatch(/multi/)
  })

  it('allows a multi question with one or all five correct letters', () => {
    expect(validateQuizCsv(csv([row({ type: 'multi', correct: 'D' })])).ok).toBe(true)
    expect(validateQuizCsv(csv([row({ type: 'multi', correct: 'A;B;C;D;E' })])).ok).toBe(true)
  })

  it('validates marks and defaults them to 1', () => {
    expect(validateQuizCsv(csv([row({ marks: '' })])).questions[0].marks).toBe(1)
    expect(validateQuizCsv(csv([row({ marks: '2.5' })])).questions[0].marks).toBe(2.5)
    for (const bad of ['0', '-1', 'two', '1e3', 'NaN']) {
      expect(errorsFor(csv([row({ marks: bad })]))[0].column).toBe('marks')
    }
  })

  it('reports every error with its spreadsheet row, even with multi-line fields above', () => {
    const text = csv([
      row({ question: '"A question\nover two lines"' }),
      row({ type: 'bogus' }),
      row({ option_a: '' })
    ])
    const errs = errorsFor(text)
    // Row 4: option A is empty before filled options, and "correct" (A) points at it.
    expect(errs.map((e) => e.row)).toEqual([3, 4, 4])
    expect(errs.every((e) => e.fix.length > 10)).toBe(true)
  })

  it('saves nothing partial: an invalid file yields no questions', () => {
    const v = validateQuizCsv(csv([row(), row({ correct: 'Z' })]))
    expect(v.ok).toBe(false)
    expect(v.questions).toEqual([])
  })

  it('keeps HTML as plain text for the renderer to escape', () => {
    const v = validateQuizCsv(csv([row({ question: '<img src=x onerror=alert(1)>' })]))
    expect(v.ok).toBe(true)
    expect(v.questions[0].prompt).toBe('<img src=x onerror=alert(1)>')
  })

  it('rejects binary content', () => {
    expect(errorsFor('abc\u0000def')[0].message).toMatch(/binary/)
  })

  it('caps the number of questions', () => {
    const rows = Array.from({ length: 501 }, (_, i) => row({ question: `Q${i}` }))
    expect(errorsFor(csv(rows))[0].message).toMatch(/limit is 500/)
  })
})

describe('helpers', () => {
  it('suggests a title from the file name', () => {
    expect(suggestTitle('week_3-logic.csv')).toBe('Week 3 logic')
    expect(suggestTitle('.csv')).toBe('Untitled quiz')
  })

  it('normalises text for hashing', () => {
    expect(normaliseForHash('﻿a\r\nb\r\n')).toBe(normaliseForHash('a\nb'))
  })
})

const optsOf = (v: ReturnType<typeof validateQuizCsv>, i = 0) => v.questions[i].options.map((o) => [o.label, o.text, o.isCorrect])

describe('2 to 5 options', () => {
  it('accepts two, three and four options with empty trailing columns', () => {
    for (const [n, over] of [
      [2, { option_c: '', option_d: '', option_e: '' }],
      [3, { option_d: '', option_e: '' }],
      [4, { option_e: '' }]
    ] as const) {
      const v = validateQuizCsv(csv([row({ ...over, correct: 'B' })]))
      expect(v.errors).toEqual([])
      expect(v.questions[0].options).toHaveLength(n)
      expect(v.questions[0].options.find((o) => o.isCorrect)?.label).toBe('B')
    }
  })

  it('accepts a file whose header has only two option columns', () => {
    const v = validateQuizCsv('question,option_a,option_b,type,correct\nTrue or false?,True,False,single,A\n')
    expect(v.errors).toEqual([])
    expect(optsOf(v)).toEqual([
      ['A', 'True', true],
      ['B', 'False', false]
    ])
  })

  it('rejects fewer than two options', () => {
    const one = errorsFor(csv([row({ option_b: '', option_c: '', option_d: '', option_e: '' })]))
    expect(one).toHaveLength(1)
    expect(one[0].message).toMatch(/only one option/)
    expect(one[0].fix).toMatch(/at least two options/)
    const none = errorsFor('question,type,correct\nQ?,single,A\n')
    expect(none.map((e) => e.message)).toEqual(expect.arrayContaining([expect.stringMatching(/no options/)]))
  })

  it('rejects a correct letter that points to an empty option', () => {
    const e = errorsFor(csv([row({ option_d: '', option_e: '', correct: 'D' })]))
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ row: 2, column: 'correct' })
    expect(e[0].message).toMatch(/option D, which is empty/)
    expect(e[0].fix).toMatch(/A to C/)
  })

  it('rejects a letter beyond the option columns', () => {
    const e = errorsFor(csv([row({ correct: 'F' })]))
    expect(e[0].message).toMatch(/not an option letter/)
    expect(e[0].fix).toMatch(/A to E/)
  })
})

describe('more than five options', () => {
  const H6 = 'question,option_a,option_b,option_c,option_d,option_e,option_f,option_g,type,correct'
  it('reads option_f, option_g and so on from the header', () => {
    const v = validateQuizCsv(`${H6}\nQ?,a,b,c,d,e,f,g,multi,A;F;g\n`)
    expect(v.errors).toEqual([])
    expect(v.questions[0].options.map((o) => o.label).join('')).toBe('ABCDEFG')
    expect(v.questions[0].options.filter((o) => o.isCorrect).map((o) => o.label)).toEqual(['A', 'F', 'G'])
  })

  it('lets rows in the same file use fewer options', () => {
    const v = validateQuizCsv(`${H6}\nQ1?,a,b,c,d,e,f,g,single,G\nQ2?,yes,no,,,,,,single,B\n`)
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => q.options.length)).toEqual([7, 2])
  })

  it('goes past Z to AA', () => {
    const cols = Array.from({ length: 28 }, (_, i) => `option_${i < 26 ? String.fromCharCode(97 + i) : 'a' + String.fromCharCode(97 + i - 26)}`)
    const vals = cols.map((_, i) => `o${i}`)
    const v = validateQuizCsv(`question,${cols.join(',')},type,correct\nQ?,${vals.join(',')},single,AB\n`)
    expect(v.errors).toEqual([])
    expect(v.questions[0].options.at(-1)).toMatchObject({ label: 'AB', text: 'o27', isCorrect: true })
  })

  it('rejects option columns that skip a letter', () => {
    const e = errorsFor('question,option_a,option_b,option_d,type,correct\nQ?,a,b,d,single,A\n')
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ row: 1, column: 'option_d' })
    expect(e[0].message).toMatch(/no "option_c" column/)
  })

  it('still suggests a near column name for a typo', () => {
    const e = errorsFor(`${HEADER},opton_marks\n${row().join(',')},1`)
    expect(e[0].fix).toMatch(/option_marks/)
  })
})

describe('short-answer questions', () => {
  const H = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic'
  it('accepts one or several accepted answers', () => {
    const v = validateQuizCsv(`${H}\nHow many arrangements?,,,,,,short,145152,2,,\nHalf as a decimal?,,,,,,SHORT, 0.5 ; 1/2 ;0.50,,,\n`)
    expect(v.errors).toEqual([])
    expect(v.questions[0]).toMatchObject({ type: 'short', answers: ['145152'], marks: 2, options: [] })
    expect(v.questions[1]).toMatchObject({ answers: ['0.5', '1/2', '0.50'], marks: 1 })
  })

  it('works without any option columns', () => {
    const v = validateQuizCsv('question,type,correct\nCapital of France?,short,Paris\n')
    expect(v.errors).toEqual([])
    expect(v.questions[0].answers).toEqual(['Paris'])
  })

  it('needs an accepted answer, and no empty ones', () => {
    expect(errorsFor(`${H}\nQ?,,,,,,short,,,,\n`)[0]).toMatchObject({ row: 2, column: 'correct', message: 'No accepted answer is given.' })
    expect(errorsFor(`${H}\nQ?,,,,,,short,4;;5,,,\n`)[0].message).toMatch(/empty answer/)
  })

  it('rejects options and option_marks on a short-answer question', () => {
    const e = errorsFor(`${H},option_marks\nQ?,a,,,,,short,4,,,,1\n`)
    expect(e.map((x) => x.column)).toEqual(['option_a', 'option_marks'])
    expect(e[0].fix).toMatch(/short-answer/)
  })

  it('points a written question with "correct" towards the short type', () => {
    const e = errorsFor(`${H},model_answer,mark_scheme\nQ?,,,,,,written,4,,,,Four,[1] Says four\n`)
    expect(e[0].fix).toMatch(/type "short"/)
  })
})

describe('option_marks', () => {
  const H = `${HEADER},option_marks`
  const r = (over: Record<string, string>, om: string): string => [...row(over), om].join(',')

  it('reads one mark per option and defaults marks to the most a student can score', () => {
    const v = validateQuizCsv(`${H}\n${r({ type: 'multi', correct: 'A;B', option_e: '', marks: '' }, '5;5;-5;-5')}\n`)
    expect(v.errors).toEqual([])
    expect(v.questions[0].marks).toBe(10)
    expect(v.questions[0].options.map((o) => o.marks)).toEqual([5, 5, -5, -5])
  })

  it('defaults a single-answer question to its best option', () => {
    const v = validateQuizCsv(`${H}\n${r({ correct: 'C', marks: '' }, '-1;-1;4;-1;0')}\n`)
    expect(v.questions[0].marks).toBe(4)
  })

  it('keeps an explicit cap', () => {
    const v = validateQuizCsv(`${H}\n${r({ type: 'multi', correct: 'A;B', marks: '6' }, '5;5;-5;-5;0')}\n`)
    expect(v.questions[0].marks).toBe(6)
  })

  it('leaves options without per-option marks when the cell is empty', () => {
    const v = validateQuizCsv(`${H}\n${r({}, '')}\n`)
    expect(v.questions[0].options.every((o) => o.marks === null)).toBe(true)
  })

  it('rejects a count that does not match the options', () => {
    const e = errorsFor(`${H}\n${r({ option_e: '' }, '1;0;0;0;0')}\n`)
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ row: 2, column: 'option_marks' })
    expect(e[0].message).toMatch(/gives 5 marks, but the question has 4 options \(A to D\)/)
  })

  it('rejects non-numbers, empty entries and the wrong separator', () => {
    expect(errorsFor(`${H}\n${r({}, '1;x;0;0;0')}\n`)[0].message).toMatch(/"x" is not a number/)
    expect(errorsFor(`${H}\n${r({}, '1;;0;0;0')}\n`)[0].message).toMatch(/empty entry/)
    expect(errorsFor(`${H}\n${r({}, '"1,0,0,0,0"')}\n`)[0].column).toBe('option_marks')
  })

  it('rejects marks that can never be reached, and all-negative marks', () => {
    const e = errorsFor(`${H}\n${r({ type: 'multi', correct: 'A;B', marks: '12' }, '5;5;-5;-5;0')}\n`)
    expect(e[0]).toMatchObject({ column: 'marks' })
    expect(e[0].message).toMatch(/more than this question can score from option_marks \(10\)/)
    expect(errorsFor(`${H}\n${r({}, '0;-1;-1;-1;-1')}\n`)[0].message).toMatch(/never score/)
  })

  it('accepts thirds written as decimals that add up to just under the marks', () => {
    const multi = { type: 'multi', correct: 'A;B;C', marks: '10' }
    expect(errorsFor(`${H}\n${r(multi, '3.3333;3.3333;3.3333;-5;-5')}\n`)).toEqual([])
    expect(errorsFor(`${H}\n${r(multi, '3.33;3.33;3.33;-5;-5')}\n`)).toEqual([])
    // A real shortfall is still an error.
    expect(errorsFor(`${H}\n${r(multi, '3.3;3.3;3.3;-5;-5')}\n`)[0]).toMatchObject({ column: 'marks' })
  })
})

describe('images', () => {
  const H = `${HEADER},image`
  const withImage = (img: string, over: Record<string, string> = {}): string => `${H}\n${[...row(over), img].join(',')}\n`

  it('accepts a web address in the image column without any bundled files', () => {
    const v = validateQuizCsv(withImage('https://example.org/fig.png'))
    expect(v.errors).toEqual([])
    expect(v.questions[0].image).toBe('https://example.org/fig.png')
    expect(v.imagePaths).toEqual([])
  })

  it('accepts a relative path when the image came with the CSV', () => {
    const v = validateQuizCsv(withImage('./images/Fig 1.png'), { images: new Set(['images/Fig 1.png']) })
    expect(v.errors).toEqual([])
    expect(v.questions[0].image).toBe('./images/Fig 1.png')
    expect(v.imagePaths).toEqual(['images/Fig 1.png'])
  })

  it('explains how to bring images along when a relative path has none', () => {
    const e = errorsFor(withImage('images/fig1.png'))
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ row: 2, column: 'image' })
    expect(e[0].fix).toMatch(/\.zip/)
  })

  it('suggests the right case for a path that is not in the bundle', () => {
    const e = validateQuizCsv(withImage('images/FIG1.png'), { images: new Set(['images/fig1.png']) }).errors
    expect(e[0].message).toMatch(/not found/)
    expect(e[0].fix).toMatch(/images\/fig1\.png/)
  })

  it('rejects unsafe or unsupported image addresses', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', '/abs/fig.png', '../outside.png', 'images/notes.pdf']) {
      expect(errorsFor(withImage(bad))[0]?.column).toBe('image')
    }
  })

  it('checks Markdown images in the question, options and explanation', () => {
    const text = csv([
      row({
        question: '"Which graph is a tree? ![graph](images/q.png)"',
        option_a: '![tree](images/a.png)',
        option_b: '![cycle](images/b.png)',
        explanation: '"See ![](https://example.org/x.png)"'
      })
    ])
    const ok = validateQuizCsv(text, { images: new Set(['images/q.png', 'images/a.png', 'images/b.png']) })
    expect(ok.errors).toEqual([])
    expect(ok.imagePaths.sort()).toEqual(['images/a.png', 'images/b.png', 'images/q.png'])
    const missing = validateQuizCsv(text, { images: new Set(['images/q.png']) }).errors
    expect(missing.map((x) => x.column)).toEqual(['option_a', 'option_b'])
  })

  it('accepts already-imported quizzes when re-reading them', () => {
    expect(validateQuizCsv(withImage('images/fig1.png'), { images: 'any' }).ok).toBe(true)
  })
})

describe('shipped examples of the newer formats', () => {
  it('validate, including the image bundle with its images', () => {
    const n = validateQuizCsv(readSample('example_new_formats.csv'))
    expect(n.errors).toEqual([])
    expect(n.questions.map((q) => [q.type, q.options.length])).toEqual([
      ['single', 2],
      ['multi', 6],
      ['multi', 4],
      ['single', 2],
      ['short', 0],
      ['short', 0]
    ])
    const dir = path.resolve(__dirname, '../../samples/example_bundle')
    const images = new Set(fs.readdirSync(path.join(dir, 'images')).map((f) => `images/${f}`))
    const b = validateQuizCsv(fs.readFileSync(path.join(dir, 'graphs.csv'), 'utf8'), { images })
    expect(b.errors).toEqual([])
    expect(b.imagePaths.sort()).toEqual([...images].sort())
  })
})

describe('shipped example of the exam features', () => {
  const v = validateQuizCsv(readSample('example_exam_features.csv'))
  const byStart = (text: string) => v.questions.find((q) => q.prompt.startsWith(text))!

  it('validates, with one worked example of each feature', () => {
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => q.type)).toEqual([
      'short', 'short', 'single', 'single', 'match', 'short', 'short', 'short', 'short', 'short', 'multi', 'multi', 'multi', 'single'
    ])
    // A group of three sharing a trace table.
    const trace = v.questions.filter((q) => q.group === 'trace')
    expect(trace).toHaveLength(3)
    expect(trace.every((q) => q.groupStem?.includes('| step | i | x after the step |'))).toBe(true)
    // A proof block, and a match question.
    expect(byStart("Which rule and lines").prompt).toContain('```proof')
    expect(byStart('Match each symbol').items).toHaveLength(4)
    // Each scoring mode.
    expect(['All or nothing', 'Partial credit', 'Marks per option'].map((p) => byStart(p).scoring)).toEqual(['strict', 'moodle', 'custom'])
    // Pins: E on the proof question, D and E on the quantifier one.
    expect(byStart('Which is equivalent').options.map((o) => o.pinned)).toEqual([false, false, false, true, true])
  })

  it('its short answers accept what the explanations promise', () => {
    const accepts = (start: string, input: string) => {
      const q = byStart(start)
      return matchesAny(input, q.answers ?? [], q.answerRules ?? null)
    }
    for (const x of ['B2', 'b2', '0xB2', 'B2h', 'B2₁₆', 'b2_16']) expect(accepts('Convert', x)).toBe(true)
    expect(accepts('Convert', '178')).toBe(false)
    expect(accepts('Write 44', '0010 1100')).toBe(true)
    expect(accepts('Write 44', '101100')).toBe(false)
    for (const x of ['73.5', '73.5 ns', '73.5ns', '73.54']) expect(accepts('A read takes', x)).toBe(true)
    expect(accepts('A read takes', '73.5 ms')).toBe(false)
    expect(accepts('Give $e^3$', '20.2')).toBe(true)
    expect(accepts('Give $e^3$', '20.4')).toBe(false)
    for (const x of ['~q -> ~p', '!q→!p', '¬q→¬p']) expect(accepts('Write the contrapositive', x)).toBe(true)
    expect(accepts('Write the contrapositive', 'q -> p')).toBe(false)
  })
})

describe('existing CSVs', () => {
  it('parse exactly as before: five options, labels A to E, no per-option marks or images', () => {
    // The example quiz exactly as Tally 1.5.0 shipped it.
    const v = validateQuizCsv(fs.readFileSync(path.resolve(__dirname, '../fixtures/legacy_quiz_v1.5.csv'), 'utf8'))
    expect(v.questions).toHaveLength(12)
    expect(v.errors).toEqual([])
    for (const q of v.questions) {
      expect(q.options.map((o) => o.label).join('')).toBe('ABCDE')
      expect(q.options.every((o) => o.marks === null)).toBe(true)
      expect(q.image).toBeNull()
    }
  })
})
