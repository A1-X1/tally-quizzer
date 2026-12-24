// Writes a quiz on some pages the way Claude is asked to: reads the guide, then saves as many
// questions as the prompt asks for, each citing one of the pages.
const field = (s) => `"${String(s).replace(/"/g, '""')}"`

export default async function (prompt, tool) {
  const [, id, list] = /material_id (\d+) and pages \[([\d, ]+)\]/.exec(prompt)
  const count = Number(/quiz of (\d+) question/.exec(prompt)[1])
  const where = { material_id: Number(id), pages: list.split(',').map(Number) }
  const guide = await tool('passage_quiz_guide', where)
  // FAKE_CLAUDE_DELAY (ms) leaves time to see Claude at work.
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  const hints = /^question,.*\bhint\b/m.test(guide.csv_guide)
  const rows = Array.from({ length: count }, (_, i) => {
    const page = guide.pages[i % guide.pages.length]
    const row = [`Which of these does your material say? (${i + 1})`, 'The first', 'The second', 'The third', 'single', 'ABC'[i % 3], 1, 'It says so there.', 'Reading', page.source]
    return [...row, ...(hints ? ['Think back to how the section starts.'] : [])].map(field).join(',')
  })
  const header = `question,option_a,option_b,option_c,type,correct,marks,explanation,topic,source${hints ? ',hint' : ''}`
  await tool('save_passage_quiz', { ...where, title: guide.title, csv: [header, ...rows].join('\n') })
  return `The quiz covers ${guide.title}.`
}
