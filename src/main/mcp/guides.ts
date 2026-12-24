import { HINT_FOR_CLAUDE, HINT_RULE } from '../../shared/hints'
import { GRAPH_RULE, LATEX_RULE } from '../../shared/latex'
import { CSV_QUOTING_RULE, FULL_COLUMNS, FULL_EXAMPLE, FULL_EXAMPLE_SVG, FULL_HEADER, SVG_RULE } from '../../shared/prompts'

// The guides Claude reads before writing a quiz through Tally's MCP server.

/** How a question says where it comes from, so Tally can open the material there. */
export const SOURCE_RULE = `source: where the question comes from, written as "<material name>, page N" or "<material name>, slide N", e.g. "Lecture 13, slide 8". Use the material's label from list_materials. N is the number in the closest [Page N] or [Slide N] marker above the content in the material's text (not read_material's own page number). With no markers, give the material name alone; never guess a number. Tally opens the material at that page from the question.`

export const QUIZ_FORMAT_GUIDE = `# Tally quiz format (for create_quiz)

Each question is one of three types.

single: exactly one correct option.
multi: one or more correct options; the student must choose all of them.
written: the student answers in their own words and is marked against a mark scheme.

Multiple-choice rules (single and multi)
- options: exactly five distinct, plausible options, in order A to E. Don't prefix them with letters.
- correct: the correct letters, e.g. ["B"] or ["A","C","E"]. Vary which letters are correct.
- Never use "all of the above" or "none of the above".
- marks: 1 for recall; more for multi-step or multi-answer questions.

Written rules
- Ask for explanation, comparison, application or reasoning, answerable in 2 to 6 sentences.
- mark_scheme: 1 to 6 independent points, each naming one specific, checkable idea, with its marks, e.g. {"point": "Inhibitor binds the active site, competing with substrate", "marks": 1}. Add "(accept: ...)" for acceptable alternative wording.
- model_answer: a full-mark answer that earns every point.
- marks equals the total of the mark scheme.

For every question
- topic: a short subtopic name, used consistently across the quiz.
- explanation: why the answer is right and the common misconception.
- hint: ${HINT_RULE} ${HINT_FOR_CLAUDE}
- ${SOURCE_RULE}
- ${LATEX_RULE}
- ${GRAPH_RULE}

When writing from the student's materials, the materials are the source of truth: don't add facts, numbers or definitions from outside them, and use their definitions where they differ from other sources.`

export const QUIZ_CSV_GUIDE = `# Tally quiz CSV (for create_quiz_from_csv)

Write the whole quiz as CSV in csv, and send every picture it uses as an SVG drawing in images.

Use this header. Columns you don't need can be left out, except question, type, correct and hint:
${FULL_HEADER}

Columns
${FULL_COLUMNS}

Pictures
- For a graph of a function or a chart of data, use a graph or chart block in the text (see below) rather than a drawing: Tally draws it exactly.
- Wherever another picture makes a question clearer or is needed (a tree, circuit, automaton, geometry figure or diagram), draw it yourself as SVG. Put its path in the image column (images/name.svg), or inside question, option or group_stem text as ![short description](images/name.svg), and send the drawing in images with the same path.
- ${SVG_RULE}
- Tally refuses drawings with scripts, event attributes (onclick and the like), <foreignObject>, or links to anything outside the drawing: href and url() may only point to an #id inside it.
- Tally can't see the pictures in the student's files. Only use a web address for an image if the student gave it to you.
- The question text must not depend on colour alone, and must say what the picture shows ("the graph shown").

For every question
- ${CSV_QUOTING_RULE}
- ${LATEX_RULE}
- ${GRAPH_RULE}
- When writing from the student's materials, they are the source of truth: don't add facts, numbers or definitions from outside them.
- ${SOURCE_RULE}
- ${HINT_FOR_CLAUDE}
- Make wrong options plausible, and vary the position of the right answer.

Example csv:
${FULL_EXAMPLE}

with images: [{ "path": "images/graph.svg", "svg": "<the drawing below>" }]
${FULL_EXAMPLE_SVG}`
