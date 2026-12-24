export default async function (prompt, tool) {
  const attemptId = Number(/attempt_id (\d+)/.exec(prompt)?.[1])
  const got = await tool('unmarked_answers', { attempt_id: attemptId })
  for (const a of got.answers) {
    const answer = a.student_answer.toLowerCase()
    const points = a.mark_scheme.map((p) => {
      const hit = p.text
        .toLowerCase()
        .split(/\W+/)
        .find((w) => w.length > 4 && answer.includes(w))
      return { awarded: hit ? p.marks : 0, evidence: hit ?? '', reason: hit ? 'Mentions it.' : 'Missing.' }
    })
    await tool('save_marking', { attempt_id: attemptId, question_id: a.question_id, points, feedback: 'Marked by the test stand-in, with $x^2$.' })
  }
  return `Marked ${got.answers.length} answers.`
}
