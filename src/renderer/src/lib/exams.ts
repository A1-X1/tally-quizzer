import type { ExamCountdown } from '../../../shared/types'
import { fmtNumber, plural } from './format'

// How an exam countdown reads.

export const daysText = (days: number): string => (days < 0 ? 'Passed' : days === 0 ? 'Today' : `${plural(days, 'day')} left`)

/** 2400 → "40 minutes", 4700 → "1 hour 20 minutes": to the minute, or to 5 minutes near and past an hour. */
export function minutesText(seconds: number): string {
  let mins = Math.max(1, Math.round(seconds / 60))
  if (mins > 57) mins = Math.round(mins / 5) * 5
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return [h ? plural(h, 'hour') : '', m ? plural(m, 'minute') : ''].filter(Boolean).join(' ')
}

/** What is left to learn, as a sentence. */
export function toGoText(e: Pick<ExamCountdown, 'questions' | 'toGo' | 'seconds'>): string {
  const { questions, toGo } = e
  if (questions === 0) return 'No questions in this module yet.'
  if (toGo === 0) return questions === 1 ? 'The only question is secure.' : `All ${plural(questions, 'question')} are secure.`
  const what =
    questions === 1
      ? "The only question isn't secure yet"
      : toGo === questions
        ? `None of the ${plural(questions, 'question')} are secure yet`
        : `${fmtNumber(toGo)} of ${plural(questions, 'question')} ${toGo === 1 ? "isn't" : "aren't"} secure yet`
  return e.seconds ? `${what}, about ${minutesText(e.seconds)} to go through at your pace.` : `${what}.`
}

const examDateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** A calendar date (YYYY-MM-DD) as "Fri, 15 Jan 2027". It has no time zone, so it is read and shown in the same one. */
export const fmtExamDate = (date: string): string => examDateFmt.format(new Date(`${date}T00:00:00Z`))
