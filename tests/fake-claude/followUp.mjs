// Answers a follow-up question about an explanation, from the prompt alone.
export default async function (prompt) {
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_CLAUDE_DELAY ?? 0)))
  const asked = prompt.split('The student now asks:\n').pop().trim()
  const before = (prompt.match(/^Student: /gm) ?? []).length
  if (/salt/i.test(asked)) {
    return 'Salt can move, but that is **diffusion**, not osmosis.\n\n| | What moves | Needs a membrane? |\n|---|---|---|\n| Osmosis | Water | Yes |\n| Diffusion | Any particle | No |'
  }
  return `Think of a crowded room and an empty one, joined by a door only you can fit through. You move to where there is more space.\n\nWater does the same: it goes from high to low water potential, $\\Psi_{high} \\to \\Psi_{low}$. (Question ${before + 1}.)`
}
