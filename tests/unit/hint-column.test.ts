import { describe, expect, it } from 'vitest'
import type { ParsedQuestion } from '../../src/shared/types'
import { HINT_MAX, hintProblem } from '../../src/shared/hints'
import { buildGenerationMessages, generatedToCsv, questionsToCsv } from '../../src/main/ai/generate'
import { fixCsvMaths } from '../../src/main/csv/fixMaths'
import { validateQuizCsv } from '../../src/main/csv/validate'
import { QUIZ_CSV_GUIDE, QUIZ_FORMAT_GUIDE } from '../../src/main/mcp/guides'
import { writePermissions } from '../../src/main/mcp/permissions'
import { callTool, toolList } from '../../src/main/mcp/tools'
import { approveDraft, listDrafts } from '../../src/main/services/drafts'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { CHOICE_PROMPT, FULL_EXAMPLE, FULL_PROMPT, WRITTEN_PROMPT } from '../../src/shared/prompts'
import { freshDb, readSample } from './helpers'

const HEAD = 'question,option_a,option_b,option_c,type,correct'
const ROWS = ['Which organelle makes ATP?,Mitochondrion,Ribosome,Nucleus,single,A', 'What is $5^2$?,,,,short,25']
const HINTS = ['Think about where respiration happens.', 'Multiply the number by itself.']
const PLAIN = [HEAD, ...ROWS].join('\n')
const withHints = (hints: string[]): string => [`${HEAD},hint`, ...ROWS.map((r, i) => `${r},"${hints[i]}"`)].join('\n')

/** A question to check a hint against: the first option is the right one unless told otherwise. */
const pick = (prompt: string, options: string[], hint: string, right = [0]): ParsedQuestion => ({
  row: 2, prompt, type: right.length > 1 ? 'multi' : 'single', marks: 1, explanation: null, topic: null, hint,
  options: options.map((text, i) => ({ label: 'ABCDEFGHI'[i], text, isCorrect: right.includes(i) }))
}) as ParsedQuestion
const short = (prompt: string, answers: string[], hint: string): ParsedQuestion =>
  ({ row: 2, prompt, type: 'short', marks: 1, explanation: null, topic: null, hint, answers, answerRules: null, options: [] }) as ParsedQuestion

const setup = () => {
  const { db, dir } = freshDb()
  const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
  writePermissions(db, { createQuiz: true })
  const tool = (name: string, args: Record<string, unknown>) => callTool({ db, dataDir: dir, client: 'Claude' }, name, args)
  return { db, moduleId, tool }
}

describe('the hint column', () => {
  it('the hint column is read, saved and written back by questionsToCsv', () => {
    const { db, moduleId } = setup()
    const text = withHints(HINTS)
    const v = validateQuizCsv(text)
    expect(v.errors).toEqual([])
    expect(v.questions.map((q) => q.hint)).toEqual(HINTS)
    expect(validateQuizCsv(questionsToCsv(v.questions)).questions).toEqual(v.questions)
    commitImport(db, { moduleId, filename: 'q.csv', text, title: 'Q', mode: 'new', targetQuizId: null })
    expect(db.prepare('SELECT hint FROM questions ORDER BY position').pluck().all()).toEqual(HINTS)
  })

  it('a CSV without it imports as before with the same ids', () => {
    const v = validateQuizCsv(PLAIN)
    // Fixed ids: they must be the same as before the column existed.
    expect(v.questions.map((q) => q.key)).toEqual(['c-f70da70c32', 'c-088fb411a0'])
    expect(v.questions.map((q) => q.hint)).toEqual([null, null])
    expect(v.warnings.some((w) => w.column === 'hint')).toBe(false)
    expect(questionsToCsv(v.questions).split('\n')[0]).not.toContain('hint')
    expect(validateQuizCsv(withHints(HINTS)).questions.map((q) => q.key)).toEqual(v.questions.map((q) => q.key))
  })

  it('an imported CSV with a poor hint warns but imports', () => {
    const v = validateQuizCsv(withHints(['It is the mitochondrion.', 'Work out x^2 ![p](images/a.png)']))
    expect(v.ok).toBe(true)
    expect(v.questions).toHaveLength(2)
    expect(v.imagePaths).toEqual([])
    const about = v.warnings.filter((w) => w.column === 'hint')
    expect(about.map((w) => w.row)).toEqual(expect.arrayContaining([2, 3]))
    expect(about.map((w) => w.message).join(' ')).toMatch(/gives away the answer.*|plain text/)
    expect(about.map((w) => w.message).join(' ')).toMatch(/picture/)
    const long = validateQuizCsv(withHints([HINTS[0], 'a '.repeat(200)]))
    expect(long.ok).toBe(true)
    expect(long.warnings.find((w) => w.column === 'hint')?.message).toMatch(/300/)
    expect(validateQuizCsv(withHints(['', ''])).warnings.some((w) => w.column === 'hint')).toBe(false)
  })

  it('maths in a hint is fixed with the rest of the file', () => {
    expect(fixCsvMaths(withHints([HINTS[0], 'Try x^2 first.'])).text).toContain('Try $x^2$ first.')
  })

  it('every example Tally shows has hints that pass its own check', () => {
    const after = (p: string): string => p.slice(p.indexOf('Follow the structure of this example:') + 37).trim()
    for (const csv of [after(CHOICE_PROMPT), after(WRITTEN_PROMPT), FULL_EXAMPLE, readSample('example_new_formats.csv')]) {
      const v = validateQuizCsv(csv, { images: 'any', hints: 'require', plainMaths: 'error' })
      expect(v.errors.filter((e) => e.column === 'hint')).toEqual([])
      expect(v.questions.every((q) => !!q.hint)).toBe(true)
    }
  })
})

