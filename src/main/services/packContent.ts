import katex from 'katex'
import { z } from 'zod'
import { mayHavePicture } from '../../shared/assets'
import { graphProblems } from '../../shared/graph'
import { MAX_PACK_SLIDES } from '../../shared/packPrompt'
import { findPlainMaths } from '../../shared/plainMaths'
import type { PackContent } from '../../shared/types'

// What Claude writes for a study pack: its shape, its limits, and the checks on its text.

const words = (max: number) => z.string().trim().min(1).max(max)
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

const concept = z
  .object({
    title: words(140).describe('The idea, as a short heading, e.g. "Competitive inhibitors change Km, not Vmax".'),
    topic: optional(120).describe('The topic, spelled as in the brief.'),
    definitions: z
      .array(z.object({ term: words(120), meaning: words(600) }).strict())
      .max(8)
      .describe('Every key term this concept needs, each with a precise one or two sentence definition.'),
    misunderstanding: words(1500).describe("Why THIS student's answers were wrong: what they chose or wrote, and the thinking that leads there. Speak to them as you."),
    idea: words(2500).describe('The right idea, explained so it makes sense. Put a graph or chart block here where a picture helps.'),
    example: optional(2500).describe('A worked example, step by step.'),
    remember: optional(300).describe('One line to remember.'),
    source: optional(240).describe("Where it comes from, copied from the question's source in the brief. Leave it out when the brief gives none; never invent one.")
  })
  .strict()

export const contentShape = {
  summary: words(1500).describe('Two to four sentences: how it went, what the mistakes have in common, and what to do first.'),
  patterns: z
    .array(z.object({ title: words(140), detail: words(1000) }).strict())
    .max(8)
    .describe('Patterns across the mistakes, costliest first. Only ones the brief shows.'),
  plan: z.array(words(500)).min(1).max(10).describe('What to do next, in order: short, concrete steps.'),
  concepts: z.array(concept).min(1).max(MAX_PACK_SLIDES).describe('One per root misunderstanding, costliest first.')
}

export const contentSchema = z.object(contentShape).strict()

/** Read content saved earlier (perhaps by another computer), or null if it isn't a study pack's. */
export function readContent(json: string): PackContent | null {
  try {
    const r = contentSchema.safeParse(JSON.parse(json))
    return r.success ? r.data : null
  } catch {
    return null
  }
}

/** Each formula in some text: $…$ and $$…$$, leaving out code and \$. */
function formulas(text: string): { tex: string; display: boolean }[] {
  const out: { tex: string; display: boolean }[] = []
  const re = /(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]*`|\\\$|\$\$([\s\S]*?)\$\$|\$((?:\\.|[^$\\\n])+)\$/g
  for (const m of text.matchAll(re)) {
    if (m[2]?.trim()) out.push({ tex: m[2], display: true })
    else if (m[3]?.trim()) out.push({ tex: m[3], display: false })
  }
  return out
}

/** What stops one piece of text being shown, in a pack of the named kind. */
export function textProblems(text: string, kind = 'study pack'): string[] {
  const out = graphProblems(text).map((p) => `${p.message} ${p.fix}`)
  const plain = findPlainMaths(text)
  if (plain) {
    out.push(`"${plain.sample}" looks like maths written as plain text, so it won't be typeset. Write maths in LaTeX between dollar signs, such as $x^2$ or $\\sqrt{x}$.`)
  }
  for (const f of formulas(text)) {
    try {
      katex.renderToString(f.tex, { displayMode: f.display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 200 })
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/^KaTeX parse error:\s*/, '').slice(0, 160)
      out.push(`The formula $${f.tex.trim().slice(0, 80)}$ can't be typeset: ${why}. Correct the LaTeX.`)
    }
  }
  // A picture would have to come from the web, and a pack must not load anything.
  if (mayHavePicture(text)) out.push(`A ${kind} can't show images. Use a graph or chart block, a table or words instead.`)
  return out
}

/** Everything wrong with the text of a pack, each as one line saying where. */
export function contentProblems(title: string, c: PackContent): string[] {
  const out: string[] = []
  const check = (where: string, text: string | null): void => {
    if (text) for (const p of textProblems(text)) out.push(`${where}: ${p}`)
  }
  check('title', title)
  check('summary', c.summary)
  c.patterns.forEach((p, i) => {
    check(`pattern ${i + 1} (title)`, p.title)
    check(`pattern ${i + 1} (detail)`, p.detail)
  })
  c.plan.forEach((p, i) => check(`plan step ${i + 1}`, p))
  c.concepts.forEach((x, i) => {
    const at = `concept ${i + 1}`
    check(`${at} (title)`, x.title)
    x.definitions.forEach((d, j) => {
      check(`${at}, definition ${j + 1} (term)`, d.term)
      check(`${at}, definition ${j + 1} (meaning)`, d.meaning)
    })
    check(`${at} (misunderstanding)`, x.misunderstanding)
    check(`${at} (idea)`, x.idea)
    check(`${at} (example)`, x.example)
    check(`${at} (remember)`, x.remember)
  })
  return out
}
