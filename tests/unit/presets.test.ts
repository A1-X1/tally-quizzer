import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { validateQuizCsv } from '../../src/main/csv/validate'
import { parseSettingsFile, settingsFileNames } from '../../src/main/csv/settingsFile'
import { paceSeconds, PRESETS, parsePresetId } from '../../src/shared/presets'
import { applyPreset, readModuleSettings, readQuizSettings, setModuleSettings } from '../../src/main/services/quizSettings'
import { commitImport, previewImport } from '../../src/main/services/quizzes'
import { createModule } from '../../src/main/services/modules'
import type { DB } from '../../src/main/db/connection'
import { freshDb, readSample } from './helpers'

const CS1_HEAD = 'question,option_a,option_b,option_c,option_d,option_e,type,correct'
const cs1Row = (q: string, e = 'None of the other answers', correct = 'A', type = 'single'): string =>
  `${q},one,two,three,four,${e},${type},${correct}`
const cs1 = (...rows: string[]): string => [CS1_HEAD, ...rows].join('\n')

describe('presets', () => {
  it('names the three exam presets and their pace targets', () => {
    expect(Object.keys(PRESETS)).toEqual(['FC1', 'CS1', 'ELA'])
    expect(parsePresetId(' cs1 ')).toBe('CS1')
    expect(parsePresetId('CS2')).toBeNull()
    expect(paceSeconds(120, 3, 'FC1')).toBe(720) // 12 minutes, whatever the file holds
    expect(paceSeconds(120, 3, 'CS1')).toBe(288) // 4.8 minutes
    expect(paceSeconds(120, 40, 'ELA')).toBe(180) // ELA: 2 h over the questions there are
    expect(paceSeconds(null, 10, null)).toBeNull()
  })

  it('applying a preset sets its scoring, time limit and unanswered warning; explicit choices win', () => {
    expect(applyPreset({ shuffleOptions: false }, 'CS1')).toEqual({
      shuffleOptions: false,
      preset: 'CS1',
      scoring: 'strict',
      timeLimitMinutes: 120,
      warnUnanswered: true
    })
    expect(applyPreset({}, 'FC1', { timeLimitMinutes: 90 })).toMatchObject({ scoring: 'custom', timeLimitMinutes: 90, warnUnanswered: false })
    expect(applyPreset({}, 'ELA')).toMatchObject({ scoring: 'moodle', warnUnanswered: false })
  })
})

describe('CS1 checks at import', () => {
  it('accepts a proper row, gives it 4 marks and pins option E', () => {
    const v = validateQuizCsv(cs1(cs1Row('Q1'), cs1Row('Q2', 'None of the other answers.', 'E')), { preset: 'CS1' })
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => q.marks)).toEqual([4, 4])
    expect(v.questions.every((q) => q.options[4].pinned)).toBe(true)
    expect(v.warnings.some((w) => /25 questions; this file has 2/.test(w.message))).toBe(true)
  })

  it('rejects a row without exactly five options', () => {
    const v = validateQuizCsv([CS1_HEAD, 'Q,one,two,three,None of the other answers,,single,A'].join('\n'), { preset: 'CS1' })
    expect(v.ok).toBe(false)
    expect(v.errors[0]).toMatchObject({ row: 2, message: expect.stringMatching(/exactly 5 options; this one has 4/) })
    expect(v.errors[0].fix).toMatch(/None of the other answers/)
  })

  it('rejects a row without exactly one right answer', () => {
    const v = validateQuizCsv(cs1(cs1Row('Q', undefined, 'A;B', 'multi')), { preset: 'CS1' })
    expect(v.ok).toBe(false)
    expect(v.errors.map((e) => e.message).join(' ')).toMatch(/exactly one right answer; this one has 2/)
  })

  it('rejects a row whose option E is not "None of the other answers"', () => {
    const v = validateQuizCsv(cs1(cs1Row('Q', 'All of the above')), { preset: 'CS1' })
    expect(v.ok).toBe(false)
    expect(v.errors[0]).toMatchObject({ row: 2, column: 'option_e', message: expect.stringMatching(/All of the above/) })
  })

  it('rejects other question types, and warns about marks other than 4', () => {
    const v = validateQuizCsv([`${CS1_HEAD},marks`, 'Q,,,,,,short,42,4', `${cs1Row('Q2')},4`].join('\n'), { preset: 'CS1' })
    expect(v.errors.map((e) => [e.row, e.column])).toEqual([[2, 'type']])
    const w = validateQuizCsv([`${CS1_HEAD},marks`, `${cs1Row('Q1')},4`, `${cs1Row('Q2')},2`].join('\n'), { preset: 'CS1' })
    expect(w.ok).toBe(true)
    expect(w.warnings.some((x) => x.row === 3 && /worth 4 marks; this one is worth 2/.test(x.message))).toBe(true)
  })

  it('leaves the same file alone without the preset', () => {
    expect(validateQuizCsv(cs1(cs1Row('Q', 'All of the above'))).ok).toBe(true)
  })
})

