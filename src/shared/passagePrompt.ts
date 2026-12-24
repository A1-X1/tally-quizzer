/** Longest question about a passage, and longest passage to ask about, in characters. */
export const QUESTION_MAX = 1000
export const PASSAGE_MAX = 4000

/** What pressing Explain asks. */
export const EXPLAIN_QUESTION = 'Explain this passage.'

/** What Tally asks Claude to do when you ask about a passage, in Claude Code or Claude Desktop. */
export function passagePrompt(p: { markId: number; material: string; where: string }): string {
  return [
    `Use Tally to answer my question about a passage I selected in "${p.material.replace(/["\s]+/g, ' ').trim()}" (${p.where}).`,
    `Call get_passage with mark_id ${p.markId}, then save your answer with save_passage_answer, following the rules get_passage gives.`,
    'If Tally lists problems, fix them and save again. Then tell me the answer in one sentence.'
  ].join(' ')
}
