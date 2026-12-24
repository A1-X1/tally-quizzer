import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { extractSource } from '../../src/main/ai/extract'
import { buildGenerationMessages, generatedToCsv } from '../../src/main/ai/generate'
import { markingTotal, parseMarking } from '../../src/main/ai/mark'
import { fixCsvMaths } from '../../src/main/csv/fixMaths'
import { validateQuizCsv } from '../../src/main/csv/validate'

const Q = { type: 'single', question: 'Q?', options: ['a', 'b', 'c', 'd', 'e'], correct: ['A'] }
const first = (answer: Parameters<typeof generatedToCsv>[0]) => {
  const g = generatedToCsv(answer)
  expect(g.issues).toEqual([])
  return validateQuizCsv(g.csv).questions[0]
}

describe('reading what an AI wrote', () => {
  it('reads an answer whose questions hold graph blocks or code', () => {
    const question = 'Read $f(1)$.\n\n```graph\nx: -1..5\ny: -2..8\ny = x^2\n```'
    const json = JSON.stringify({ questions: [{ ...Q, question }] })
    for (const answer of [json, '```json\n' + json + '\n```', 'Here it is:\n```json\n' + json + '\n```\nEnjoy {it}.']) expect(first(answer).prompt).toBe(question)
  })

  it('takes a quiz that is already data as it is, new lines and all', () => {
    const question = 'What does this print?\n\n```python\ni = 0\nu = 5\nprint(i + u)\n```'
    expect(first({ questions: [{ ...Q, question }] }).prompt).toBe(question)
  })

  it('matches a numeric answer to the option that says it, not to the option in that place', () => {
    expect(first({ questions: [{ ...Q, options: ['2', '4', '6', '8', '10'], correct: ['4'] }] }).options.filter((o) => o.isCorrect).map((o) => o.text)).toEqual(['4'])
    expect(first({ questions: [{ ...Q, correct: [3] }] }).options.filter((o) => o.isCorrect).map((o) => o.text)).toEqual(['c'])
  })

  it('reports a correct answer it cannot place instead of leaving it out', () => {
    const g = generatedToCsv({ questions: [{ ...Q, type: 'multi', correct: ['A', 'F'] }] })
    expect(g.issues[0]).toMatchObject({ column: 'correct' })
  })

  it('puts the source in its own column, and leaves general knowledge out', () => {
    expect(first({ questions: [{ ...Q, explanation: 'Because.', source: 'Lecture 3, page 12' }] })).toMatchObject({ source: 'Lecture 3, page 12', explanation: 'Because.' })
    expect(first({ questions: [{ ...Q, explanation: 'Because.', source: 'General knowledge' }] })).toMatchObject({ source: null, explanation: 'Because.' })
  })

  it('asks for the source by material name and page or slide marker', () => {
    const m = buildGenerationMessages(
      { moduleId: 1, topic: 'Cells', count: 5, difficulty: 'mixed', format: 'mixed', instructions: null, sourceTokens: [], materialIds: [], extendQuizId: null },
      '<<<SOURCE: Lecture 3 (l3.pdf)>>>\n[Page 1]\nText\n<<<END SOURCE: Lecture 3 (l3.pdf)>>>'
    )
    expect(m[0].content).toMatch(/<material name>, page N/)
    expect(m[0].content).toMatch(/\[Slide N\]/)
  })
})

describe('reading marks an AI gave', () => {
  const scheme = [
    { text: 'One', marks: 1 },
    { text: 'Two', marks: 1 }
  ]
  it('keeps LaTeX written with single backslashes', () => {
    const m = parseMarking('{"points":[{"awarded":1,"evidence":"","reason":"Uses $\\frac{1}{2}$ and $\\alpha$."},{"awarded":0}],"feedback":"See $\\theta$."}', scheme, null)
    expect(m.points[0].reason).toBe('Uses $\\frac{1}{2}$ and $\\alpha$.')
    expect(m.feedback).toBe('See $\\theta$.')
  })
  it('never totals more than the points add up to', () => {
    const points = [0.25, 0.25, 0.25].map((awarded) => ({ awarded, evidence: '', reason: '' }))
    expect(markingTotal({ points, feedback: '', markedBy: 'ai', model: null, markedAt: '', edited: false })).toBe(0.75)
  })
})

describe('reading a slide deck', () => {
  it('numbers slides in the order they are shown, not the order they were made', async () => {
    const zip = new JSZip()
    const slide = (t: string): string => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`
    zip.file('ppt/slides/slide1.xml', slide('Shown second, made first'))
    zip.file('ppt/slides/slide2.xml', slide('Shown first, made second'))
    zip.file('ppt/presentation.xml', '<p:presentation><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>')
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      '<Relationships><Relationship Id="rId2" Type="t/slide" Target="slides/slide1.xml"/><Relationship Target="/ppt/slides/slide2.xml" Type="t/slide" Id="rId3"/></Relationships>'
    )
    const r = await extractSource('deck.pptx', await zip.generateAsync({ type: 'uint8array' }))
    expect(r.text).toBe('[Slide 1]\nShown first, made second\n\n[Slide 2]\nShown second, made first')
  })
})

describe('writing a file’s maths as LaTeX', () => {
  it('finds the columns however the header is written', () => {
    const r = fixCsvMaths('Question,Option A,Option B,Type,Correct\nWhat is 2+2?,x^2,x^3,single,A\n')
    expect(r.changed).toBe(2)
  })
})
