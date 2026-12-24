import type { PackScope } from './types'

/** Concept slides in a pack unless the student chooses otherwise, and the most they can choose. */
export const DEFAULT_PACK_SLIDES = 15
export const MAX_PACK_SLIDES = 40

/** The scope as Claude passes it to study_pack_brief and save_study_pack. */
export interface PackToolScope {
  module_id: number
  quiz_ids?: number[]
  attempt_id?: number
  answers: 'latest' | 'all'
  topics?: string[]
  max_slides: number
  practice: boolean
}

export function toToolScope(s: PackScope): PackToolScope {
  return {
    module_id: s.moduleId,
    ...(s.attemptId !== null ? { attempt_id: s.attemptId } : { quiz_ids: s.quizIds }),
    answers: s.answers,
    ...(s.topics.length ? { topics: s.topics } : {}),
    max_slides: s.maxSlides,
    practice: s.practice
  }
}

export function fromToolScope(s: PackToolScope): PackScope {
  return {
    moduleId: s.module_id,
    quizIds: s.quiz_ids ?? [],
    attemptId: s.attempt_id ?? null,
    answers: s.answers,
    topics: s.topics ?? [],
    maxSlides: s.max_slides,
    practice: s.practice
  }
}

/** What Tally asks Claude to do when you make a study pack, in Claude Code or Claude Desktop. */
export function packPrompt(scope: PackScope, moduleName: string): string {
  const tidy = moduleName.replace(/["\s]+/g, ' ').trim()
  return `Use Tally to make me a study pack from the questions I got wrong in my "${tidy}" module. Use exactly this scope with both tools:

${JSON.stringify(toToolScope(scope))}

1. Call study_pack_brief with that scope. If it has more than one page, read every page before writing anything.
2. Work out what I misunderstood, and save the pack with save_study_pack, following its instructions${scope.practice ? ', with new practice questions in practice_csv' : ''}. If it lists problems, fix them all and call it again.
3. When it is saved, tell me in one sentence what to revise first.`
}
