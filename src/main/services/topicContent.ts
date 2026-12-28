import { z } from 'zod'
import { TOPIC_LIMITS } from '../../shared/topicPrompt'
import type { TopicContent, TopicDiagram } from '../../shared/types'
import { mayHavePicture } from '../../shared/assets'
import { MAX_SVG_BYTES, normaliseSvg, svgProblem, svgSyntaxProblem } from '../csv/svg'
import { textProblems } from './packContent'

// What Claude writes for a topic pack: its shape, its limits, and the checks on its text and drawings.

/** All the drawings in one pack together, so a pack stays quick to sync and print. */
export const MAX_TOPIC_SVG_BYTES = 600 * 1024

const words = (max: number) => z.string().trim().min(1).max(max)
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)
const list = <T extends z.ZodType>(item: T, [min, max]: readonly [number, number]) => z.array(item).min(min).max(max)

const diagram = z
  .object({
    // Checked for size and safety with the rest of the text, so every problem is listed at once.
    svg: z.string().min(1).max(MAX_SVG_BYTES).describe('One <svg> element with a viewBox, drawn with shapes and <text>. No scripts, links or outside files.'),
    alt: words(400).describe('What the drawing shows, for someone who cannot see it.')
  })
  .strict()
  .nullish()
  .transform((v) => v ?? null)

const slide = z
  .object({
    title: words(100).describe('The one idea on this slide, as a short heading.'),
    body: words(1500).describe('Short bullet points, a table, or a graph or chart block. Not a wall of prose.'),
    terms: z
      .array(z.object({ term: words(80), meaning: words(400) }).strict())
      .max(6)
      .default([])
      .describe('Terms introduced on this slide, each with a precise definition.'),
    diagram,
    remember: optional(240).describe('One line worth remembering.'),
    source: optional(240).describe('e.g. "Lecture 3, page 12", only when it comes from the materials.')
  })
  .strict()

const example = z
  .object({
    title: words(100),
    question: words(900),
    steps: z.array(words(600)).min(1).max(10).describe('The working, one justified step at a time.'),
    answer: words(400),
    diagram
  })
  .strict()

const question = z
  .object({
    question: words(1000),
    marks: z
      .number()
      .int()
      .min(1)
      .max(30)
      .nullish()
      .transform((v) => v ?? null),
    diagram,
    solution: words(2000).describe('The full working, shown on the slide after the question.'),
    answer: words(500)
  })
  .strict()

export const contentShape = {
  overview: words(600).describe('One to three sentences: what the topic is and why it matters.'),
  outcomes: list(words(200), TOPIC_LIMITS.outcomes).describe('What the student will be able to do.'),
  explain: list(slide, TOPIC_LIMITS.explain).describe('The explanation, one idea per slide, in teaching order.'),
  examples: list(example, TOPIC_LIMITS.examples).describe('Worked examples, easy to hard.'),
  questions: list(question, TOPIC_LIMITS.questions).describe('Exam-style questions of rising difficulty.'),
  recap: list(words(200), TOPIC_LIMITS.recap).describe('The points to remember, for the last slide.')
}

const contentSchema = z.object(contentShape).strict()

/** Read content saved earlier (perhaps by another computer), or null if it isn't a topic pack's. */
export function readContent(json: string): TopicContent | null {
  try {
    const r = contentSchema.safeParse(JSON.parse(json))
    // A pack from elsewhere must not run or load anything either.
    return r.success && !diagramsOf(r.data).some((d) => svgProblem(d.diagram.svg)) && !textsOf(r.data).some(mayHavePicture) ? r.data : null
  } catch {
    return null
  }
}

/** Every piece of a pack's text; drawings and their descriptions are never read as Markdown. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, v]) => (key === 'diagram' ? [] : textsOf(v)))
}

/** Every drawing in a pack, with where it is. */
function diagramsOf(c: TopicContent): { where: string; diagram: TopicDiagram }[] {
  const at = (name: string, items: { diagram: TopicDiagram | null }[]) => items.flatMap((x, i) => (x.diagram ? [{ where: `${name} ${i + 1} (diagram)`, diagram: x.diagram }] : []))
  return [...at('explanation slide', c.explain), ...at('example', c.examples), ...at('question', c.questions)]
}

/** The drawings ready to store: each given the SVG namespace if it was left out. */
export function normaliseDiagrams(c: TopicContent): TopicContent {
  const tidy = <T extends { diagram: TopicDiagram | null }>(x: T): T => (x.diagram ? { ...x, diagram: { ...x.diagram, svg: normaliseSvg(x.diagram.svg) } } : x)
  return { ...c, explain: c.explain.map(tidy), examples: c.examples.map(tidy), questions: c.questions.map(tidy) }
}

/** Everything wrong with a pack's text and drawings, each as one line saying where. */
export function contentProblems(title: string, c: TopicContent): string[] {
  const out: string[] = []
  const check = (where: string, text: string | null): void => {
    if (text) for (const p of textProblems(text, 'topic pack')) out.push(`${where}: ${p}`)
  }
  check('title', title)
  check('overview', c.overview)
  c.outcomes.forEach((x, i) => check(`outcome ${i + 1}`, x))
  c.explain.forEach((s, i) => {
    const at = `explanation slide ${i + 1}`
    check(`${at} (title)`, s.title)
    check(`${at} (body)`, s.body)
    s.terms.forEach((t, j) => {
      check(`${at}, term ${j + 1}`, t.term)
      check(`${at}, term ${j + 1} (meaning)`, t.meaning)
    })
    check(`${at} (remember)`, s.remember)
    check(`${at} (source)`, s.source)
  })
  c.examples.forEach((x, i) => {
    const at = `example ${i + 1}`
    check(`${at} (title)`, x.title)
    check(`${at} (question)`, x.question)
    x.steps.forEach((s, j) => check(`${at} (step ${j + 1})`, s))
    check(`${at} (answer)`, x.answer)
  })
  c.questions.forEach((x, i) => {
    const at = `question ${i + 1}`
    check(at, x.question)
    check(`${at} (solution)`, x.solution)
    check(`${at} (answer)`, x.answer)
  })
  c.recap.forEach((x, i) => check(`recap point ${i + 1}`, x))

  let bytes = 0
  for (const { where, diagram: d } of diagramsOf(c)) {
    // As it will be stored, so what is saved can always be read back.
    const svg = normaliseSvg(d.svg)
    bytes += Buffer.byteLength(svg, 'utf8')
    const why = svgProblem(svg) ?? svgSyntaxProblem(svg)
    if (why) out.push(`${where}: the drawing ${why}`)
    // Without one the drawing has no shape of its own and can't be scaled to the slide.
    else if (!/<svg\b[^>]*\sviewBox\s*=/.test(svg)) out.push(`${where}: the drawing has no viewBox. Add one to the <svg> element, such as viewBox="0 0 400 240".`)
  }
  if (bytes > MAX_TOPIC_SVG_BYTES) out.push(`The drawings together are larger than ${MAX_TOPIC_SVG_BYTES / 1024} KB. Simplify them or leave some out.`)
  return out
}
