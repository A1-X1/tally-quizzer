import type { ParsedQuestion } from './types'

// Negative marking: "select all that apply" questions where wrong ticks lose marks. The form
// shows these rules, Claude writes to them, and Tally checks every question before saving it.
// The score itself comes from the option_marks column (main/marking.ts).

export const NEGATIVE_TOTAL = 10
export const WRONG_MARK = -5
export const TRAP_MARK = -10

/** What Claude is told, after the CSV guide. */
export const NEGATIVE_GUIDE = `# Negative marking

The student has asked for negative marking. It applies to every multiple-choice question in this quiz, and Tally refuses any that breaks these rules. Written, short and match questions keep their usual marks.

Columns: also use option_marks and option_feedback (add option_feedback to the end of the header). Pass negative_marking: true to create_quiz_from_csv.

The question
- type is multi: "select all that apply". Never use single. Word the question so that several answers can be right ("Which of these are…", "Select every statement that…"), and never say how many are.
- Use 4 or 5 options. At least two are right and at least one is wrong. Vary how many are right from question to question, so the number is never a clue.
- marks is always ${NEGATIVE_TOTAL}.
- Every option must be clearly right or clearly wrong on its own: a student loses marks for a wrong tick, so nothing may be debatable, half true or a matter of wording.

option_marks: one whole number per option, in order
- Right options share the ${NEGATIVE_TOTAL} marks as evenly as whole numbers allow: 5;5 for two, 3;3;4 for three, 3;3;2;2 for four.
- A wrong option is ${WRONG_MARK}.
- A wrong option is ${TRAP_MARK} instead when it is a tempting trap: a common misconception that a student who half understands would tick. Use it only for a real, nameable misconception. Most questions have one trap at most, and some have none.
- Example: right, trap, right, wrong is 5;-10;5;-5.

How it is scored (Tally does this)
- The score is the sum of the marks of the ticked options, and never less than 0. Negative marks never carry over to other questions. Options left unticked score nothing.

Keep the marks hidden
- Never mention marks, penalties, traps or how many options are right in the question, the options or the hint. Tally shows each option's marks only after the student has answered.

option_feedback: one entry per option, in order, separated by semicolons (write \\; for a semicolon inside an entry)
- For every wrong option: one or two sentences on exactly why it is wrong. For a ${TRAP_MARK} option, also name the misconception and why it is tempting.
- For a right option: leave its entry empty, or add a few words on why it is right.
- Never refer to an option by its letter: Tally can shuffle them.
- explanation still says why the right options are right.`

/** Whether the positive marks are as even as whole numbers allow. */
const even = (marks: number[]): boolean => marks.every(Number.isInteger) && Math.max(...marks) - Math.min(...marks) <= 1

/**
 * What breaks the rules in one question, each with how to fix it. Other question types are
 * unaffected. An older question used again may have a single right answer.
 */
export function negativeProblems(q: ParsedQuestion, reused = false): string[] {
  if (q.type !== 'single' && q.type !== 'multi') return []
  const out: string[] = []
  if (q.type !== 'multi') out.push('With negative marking every multiple-choice question is select all that apply. Set type to multi.')
  if (q.options.some((o) => o.marks === null || o.marks === undefined)) {
    out.push(`Give every option its marks in option_marks: a share of ${NEGATIVE_TOTAL} for each right one, ${WRONG_MARK} or ${TRAP_MARK} for each wrong one.`)
    return out
  }
  const right = q.options.filter((o) => o.isCorrect)
  const wrong = q.options.filter((o) => !o.isCorrect)
  const shares = right.map((o) => o.marks!)
  if (right.length < 2 && !reused) out.push('Make at least two options right.')
  if (!wrong.length) out.push('Make at least one option wrong.')
  if (q.marks !== NEGATIVE_TOTAL || shares.reduce((a, b) => a + b, 0) !== NEGATIVE_TOTAL) {
    out.push(`The question must be worth ${NEGATIVE_TOTAL} marks, and the right options' marks must add up to ${NEGATIVE_TOTAL}.`)
  } else if (!even(shares)) {
    out.push(`Share the ${NEGATIVE_TOTAL} marks evenly between the right options in whole numbers, such as 5 and 5, or 3, 3 and 4.`)
  }
  const odd = wrong.filter((o) => o.marks !== WRONG_MARK && o.marks !== TRAP_MARK)
  if (odd.length) out.push(`A wrong option must be ${WRONG_MARK} or ${TRAP_MARK}: change ${odd.map((o) => `option ${o.label}`).join(', ')}.`)
  if (q.scoring && q.scoring !== 'custom') out.push('Leave scoring empty, so that option_marks are used.')
  const silent = wrong.filter((o) => !o.feedback?.trim())
  if (silent.length) out.push(`Say why each wrong option is wrong in option_feedback: ${silent.map((o) => `option ${o.label}`).join(', ')} has no reason.`)
  return out
}
