import { z } from 'zod'

/**
 * The settings a student can start an attempt with. `cram` is refused: only Tally makes the
 * rounds of a cram session, through cram:start and cram:next.
 */
export const settingsSchema = z
  .object({
    shuffleQuestions: z.boolean(),
    shuffleOptions: z.boolean(),
    feedback: z.enum(['end', 'each']),
    timeLimitMinutes: z.number().int().min(1).max(600).nullable(),
    marking: z.enum(['strict', 'partial', 'moodle', 'custom']),
    aiMarking: z.boolean().optional(),
    questionTypes: z.enum(['all', 'choice', 'written']).optional(),
    timeWarning: z.boolean().optional(),
    practice: z.boolean().optional(),
    warnUnanswered: z.boolean().nullable().optional(),
    showPace: z.boolean().optional(),
    // Sent back when retrying the questions missed in an attempt; the pace is worked out again.
    paceSeconds: z.number().nullable().optional(),
    hints: z.boolean().optional(),
    calculator: z.enum(['gcse', 'alevel', 'graphic']).optional(),
    set: z
      .object({ kind: z.enum(['bank', 'mistakes', 'review']), label: z.string().max(500), quizId: z.number().int().positive().nullable() })
      .strict()
      .optional()
  })
  .strict()
