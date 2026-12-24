// Writes a study pack the way Claude is asked to: reads every page of the brief with the scope
// from the prompt, then saves one concept per topic, and practice questions if asked.
export default async function (prompt, tool) {
  const line = prompt.split('\n').find((l) => l.startsWith('{'))
  const scope = JSON.parse(line)
  // Time for a test to look at Tally while Claude works.
  if (process.env.FAKE_CLAUDE_DELAY) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLAUDE_DELAY)))
  const topics = []
  let first
  for (let page = 1; ; page++) {
    const brief = await tool('study_pack_brief', { scope, page })
    first ??= brief
    topics.push(...brief.topics)
    if (page >= brief.pages) break
  }
  const concepts = topics.slice(0, scope.max_slides).map((t) => ({
    title: `What to know about ${t.topic ?? 'the rest'}`,
    ...(t.topic ? { topic: t.topic } : {}),
    definitions: [{ term: '$K_m$', meaning: 'The substrate concentration that gives half of $V_{max}$.' }],
    misunderstanding: `You lost marks on ${t.mistakes.length} of these.`,
    idea: 'The right idea, with $x^2$ in it.',
    example: '1. Start with $2x = 6$.\n2. So $x = 3$.',
    remember: 'Check the units.',
    ...(t.mistakes[0].source ? { source: t.mistakes[0].source } : {})
  }))
  const saved = await tool('save_study_pack', {
    scope,
    title: `${first.module}: what to fix`,
    summary: `You scored ${first.overview.score}.`,
    patterns: [{ title: 'The same slip', detail: 'It comes up more than once.' }],
    plan: ['Read the slides.', 'Take the practice quiz.'],
    concepts,
    ...(scope.practice
      ? {
          practice_title: 'Practice from the test stand-in',
          practice_csv: 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,hint,topic\n"What is $3 + 4$?",5,6,7,8,9,single,C,1,"Because $3 + 4 = 7$.",Count on from the larger number.,Sums'
        }
      : {})
  })
  return `Saved ${saved.title} with ${saved.concepts} concepts.`
}
