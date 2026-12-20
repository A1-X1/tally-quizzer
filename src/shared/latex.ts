/**
 * How quiz text should write maths, so Tally can typeset it with KaTeX. Shared by every
 * prompt that writes quizzes or marks: Tally's AI, the copy-paste prompts and Claude.
 */
export const LATEX_RULE = `Write all mathematical and scientific notation in LaTeX, so Tally can typeset it, in the question text itself as well as in the options, answers and explanations: inline as $...$, and a long or central equation on its own as $$...$$. This covers variables, equations and inequalities, fractions, powers, roots, subscripts, Greek letters, sums and integrals, vectors and matrices, logic and set symbols, chemical formulas and equations ($\\mathrm{H_2SO_4}$, $\\mathrm{2H_2 + O_2 \\to 2H_2O}$) and quantities with units ($9.8\\,\\mathrm{m\\,s^{-2}}$). Use LaTeX commands, not Unicode symbols: $x^2$ not x², $\\le$ not ≤, $\\to$ not →, $\\neg$ not ¬, $\\times$ not ×. Plain numbers in sentences and ordinary words stay as plain text, and never put whole sentences inside $...$. Write a literal dollar sign (money) as \\$. Code goes in backticks.`

/**
 * How to put a graph or chart in quiz text. Tally draws ```graph and ```chart blocks itself
 * (see shared/graph.ts), so curves are exact. Shared by every prompt that writes quizzes.
 */
export const GRAPH_RULE = `When a question needs a graph or chart (a curve to read values from or identify, a function's shape, data to interpret), put a graph block in the question text and Tally draws it exactly. Write it on its own lines, fenced with three backticks:
\`\`\`graph
x: -1..5
y: -2..8
y = x^2 - 4x + 3 "f"
point (1, 0) "A"
\`\`\`
A graph block can have: x: a..b and y: a..b (ranges, with "step pi/2" for trig axes); xlabel: and ylabel:; y = … or f(x) = … (add "for a..b" to draw only part); x = …; r = … (polar, in t); (f(t), g(t)) for a..b (parametric); point (a, b) "A" (add open for a hollow point); segment, arrow or line (a, b) (c, d); circle (a, b) r; polygon (a, b) (c, d) (e, f); shade under y = … for a..b; shade between y = … and y = … for a..b; asymptote x = a; label (a, b) "text"; equal (same scale on both axes); dashed or dotted after a curve. Formulas use x, numbers, pi, e and sin, cos, tan, sqrt, ln, log, exp and abs, written like 2x^2 + 3x or \\frac{1}{x}. Labels can hold LaTeX in $...$.
For data, use a chart block: its first line is bar, line, histogram or box; then title:, xlabel: and ylabel:; then one "name: value" line per bar, or categories: A, B, C and one "series name: v1, v2, v3" line per series. A histogram has bins: 0, 10, 20 and frequency: 3, 5. A box plot has one "name: min, Q1, median, Q3, max" line per box.
Never give the answer away in a label. Options can be graphs too, each its own block. Use graph blocks rather than drawings for plots of functions and charts of data.`
