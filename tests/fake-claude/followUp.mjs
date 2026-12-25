// Answers a follow-up question about an explanation, from the prompt alone. With FAKE_CLAUDE_LOG,
// notes each answer it finishes, so a test can tell that stopping really stopped it.
import fs from 'node:fs'

export default async function (prompt) {
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(`${process.env.FAKE_CLAUDE_LOG}.answers`, 'done\n')
  const asked = prompt.split('The student now asks:\n').pop().trim()
  const before = (prompt.match(/^Student: /gm) ?? []).length
  if (/salt/i.test(asked)) {
    return 'Salt can move, but that is **diffusion**, not osmosis.\n\n| | What moves | Needs a membrane? |\n|---|---|---|\n| Osmosis | Water | Yes |\n| Diffusion | Any particle | No |'
  }
  return `Think of a crowded room and an empty one, joined by a door only you can fit through. You move to where there is more space.\n\nWater does the same: it goes from high to low water potential, $\\Psi_{high} \\to \\Psi_{low}$. (Question ${before + 1}.)`
}
