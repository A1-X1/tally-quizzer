import { OPTION_MARKS_ROUNDING } from '../marking'
import { MAX_QUESTIONS } from '../../shared/api'
import { parseAnswerSpec, parseRules } from '../../shared/answers'
import { classifyImage, markdownImageSources } from '../../shared/assets'
import { splitList } from '../../shared/lists'
import {
  labelIndex,
  optionLabel,
  parseScoringWord,
  type MarkingMode,
  type CsvIssue,
  type MarkPoint,
  type OptionLabel,
  type ParsedQuestion,
  type QuestionType
} from '../../shared/types'
import { parseCsv } from './parse'
import { cleanKey, contentKey, KEY_MAX } from './qkey'
import { isLastOption, PRESETS, type PresetId } from '../../shared/presets'

export const REQUIRED_COLUMNS = ['question', 'type', 'correct'] as const
export const OPTIONAL_COLUMNS = [
  'id',
  'source',
  'traps',
  'marks',
  'explanation',
  'topic',
  'image',
  'option_marks',
  'scoring',
  'group',
  'group_stem',
  'option_feedback',
  'pin',
  'items',
  'answer_rules',
  'model_answer',
  'mark_scheme'
] as const
/** Option columns: option_a, option_b, … option_z, option_aa, … */
const OPTION_COLUMN = /^option_([a-z]{1,2})$/
const NAMED = new Set<string>([...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS])
const KNOWN_FOR_SUGGESTIONS = [...REQUIRED_COLUMNS, 'option_a', 'option_b', 'option_c', 'option_d', 'option_e', ...OPTIONAL_COLUMNS]

export const MAX_FIELD_LENGTH = 4000
export const MAX_ERRORS = 200

const TYPES_FIX = 'Write "single" (one answer), "multi" (several answers), "match" (match each item to an option), "short" (a short typed answer, marked automatically) or "written" (a longer typed answer with a mark scheme).'

const RULES_FIX =
  'Rules go after the answer or in "answer_rules": tol=0.05 or tol=1% (tolerance), unit=ns, base=16, zeros=keep, logic. For example: 73.5 tol=0.05;  B2 base=16;  p ∨ q logic.'

const SCORING_FIX = 'Write all_or_nothing, partial (Moodle-style: a share for each right tick, minus a share for each wrong one) or custom (the marks in option_marks), or leave it empty to use the quiz\'s scoring.'

/**
 * Which other options an option's text refers to by letter ("Both A and C", "Options A, B or
 * D"), and whether it refers to the others by position ("None of the above", "None of the
 * other answers"). Such options, and the options they name, keep their place when shuffled.
 */
export function letterReferences(text: string, count: number): { refs: number[]; positional: boolean } {
  const positional =
    /\b(?:all|none|both|neither|either|any|each)\s+of\s+(?:the\s+)?(?:above|below|preceding|previous|others?|other\s+(?:answers|options|choices|statements))\b/i.test(text) ||
    /\bnone\s+of\s+these\b/i.test(text) ||
    /\b(?:all|none)\s+(?:the\s+)?above\b/i.test(text)
  const refs = new Set<number>()
  const take = (list: string): void => {
    for (const l of list.match(/\b[A-Z]{1,2}\b/g) ?? []) {
      const i = labelIndex(l)
      if (i >= 0 && i < count) refs.add(i)
    }
  }
  for (const m of text.matchAll(/\b(?:options?|answers?|choices?|statements?)\s+((?:[A-Z]{1,2})(?:\s*(?:,|and|or|&|\/)\s*[A-Z]{1,2})*)\b/g)) take(m[1])
  for (const m of text.matchAll(/\b([A-Z]{1,2}(?:\s*,\s*[A-Z]{1,2})*\s*(?:,\s*)?(?:and|or|&)\s*[A-Z]{1,2})\b/g)) take(m[1])
  return { refs: [...refs].sort((a, b) => a - b), positional }
}

export interface ValidateOptions {
  /**
   * Relative image paths that are available (from a .zip, or next to the CSV). A relative
   * image is an error unless it is listed. 'any' accepts every relative path, for re-reading
   * a quiz that has already been imported with its images.
   */
  images?: ReadonlySet<string> | 'any'
  /** Check the quiz against an exam preset as well. */
  preset?: PresetId | null
  /** The module's topic list: a topic outside it is worth a warning. */
  topics?: readonly string[]
}

export interface QuizValidation {
  ok: boolean
  errors: CsvIssue[]
  /** Worth knowing, but no reason to refuse the file. */
  warnings: CsvIssue[]
  questions: ParsedQuestion[]
  /** Every relative image path the questions refer to. */
  imagePaths: string[]
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
  }
  return dp[a.length][b.length]
}

function closestColumn(name: string): string | null {
  let best: string | null = null
  let bestScore = Infinity
  for (const k of KNOWN_FOR_SUGGESTIONS) {
    const d = levenshtein(name, k)
    if (d < bestScore) {
      bestScore = d
      best = k
    }
  }
  return bestScore <= 3 ? best : null
}

function normaliseHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, '_')
}

const optionColumn = (i: number): string => `option_${optionLabel(i).toLowerCase()}`

/** A signed decimal number such as 5, -5, 2.5 or -0.5. */
const SIGNED_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/

const fmt = (n: number): string => String(Math.round(n * 10000) / 10000)

/**
 * Validate a whole quiz CSV without saving anything.
 * Collects every error it can find rather than stopping at the first.
 */
