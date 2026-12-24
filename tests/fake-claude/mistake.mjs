// Explains a mistake through Tally's tools, with similar questions when the prompt asks for them.
export default async function (prompt, tool) {
  const attempt_id = Number(/attempt_id (\d+)/.exec(prompt)?.[1])
  const question_id = Number(/question_id (\d+)/.exec(prompt)?.[1])
  const m = await tool('get_mistake', { attempt_id, question_id })
  // FAKE_CLAUDE_DELAY (ms) leaves time to see Claude at work.
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  const chose = m.student_answer.chose?.map((o) => o.option).join(' and ')
  const topic = JSON.stringify(m.question.topic ?? 'Practice').replace(/^"|"$/g, '')
  const similar_csv = [
    'question,option_a,option_b,option_c,type,correct,marks,explanation,hint,topic',
    `What is $2^3$?,6,8,9,single,B,1,"$2 \\times 2 \\times 2 = 8$.",Write the power out as a multiplication.,${topic}`,
    `What is $3^2$?,,,,short,9,1,"$3 \\times 3 = 9$.",What does the small number tell you to do?,${topic}`,
    `Which of these equal $16$?,$2^4$,$4^2$,$8^2$,multi,A;B,2,"$8^2 = 64$.",Work out each one before you choose.,${topic}`
  ].join('\n')
  await tool('save_mistake_explanation', {
    attempt_id,
    question_id,
    why: `${chose ? `You chose **${chose}**, which` : 'Your answer'} doubles instead of squaring: $2x$ is not $x^2$.`,
    correct: 'Squaring multiplies a number by itself:\n\n1. Write $x^2 = x \\times x$.\n2. Put the number in, so $5^2 = 5 \\times 5 = 25$.',
    tip: 'Try a small number: $3^2 = 9$, but $2 \\times 3 = 6$.',
    ...(/similar_csv in the same call/.test(prompt) ? { similar_csv } : {})
  })
  return 'Squaring is multiplying a number by itself.'
}