describe('FC1 and ELA checks at import', () => {
  it('FC1 warns about a choice question without option_marks', () => {
    const text = ['question,option_a,option_b,option_c,type,correct,option_marks', 'Q1,a,b,c,multi,A;B,5;5;-5', 'Q2,a,b,c,multi,A;B,'].join('\n')
    const v = validateQuizCsv(text, { preset: 'FC1' })
    expect(v.ok).toBe(true)
    expect(v.warnings.filter((w) => w.column === 'option_marks').map((w) => w.row)).toEqual([3])
  })

  it('ELA warns when questions are worth different marks', () => {
    const text = ['question,option_a,option_b,type,correct,marks', 'Q1,a,b,single,A,1', 'Q2,a,b,multi,A;B,2'].join('\n')
    const v = validateQuizCsv(text, { preset: 'ELA' })
    expect(v.ok).toBe(true)
    expect(v.warnings.map((w) => w.message).join(' ')).toMatch(/same marks.*from 1 to 2/)
  })
})

describe('question ids', () => {
  const head = 'id,question,option_a,option_b,type,correct'
  it('keeps the ids given and refuses a repeated one', () => {
    const v = validateQuizCsv([head, 'fc1-q1,Q1,a,b,single,A', 'fc1-q1,Q2,a,b,single,A'].join('\n'))
    expect(v.errors).toEqual([expect.objectContaining({ row: 3, column: 'id', message: expect.stringMatching(/already used on row 2/) })])
    const ok = validateQuizCsv([head, 'fc1-q1,Q1,a,b,single,A', 'fc1-q2,Q2,a,b,single,A'].join('\n'))
    expect(ok.questions.map((q) => q.key)).toEqual(['fc1-q1', 'fc1-q2'])
    expect(ok.warnings).toEqual([])
  })

  it('makes one from the content when it is missing, the same every time, and says so once', () => {
    const text = ['question,option_a,option_b,type,correct', 'Q1,a,b,single,A', 'Q2,a,b,single,A', 'Q1,a,b,single,B'].join('\n')
    const a = validateQuizCsv(text)
    const b = validateQuizCsv(text)
    expect(a.questions.map((q) => q.key)).toEqual(b.questions.map((q) => q.key))
    const [k1, k2, k3] = a.questions.map((q) => q.key!)
    expect(k1).toMatch(/^c-[0-9a-f]{10}$/)
    expect(k2).not.toBe(k1)
    expect(k3).toBe(`${k1}-2`) // same text and options: told apart by position
    expect(a.warnings.filter((w) => w.column === 'id')).toHaveLength(1)
  })

  it('reads source and traps', () => {
    const v = validateQuizCsv(['question,option_a,option_b,type,correct,source,traps', 'Q1,a,b,single,A,2023 paper Q4,off-by-one; Sign error'].join('\n'))
    expect(v.questions[0]).toMatchObject({ source: '2023 paper Q4', traps: ['off-by-one', 'Sign error'] })
  })

  it('warns about a topic outside the module list', () => {
    const v = validateQuizCsv(['question,option_a,option_b,type,correct,topic', 'Q1,a,b,single,A,Logic', 'Q2,a,b,single,A,Sets'].join('\n'), { topics: ['logic'] })
    expect(v.warnings.filter((w) => w.column === 'topic').map((w) => w.row)).toEqual([3])
  })
})

describe('settings files', () => {
  it('looks for <name>.tally.json, <name>.json, then tally.json', () => {
    expect(settingsFileNames('cs1-2024.csv')).toEqual(['cs1-2024.tally.json', 'cs1-2024.json', 'tally.json'])
  })

  it('reads snake_case and camelCase', () => {
    expect(parseSettingsFile('{"preset":"cs1","time_limit":90,"showPace":true}', 'tally.json')).toEqual({
      settings: { preset: 'CS1', timeLimitMinutes: 90, showPace: true },
      preset: 'CS1',
      errors: []
    })
    expect(parseSettingsFile('{"scoring":"partial","warn_unanswered":false}', 'x.json').settings).toEqual({ scoring: 'moodle', warnUnanswered: false })
  })

  it('reports each problem by key', () => {
    const r = parseSettingsFile('{"preset":"CS9","time_limit":"two hours","colour":"red","show_pace":"yes"}', 'exam.json')
    expect(r.errors.map((e) => e.column)).toEqual(['preset', 'time_limit', 'colour', 'show_pace'])
    expect(r.errors.every((e) => e.message.startsWith('exam.json: ') && e.fix)).toBe(true)
    expect(parseSettingsFile('{"preset": CS1}', 'tally.json').errors[0].message).toMatch(/not valid JSON/)
    expect(parseSettingsFile('[1]', 'tally.json').errors[0].message).toMatch(/one JSON object/)
  })
})