export function validateQuizCsv(text: string, opts: ValidateOptions = {}): QuizValidation {
  const errors: CsvIssue[] = []
  const imagePaths = new Set<string>()
  const add = (issue: CsvIssue): void => {
    if (errors.length < MAX_ERRORS) errors.push(issue)
  }
  const warnings: CsvIssue[] = []
  const warn = (issue: CsvIssue): void => {
    if (warnings.length < MAX_ERRORS) warnings.push(issue)
  }
  const fail = (): QuizValidation => ({ ok: false, errors, warnings, questions: [], imagePaths: [] })

  if (text.includes('\u0000')) {
    add({
      row: null,
      column: null,
      message: 'This file contains binary data, not text.',
      fix: 'Save the quiz from your spreadsheet as "CSV UTF-8 (comma delimited)" and import that file.'
    })
    return fail()
  }

  const parsed = parseCsv(text)
  if (parsed.error) {
    // Translate the physical line into a spreadsheet row if possible.
    const rowIndex = parsed.records.length + 1
    add({
      row: rowIndex,
      column: null,
      message: `${parsed.error.message} (starts on line ${parsed.error.line} of the file)`,
      fix: 'Make sure every field that starts with a double quote also ends with one, and write a literal quote inside a quoted field as two quotes ("").'
    })
    return fail()
  }

  const records = parsed.records
  if (records.length === 0) {
    add({
      row: null,
      column: null,
      message: 'The file is empty.',
      fix: 'Start from the template in Help and add at least one question below the header row.'
    })
    return fail()
  }

  // ----- Header -----
  const header = records[0].fields.map(normaliseHeader)
  const index = new Map<string, number>()
  /** Option column indexes (0 = option_a) present in the header. */
  const optionIdx: number[] = []
  header.forEach((h, i) => {
    if (h === '') {
      add({
        row: 1,
        column: `column ${i + 1}`,
        message: `Header cell ${i + 1} is blank.`,
        fix: 'Give every column a header, or delete the empty column.'
      })
      return
    }
    if (index.has(h)) {
      add({
        row: 1,
        column: h,
        message: `The column "${h}" appears more than once.`,
        fix: `Keep one "${h}" column and delete the other.`
      })
      return
    }
    const opt = NAMED.has(h) ? null : OPTION_COLUMN.exec(h)
    if (opt) optionIdx.push(labelIndex(opt[1]))
    else if (!NAMED.has(h)) {
      const near = closestColumn(h)
      add({
        row: 1,
        column: h,
        message: `"${h}" is not a column Tally understands.`,
        fix: near
          ? `Did you mean "${near}"? Rename the header, or delete the column.`
          : `Delete this column. Allowed columns are: ${REQUIRED_COLUMNS.join(', ')}, option_a, option_b, … (as many options as you need), ${OPTIONAL_COLUMNS.join(', ')}.`
      })
    }
    index.set(h, i)
  })
  const missing = REQUIRED_COLUMNS.filter((c) => !index.has(c))
  for (const m of missing) {
    add({
      row: 1,
      column: m,
      message: `The required column "${m}" is missing.`,
      fix: `Add a "${m}" column. The header row must contain question, type and correct, plus option_a, option_b, … for multiple-choice questions.`
    })
  }
  // Option columns must run option_a, option_b, … with no letter skipped.
  const optionCount = optionIdx.length
  const present = new Set(optionIdx)
  for (const i of [...optionIdx].sort((a, b) => a - b)) {
    if (i < optionCount) continue
    let gap = 0
    while (present.has(gap)) gap++
    add({
      row: 1,
      column: optionColumn(i),
      message: `The column "${optionColumn(i)}" skips a letter: there is no "${optionColumn(gap)}" column.`,
      fix: `Option columns must run option_a, option_b, option_c, … without a gap. Add an "${optionColumn(gap)}" column (it can be empty), or rename this one.`
    })
  }
  if (missing.length > 0 || errors.length > 0) return fail()
  const optionColumns = Array.from({ length: optionCount }, (_, i) => optionColumn(i))

  const get = (fields: string[], col: string): string => {
    const i = index.get(col)
    return i === undefined ? '' : (fields[i] ?? '').trim()
  }

  // ----- Rows -----
  const questions: ParsedQuestion[] = []
  /** Every row's group and stem, valid or not, to check groups are contiguous and agree. */
  const groupRows: { row: number; key: string | null; stem: string | null }[] = []
  /** Per row: the id, source and traps columns, and whether marks were given. */
  const extras = new Map<number, { key: string | null; source: string | null; traps: string[]; marksGiven: boolean }>()
  const dataRecords = records.slice(1)
  if (dataRecords.length === 0) {
    add({
      row: null,
      column: null,
      message: 'The file has a header but no questions.',
      fix: 'Add one question per row below the header.'
    })
  }
  if (dataRecords.length > MAX_QUESTIONS) {
    add({
      row: null,
      column: null,
      message: `The file has ${dataRecords.length} questions; the limit is ${MAX_QUESTIONS}.`,
      fix: 'Split the questions into several smaller quizzes.'
    })
    return fail()
  }

  dataRecords.forEach((rec, idx) => {
    const row = idx + 2
    const f = rec.fields
    let rowOk = true
    const err = (column: string | null, message: string, fix: string): void => {
      rowOk = false
      add({ row, column, message, fix })
    }

    if (f.length > header.length) {
      const extra = f.slice(header.length).some((v) => v.trim() !== '')
      if (extra) {
        err(
          null,
          `This row has ${f.length} fields but the header has ${header.length}.`,
          'A value probably contains an unquoted comma. Wrap any text that contains a comma in double quotes.'
        )
        return
      }
    } else if (f.length < header.length) {
      err(
        null,
        `This row has ${f.length} fields but the header has ${header.length}.`,
        'Fill in every column for this question, leaving optional ones empty with consecutive commas.'
      )
      return
    }

    for (const col of header) {
      const v = get(f, col)
      if (v.length > MAX_FIELD_LENGTH) {
        err(col, `This value is ${v.length} characters long.`, `Shorten it to at most ${MAX_FIELD_LENGTH} characters.`)
      }
    }

    const prompt = get(f, 'question')
    if (prompt === '') err('question', 'The question text is empty.', 'Write the question in the "question" column.')

    const typeRaw = get(f, 'type').toLowerCase()
    let type: QuestionType | null = null
    if (typeRaw === 'single' || typeRaw === 'multi' || typeRaw === 'written' || typeRaw === 'short' || typeRaw === 'match') type = typeRaw
    else if (typeRaw === '') err('type', 'The type is empty.', TYPES_FIX)
    else err('type', `"${get(f, 'type')}" is not a valid type.`, 'Use "single", "multi", "match", "short" or "written".')

    const optionTexts = optionColumns.map((c) => get(f, c))
    const marksRaw = index.has('marks') ? get(f, 'marks') : ''
    let marks: number | null = null
    if (marksRaw !== '') {
      const v = Number(marksRaw)
      if (!/^\d*\.?\d+$/.test(marksRaw) || !Number.isFinite(v) || v <= 0) {
        err('marks', `"${marksRaw}" is not a positive number.`, 'Use a number greater than 0, such as 1 or 2.5, or leave it empty.')
      } else if (v > 1000) {
        err('marks', `${marksRaw} marks is more than the limit of 1000.`, 'Use a smaller number of marks.')
      } else {
        marks = v
      }
    }
    const explanation = index.has('explanation') ? get(f, 'explanation') || null : null
    const topic = index.has('topic') ? get(f, 'topic') || null : null

    // ----- Identity, source and traps -----
    const keyRaw = index.has('id') ? cleanKey(get(f, 'id')) : ''
    if (keyRaw.length > KEY_MAX) err('id', `The id is ${keyRaw.length} characters long.`, `Use a short id of at most ${KEY_MAX} characters, such as cs1-2023-q7.`)
    const source = index.has('source') ? get(f, 'source') || null : null
    const trapsRaw = index.has('traps') ? get(f, 'traps') : ''
    const traps = trapsRaw ? splitList(trapsRaw).map((t) => t.trim()) : []
    if (traps.some((t) => t === '')) err('traps', `"${trapsRaw}" has an empty trap.`, 'Separate traps with single semicolons, such as off-by-one;sign error.')
    else if (traps.some((t) => t.length > 60)) err('traps', 'A trap is longer than 60 characters.', 'Use short tags, such as off-by-one or confuses ⊢ with ⊨.')
    extras.set(row, { key: keyRaw || null, source, traps: [...new Set(traps)], marksGiven: marksRaw !== '' })
    const optionMarksRaw = index.has('option_marks') ? get(f, 'option_marks') : ''
    const feedbackRaw = index.has('option_feedback') ? get(f, 'option_feedback') : ''
    const pinRaw = index.has('pin') ? get(f, 'pin') : ''
    const itemsRaw = index.has('items') ? get(f, 'items') : ''
    const rulesRaw = index.has('answer_rules') ? get(f, 'answer_rules') : ''

    // ----- Scoring mode for this question -----
    const scoringRaw = index.has('scoring') ? get(f, 'scoring') : ''
    let scoring: MarkingMode | null = null
    if (scoringRaw !== '') {
      scoring = parseScoringWord(scoringRaw)
      if (!scoring) err('scoring', `"${scoringRaw}" is not a scoring mode.`, SCORING_FIX)
    }

    // ----- Groups that share a stem -----
    const group = index.has('group') ? get(f, 'group') || null : null
    const groupStem = index.has('group_stem') ? get(f, 'group_stem') || null : null
    groupRows.push({ row, key: group, stem: groupStem })
    if (groupStem && !group) {
      err('group_stem', 'This row has a group stem but no group.', 'Put a name in "group" (for example trace1) on every row that shares this stem, or move the stem into the question.')
    }

    // ----- Images: the image column, and Markdown images in any text -----
    const checkImage = (column: string, src: string, inText: boolean): void => {
      const c = classifyImage(src)
      const what = inText ? `The image "${src}" in ${column}` : `The image "${src}"`
      if (c.kind === 'invalid') {
        err(column, `${what} ${c.reason}.`, 'Use a web address starting with https://, or a path relative to the CSV such as images/figure1.png.')
        return
      }
      if (c.kind !== 'path') return
      imagePaths.add(c.path)
      const available = opts.images
      if (available === 'any' || available?.has(c.path)) return
      if (!available) {
        err(
          column,
          `${what} is a file next to the CSV, but this import has no images with it.`,
          'Import a .zip that holds the CSV and its images folder, or use Choose file so Tally can read the images from beside the CSV. A web address (https://…) also works.'
        )
        return
      }
      const near = [...available].find((p) => p.toLowerCase() === c.path.toLowerCase())
      err(
        column,
        `${what} was not found${available.size ? ' among the images that came with the CSV' : ': no images came with the CSV'}.`,
        near
          ? `Did you mean "${near}"? Paths are case-sensitive.`
          : 'Check the path is relative to the CSV (for example images/figure1.png) and that the file is in the .zip or the folder.'
      )
    }
    const image = index.has('image') ? get(f, 'image') || null : null
    if (image) {
      if (/^!\[/.test(image)) {
        const srcs = markdownImageSources(image)
        if (srcs.length === 1) checkImage('image', srcs[0], false)
        else err('image', 'The image column holds Markdown rather than a single address.', 'Put just the address or path in "image", such as images/figure1.png.')
      } else checkImage('image', image, false)
    }
    const textColumns: [string, string][] = [['question', prompt], ...optionColumns.map((c, i): [string, string] => [c, optionTexts[i]])]
    if (explanation) textColumns.push(['explanation', explanation])
    if (groupStem) textColumns.push(['group_stem', groupStem])
    if (feedbackRaw) textColumns.push(['option_feedback', feedbackRaw])
    if (itemsRaw) textColumns.push(['items', itemsRaw])
    for (const [col, t] of textColumns) for (const src of markdownImageSources(t)) checkImage(col, src, true)
    const imageOut = (): string | null => {
      if (!image) return null
      const srcs = /^!\[/.test(image) ? markdownImageSources(image) : [image]
      return srcs[0] ?? null
    }

    const noOptions = (kind: string, fixType: string): void => {
      const filled = optionColumns.filter((_, i) => optionTexts[i] !== '')
      if (filled.length > 0) {
        err(filled[0], `${kind} questions do not have options.`, `Leave the option columns empty for a ${fixType} question, or change its type to "single" or "multi".`)
      }
      if (optionMarksRaw !== '') {
        err('option_marks', `${kind} questions do not use option_marks.`, 'Leave "option_marks" empty for this question; give its marks in "marks".')
      }
      if (feedbackRaw !== '') {
        err('option_feedback', `${kind} questions have no options to give feedback on.`, 'Leave "option_feedback" empty, and put any feedback in "explanation".')
      }
      if (pinRaw !== '') err('pin', `${kind} questions have no options to pin.`, 'Leave "pin" empty for this question.')
      if (itemsRaw !== '') err('items', `Only matching questions use "items".`, 'Leave "items" empty, or change the type to "match".')
      if (scoring) {
        err('scoring', `${kind} questions are not scored by a scoring mode.`, kind === 'Written' ? 'Leave "scoring" empty; written answers are marked against the mark scheme.' : 'Leave "scoring" empty; a short answer is either right (full marks) or wrong (0).')
      }
    }
    if (type !== 'short' && rulesRaw !== '') {
      err('answer_rules', 'Only short-answer questions use "answer_rules".', 'Leave "answer_rules" empty, or change the type to "short".')
    }

    // ----- Written questions -----
    if (type === 'written') {
      noOptions('Written', 'written')
      if (get(f, 'correct') !== '') {
        err('correct', 'Written questions do not use the "correct" column.', 'Leave "correct" empty and put the expected answer in "model_answer" and the marking points in "mark_scheme". For an answer that is marked right or wrong automatically, use type "short".')
      }
      const modelAnswer = index.has('model_answer') ? get(f, 'model_answer') : ''
      if (!index.has('model_answer') || modelAnswer === '') {
        err('model_answer', 'A written question needs a model answer.', 'Add a "model_answer" column with a full-mark answer, written as a student should.')
      }
      const schemeRaw = index.has('mark_scheme') ? get(f, 'mark_scheme') : ''
      const scheme = parseMarkScheme(schemeRaw)
      if (!index.has('mark_scheme') || schemeRaw === '') {
        err('mark_scheme', 'A written question needs a mark scheme.', 'Add a "mark_scheme" column listing each creditworthy point with its marks, for example: [2] Names the mitochondrion; [1] Mentions ATP.')
      } else if (!scheme.ok) {
        err('mark_scheme', scheme.error, 'Write each point as [marks] description, separated by semicolons: [2] First point; [1] Second point.')
      } else if (marks !== null) {
        const total = scheme.points.reduce((a, b) => a + b.marks, 0)
        if (Math.abs(total - marks) > 1e-9) {
          err('marks', `The marks (${marks}) do not match the mark scheme total (${total}).`, 'Make "marks" equal the sum of the points in "mark_scheme", or leave "marks" empty.')
        }
      }
      if (rowOk && scheme.ok) {
        questions.push({
          row,
          prompt,
          type,
          marks: marks ?? scheme.points.reduce((a, b) => a + b.marks, 0),
          explanation,
          topic,
          modelAnswer,
          markScheme: scheme.points,
          group,
          groupStem,
          image: imageOut(),
          options: []
        })
      }
      return
    }

    // ----- Short-answer questions -----
    if (type === 'short') {
      noOptions('Short-answer', 'short-answer')
      for (const col of ['model_answer', 'mark_scheme'] as const) {
        if (index.has(col) && get(f, col) !== '') {
          err(col, `Short-answer questions do not use "${col}".`, 'Put every accepted answer in "correct", separated by semicolons. For a longer answer marked against a mark scheme, use type "written".')
        }
      }
      const correctRaw = get(f, 'correct')
      const answers: string[] = []
      if (correctRaw === '') {
        err('correct', 'No accepted answer is given.', 'Write the answer in "correct", for example 145152. Separate several accepted answers with semicolons: 0.5;1/2.')
      } else {
        const parts = splitList(correctRaw)
        if (parts.some((p) => p === '')) {
          err('correct', `"${correctRaw}" has an empty answer.`, 'Remove the extra semicolon, for example 0.5;1/2 rather than 0.5;;1/2.')
        }
        for (const p of parts) if (p !== '' && !answers.some((a) => a.toLowerCase() === p.toLowerCase())) answers.push(p)
      }
      const rules = parseRules(rulesRaw)
      if (rules.error) {
        err('answer_rules', `In "${rulesRaw}", ${rules.error}.`, RULES_FIX)
      } else {
        for (const a of answers) {
          const { error } = parseAnswerSpec(a, rules.rules)
          if (error) {
            err('correct', `In the accepted answer "${a}", ${error}.`, RULES_FIX)
            break
          }
        }
      }
      if (rowOk) {
        questions.push({ row, prompt, type, marks: marks ?? 1, explanation, topic, answers, answerRules: rulesRaw || null, group, groupStem, image: imageOut(), options: [] })
      }
      return
    }

    // ----- Choice questions -----
    // Options run from option_a to the last filled one; trailing empty columns are fine.
    let count = 0
    optionTexts.forEach((t, i) => {
      if (t !== '') count = i + 1
    })
    for (let i = 0; i < count; i++) {
      if (optionTexts[i] !== '') continue
      const next = optionTexts.findIndex((t, j) => j > i && t !== '')
      err(
        optionColumns[i],
        `Option ${optionLabel(i)} is empty, but option ${optionLabel(next)} after it is filled in.`,
        `Fill in option ${optionLabel(i)}, or move the later options up so the options have no gaps.`
      )
    }
    if (count < 2) {
      const col = optionCount === 0 ? 'option_a' : optionColumns[Math.min(count, optionCount - 1)]
      err(
        optionCount < 2 ? null : col,
        count === 0 ? 'This multiple-choice question has no options.' : 'This multiple-choice question has only one option.',
        optionCount < 2
          ? 'Add option_a and option_b columns (and more if you need them) and fill in at least two options, or change the type to "short".'
          : 'Fill in at least two options, starting with option_a, or change the type to "short".'
      )
    }
    const seen = new Map<string, number>()
    optionTexts.forEach((t, i) => {
      if (t === '') return
      const key = t.toLowerCase().replace(/\s+/g, ' ')
      const prev = seen.get(key)
      if (prev !== undefined) {
        err(
          optionColumns[i],
          `Option ${optionLabel(i)} is the same as option ${optionLabel(prev)} ("${t}").`,
          'Options within a question must be distinct. Replace one of them.'
        )
      } else {
        seen.set(key, i)
      }
    })

    const lastLetter = optionLabel(Math.max(count, 1) - 1)

    // ----- Option feedback (choice and matching questions) -----
    let feedback: string[] | null = null
    if (feedbackRaw !== '' && count >= 2) {
      const parts = splitList(feedbackRaw)
      if (parts.length !== count) {
        err(
          'option_feedback',
          `"${feedbackRaw}" gives ${parts.length} ${parts.length === 1 ? 'entry' : 'entries'}, but the question has ${count} options (A to ${lastLetter}).`,
          `Give one entry per option, in order A to ${lastLetter}, separated by semicolons. Leave an entry empty for no feedback (A;;C), and write \\; for a semicolon inside an entry.`
        )
      } else feedback = parts
    }

    // ----- Matching questions -----
    if (type === 'match') {
      if (optionMarksRaw !== '') err('option_marks', 'Matching questions do not use option_marks.', 'Leave "option_marks" empty; each item is an equal share of the marks.')
      if (pinRaw !== '') err('pin', 'Matching questions do not pin options.', 'Leave "pin" empty; the choices are listed in CSV order.')
      if (scoring === 'custom') err('scoring', 'Matching questions cannot use custom scoring.', 'Use all_or_nothing or partial (a share for each item matched right), or leave "scoring" empty.')
      const items = itemsRaw === '' ? [] : splitList(itemsRaw)
      if (!index.has('items') || itemsRaw === '') {
        err('items', 'A matching question needs items to match.', 'List the items in "items", separated by semicolons, for example: Mitochondrion;Ribosome;Nucleus. The options are the choices each item is matched to.')
      } else if (items.some((t) => t === '')) {
        err('items', `"${itemsRaw}" has an empty item.`, 'Remove the extra semicolon. Write \\; for a semicolon inside an item.')
      }
      const correctRaw = get(f, 'correct')
      const matches: OptionLabel[] = new Array<OptionLabel>(items.length).fill('')
      const MATCH_FIX = `Write item:letter pairs separated by semicolons, one for every item, such as 1:B;2:A;3:${lastLetter}.`
      if (correctRaw === '') {
        err('correct', 'No matches are given.', MATCH_FIX)
      } else if (items.length > 0) {
        for (const part of correctRaw.split(';').map((p) => p.trim())) {
          const m = /^(\d+)\s*[:=]\s*([A-Za-z]{1,2})$/.exec(part)
          if (!m) {
            err('correct', `"${part}" is not an item:letter pair.`, MATCH_FIX)
            continue
          }
          const item = Number(m[1])
          const letter = m[2].toUpperCase()
          const li = labelIndex(letter)
          if (item < 1 || item > items.length) err('correct', `Item ${item} does not exist; there ${items.length === 1 ? 'is 1 item' : `are ${items.length} items`}.`, MATCH_FIX)
          else if (matches[item - 1]) err('correct', `Item ${item} is matched twice.`, 'Give each item one letter.')
          else if (li < 0 || li >= count) err('correct', `"${letter}" is not one of the options (A to ${lastLetter}).`, MATCH_FIX)
          else matches[item - 1] = letter
        }
        const missingItems = matches.map((l, i) => (l ? 0 : i + 1)).filter(Boolean)
        if (missingItems.length > 0 && rowOk) {
          err('correct', `No match is given for item${missingItems.length === 1 ? '' : 's'} ${missingItems.join(', ')}.`, MATCH_FIX)
        }
      }
      if (rowOk) {
        questions.push({
          row,
          prompt,
          type,
          marks: marks ?? items.length,
          explanation,
          topic,
          scoring,
          group,
          groupStem,
          items,
          matches,
          image: imageOut(),
          options: optionTexts.slice(0, count).map((t, i) => ({
            label: optionLabel(i),
            text: t,
            isCorrect: matches.includes(optionLabel(i)),
            marks: null,
            feedback: feedback?.[i] || null,
            pinned: false
          }))
        })
      }
      return
    }

    const correctRaw = get(f, 'correct')
    const letters: OptionLabel[] = []
    const lettersHint = count >= 2 ? `the letters A to ${lastLetter}, one for each filled-in option` : 'the letters of the filled-in options'
    let correctOk = true
    if (correctRaw === '') {
      correctOk = false
      err('correct', 'No correct answer is given.', 'Write the letter of the correct option, for example C, or A;C;E for several.')
    } else {
      if (/[,|/]/.test(correctRaw) || /[a-z]\s+[a-z]/i.test(correctRaw)) {
        correctOk = false
        err('correct', `"${correctRaw}" uses the wrong separator.`, 'Separate several letters with semicolons, for example A;C;E.')
      } else {
        const parts = correctRaw.split(';').map((p) => p.trim().toUpperCase())
        for (const p of parts) {
          if (p === '') {
            correctOk = false
            err('correct', `"${correctRaw}" has an empty entry.`, 'Remove the extra semicolon, for example A;C rather than A;;C.')
            break
          }
          const li = labelIndex(p)
          if (li < 0 || li >= optionCount) {
            correctOk = false
            err('correct', `"${p}" is not an option letter.`, `Use only ${lettersHint}.`)
            continue
          }
          if (li >= count || optionTexts[li] === '') {
            correctOk = false
            err('correct', `"${p}" points to option ${p}, which is empty.`, `Fill in option ${p}, or use only ${lettersHint}.`)
            continue
          }
          if (letters.includes(p)) {
            correctOk = false
            err('correct', `The letter ${p} is listed twice.`, 'List each correct letter once.')
            continue
          }
          letters.push(p)
        }
      }
      if (correctOk && type === 'single' && letters.length !== 1) {
        err(
          'correct',
          `A single-answer question must have exactly one correct letter, but this one has ${letters.length} (${letters.join(';')}).`,
          'Keep one letter, or change the type to "multi".'
        )
      }
    }

    // ----- Per-option marks -----
    let optionMarks: number[] | null = null
    if (optionMarksRaw !== '' && count >= 2) {
      const parts = optionMarksRaw.split(';').map((p) => p.trim())
      const bad = parts.filter((p) => !SIGNED_NUMBER.test(p))
      if (bad.length > 0) {
        err(
          'option_marks',
          bad[0] === '' ? `"${optionMarksRaw}" has an empty entry.` : `"${bad[0]}" is not a number.`,
          'Give one number per option, separated by semicolons, in option order. Use a minus sign for marks lost, for example 5;5;-5;-5.'
        )
      } else if (parts.length !== count) {
        err(
          'option_marks',
          `"${optionMarksRaw}" gives ${parts.length} ${parts.length === 1 ? 'mark' : 'marks'}, but the question has ${count} options (A to ${lastLetter}).`,
          `Give exactly one mark per option, in order A to ${lastLetter}, separated by semicolons.`
        )
      } else if (parts.map(Number).some((n) => Math.abs(n) > 1000)) {
        err('option_marks', 'A per-option mark is beyond the limit of 1000.', 'Use smaller numbers.')
      } else {
        optionMarks = parts.map(Number)
        // The most a student can score: every positive option for multi, the best one for single.
        const best = type === 'single' ? Math.max(0, ...optionMarks) : optionMarks.filter((n) => n > 0).reduce((a, b) => a + b, 0)
        if (best <= 0) {
          err('option_marks', 'None of the per-option marks is positive, so this question can never score.', 'Give the correct options a positive mark, for example 5;5;-5;-5.')
        } else if (marks !== null && marks > best + OPTION_MARKS_ROUNDING + 1e-9) {
          err(
            'marks',
            `The marks (${fmt(marks)}) are more than this question can score from option_marks (${fmt(best)}).`,
            `Lower "marks" to ${fmt(best)} or less, raise the per-option marks, or leave "marks" empty to use ${fmt(best)}.`
          )
        } else if (marks === null) {
          marks = best
        }
      }
    }

    if (scoring === 'custom' && optionMarksRaw === '') {
      err('scoring', 'Custom scoring needs per-option marks.', 'Fill in "option_marks" with one mark per option (for example 5;5;-5;-5), or choose all_or_nothing or partial.')
    } else if (scoring && scoring !== 'custom' && optionMarksRaw !== '') {
      err('option_marks', `option_marks are only used with custom scoring, but this question's scoring is ${scoringRaw}.`, 'Clear "option_marks", or set "scoring" to custom (or leave it empty).')
    }

    // ----- Pinned options -----
    const pinned = new Set<number>()
    if (pinRaw !== '' && count >= 2) {
      for (const part of splitList(pinRaw)) {
        const p = part.toUpperCase()
        const li = labelIndex(p)
        if (p === '' || li < 0) err('pin', `"${part || pinRaw}" is not an option letter.`, `List the letters of options that must stay in place, separated by semicolons, such as E or D;E (A to ${lastLetter}).`)
        else if (li >= count) err('pin', `"${p}" points to option ${p}, which is empty.`, `Use only the letters A to ${lastLetter}.`)
        else pinned.add(li)
      }
    }
    // Options that name other options by letter, or by position, keep their meaning only in place.
    optionTexts.slice(0, count).forEach((t, i) => {
      const r = letterReferences(t, count)
      if (r.positional || r.refs.length > 0) {
        pinned.add(i)
        for (const j of r.refs) pinned.add(j)
      }
    })

    if (rowOk && type) {
      questions.push({
        row,
        prompt,
        type,
        marks: marks ?? 1,
        explanation,
        topic,
        scoring,
        group,
        groupStem,
        image: imageOut(),
        options: optionTexts.slice(0, count).map((t, i) => ({
          label: optionLabel(i),
          text: t,
          isCorrect: letters.includes(optionLabel(i)),
          marks: optionMarks ? optionMarks[i] : null,
          feedback: feedback?.[i] || null,
          pinned: pinned.has(i)
        }))
      })
    }
  })

  // ----- Groups: their rows sit together, and agree on one stem -----
  const groupStart = new Map<string, { first: number; last: number; stem: string | null; stemRow: number | null }>()
  groupRows.forEach((g, i) => {
    if (!g.key) return
    const seen = groupStart.get(g.key)
    if (!seen) {
      groupStart.set(g.key, { first: i, last: i, stem: g.stem, stemRow: g.stem ? g.row : null })
      return
    }
    if (seen.last !== i - 1) {
      add({
        row: g.row,
        column: 'group',
        message: `Group "${g.key}" continues here, but its earlier rows end at row ${groupRows[seen.last].row}.`,
        fix: `Move the rows of group "${g.key}" next to each other, so a group's questions come one after another.`
      })
    }
    seen.last = i
    if (g.stem) {
      if (seen.stem === null) {
        seen.stem = g.stem
        seen.stemRow = g.row
      } else if (seen.stem !== g.stem) {
        add({
          row: g.row,
          column: 'group_stem',
          message: `This row's stem for group "${g.key}" differs from the one on row ${seen.stemRow}.`,
          fix: 'Give the stem once, on the group\'s first row (other rows can leave it empty), or make the stems identical.'
        })
      }
    }
  })
  // Every question in a group shows the group's stem, wherever in the group it was written.
  for (const q of questions) {
    if (q.group) q.groupStem = groupStart.get(q.group)?.stem ?? null
  }

  // ----- Ids: given ones must be unique; missing ones are made from the content -----
  const keyRows = new Map<string, number>()
  const generatedRows: number[] = []
  for (const q of questions) {
    const x = extras.get(q.row)
    q.source = x?.source ?? null
    q.traps = x?.traps ?? []
    if (x?.key) {
      const first = keyRows.get(x.key.toLowerCase())
      if (first !== undefined) {
        add({ row: q.row, column: 'id', message: `The id "${x.key}" is already used on row ${first}.`, fix: 'Give every question its own id.' })
      } else keyRows.set(x.key.toLowerCase(), q.row)
      q.key = x.key
      q.keyGenerated = false
    }
  }
  for (const q of questions) {
    if (q.key) continue
    let key = contentKey(q.prompt, q.options.map((o) => o.text))
    // The same question twice in one file: number the copies so each keeps its own history.
    for (let n = 2; keyRows.has(key.toLowerCase()); n++) key = `${contentKey(q.prompt, q.options.map((o) => o.text))}-${n}`
    keyRows.set(key.toLowerCase(), q.row)
    q.key = key
    q.keyGenerated = true
    generatedRows.push(q.row)
  }
  if (generatedRows.length > 0) {
    warn({
      row: index.has('id') && generatedRows.length < questions.length ? generatedRows[0] : null,
      column: 'id',
      message: index.has('id')
        ? `${generatedRows.length === 1 ? 'Row' : 'Rows'} ${listRows(generatedRows)} ${generatedRows.length === 1 ? 'has' : 'have'} no id, so Tally made one from the question's text.`
        : 'There is no id column, so Tally made an id for each question from its text.',
      fix: 'History follows a question by its id. A made-up id changes when you edit the question’s text or options, and its history starts again; add an id column (such as cs1-2023-q7) to keep it.'
    })
  }

  // ----- Topics outside the module's list -----
  if (opts.topics && opts.topics.length > 0) {
    const known = new Set(opts.topics.map((t) => t.toLowerCase()))
    const strays = new Map<string, number[]>()
    for (const q of questions) {
      if (q.topic && !known.has(q.topic.toLowerCase())) strays.set(q.topic, [...(strays.get(q.topic) ?? []), q.row])
    }
    for (const [t, rows] of strays) {
      warn({
        row: rows[0],
        column: 'topic',
        message: `The topic "${t}" (${rows.length === 1 ? 'row' : 'rows'} ${listRows(rows)}) is not in this module's topic list.`,
        fix: 'Check the spelling, or add the topic to the module’s list in Module settings, so its statistics are kept together.'
      })
    }
  }

  // ----- An exam preset's rules -----
  if (opts.preset) presetChecks(opts.preset, questions, extras, add, warn)

  if (errors.length >= MAX_ERRORS) {
    errors[MAX_ERRORS - 1] = {
      row: null,
      column: null,
      message: `There are more than ${MAX_ERRORS} problems; only the first ${MAX_ERRORS - 1} are shown.`,
      fix: 'Check that the file is a Tally quiz CSV and that its header row matches the template.'
    }
  }

  const ok = errors.length === 0
  return { ok, errors, warnings: ok ? warnings : [], questions: ok ? questions : [], imagePaths: ok ? [...imagePaths] : [] }
}

/** "3, 5 and 9", or "3, 5, 9 and 12 more". */
function listRows(rows: number[]): string {
  const shown = rows.slice(0, 6)
  const more = rows.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more`
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : String(shown[0])
}

/**
 * What a preset needs of a quiz. Rows that cannot be the exam's kind of question are errors
 * (CS1: five options, one right, E reading "None of the other answers"); counts and marks that
 * differ from the exam only warn, since practice sets are often shorter.
 */
function presetChecks(
  id: PresetId,
  questions: ParsedQuestion[],
  extras: Map<number, { marksGiven: boolean }>,
  add: (i: CsvIssue) => void,
  warn: (i: CsvIssue) => void
): void {
  const p = PRESETS[id]
  const choice = (q: ParsedQuestion): boolean => q.type === 'single' || q.type === 'multi'
  for (const q of questions) {
    const row = q.row
    if (p.optionsPerQuestion !== null || p.answers === 'single') {
      if (!choice(q)) {
        add({ row, column: 'type', message: `${p.name} questions are multiple choice, but this one is ${q.type}.`, fix: `Make it a single-answer question with ${p.optionsPerQuestion ?? 'its'} options, or import it without the ${p.name} preset.` })
        continue
      }
    }
    if (p.optionsPerQuestion !== null && q.options.length !== p.optionsPerQuestion) {
      add({
        row,
        column: q.options.length < p.optionsPerQuestion ? `option_${String.fromCharCode(97 + q.options.length)}` : `option_${String.fromCharCode(96 + q.options.length)}`,
        message: `${p.name} questions have exactly ${p.optionsPerQuestion} options; this one has ${q.options.length}.`,
        fix: `Give it options A to ${String.fromCharCode(64 + p.optionsPerQuestion)}${p.lastOption ? `, with E reading “${p.lastOption}”` : ''}.`
      })
    }
    if (p.answers === 'single' && choice(q)) {
      const right = q.options.filter((o) => o.isCorrect).length
      if (right !== 1) {
        add({ row, column: 'correct', message: `${p.name} questions have exactly one right answer; this one has ${right}.`, fix: 'Give one letter in "correct" and set the type to single.' })
      } else if (q.type === 'multi') {
        add({ row, column: 'type', message: `${p.name} questions are single-answer, but this one is "multi".`, fix: 'Change the type to single.' })
      }
    }
    if (p.lastOption && choice(q) && q.options.length === p.optionsPerQuestion) {
      const last = q.options[q.options.length - 1]
      if (!isLastOption(last.text, p.lastOption)) {
        add({
          row,
          column: `option_${last.label.toLowerCase()}`,
          message: `In ${p.name}, option ${last.label} is always “${p.lastOption}”, but here it is “${last.text.length > 60 ? `${last.text.slice(0, 57)}…` : last.text}”.`,
          fix: `Write “${p.lastOption}” in option ${last.label}, and move this option's text to another option.`
        })
      } else last.pinned = true
    }
    if (p.marksPerQuestion !== null) {
      if (!extras.get(row)?.marksGiven) q.marks = p.marksPerQuestion
      else if (q.marks !== p.marksPerQuestion) {
        warn({ row, column: 'marks', message: `${p.name} questions are worth ${p.marksPerQuestion} marks; this one is worth ${fmt(q.marks)}.`, fix: `Set marks to ${p.marksPerQuestion}, or leave it empty.` })
      }
    }
    if (p.wantsOptionMarks && choice(q) && q.options.every((o) => o.marks === null)) {
      warn({
        row,
        column: 'option_marks',
        message: `${p.name} marks each option, but this question has no option_marks, so it is all or nothing with no penalty.`,
        fix: 'Add option_marks, for example 5;-5;5;-5, to give marks for right ticks and take them for wrong ones.'
      })
    }
  }
  if (p.equalMarks && p.marksPerQuestion === null) {
    const marks = new Set(questions.map((q) => q.marks))
    if (marks.size > 1) {
      warn({ row: null, column: 'marks', message: `${p.name} gives every question the same marks, but these range from ${fmt(Math.min(...marks))} to ${fmt(Math.max(...marks))}.`, fix: 'Give every question the same marks, or leave marks empty.' })
    }
  }
  if (p.questionCount !== null && questions.length !== p.questionCount) {
    warn({
      row: null,
      column: null,
      message: `A ${p.name} exam has ${p.questionCount} questions; this file has ${questions.length}.`,
      fix: `That's fine for practice. The pace target stays ${Math.round(((p.timeLimitMinutes / p.questionCount) * 10)) / 10} minutes a question, as in the exam.`
    })
  }
}