describe('hints in quizzes Claude writes', () => {
  const q = (o: Record<string, unknown> = {}) => ({
    type: 'single', question: 'Which organelle makes ATP?', options: ['Mitochondrion', 'Ribosome', 'Nucleus', 'Golgi', 'Lysosome'], correct: ['A'], hint: HINTS[0], ...o
  })
  const quiz = (...questions: unknown[]) => ({ module: 'Biology', title: 'Cells', questions })

  it('create_quiz without a hint is sent back, naming the questions', async () => {
    const { db, tool } = setup()
    const r = await tool('create_quiz', quiz(q(), q({ question: 'Which makes proteins?', correct: ['B'], hint: undefined }), q({ question: 'Which holds DNA?', correct: ['C'], hint: ' ' })))
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/Question 2 \(hint\).*no hint/)
    expect(r.text).toMatch(/Question 3 \(hint\)/)
    expect(r.text).not.toMatch(/Question 1 /)
    expect(listDrafts(db, null)).toEqual([])
  })

  it('a missing hint is listed beside other problems, in one go', async () => {
    const { tool } = setup()
    const r = await tool('create_quiz', quiz(q({ correct: ['F'], hint: undefined })))
    expect(r.text).toMatch(/\(correct\)/)
    expect(r.text).toMatch(/\(hint\)/)
  })

  it('a hint that states the answer is sent back', async () => {
    const { tool } = setup()
    expect((await tool('create_quiz', quiz(q({ hint: 'It is the MITOCHONDRION.' })))).text).toMatch(/Question 1 \(hint\).*gives away the answer/)
    expect((await tool('create_quiz', quiz(q({ hint: 'Look at option A.' })))).text).toMatch(/Question 1 \(hint\)/)
    expect((await tool('create_quiz', quiz(q({ hint: 'See ![cell](images/c.svg)' })))).text).toMatch(/picture/)
    expect((await tool('create_quiz', quiz(q({ hint: 'x'.repeat(HINT_MAX + 1) })))).text).toMatch(/300/)
  })

  it('a good quiz keeps its hints through the draft', async () => {
    const { db, tool } = setup()
    expect((await tool('create_quiz', quiz(q({ hint: 'Which one burns glucose, like $x^2$?' })))).isError).toBe(false)
    approveDraft(db, listDrafts(db, null)[0].id, 'Cells')
    expect(db.prepare('SELECT hint FROM questions').pluck().all()).toEqual(['Which one burns glucose, like $x^2$?'])
  })

  it('create_quiz_from_csv needs them too, by row, and flags plain maths in them', async () => {
    const { tool } = setup()
    const send = (csv: string) => tool('create_quiz_from_csv', { module: 'Biology', title: 'Cells', csv })
    const none = await send(PLAIN)
    expect(none.isError).toBe(true)
    expect(none.text).toMatch(/CSV row 2 \(hint\)[\s\S]*CSV row 3 \(hint\)/)
    expect((await send(withHints([HINTS[0], 'Work out x^2.']))).text).toMatch(/CSV row 3 \(hint\): "x\^2" looks like maths/)
    expect((await send(withHints(HINTS))).isError).toBe(false)
  })

  it('tells Claude a hint is required, what a good one is, and not to ask the student', () => {
    const tools = toolList()
    const create = tools.find((t) => t.name === 'create_quiz')!
    const item = (create.inputSchema as { properties: { questions: { items: { required: string[]; properties: Record<string, { description: string }> } } } }).properties.questions.items
    expect(item.required).toEqual(['type', 'question', 'hint'])
    expect(item.properties.hint.description).toMatch(/first step/)
    for (const text of [create.description, tools.find((t) => t.name === 'create_quiz_from_csv')!.description, QUIZ_FORMAT_GUIDE, QUIZ_CSV_GUIDE]) {
      expect(text).toMatch(/hint/)
      expect(text).toMatch(/don't ask/)
    }
    expect(tools.find((t) => t.name === 'save_study_pack')!.description).toMatch(/hint/)
  })
})

