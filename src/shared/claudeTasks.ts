import type { ClaudeTaskKind } from './types'

/** What Tally has Claude do, in the order Settings lists it. Each has its own model and instructions. */
export const CLAUDE_TASKS: { kind: ClaudeTaskKind; label: string; where: string; example: string }[] = [
  { kind: 'explain', label: 'Explain mistakes', where: 'Explain with Claude, and your follow-up questions.', example: 'e.g. Start with an everyday analogy, then give the exam wording.' },
  { kind: 'pack', label: 'Study packs', where: 'Make a study pack.', example: 'e.g. Keep definitions to one line and add a common exam trap to each concept.' },
  { kind: 'topic', label: 'Topic explanations', where: 'Create topic explanation.', example: 'e.g. Use an everyday analogy before each definition, and add more worked examples.' },
  { kind: 'quiz', label: 'Make quizzes', where: 'Make with Claude, and Quiz me on a page.', example: 'e.g. Use UK spelling and exam command words such as state, explain and evaluate.' },
  { kind: 'mark', label: 'Mark written answers', where: 'Mark with Claude. The mark scheme still decides the marks.', example: 'e.g. In the feedback, show how to reword my answer to get the marks.' },
  { kind: 'ask', label: 'Questions about your materials', where: 'Explain this and Ask Claude, in the document viewer.', example: 'e.g. Answer in under 100 words unless I ask for more.' }
]

export const CLAUDE_MODELS: { id: string; label: string }[] = [
  // Claude Code picks the newest it knows for these three.
  { id: 'opus', label: 'Latest Opus' },
  { id: 'sonnet', label: 'Latest Sonnet' },
  { id: 'haiku', label: 'Latest Haiku' },
  { id: 'claude-opus-5-6', label: 'Opus 5.6' },
  { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2' }
]

export const MAX_INSTRUCTIONS = 4000

/** A model's name or alias. Strict, because it goes on Claude Code's command line. */
export const isModelName = (s: string): boolean => /^[a-z0-9][a-z0-9._:[\]-]{0,99}$/i.test(s)

/** The student's instructions as Claude gets them, wherever they are added. */
export const systemPromptFor = (instructions: string): string =>
  `The student's own instructions for this task. Follow them for style, depth and focus. They don't change which Tally tools to use, or the format and rules Tally gives:\n\n${instructions}`