/**
 * Parse a mark scheme written as "[2] First point; [1] Second point".
 * Semicolons inside a point are allowed as long as the next point starts with [n].
 */
export function parseMarkScheme(raw: string): { ok: true; points: MarkPoint[] } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'The mark scheme is empty.' }
  if (!text.startsWith('[')) return { ok: false, error: 'The mark scheme must start with the marks for the first point, such as [1].' }
  const points: MarkPoint[] = []
  const re = /\[\s*(\d+(?:\.\d+)?)\s*(?:marks?)?\s*\]\s*([\s\S]*?)(?=\s*;?\s*\[\s*\d+(?:\.\d+)?\s*(?:marks?)?\s*\]|$)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const marks = Number(m[1])
    const desc = m[2].replace(/;\s*$/, '').trim()
    if (!desc) return { ok: false, error: `Point ${points.length + 1} has marks but no description.` }
    if (!(marks > 0)) return { ok: false, error: `Point ${points.length + 1} must be worth more than 0 marks.` }
    points.push({ text: desc, marks })
    if (points.length > 20) return { ok: false, error: 'The mark scheme has more than 20 points.' }
  }
  if (points.length === 0) return { ok: false, error: 'No marking points were found.' }
  return { ok: true, points }
}

export function formatMarkScheme(points: MarkPoint[]): string {
  return points.map((p) => `[${p.marks}] ${p.text.replace(/\s+/g, ' ').trim()}`).join('; ')
}

export function suggestTitle(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!base) return 'Untitled quiz'
  return base.charAt(0).toUpperCase() + base.slice(1)
}

/** Text normalised for hashing so that line-ending or BOM differences do not create a new version. */
export function normaliseForHash(text: string): string {
  let t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  t = t.replace(/\r\n?/g, '\n')
  return t.replace(/\n+$/, '')
}