describe('hints from other AIs', () => {
  const Q = { type: 'single', question: 'Q?', options: ['a1', 'b1', 'c1', 'd1', 'e1'], correct: ['A'] }
  it('are asked for and kept, and never block the quiz when missing', () => {
    for (const p of [CHOICE_PROMPT, WRITTEN_PROMPT, FULL_PROMPT]) expect(p).toMatch(/\bhint\b.*first step/)
    const [system] = buildGenerationMessages({ topic: 'T', count: 2, difficulty: 'mixed', format: 'mixed', instructions: null } as never, null)
    expect(system.content).toMatch(/"hint":/)
    const g = generatedToCsv(JSON.stringify({ questions: [{ ...Q, hint: 'Try x^2.' }, { ...Q, question: 'R?' }, { type: 'written', question: 'W?', model_answer: 'M', mark_scheme: [{ point: 'P', marks: 1 }], hint: 'Start here.' }] }))
    expect(g.issues).toEqual([])
    expect(validateQuizCsv(g.csv).questions.map((x) => x.hint)).toEqual(['Try $x^2$.', null, 'Start here.'])
  })
})

describe('hintProblem', () => {
  const ORGANELLES = ['Mitochondrion', 'Ribosome', 'Golgi body']
  const TF = ['True', 'False']

  it.each<[string, ParsedQuestion]>([
    ['no hint', pick('Q?', ORGANELLES, '')],
    ['a good hint', pick('Which makes ATP?', ORGANELLES, 'Where does respiration happen?')],
    ['one digit used in passing', short('Solve $2x = 8$.', ['4'], 'It takes 4 steps: start by dividing both sides.')],
    ['one digit in a longer number', short('Q?', ['4'], 'Think of 14, 40 and 4.5.')],
    ['one letter', pick('Which is the constant?', ['$c$', '$x$'], 'Differentiate and see if c or x goes away.')],
    ['a lower-case article', pick('Q?', ORGANELLES, 'The answer is a structure with two membranes, and the option a student misses.')],
    ['true in passing', pick('Every tree is bipartite.', TF, 'Is this true for a tree with one vertex?')],
    ['whether it is true', pick('Every tree is bipartite.', TF, 'To check whether it is true, colour the levels.')],
    ['a condition', pick('What is $x$?', ['0', '1'], 'Think about when the result is 0.')],
    ['a word from the question', pick('Why does water boil at 100 °C?', ['Water', 'Oil'], 'What bonds hold water molecules together?')],
    ['inside a longer word', pick('Which pet?', ['Cat', 'Dog'], 'Look at the category first.')],
    ['inside a longer word, short', short('Which charge carrier?', ['ion'], 'Look at the solution and its direction.')],
    ['a wrong option that holds the answer', pick('Which moves water?', ['Osmosis', 'Reverse osmosis'], 'Reverse osmosis needs pressure. Does this?')],
    ['every option named', pick('First in, first out?', ['Queue', 'Stack'], 'Compare a queue with a stack: which end do you take from?')],
    ['a keyword that is an ordinary word', pick('Which keyword starts a counted loop?', ['`for`', '`while`'], 'Look for the one with a counter.')],
    ['a direction in passing', pick('What happens to the rate?', ['Increases', 'Decreases'], 'What happens to collisions as temperature increases?')],
    ['a number inside a sum', short('Q?', ['12'], 'Start from $12 \\times 3$ and $x^{12}$.')],
    ['a negative of the answer', short('Q?', ['12'], 'Where is $-12$ on the line?')],
    ['a number in the question', short('How many of the 12 are left?', ['12'], 'Begin with all 12.')],
    ['a base', short('How many?', ['10'], 'Work in base 10.')],
    ['maths inside a longer expression', pick('Which?', ['$2x$', '$3x$'], 'Compare with $2x + 1$ and $x^{2x}$.')],
    ['the method for a maths answer', pick('Differentiate $x^2$.', ['$2x$', '$x$'], 'Use $\\frac{d}{dx} x^n = n x^{n-1}$.')],
    ['choosing a variable', pick('Solve.', ['1', '2', '3'], 'Choose A so that the terms cancel, then eliminate B.')],
    ['the word I', pick('Q?', 'x1 x2 x3 x4 x5 x6 x7 x8 x9'.split(' '), 'Give the answer I would expect from a chemist.')],
    ['logic about a letter', pick('When is $A \\land \\neg B$ true?', ['x1', 'y1'], 'Find the row with A but not B.')],
    ['the answer as a value to try', short('What is the slope at $x = 0$?', ['0'], 'Set $x = 0$ after differentiating.')],
    ['a noun the question does not ask about', short('How many roots?', ['0'], 'Suppose the discriminant is 0. The discriminant is 0 at a repeated root.')],
    ['a wrong option as a comparison', pick('How fast is a scan?', ['$O(n)$', '$O(n^2)$'], 'A nested loop would give $O(n^2)$. Is there one?')],
    ['a chemical part of a name', pick('Which gas?', ['Carbon dioxide', 'Oxygen'], 'It has one carbon atom.')],
    ['options that are pictures', pick('Which graph?', ['![g](images/a.svg)', '![h](images/b.svg)'], 'Where does it cross the axis?')]
  ])('lets through %s', (_n, question) => {
    expect(hintProblem(question)).toBeNull()
  })

  it.each<[string, ParsedQuestion]>([
    ['the option in another case', pick('Q?', ORGANELLES, 'the MITOCHONDRION does this')],
    ['other spacing', pick('Q?', ['Golgi body', 'x'], 'Think of the golgi   body.')],
    ['a line break and a hyphen', pick('Q?', ['Half life', 'x'], 'Use the half-\nlife'.replace('\n', ''))],
    ['a plural', pick('Q?', ['Ribosome', 'x'], 'Ribosomes do this.')],
    ['bold', pick('Q?', ORGANELLES, 'Think **mitochondrion**.')],
    ['the answer is B', pick('Q?', ['x1', 'y1'], 'The answer is B', [1])],
    ['the answer is b, lower case', pick('Q?', ['x1', 'y1'], 'the answer is b.', [1])],
    ['the answer: (B)', pick('Q?', ['x1', 'y1'], 'Answer: (B)', [1])],
    ['option B', pick('Q?', ['x1', 'y1'], 'Look again at option B.', [1])],
    ['a wrong option ruled out', pick('Q?', ['x1', 'y1', 'z1'], 'You can rule out option C.')],
    ['pick B', pick('Q?', ['x1', 'y1'], 'Pick B.', [1])],
    ['B is correct', pick('Q?', ['x1', 'y1'], 'B is correct.', [1])],
    ['A and C are both right', pick('Q?', ['x1', 'y1', 'z1'], 'A and C are both right.', [0, 2])],
    ['a sum worked out to the answer', short('What is $\\binom{5}{2}$?', ['10'], '$\\frac{5 \\times 4}{2} = 10$.')],
    ['a power worked out', short('Bits in a byte?', ['8'], 'It equals $2^3 = 8$.')],
    ['there are 8', short('Bits in a byte?', ['8'], 'There are 8.')],
    ['only the letter', pick('Q?', ['x1', 'y1'], 'B', [1])],
    ['not B', pick('Q?', ['x1', 'y1', 'z1'], 'Not C, and not B.')],
    ["isn't B", pick('Q?', ['x1', 'y1'], "The answer isn't B.")],
    ['correct: B', pick('Q?', ['x1', 'y1'], 'Correct: B', [1])],
    ['answer=B', pick('Q?', ['x1', 'y1'], 'answer=B', [1])],
    ['true for all', pick('True or false: $n < n + 1$.', TF, 'This is true for all $n$.')],
    ['an equation alone', short('Solve.', ['4'], '$x = 4$')],
    ['a negative solution', short('Solve.', ['-3'], 'The solution is $x = -3$.')],
    ['what the question asks for', short('What is the limit?', ['0'], 'The limit is 0.')],
    ['a number near enough to be marked right', short('What is $g$?', ['9.8 m/s^2 tol=0.1'], '$g$ is about 9.81.')],
    ['a hexadecimal prefix', short('178 in hex?', ['B2 base=16'], 'It is 0xB2.')],
    ['roots and fractions written another way', pick('Q?', ['$\\frac{\\pi}{2}$', '$\\sqrt{2}$'], 'A quarter turn is π/2.')],
    ['a root', pick('Q?', ['$\\sqrt{2}$', '$2$'], 'Use $\\sqrt 2$.')],
    ['one of several right options', pick('Q?', ['Mitosis', 'x', 'Meiosis'], 'One of them is meiosis.', [0, 2])],
    ['true, stated', pick('Every tree is bipartite.', TF, 'The answer is true.')],
    ['false, stated', pick('Every tree is a cycle.', TF, 'This statement is false.', [1])],
    ['one digit, stated', short('Solve $2x = 8$.', ['4'], 'Divide by two, so $x = 4$.')],
    ['one digit as a word', short('Solve $2x = 8$.', ['4'], 'The answer is four.')],
    ['one digit alone', short('Solve $2x = 8$.', ['4'], '$4$')],
    ['a word from the question, stated', pick('Is water or oil denser?', ['Water', 'Oil'], 'The answer is water.')],
    ['a longer number', short('What is $5^2$?', ['25'], '$5 \\times 5 = 25$')],
    ['a number written another way', short('Q?', ['0.5'], 'It comes to 0.50 exactly.')],
    ['a thousand separator', short('Q?', ['181440'], 'About 181,440 ways.')],
    ['a number with its unit and rules', short('Q?', ['147 ns tol=0.5'], 'Double it to get 147ns.')],
    ['a second accepted answer', short('Q?', ['0.5', '1/2'], 'It is $\\frac{1}{2}$ of the total.')],
    ['LaTeX spaced differently', pick('Q?', ['$x^2 + 1$', '$x$'], 'Expand to get $x^{2}+1$.')],
    ['LaTeX against plain text', pick('Q?', ['$2x$', '$x$'], 'The derivative is 2x.')],
    ['one side of an equation', pick('Differentiate.', ['$2x$', '$x$'], "$f'(x) = 2x$")],
    ['logic symbols', pick('Q?', ['$P \\lor Q$', '$P$'], 'It is the same as P ∨ Q.')],
    ['a formula in roman type', pick('Q?', ['$\\mathrm{H_2O}$', '$\\mathrm{CO_2}$'], 'Think of H2O.')]
  ])('catches %s', (_n, question) => {
    expect(hintProblem(question)).toMatch(/gives away the answer|option letters/)
  })

  it('catches a matching pair, but not an item or a choice alone', () => {
    const match = (hint: string): ParsedQuestion =>
      ({ ...pick('Match each.', ['Energy', 'Proteins', 'DNA storage'], hint), type: 'match', items: ['Mitochondrion', 'Ribosome', 'Nucleus'], matches: ['A', 'B', 'C'] }) as ParsedQuestion
    expect(hintProblem(match('Start with the mitochondrion. Which need energy to run?'))).toBeNull()
    expect(hintProblem(match('Is it the ribosome or the nucleus that makes proteins?'))).toBeNull()
    expect(hintProblem(match('The ribosome makes proteins.'))).toMatch(/gives away/)
    expect(hintProblem(match('1:A, then the rest.'))).toMatch(/gives away/)
    // Every pair in one sentence names several of each, but isn't a comparison.
    expect(hintProblem(match('The ribosome makes proteins and the nucleus is DNA storage.'))).toMatch(/gives away/)
    expect(hintProblem(match('Mitochondrion → energy, ribosome → proteins.'))).toMatch(/gives away/)
    expect(hintProblem(match('Compare the ribosome and the nucleus: which holds DNA storage and which makes proteins'))).toBeNull()
  })

  it('checks a written question against its model answer and marking points', () => {
    const w = (hint: string): ParsedQuestion =>
      ({ ...short('Why do enzymes stop working when hot?', [], hint), type: 'written', modelAnswer: 'The enzyme denatures.', markScheme: [{ text: 'Active site changes shape (accept: deforms)', marks: 1 }, { text: 'Denatures', marks: 1 }] }) as ParsedQuestion
    expect(hintProblem(w('What does heat do to the bonds that hold a protein in shape?'))).toBeNull()
    expect(hintProblem(w('Say that the active site changes shape.'))).toMatch(/gives away/)
    expect(hintProblem(w('the enzyme denatures'))).toMatch(/gives away/)
  })
})
