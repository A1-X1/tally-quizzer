/**
 * How quiz text should write maths, so Tally can typeset it with KaTeX. Shared by every
 * prompt that writes quizzes or marks: Tally's AI, the copy-paste prompts and Claude.
 */
export const LATEX_RULE = `Write all mathematical and scientific notation in LaTeX, so Tally can typeset it: inline as $...$, and a long or central equation on its own as $$...$$. This covers variables, equations and inequalities, fractions, powers, roots, subscripts, Greek letters, sums and integrals, vectors and matrices, logic and set symbols, chemical formulas and equations ($\\mathrm{H_2SO_4}$, $\\mathrm{2H_2 + O_2 \\to 2H_2O}$) and quantities with units ($9.8\\,\\mathrm{m\\,s^{-2}}$). Use LaTeX commands, not Unicode symbols: $x^2$ not x², $\\le$ not ≤, $\\to$ not →, $\\neg$ not ¬, $\\times$ not ×. Plain numbers in sentences and ordinary words stay as plain text, and never put whole sentences inside $...$. Write a literal dollar sign (money) as \\$. Code goes in backticks.`
