// Writes a quiz the way the Make with Claude prompt asks: reads the materials and the guide, then
// saves as many questions as were asked for. The first has a Markdown table, the second an SVG.
const field = (s) => `"${String(s).replace(/"/g, '""')}"`

// With negative marking or reused questions: primes, with a trap, and the module's own questions.
async function special(prompt, tool, { count, reuse, negative, module, ids }) {
  const old = reuse ? (await tool('reusable_questions', { module, types: /types "(\w+)"/.exec(prompt)[1] })).questions.slice(0, reuse) : []
  const sets = [
    ['Which of these are prime numbers?', ['2', '9', '7', '1'], 'A;C', '5;-5;5;-10', ';9 is 3 × 3, so it has a third factor.;;1 has only one factor. It is tempting because nothing smaller divides it, but a prime needs exactly two.', 'Count how many numbers divide each one.', 'Primes have exactly two factors: 1 and themselves.'],
    ['Which statements about osmosis are true?', ['It moves water', 'It needs a partially permeable membrane', 'It needs ATP', 'Water moves down a water potential gradient'], 'A;B;D', '3;3;-10;4', ';;Osmosis is passive. It is easily confused with active transport, which does use ATP.;', 'Think about what makes a process passive.', 'Water moves passively across the membrane, down its gradient.']
  ]
  const head = 'question,option_a,option_b,option_c,option_d,type,correct,marks,option_marks,option_feedback,hint,explanation,topic'
  const rows = Array.from({ length: count - old.length }, (_, i) => {
    const [q, o, correct, marks, why, hint, expl] = sets[i % sets.length]
    return [i < sets.length ? q : `${q} (${i + 1})`, ...o, 'multi', correct, negative ? 10 : 1, negative ? marks : '', negative ? why : '', hint, expl, 'Mixed'].map(field).join(',')
  })
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  await tool('create_quiz_from_csv', {
    module,
    title: /It should cover: (.+)/.exec(prompt)?.[1] ?? 'Your materials',
    ...(rows.length ? { csv: [head, ...rows].join('\n') } : {}),
    ...(old.length
      ? {
          reuse: old.map((q) => {
            if (!negative || !q.options) return { question_id: q.question_id }
            const right = new Set(q.right_answer)
            const share = 10 / right.size
            return { question_id: q.question_id, option_marks: q.options.map((o) => (right.has(o) ? share : -5)), option_feedback: q.options.map((o) => (right.has(o) ? '' : 'The lecture says otherwise.')) }
          })
        }
      : {}),
    ...(negative ? { negative_marking: true } : {}),
    ...(ids.length ? { source_material_ids: ids } : {})
  })
  return 'The quiz is saved.'
}

export default async function (prompt, tool) {
  const count = Number(/quiz of (\d+) question/.exec(prompt)[1])
  const negative = prompt.includes('negative_marking: true')
  const reuse = Number(/Choose exactly (\d+)/.exec(prompt)?.[1] ?? 0)
  const module = Number(/with module (\d+)/.exec(prompt)[1])
  const ids = [...prompt.matchAll(/material_id (\d+)/g)].map((m) => Number(m[1]))
  const read = []
  for (const id of ids) read.push(await tool('read_material', { material_id: id }))
  await tool('get_quiz_csv_guide', negative ? { negative_marking: true } : {})
  if (negative || reuse) return special(prompt, tool, { count, reuse, negative, module, ids })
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
