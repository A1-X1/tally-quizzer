// Answers a question about a passage through Tally's tools.
export default async function (prompt, tool) {
  const mark_id = Number(/mark_id (\d+)/.exec(prompt)?.[1])
  const p = await tool('get_passage', { mark_id })
  // FAKE_CLAUDE_DELAY (ms) leaves time to see Claude at work, or to stop it.
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  const followUp = p.earlier_questions.length ? `Following on from “${p.earlier_questions.at(-1).question}”: ` : ''
  await tool('save_passage_answer', {
    mark_id,
    answer: `${followUp}**In short:** squaring multiplies a number by itself, so $x^2 = x \\times x$.\n\n1. Take $x = 5$.\n2. Then $5^2 = 5 \\times 5 = 25$.\n\n\`\`\`graph\nx: -3..3\ny: 0..9\ny = x^2\n\`\`\`\n\nThe page has a diagram I can't see, so check it yourself.`
  })
  return 'Squaring multiplies a number by itself.'
}
