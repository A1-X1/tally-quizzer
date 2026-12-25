import type { ReviewQuestion } from './types'

/** Longest follow-up question, in characters. */
export const FOLLOW_UP_MAX = 2000

/** Whether Claude can explain this answer: it is marked, and it lost marks. */
export function canExplain(q: Pick<ReviewQuestion, 'isCorrect' | 'marksAwarded' | 'marks' | 'written'>): boolean {
  if (q.written && !q.written.marking) return false
  return !q.isCorrect && q.marksAwarded < q.marks
}

/** What Tally asks Claude to do when you press Explain with Claude, in Claude Code or Claude Desktop. */
export function mistakePrompt(p: { attemptId: number; questionId: number; quizTitle: string; number: number; similar: boolean }): string {
  const ids = `attempt_id ${p.attemptId} and question_id ${p.questionId}`
  return [
    `Use Tally to explain what I got wrong in question ${p.number} of my "${p.quizTitle}" attempt. Call get_mistake with ${ids}, then save your explanation with save_mistake_explanation, following the rules get_mistake gives.`,
    p.similar
      ? 'Also write 3 to 5 similar questions that test the same idea in a different form, and send them in similar_csv in the same call.'
      : "Don't write similar questions; leave similar_csv out.",
    'If Tally lists problems, fix them and save again. Then tell me in one sentence what to remember.'
  ].join(' ')
}