describe('importing under a preset', () => {
  let db: DB
  let dir: string
  afterEach(() => {
    db?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const setup = () => {
    ;({ db, dir } = freshDb())
    return createModule(db, { name: 'CS1', code: null, colour: 'cobalt', description: null }).id
  }

  it('the module preset checks the file and sets the quiz up for the exam', () => {
    const moduleId = setup()
    setModuleSettings(db, moduleId, { preset: 'CS1', topics: ['Recursion'] })
    expect(readModuleSettings(db, moduleId)).toEqual({ preset: 'CS1', topics: ['Recursion'] })
    const bad = previewImport(db, moduleId, 'cs1.csv', cs1(cs1Row('Q', 'All of these')))
    expect(bad.preset).toBe('CS1')
    expect(bad.ok).toBe(false)
    const text = cs1(cs1Row('Q1'), cs1Row('Q2'))
    expect(previewImport(db, moduleId, 'cs1.csv', text).ok).toBe(true)
    const { quizId } = commitImport(db, { moduleId, filename: 'cs1.csv', text, title: 'CS1 2024', mode: 'new', targetQuizId: null })
    expect(readQuizSettings(db, quizId)).toMatchObject({ preset: 'CS1', scoring: 'strict', timeLimitMinutes: 120, warnUnanswered: true })
  })

  it('a settings file picks the preset, and the screen can turn it off', () => {
    const moduleId = setup()
    const text = cs1(cs1Row('Q', 'All of these'))
    const p = previewImport(db, moduleId, 'cs1.csv', text, undefined, { settings: { name: 'cs1.json', text: '{"preset":"CS1"}' } })
    expect(p).toMatchObject({ ok: false, preset: 'CS1', settingsFile: 'cs1.json' })
    const off = previewImport(db, moduleId, 'cs1.csv', text, undefined, { settings: { name: 'cs1.json', text: '{"preset":"CS1"}' }, preset: 'none' })
    expect(off).toMatchObject({ ok: true, preset: null })
    const broken = previewImport(db, moduleId, 'cs1.csv', text, undefined, { settings: { name: 'cs1.json', text: '{"time_limit": -3}' } })
    expect(broken.ok).toBe(false)
    expect(broken.errors[0].message).toMatch(/^cs1\.json: /)
  })

  it('old CSVs import exactly as before with no preset', () => {
    const moduleId = setup()
    const text = ['question,option_a,option_b,type,correct', 'Q1,a,b,single,A'].join('\n')
    const p = previewImport(db, moduleId, 'old.csv', text)
    expect(p).toMatchObject({ ok: true, preset: null })
    const { quizId } = commitImport(db, { moduleId, filename: 'old.csv', text, title: 'Old', mode: 'new', targetQuizId: null })
    expect(readQuizSettings(db, quizId).preset).toBeNull()
    expect(db.prepare('SELECT settings_json FROM quizzes WHERE id = ?').pluck().get(quizId)).toBeNull()
  })
})

describe('shipped preset examples', () => {
  for (const [name, preset] of [
    ['cs1_example', 'CS1'],
    ['fc1_example', 'FC1'],
    ['ela_example', 'ELA']
  ] as const) {
    it(`${name}.csv passes the ${preset} checks, and its settings file names ${preset}`, () => {
      const text = readSample(`${name}.csv`)
      const file = parseSettingsFile(readSample(`${name}.tally.json`), `${name}.tally.json`)
      expect(file.errors).toEqual([])
      expect(file.preset).toBe(preset)
      const v = validateQuizCsv(text, { preset })
      expect(v.errors).toEqual([])
      // Only the "this is a sample, not a full paper" count warning.
      expect(v.warnings.filter((w) => !/questions; this file has/.test(w.message))).toEqual([])
      expect(v.questions.every((q) => q.key?.startsWith(name.slice(0, 3)) && q.source && q.traps?.length)).toBe(true)
    })
  }

  it('CS1: every question is worth 4 with E pinned; FC1 negative marks floor at 0', () => {
    const cs1 = validateQuizCsv(readSample('cs1_example.csv'), { preset: 'CS1' })
    expect(cs1.questions.map((q) => q.marks)).toEqual([4, 4, 4, 4, 4])
    expect(cs1.questions.every((q) => q.options[4].pinned && q.options[4].text === 'None of the other answers')).toBe(true)
    const fc1 = validateQuizCsv(readSample('fc1_example.csv'), { preset: 'FC1' })
    for (const q of fc1.questions) {
      const right = q.options.filter((o) => o.isCorrect).reduce((n, o) => n + (o.marks ?? 0), 0)
      expect(right).toBe(q.marks)
      expect(q.options.filter((o) => !o.isCorrect).every((o) => (o.marks ?? 0) < 0)).toBe(true)
    }
  })

  it('the template gives an id to every row and shows source and traps', () => {
    const v = validateQuizCsv(readSample('template.csv'))
    expect(v.errors).toEqual([])
    expect(v.warnings).toEqual([])
    expect(v.questions[1]).toMatchObject({ key: 'logic-02', source: '2024 exam Q3', traps: ['contradiction vs tautology'] })
  })
})
