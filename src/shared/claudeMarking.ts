/** What Tally asks Claude to do when you press Mark with Claude, in Claude Code or Claude Desktop. */
export function markingPrompt(attemptId: number, quizTitle: string): string {
  return `Use Tally to mark my unmarked written answers in my "${quizTitle}" attempt (attempt_id ${attemptId}). Call unmarked_answers with attempt_id ${attemptId}, mark each answer strictly by the marking rules it gives, and save each one with save_marking. Then tell me in one or two sentences how I did.`
}
