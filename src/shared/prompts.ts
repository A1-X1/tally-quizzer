// Prompts for people who generate quizzes in their own AI chat (Claude, ChatGPT,
// Gemini) and import the CSV. The multiple-choice prompt is the original from the brief.

import { HINT_RULE } from './hints'
import { GRAPH_RULE, LATEX_RULE } from './latex'

// The classic five-option format, which every AI chat handles well. (The template in samples/
// shows the newer optional columns too.)
const CHOICE_EXAMPLE = `question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,hint,topic
"Which connective is false only when the antecedent is true and the consequent is false?",Conjunction,Disjunction,Implication,Biconditional,Exclusive or,single,C,1,"An implication P → Q fails only when P is true and Q is false.",Think of a promise that is broken.,Propositional logic
"Which of these are tautologies?",$P \\lor \\neg P$,$P \\land \\neg P$,$P \\to P$,$P \\to Q$,$\\neg(P \\land \\neg P)$,multi,A;C;E,2,"A, C and E are true under every assignment; B is a contradiction and D is contingent.",Try every truth value and look for any row that comes out false.,Propositional logic`

export const CHOICE_PROMPT = `Create a multiple-choice quiz as raw CSV from the material I provide.

Topic: [TOPIC]
Number of questions: [NUMBER]
Difficulty: [EASY / MEDIUM / HARD / MIXED]
Source material: [PASTE NOTES OR ATTACH FILES]

Output only the CSV, in a single code block or as a downloadable .csv file. Do not add commentary.

Use exactly this header:
question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,hint,topic

Rules:
- Every question must have exactly five distinct, non-empty options.
- type must be "single" or "multi".
- A single question must have exactly one correct letter.
- A multi question must have one or more correct letters, separated by semicolons, for example A;C;E.
- Use a mix of single and multi questions unless told otherwise.
- marks must be a positive number. Use 1 for simple recall and more for multi-step or multi-answer questions.
- Wrap any field containing a comma, quote, or line break in double quotes. Escape a double quote by doubling it.
- ${LATEX_RULE}
- ${GRAPH_RULE}
- Every explanation must say why the correct answer is right and address the main misconception.
- hint: ${HINT_RULE}
- topic must be a short subtopic name, used consistently.
- Base every question on the source material. Make distractors plausible and avoid "all of the above" or "none of the above".
- Vary the position of the correct answers.
- Check every row against these rules before responding.

Follow the structure of this example:
${CHOICE_EXAMPLE}`

const WRITTEN_EXAMPLE = `question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,hint,topic,model_answer,mark_scheme
"Which connective is false only when the antecedent is true and the consequent is false?",Conjunction,Disjunction,Implication,Biconditional,Exclusive or,single,C,1,"An implication $P \\to Q$ fails only when $P$ is true and $Q$ is false.",Think of a promise that is broken.,Propositional logic,,
"Explain why $P \\to Q$ and its contrapositive are logically equivalent.",,,,,,written,,3,"Both are false in exactly one case.",Work out when each of them is false.,Propositional logic,"$P \\to Q$ is false only when $P$ is true and $Q$ is false. The contrapositive $\\neg Q \\to \\neg P$ is false only when $\\neg Q$ is true and $\\neg P$ is false, which is the same assignment. They have the same truth table, so they are equivalent.","[1] States when $P \\to Q$ is false ($P$ true, $Q$ false); [1] States when $\\neg Q \\to \\neg P$ is false and that it is the same case (accept: a correct truth table); [1] Concludes they always share a truth value, so they are equivalent (do not accept: ""they mean the same thing"" with no reason)"`

export const WRITTEN_PROMPT = `Create a quiz as raw CSV from the material I provide. Include written-answer questions.

Topic: [TOPIC]
Number of questions: [NUMBER]
Question format: [MIXED / WRITTEN ONLY]
Difficulty: [EASY / MEDIUM / HARD / MIXED]
Source material: [PASTE NOTES OR ATTACH FILES]

Output only the CSV, in a single code block or as a downloadable .csv file. Do not add commentary.

Use exactly this header:
question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,hint,topic,model_answer,mark_scheme

Rules for every question:
- type must be "single", "multi" or "written". For MIXED use about two thirds single/multi and one third written; for WRITTEN ONLY use only "written".
- marks must be a positive number.
- Wrap any field containing a comma, quote, or line break in double quotes. Escape a double quote by doubling it.
- ${LATEX_RULE}
- ${GRAPH_RULE}
- hint: ${HINT_RULE}
- topic must be a short subtopic name, used consistently.
- Base every question, answer and mark scheme on the source material only. Do not add facts from elsewhere.

Rules for single and multi questions:
- Exactly five distinct, non-empty options; plausible distractors; no "all of the above" or "none of the above".
- correct holds the right letters, separated by semicolons (single: exactly one). Leave model_answer and mark_scheme empty.

Rules for written questions:
- Leave option_a to option_e and correct empty.
- model_answer is a full-mark answer of 2 to 6 sentences.
- mark_scheme lists 1 to 6 independent points as [marks] description, separated by semicolons, for example: [2] Names the mitochondrion; [1] Mentions ATP. Each point is one specific, checkable idea. Add (accept: ...) for acceptable alternatives and (do not accept: ...) for tempting wrong answers.
- marks equals the total of the mark_scheme points.

Check every row against these rules before responding.

Follow the structure of this example:
${WRITTEN_EXAMPLE}`

