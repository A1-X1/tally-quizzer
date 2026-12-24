import type { AttemptResult, ReviewQuestion } from '../../../shared/types'

/** Claude's explanation of a wrong answer, or the button to ask for one. */
export function ExplainMistake(_p: { attemptId: number; question: ReviewQuestion; onResult: (r: AttemptResult) => void }) {
  return null
}
