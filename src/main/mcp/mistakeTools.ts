import { z } from 'zod'
import { MAX_CSV_BYTES } from '../../shared/api'
import { CORRECT_MAX, mistakeBrief, saveMistake, SIMILAR_MAX, SIMILAR_MIN, TIP_MAX, WHY_MAX } from '../services/mistakes'
import type { ToolDef } from './toolTypes'

const ids = {
  attempt_id: z.number().int().positive(),
  question_id: z.number().int().positive()
}

export const MISTAKE_TOOL_DEFS: ToolDef[] = [
  {
    name: 'get_mistake',
    title: 'Get a mistake to explain',
    description:
      "One answer that lost marks in a finished attempt: the question, exactly what the student answered, how it was marked, the right answer, their other answers to it, and the rules for explaining it. Save your explanation with save_mistake_explanation.",
    input: z.object(ids),
    needs: 'studyHelp',
    readOnly: true,
    run: ({ db }, a) => mistakeBrief(db, a.attempt_id as number, a.question_id as number)
  },
  {
    name: 'save_mistake_explanation',
    title: 'Save the explanation of a mistake',
    description: `Save your explanation of a mistake from get_mistake, shown under the question in the student's results. It replaces any earlier explanation. If the student asked for similar questions, send ${SIMILAR_MIN} to ${SIMILAR_MAX} in similar_csv: they become a draft quiz in the module. If anything breaks a rule, nothing is saved and every problem is listed so you can fix them and call again.`,
    input: z.object({
      ...ids,
      why: z.string().min(1).describe(`Why the student's answer was wrong, from the answer they gave. At most ${WHY_MAX} characters.`),
      correct: z.string().min(1).describe(`The right idea, step by step, up to the right answer. At most ${CORRECT_MAX} characters.`),
      tip: z.string().describe(`How to spot it next time, in a sentence or two, or "". At most ${TIP_MAX} characters.`),
      similar_csv: z.string().max(MAX_CSV_BYTES).optional().describe('Only if the student asked: similar questions as Tally CSV, by the similar_questions_rules from get_mistake.')
    }),
    needs: 'studyHelp',
    readOnly: false,
    run: ({ db, client }, a) => {
      const r = saveMistake(db, {
        attemptId: a.attempt_id as number,
        questionId: a.question_id as number,
        why: String(a.why),
        correct: String(a.correct),
        tip: String(a.tip),
        similarCsv: (a.similar_csv as string | undefined) ?? null,
        source: client
      })
      return {
        saved: true,
        ...(r.similar ? { similar_questions: { saved_as_draft: true, module: r.moduleName, title: r.similar.title, questions: r.similar.questions } } : {}),
        next_step: r.similar
          ? `Tell the student the explanation is under the question in Tally, and the similar questions are a draft waiting in ${r.moduleName}.`
          : 'Tell the student the explanation is under the question in Tally.'
      }
    }
  }
]