// Every question type and images. The AI returns a .zip (or the CSV and each
// SVG in its own code block), which Tally imports with its images.
export const FULL_EXAMPLE = `id,question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,option_marks,explanation,hint,topic,source,traps,image,group,group_stem,items
graphs-01,"How many edges does the graph shown have?",3,4,5,6,,single,B,1,,"Count each line once: there are 4.",Go round the graph and tick off each line as you count it.,Graphs,Lecture 4,counting vertices instead of edges,images/graph.svg,,,
logic-01,"Which of these are tautologies?",$P \\lor \\neg P$,$P \\land \\neg P$,$P \\to P$,$P \\to Q$,,multi,A;C,2,,"A and C are true under every assignment; B is a contradiction and D is false when $P$ is true and $Q$ false.",Look for a row of the truth table that comes out false.,Propositional logic,Lecture 2,contradiction vs tautology,,,,
phys-01,"A pulse travels 22 m in 73.5 ns. How long does it take to travel 44 m? Give your answer in ns.",,,,,,short,147 ns tol=0.5,1,,"Twice the distance at the same speed takes twice the time: $2 \\times 73.5 = 147$ ns.","How does the distance change, if the speed stays the same?",Waves,Problem sheet 3,forgetting to double,,,,
calc-01,"The graph shows $f(x) = x^2 - 4x + 3$. At what value of $x$ is $f$ smallest?

\`\`\`graph
x: -1..5
y: -2..8
y = x^2 - 4x + 3 label $f$
\`\`\`",,,,,,short,2 tol=0.1,1,,"The vertex of the parabola is midway between the roots $x = 1$ and $x = 3$, at $x = 2$.",Where does the turning point of a parabola sit between its roots?,Quadratics,Lecture 6,giving the minimum value instead of where it is,,,,
bio-01,"Match each organelle to its job.",Energy,Proteins,DNA storage,,,match,1:A;2:B;3:C,3,,"Mitochondria make ATP, ribosomes build proteins and the nucleus stores DNA.",Start with the one you know best and work by elimination.,Cells,Lecture 1,,,,,Mitochondrion;Ribosome;Nucleus
code-01,What does \`f(3)\` return?,6,9,12,27,,single,B,1,,"\`f\` squares its argument: $3^2 = 9$.",Put the number in place of \`x\` in the return line.,Functions,Past paper 2023 Q5,adding instead of multiplying,,f,"\`\`\`python
def f(x):
    return x * x
\`\`\`",
code-02,What does \`f(-2)\` return?,-4,4,0,-2,,single,B,1,,"$(-2)^2 = 4$: a negative times a negative is positive.",What sign does a negative times a negative have?,Functions,Past paper 2023 Q5,sign error,,f,,`

export const FULL_EXAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 140" width="220" height="140">
  <rect width="220" height="140" fill="white"/>
  <g stroke="black" stroke-width="2">
    <line x1="40" y1="30" x2="110" y2="30"/><line x1="110" y1="30" x2="180" y2="30"/>
    <line x1="110" y1="30" x2="110" y2="110"/><line x1="40" y1="30" x2="40" y2="110"/>
  </g>
  <g fill="white" stroke="black" stroke-width="2">
    <circle cx="40" cy="30" r="9"/><circle cx="110" cy="30" r="9"/><circle cx="180" cy="30" r="9"/>
    <circle cx="110" cy="110" r="9"/><circle cx="40" cy="110" r="9"/>
  </g>
