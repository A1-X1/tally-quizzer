// Writes a quiz the way the Make with Claude prompt asks: reads the materials and the guide, then
// saves as many questions as were asked for. The first has a Markdown table, the second an SVG.
const field = (s) => `"${String(s).replace(/"/g, '""')}"`

export default async function (prompt, tool) {
  const count = Number(/quiz of (\d+) question/.exec(prompt)[1])
  const module = Number(/with module (\d+)/.exec(prompt)[1])
  const ids = [...prompt.matchAll(/material_id (\d+)/g)].map((m) => Number(m[1]))
  const read = []
  for (const id of ids) read.push(await tool('read_material', { material_id: id }))
  await tool('get_quiz_csv_guide', {})
  // FAKE_CLAUDE_DELAY (ms) leaves time to see Claude at work.
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  const table = '| Solution | Water potential (kPa) |\n|---|---|\n| A | -200 |\n| B | -700 |'
  const rows = Array.from({ length: count }, (_, i) => {
    const q = i === 0 ? `Which way does water move between these solutions?\n\n${table}` : i === 1 ? 'Which part of the cell shown is labelled X?' : `Which statement is right? (${i + 1})`
    return [q, 'From A to B', 'From B to A', 'Neither', 'single', 'A', 1, 'Osmosis', read.length ? read[i % read.length].label : '', i === 1 ? 'images/cell.svg' : '', 'Compare the two values.'].map(field).join(',')
  })
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect width="120" height="80" fill="white"/><ellipse cx="60" cy="40" rx="55" ry="35" fill="none" stroke="black" stroke-width="2"/><text x="56" y="45" font-family="Arial" font-size="12">X</text></svg>'
  await tool('create_quiz_from_csv', {
    module,
    title: `${/It should cover: (.+)/.exec(prompt)?.[1] ?? 'Your materials'}`.slice(0, 80),
    csv: ['question,option_a,option_b,option_c,type,correct,marks,topic,source,image,hint', ...rows].join('\n'),
    ...(count > 1 ? { images: [{ path: 'images/cell.svg', svg }] } : {}),
    ...(ids.length ? { source_material_ids: ids } : {})
  })
  return 'The quiz covers osmosis.'
}
