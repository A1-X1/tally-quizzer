import type { DB } from '../db/connection'
import { toCsv } from '../csv/parse'
import type { ExportFormat, HistoryFilter } from '../../shared/types'
import { history } from './analytics'

// Exporting answers, one row per question answered: from one attempt, or every attempt the
// history filter shows. Answers use the CSV's own option letters, whatever order they were
// shown in, so a row can be checked against the file.

export interface AnswerExportRow {
  attempt_id: number
  attempt_date: string
  module: string
  quiz: string
  set: string
  attempt_number: number | null
  practice: boolean
  question_id: string
  position: number
  topic: string
  traps: string[]
  source: string
  type: string
  my_answer: string
  correct_answer: string
  score: number
  marks: number
  correct: boolean
  time_seconds: number
  hint_used: boolean
  /** Answered "I don't know". */
  dont_know: boolean
}

const list = (raw: string | null): unknown[] => {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
const strings = (raw: string | null): string[] => list(raw).filter((x): x is string => typeof x === 'string')

interface Raw {
  attempt_id: number
  submitted_at: string
  module: string
  quiz: string
  set_label: string | null
  attempt_number: number | null
  is_practice: number
  question_id: number
  qkey: string | null
  position: number
  topic: string | null
  traps_json: string | null
  source: string | null
  type: string
  selected: string
  written_answer: string | null
  answers_json: string | null
  q_match: string | null
  r_match: string | null
  awarded: number | null
  marks: number
  is_correct: number | null
  time: number
  hint_used: number
  unsure: number
}

/** Answer rows for these attempts, in the order given, each in display order. */
export function answerRows(db: DB, attemptIds: readonly number[]): AnswerExportRow[] {
  if (attemptIds.length === 0) return []
  const rows: Raw[] = []
  const stmt = db.prepare(
    `SELECT a.id AS attempt_id, a.submitted_at, m.name AS module, q.title AS quiz,
            json_extract(a.settings_json, '$.set.label') AS set_label, a.attempt_number, a.is_practice,
            qu.id AS question_id, qu.qkey, r.display_position AS position, qu.topic, qu.traps_json, qu.source, qu.type,
            r.selected_option_ids_json AS selected, r.written_answer, qu.answers_json, qu.match_json AS q_match,
            r.match_json AS r_match, r.marks_awarded AS awarded, qu.marks, r.is_correct, r.time_spent_seconds AS time, r.hint_used, r.unsure
     FROM responses r JOIN attempts a ON a.id = r.attempt_id JOIN quizzes q ON q.id = a.quiz_id
     JOIN modules m ON m.id = q.module_id JOIN questions qu ON qu.id = r.question_id
     WHERE a.id = ? AND a.status = 'submitted' ORDER BY r.display_position`
  )
  for (const id of attemptIds) rows.push(...(stmt.all(id) as Raw[]))
  const ids = [...new Set(rows.map((r) => r.question_id))]
  const opts = new Map<number, { id: number; label: string; correct: boolean }[]>()
  const optStmt = db.prepare('SELECT id, label, is_correct FROM options WHERE question_id = ? ORDER BY label')
  for (const q of ids) {
    const o = (optStmt.all(q) as { id: number; label: string; is_correct: number }[]).map((x) => ({ id: x.id, label: x.label, correct: x.is_correct === 1 }))
    // Labels sort A…Z, then AA…: by length first.
    o.sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label))
    opts.set(q, o)
  }
  return rows.map((r) => {
    const o = opts.get(r.question_id) ?? []
    const label = new Map(o.map((x) => [x.id, x.label]))
    let mine = ''
    let right = ''
    if (r.type === 'single' || r.type === 'multi') {
      mine = list(r.selected)
        .map((x) => label.get(x as number))
        .filter((x): x is string => !!x)
        .sort((a, b) => a.length - b.length || a.localeCompare(b))
        .join(';')
      right = o.filter((x) => x.correct).map((x) => x.label).join(';')
    } else if (r.type === 'match') {
      const want = strings(r.q_match)
      const got = list(r.r_match)
      mine = want.map((_, i) => `${i + 1}:${label.get(got[i] as number) ?? ''}`).join(';')
      right = want.map((l, i) => `${i + 1}:${l}`).join(';')
      if (got.every((x) => x === null || x === undefined)) mine = ''
    } else {
      mine = (r.written_answer ?? '').trim()
      right = r.type === 'short' ? strings(r.answers_json).join(' | ') : ''
    }
    return {
      attempt_id: r.attempt_id,
      attempt_date: r.submitted_at,
      module: r.module,
      quiz: r.set_label ? 'Practice set' : r.quiz,
      set: r.set_label ?? '',
      attempt_number: r.attempt_number,
      practice: r.is_practice === 1,
      question_id: r.qkey ?? `q${r.question_id}`,
      position: r.position,
      topic: r.topic ?? '',
      traps: strings(r.traps_json),
      source: r.source ?? '',
      type: r.type,
      my_answer: mine,
      correct_answer: right,
      score: Math.round((r.awarded ?? 0) * 10000) / 10000,
      marks: r.marks,
      correct: r.is_correct === 1,
      time_seconds: Math.round(r.time),
      hint_used: r.hint_used === 1,
      dont_know: r.unsure === 1
    }
  })
}

const COLUMNS: (keyof AnswerExportRow)[] = [
  'attempt_id',
  'attempt_date',
  'module',
  'quiz',
  'set',
  'attempt_number',
  'practice',
  'question_id',
  'position',
  'topic',
  'traps',
  'source',
  'type',
  'my_answer',
  'correct_answer',
  'score',
  'marks',
  'correct',
  'time_seconds',
  // At the end, so spreadsheets built on the older columns still line up.
  'hint_used',
  'dont_know'
]

/** Keep a spreadsheet from running a cell as a formula. */
const safeCell = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v)

export function formatAnswers(rows: AnswerExportRow[], format: ExportFormat): string {
  if (format === 'json') {
    return JSON.stringify({ exportedAt: new Date().toISOString(), app: 'Tally', columns: COLUMNS, answers: rows }, null, 2) + '\n'
  }
  const body = rows.map((r) =>
    COLUMNS.map((c) => {
      const v = r[c]
      if (Array.isArray(v)) return safeCell(v.join(';'))
      if (typeof v === 'boolean') return v ? 'yes' : 'no'
      if (v === null) return ''
      return typeof v === 'string' ? safeCell(v) : v
    })
  )
  return '\uFEFF' + toCsv([COLUMNS, ...body])
}

/** The ids of the attempts the history filter shows, newest first, finished ones only. */
export function historyAttemptIds(db: DB, f: HistoryFilter): number[] {
  return history(db, f)
    .filter((r) => r.submittedAt)
    .map((r) => r.id)
}