</svg>`

/** The header line of a quiz CSV that uses every column the prompts and Claude use. */
export const FULL_HEADER = FULL_EXAMPLE.split('\n')[0]

/** What goes in each column of FULL_HEADER. */
export const FULL_COLUMNS = `- id: a short unique name for the question that never changes, such as graphs-03. Letters, digits, - _ . and : only.
- question: the question. It can use Markdown: **bold**, lists, tables, \`code\` and fenced code blocks.
- option_a to option_e: the options. A single or multi question has 2 to 5 options, filled from option_a with no gaps; leave the rest empty. Leave all five empty for short questions.
- type: single (exactly one right option), multi (one or more right options), short (the student types a short answer) or match (the student matches each item to an option).
- correct: single and multi: the right letters separated by semicolons, such as C or A;C. short: every accepted answer separated by semicolons, each optionally followed by rules: tol=0.5 or tol=1% for a numeric tolerance, a unit after the number (147 ns), base=16 for a number in another base, logic for a logic formula. match: item number and letter pairs, such as 1:B;2:A;3:C.
- marks: a positive number. Leave it empty for 1.
- option_marks: usually empty. To give each option its own marks (negative for a wrong tick), one number per filled option separated by semicolons, such as 5;-5;5;-5.
- explanation: why the right answer is right, and what the tempting wrong answer gets wrong.
- hint: ${HINT_RULE} Fill it for every question.
- topic: a short subtopic name, used consistently.
- source: where the question comes from: the material's name and the page or slide, such as Lecture 4, page 12 or Week 2 slides, slide 8, or a past paper, such as Past paper 2023 Q5.
- traps: the mistakes the question is designed to catch, separated by semicolons, such as sign error;off-by-one. Leave empty if none.
- image: one picture shown above the question: images/name.svg (or .png, .jpg), or a web address I gave you. Leave empty for none.
- group and group_stem: for questions that share a passage, table, code or picture, give them the same group name and put the shared part in group_stem on the first of them only. Their rows must be next to each other.
- items: match questions only: the items to match, separated by semicolons.
- Graph-reading questions ("read $f(2)$ from the graph", "find the gradient") are short questions with a graph block in the question and a tolerance in correct, such as 2 tol=0.1.
- Working: a short question worth more than 1 mark can give method marks. Add two columns to the end of the header, model_answer (a worked solution) and mark_scheme (each step as [marks] description, separated by semicolons, such as [1] Reads $y$ at $x = 2$; [1] Gives $3$), and fill them only for those questions; marks is then the total of the mark scheme. The student can show their working: a right final answer earns full marks, and if it is wrong the working is marked against the scheme.`

/** How an SVG drawing for a quiz must be made. */
export const SVG_RULE = `An SVG must be self-contained: an xmlns and a viewBox, a white background, black or dark lines thick enough to read, text as <text> in a common font such as Arial, and no scripts, links, external images or fonts. Keep each under 50 KB.`

export const CSV_QUOTING_RULE = `Wrap any field containing a comma, a quote or a line break in double quotes. Write a double quote inside one as "".`

export const FULL_PROMPT = `Create a quiz for the Tally revision app from the material I provide. It can use every question type and images.

Topic: [TOPIC]
Number of questions: [NUMBER]
Difficulty: [EASY / MEDIUM / HARD / MIXED]
Images I am attaching for the quiz: [THEIR FILE NAMES, OR NONE]
Source material: [PASTE NOTES OR ATTACH FILES]

What to give back:
- Name the CSV after the topic, in lowercase with hyphens, such as graph-theory.csv: Tally uses the name as the quiz's title.
- If you can make files, give one .zip that holds the CSV, an images folder with every image the quiz uses. Put them at the top of the .zip, not inside another folder.
- If you cannot make files, give the CSV in one code block headed by its file name, then each image as its own code block headed by its file name (images/name.svg) I will save them into one folder with the images in an images subfolder.
- Do not add any other commentary.

Use exactly this header:
${FULL_HEADER}

Columns:
${FULL_COLUMNS}

Images:
- For a graph of a function or a chart of data, use a graph or chart block (see General rules) rather than a picture.
- When another picture makes a question clearer or is needed (a tree, circuit, automaton, geometry figure or diagram), draw it yourself as an SVG file and put its path in image.
- ${SVG_RULE}
- Use images I attached by their exact file names, as images/<file name>.
- A picture can also go inside question, option or group_stem text as ![short description](images/name.svg), for example when the options are pictures.
- Never use a web address for an image unless I gave it to you. Every image path you use must be a file you include.
- The question text must not depend on colour alone, and must say what the picture shows ("the graph shown").

General rules:
- ${CSV_QUOTING_RULE}
- ${LATEX_RULE}
- ${GRAPH_RULE}
- Base every question on the source material. Make wrong options plausible, and vary the position of the right answer.
- Use a mix of types where the material allows: mostly single and multi, with some short, match and grouped questions.

Check every row against these rules before responding.

Follow the structure of this example CSV:
${FULL_EXAMPLE}

and this example images/graph.svg:
${FULL_EXAMPLE_SVG}`
