// Types shared by the main process, the preload bridge and the renderer.
// Nothing in here may import Node or Electron modules.

import type { CalcModel } from './calc/types'

export type QuestionType = 'single' | 'multi' | 'written' | 'short' | 'match'
/**
 * How a choice or matching question is scored.
 * strict  – all or nothing: full marks only for exactly the right answer.
 * moodle  – partial, Moodle-style: +marks/k for each of the k correct options ticked, −marks/w
 *           for each of the w wrong ones, never below 0. (The CSV calls this "partial".)
 * custom  – the marks in option_marks, summed, between 0 and the question's marks.
 * partial – Tally's original partial marking, kept so earlier attempts score as before:
 *           (right ticks − wrong ticks) ÷ correct options × marks, never below 0.
 */
export type MarkingMode = 'strict' | 'partial' | 'moodle' | 'custom'

/** The word a CSV or quiz settings use for each scoring mode. */
export const SCORING_WORDS: Record<MarkingMode, string> = {
  strict: 'all_or_nothing',
  moodle: 'partial',
  custom: 'custom',
  partial: 'classic_partial'
}

/** Read a scoring word from a CSV: all_or_nothing, partial, custom (and a few spellings of each). */
export function parseScoringWord(word: string): MarkingMode | null {
  const w = word.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (['all_or_nothing', 'allornothing', 'strict', 'aon'].includes(w)) return 'strict'
  if (['partial', 'moodle', 'partial_credit'].includes(w)) return 'moodle'
  if (['custom', 'option_marks'].includes(w)) return 'custom'
  if (['classic_partial', 'classic', 'tally_partial'].includes(w)) return 'partial'
  return null
}

/** Defaults a quiz carries into every attempt; each can still be changed before starting. */
export interface QuizSettings {
  /** Scoring for questions without their own `scoring` column. Null: all or nothing. */
  scoring: MarkingMode | null
  /** Exam time limit in minutes, or null for none. */
  timeLimitMinutes: number | null
  /** Warn when 15 minutes are left in a timed attempt. */
  timeWarning: boolean
  /** False keeps every question's options in CSV order. */
  shuffleOptions: boolean
  /** Warn about unanswered questions before submitting. Null: list them without warning. */
  warnUnanswered: boolean | null
  /** Show whether you are on pace while taking a timed attempt. */
  showPace: boolean
}

export const DEFAULT_QUIZ_SETTINGS: QuizSettings = {
  scoring: null,
  timeLimitMinutes: null,
  timeWarning: true,
  shuffleOptions: true,
  warnUnanswered: null,
  showPace: false
}

/** A module's own defaults: its topics. */
export interface ModuleSettings {
  /** The module's topics, in order; empty to take them from the quizzes. */
  topics: string[]
  /** The exam's local date, YYYY-MM-DD; null or missing when none is set. */
  examDate?: string | null
  /** When the exam date was last set or removed (ISO), so sync keeps the latest change. */
  examSetAt?: string
}

export const DEFAULT_MODULE_SETTINGS: ModuleSettings = { topics: [] }

/** A group of consecutive questions that share a stem (text, an image or a table). */
export interface QuestionGroup {
  key: string
  stem: string | null
  /** 1-based place of this question in its group, and the group's size. */
  index: number
  size: number
}
export type FeedbackMode = 'end' | 'each'
export type ThemePreference = 'system' | 'light' | 'dark'
export type AttemptStatus = 'in_progress' | 'submitted' | 'abandoned'
/** A, B, … Z, then AA, AB, … like spreadsheet columns. There is no fixed number of options. */
export type OptionLabel = string

/** The label of the option at a 0-based index: 0 → A, 25 → Z, 26 → AA. */
export function optionLabel(index: number): OptionLabel {
  let n = Math.floor(index) + 1
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/** The 0-based index of an option label (case-insensitive), or -1 if it is not a label. */
export function labelIndex(label: string): number {
  const s = label.trim().toUpperCase()
  if (!/^[A-Z]+$/.test(s)) return -1
  let n = 0
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Sort comparator for option labels: A < B < … < Z < AA. */
export const compareLabels = (a: string, b: string): number => labelIndex(a) - labelIndex(b)

/** Six hues, ordered so neighbours stay distinct for colour-blind readers. */
export const MODULE_COLOURS = ['cobalt', 'orange', 'teal', 'ochre', 'rose', 'violet'] as const
export type ModuleColour = (typeof MODULE_COLOURS)[number]

// ---------------------------------------------------------------------------
// Boot and data folder

export interface DataSummary {
  modules: number
  quizzes: number
  attempts: number
  lastActivity: string | null
}

export type BootState =
  | { kind: 'setup'; defaultLocation: string }
  | { kind: 'missing'; dataDir: string; reason: string }
  | { kind: 'ready'; dataDir: string; theme: ThemePreference; upgrade: UpgradeNotice | null }

export interface UpgradeNotice {
  fromVersion: string | null
  toVersion: string
  backup: string
}

export interface FolderInspection {
  token: string
  /** Folder the user picked (or the default parent). */
  location: string
  /** The Tally Data folder that would be used. */
  dataDir: string
  status: 'new' | 'existing' | 'invalid' | 'not-writable'
  detail?: string
  summary?: DataSummary
}

// ---------------------------------------------------------------------------
// Modules and quizzes

export interface ModuleInput {
  name: string
  code: string | null
  colour: ModuleColour
  description: string | null
}

export interface ModuleRow {
  id: number
  name: string
  code: string | null
  colour: ModuleColour
  description: string | null
  createdAt: string
  archivedAt: string | null
  quizCount: number
  attemptCount: number
  average: number | null
  latest: number | null
  /** Change in points between the mean of the last three and the three before. */
  trend: number | null
  lastStudied: string | null
  settings: ModuleSettings
}

export interface QuizRow {
  id: number
  moduleId: number
  title: string
  description: string | null
  createdAt: string
  archivedAt: string | null
  versionNo: number
  questionCount: number
  totalMarks: number
  attemptCount: number
  best: number | null
  latest: number | null
  average: number | null
  lastAttempted: string | null
  inProgressAttemptId: number | null
  settings: QuizSettings
}

export interface QuizVersionInfo {
  id: number
  versionNo: number
  sourceFilename: string | null
  questionCount: number
  totalMarks: number
  importedAt: string
  singleCount: number
  multiCount: number
  writtenCount: number
  shortCount: number
  matchCount: number
  /** Questions with a hint. */
  hintCount: number
  topics: string[]
}

export interface QuizDetail {
  quiz: QuizRow
  module: { id: number; name: string; code: string | null; colour: ModuleColour }
  version: QuizVersionInfo
  versions: QuizVersionInfo[]
  best: { percentage: number; attemptNumber: number; submittedAt: string } | null
  last: { percentage: number; attemptNumber: number; submittedAt: string } | null
  attempts: AttemptListRow[]
  timing: QuizTiming
  /** For AI-generated quizzes: what the latest version was made from. */
  generation: GenerationInfo | null
}

export interface QuizTiming {
  /** Each question in the current version, with averages over every official attempt at the same prompt. */
  questions: {
    position: number
    prompt: string
    topic: string | null
    type: QuestionType
    seen: number
    perQuestion: number | null
    accuracy: number | null
  }[]
  topics: { topic: string; perQuestion: number; seconds: number; accuracy: number; answered: number }[]
  attempts: { attemptNumber: number; submittedAt: string; durationSeconds: number; percentage: number; perQuestion: number }[]
}

// ---------------------------------------------------------------------------
// CSV import

export interface CsvIssue {
  /** 1-based row number as a spreadsheet would show it (header is row 1). */
  row: number | null
  column: string | null
  message: string
  fix: string
}

export interface ParsedOption {
  label: OptionLabel
  text: string
  isCorrect: boolean
  /** From the option_marks column: marks gained (or lost, if negative) for ticking this option. */
  marks?: number | null
  /** From option_feedback: shown once the question is answered. */
  feedback?: string | null
  /** Stays in place when options are shuffled (the pin column, or it refers to other letters). */
  pinned?: boolean
}

/** One creditworthy point in a written question's mark scheme. */
export interface MarkPoint {
  text: string
  marks: number
}

export interface ParsedQuestion {
  row: number
  prompt: string
  type: QuestionType
  /** The id column, or one made from the content (keyGenerated) so history follows the question. */
  key?: string
  keyGenerated?: boolean
  /** Where the question comes from (a past paper, a lecture), shown in review. */
  source?: string | null
  /** Mistakes the question is built to catch, as short tags. */
  traps?: string[]
  /** A nudge that doesn't give the answer away. */
  hint?: string | null
  /** Written questions only. */
  modelAnswer?: string | null
  markScheme?: MarkPoint[]
  /** Short-answer questions only: every accepted answer. */
  answers?: string[]
  /** An image shown above the question: a URL, or a path relative to the CSV. */
  image?: string | null
  /** The scoring column: overrides the quiz's scoring mode for this question. */
  scoring?: MarkingMode | null
  /** The group column, and the stem shown above every question in the group. */
  group?: string | null
  groupStem?: string | null
  /** Matching questions: the items, and the label of the option each one matches. */
  items?: string[]
  matches?: OptionLabel[]
  /** Short answers: rules from the answer_rules column, such as "tol=1%" or "base=16". */
  answerRules?: string | null
  marks: number
  explanation: string | null
  topic: string | null
  options: ParsedOption[]
}

/**
 * Images that came with a quiz (from a .zip, or from beside the CSV), by their path relative to
 * the CSV, as data: URLs. Text refers to them by that path.
 */
export type QuizAssets = Record<string, string>

export interface AttemptPace {
  targetSeconds: number
  topics: { topic: string; questions: number; seconds: number; target: number }[]
}

export interface ImportPreview {
  ok: boolean
  errors: CsvIssue[]
  /** Things worth knowing that don't stop the import, such as ids made from the content. */
  warnings: CsvIssue[]
  /** Settings read from a file next to the CSV, and its name. */
  fileSettings: Partial<QuizSettings> | null
  settingsFile: string | null
  filename: string
  sha256: string
  suggestedTitle: string
  questionCount: number
  totalMarks: number
  singleCount: number
  multiCount: number
  writtenCount: number
  shortCount: number
  matchCount: number
  topics: string[]
  sample: ParsedQuestion[]
  /** Images the sample questions refer to. */
  assets: QuizAssets
  /** A quiz in the chosen module already has this exact content. */
  duplicateOf: { quizId: number; title: string; versionNo: number } | null
  /** Every quiz already in the module, so the title can be checked as it is edited. */
  moduleQuizzes: { quizId: number; title: string; versionNo: number }[]
}

/** A quiz file chosen for import: the CSV, its images and any settings file beside it. */
export interface ImportFile {
  filename: string
  text: string
  assets: QuizAssets
  settings?: { name: string; text: string } | null
}

export interface ImportPreviewRequest {
  moduleId: number
  filename: string
  text: string
  assets?: QuizAssets
  settings?: { name: string; text: string } | null
}

export interface ImportRequest {
  moduleId: number
  filename: string
  text: string
  /** Images bundled with the CSV, by path relative to it. */
  assets?: QuizAssets
  title: string
  mode: 'new' | 'version'
  targetQuizId: number | null
  /** Quiz defaults chosen at import (scoring mode, time limit, …). Kept as they were if omitted. */
  settings?: Partial<QuizSettings>
  /** Present when the quiz was generated by AI: what it came from. */
  generation?: GenerationRecord | null
}

/** A quiz from New quiz, saved to Drafts instead of being added. */
export type OwnDraftRequest = Pick<ImportRequest, 'moduleId' | 'text' | 'assets' | 'title' | 'settings' | 'generation'>

export interface GenerationRecord {
  topic: string
  count: number
  difficulty: Difficulty
  format: GenerateFormat
  instructions: string | null
  model: string
  extended: boolean
  materialIds: number[]
  oneOffNames: string[]
}

export interface ImportResult {
  quizId: number
  versionNo: number
  title: string
}

// ---------------------------------------------------------------------------
// Attempts

export interface AttemptSettings {
  shuffleQuestions: boolean
  shuffleOptions: boolean
  feedback: FeedbackMode
  timeLimitMinutes: number | null
  marking: MarkingMode
  /** Warn when 15 minutes are left. */
  timeWarning?: boolean
  /** Practice: no timer, and the answer and explanation straight after each question. */
  practice?: boolean
  /** Mark written answers with the AI when submitted (needs a key). Otherwise you mark them yourself. */
  aiMarking?: boolean
  /** Which questions to include when a quiz mixes formats. */
  questionTypes?: 'all' | 'choice' | 'written'
  /** Warn about unanswered questions before submitting (null: list them, no warning). */
  warnUnanswered?: boolean | null
  /** A generated set: what it was made from. */
  set?: SetInfo
  /** Target seconds per question, from the time limit; null without one. */
  paceSeconds?: number | null
  /** Show the on-pace indicator. */
  showPace?: boolean
  /** Offer hints in this attempt. Missing: off. */
  hints?: boolean
  /** One round of a cram session. */
  cram?: CramInfo
  /** The on-screen calculator offered in this attempt. Missing: none. */
  calculator?: CalcModel
}

/** What ties the rounds of a cram session together; saved in each round's attempt. */
export interface CramInfo {
  /** Random id shared by the session's rounds. */
  id: string
  /** 1-based. */
  round: number
  /** Minutes chosen, or null for no limit. */
  minutes: number | null
  /** When the session started (ISO). */
  startedAt: string
  topics: string[]
}

/** 'review' is the weakest questions first; the name is kept for sets saved by older versions. */
export type SetKind = 'bank' | 'mistakes' | 'review'

export interface SetInfo {
  kind: SetKind
  label: string
  /** The quiz it was drawn from, when only one. */
  quizId: number | null
}

/** Start a generated set from a module's quizzes (or one quiz). */
export interface StartSetRequest {
  moduleId: number
  /** Limit to one quiz (redo its mistakes, review it). */
  quizId: number | null
  kind: SetKind
  count: number
  topics: string[]
  sources: string[]
  traps: string[]
  /** Pick weak topics more often. */
  weightWeak: boolean
  /** Practice (no clock, answers after each question) or exam (the quiz's time limit sets the clock). */
  practice: boolean
  /** Show whether you are on pace while you answer. */
  showPace: boolean
  replaceInProgress: boolean
}

export interface StartAttemptRequest {
  quizId: number
  settings: AttemptSettings
  /** Practice runs restricted to the questions missed in this attempt. */
  practiceFromAttemptId: number | null
  /** Abandon an existing in-progress attempt for this quiz first. */
  replaceInProgress: boolean
}

export interface SessionOption {
  id: number
  label: OptionLabel
  text: string
}

/** Matching questions: an answer per item, as the chosen option's id (null when not chosen). */
export type MatchAnswer = (number | null)[]

export interface SessionQuestion {
  id: number
  displayPosition: number
  prompt: string
  image: string | null
  type: QuestionType
  marks: number
  topic: string | null
  options: SessionOption[]
  selected: number[]
  /** How this question is scored in this attempt. */
  scoring: MarkingMode
  group: QuestionGroup | null
  /** Matching questions: the items to match, and the answer so far. */
  items: string[]
  matchAnswer: MatchAnswer
  flagged: boolean
  /** "I don't know" was pressed. */
  unsure: boolean
  /** The question has a hint and this attempt offers hints. The text is only sent when asked for. */
  hasHint: boolean
  /** The hint, once used. */
  hint: string | null
  timeSpent: number
  /** Written and short-answer questions: the answer typed so far. */
  writtenAnswer: string
  /** Short answers with a mark scheme take working, which earns method marks if the final answer is wrong. */
  takesWorking: boolean
  working: string
  /** Present once feedback has been revealed for this question. */
  feedback: QuestionFeedback | null
}

export interface QuestionFeedback {
  correctOptionIds: number[]
  marksAwarded: number
  isCorrect: boolean
  explanation: string | null
  written?: WrittenReview
  /** Short-answer questions: every accepted answer. */
  acceptedAnswers?: string[]
  /** Questions with per-option marks: what ticking each option is worth, by option id. */
  optionMarks?: Record<number, number> | null
  /** Feedback for each option that has some, by option id. */
  optionFeedback?: Record<number, string> | null
  /** Matching questions: the right option id for each item. */
  correctMatch?: number[]
}

export interface WrittenReview {
  modelAnswer: string
  markScheme: MarkPoint[]
  /** Null until the answer has been marked. */
  marking: WrittenMarking | null
}

export interface AttemptSession {
  id: number
  quizId: number
  quizTitle: string
  moduleId: number
  moduleName: string
  moduleColour: ModuleColour
  versionNo: number
  isPractice: boolean
  projectedAttemptNumber: number | null
  settings: AttemptSettings
  startedAt: string
  durationSeconds: number
  currentPosition: number
  marksAvailable: number
  questions: SessionQuestion[]
  /** Images the questions refer to by relative path. */
  assets: QuizAssets
}

export interface AnswerRequest {
  attemptId: number
  questionId: number
  selected: number[]
}

export interface MatchAnswerRequest {
  attemptId: number
  questionId: number
  answer: MatchAnswer
}

export interface TickRequest {
  attemptId: number
  questionId: number | null
  seconds: number
  position: number
  /** True when the question has just been shown, to count visits. */
  visit?: boolean
}

export interface AttemptListRow {
  id: number
  quizId: number
  quizTitle: string
  moduleId: number
  moduleName: string
  moduleColour: ModuleColour
  versionNo: number
  attemptNumber: number | null
  isPractice: boolean
  status: AttemptStatus
  markingMode: MarkingMode
  startedAt: string
  submittedAt: string | null
  durationSeconds: number
  marksAwarded: number | null
  marksAvailable: number
  percentage: number | null
  questionCount: number
  /** 'bank': a generated set (a module bank, your mistakes or weakest first), with a label saying which. */
  quizKind: 'quiz' | 'bank'
  setLabel: string | null
}

export interface ReviewQuestion {
  id: number
  displayPosition: number
  prompt: string
  image: string | null
  type: QuestionType
  marks: number
  topic: string | null
  explanation: string | null
  /** The question's id across imports, where it comes from and the traps it sets. */
  key: string
  source: string | null
  /** The hint if it was used here; one that wasn't is never sent. */
  hint: string | null
  hintUsed: boolean
  /** Answered "I don't know". */
  unsure: boolean
  /** Claude's explanation of this mistake, when there is one. */
  mistake: MistakeExplanation | null
  traps: string[]
  /** Every finished answer to this question (by id), oldest first, this attempt included. */
  history: QuestionHistoryEntry[]
  /** How well it is known, from that history; null when it has none. */
  strength: QuestionStrength | null
  /** `marks` is the option's per-option mark, when the question has them. */
  options: (SessionOption & { isCorrect: boolean; marks: number | null; feedback: string | null })[]
  selected: number[]
  scoring: MarkingMode
  group: QuestionGroup | null
  /** Matching questions: the items, the answer given and the right option id for each. */
  items: string[]
  matchAnswer: MatchAnswer
  correctMatch: number[]
  marksAwarded: number
  isCorrect: boolean
  answered: boolean
  timeSpent: number
  flagged: boolean
  visits: number
  answerChanges: number
  writtenAnswer: string | null
  written: WrittenReview | null
  /** Short answers with a mark scheme: the working shown. */
  working: string | null
  /** Short-answer questions: every accepted answer. */
  acceptedAnswers: string[] | null
  /** Active seconds on the question before the first option was chosen. */
  firstAnswerSeconds: number | null
}

export interface TopicTiming {
  topic: string
  seconds: number
  share: number
  questions: number
  perQuestion: number
  percentage: number
}

export interface AttemptTiming {
  questionSeconds: number
  perQuestion: number
  median: number
  rightPerQuestion: number | null
  wrongPerQuestion: number | null
  answerChanges: number
  topics: TopicTiming[]
}

export interface QuestionHistoryEntry {
  attemptId: number
  at: string
  awarded: number
  marks: number
  isCorrect: boolean
  /** A hint was used: a right answer then doesn't move the question up. */
  hinted?: boolean
  /** Answered "I don't know". */
  unsure?: boolean
}

/** How well a question is known. Worked out from the saved answers, never stored. */
export interface QuestionStrength {
  /** 0: weak (the latest answers were wrong). 1 and 2: learning. 3: secure. */
  level: 0 | 1 | 2 | 3
  lastAt: string
  /** The latest answer that was wrong or only partly right. */
  lastFailedAt: string | null
}

/** A module's study state: how well its questions are known, mistakes, topics, sources and traps. */
export interface StudyOverview {
  /** Questions across the module's quizzes (each once, by id), and how many you have answered. */
  questions: number
  seen: number
  /** Every question, by how well it is known: the four add up to `questions`. */
  strength: { weak: number; learning: number; secure: number; unseen: number }
  mistakes: number
  /** The module's topic list, then any other topics its quizzes use, with your score in each. */
  topics: { topic: string; questions: number; percentage: number | null }[]
  sources: string[]
  /** Traps that have caught you, most first; and every trap tag the quizzes use. */
  traps: { trap: string; total: number }[]
  trapTags: string[]
}

export interface TrapCount {
  trap: string
  /** Wrong answers to questions with this trap, in this attempt and in every finished attempt. */
  here: number
  total: number
}

export interface AttemptResult {
  attempt: AttemptListRow
  settings: AttemptSettings
  previous: { attemptNumber: number; percentage: number } | null
  best: { attemptNumber: number; percentage: number } | null
  topics: { topic: string; awarded: number; available: number; percentage: number; questions: number }[]
  /** Traps fallen for: wrong or partly wrong questions carrying each trap. */
  traps: TrapCount[]
  /** Pace: the target per question from the time limit, and each topic against it. */
  pace: AttemptPace | null
  /** Each topic in this attempt, across every finished official attempt at this quiz, oldest first. */
  topicHistory: { topic: string; attempts: { attemptNumber: number; percentage: number }[]; overall: number }[]
  questions: ReviewQuestion[]
  wrongCount: number
  timing: AttemptTiming
  /** Written answers still waiting to be marked. */
  needsMarking: number
  /** Images the questions refer to by relative path. */
  assets: QuizAssets
}

// ---------------------------------------------------------------------------
// Analytics

export type DateRange = '30d' | '90d' | '1y' | 'all'

export interface ScorePoint {
  attemptId: number
  submittedAt: string
  percentage: number
  quizTitle: string
  moduleId: number
  moduleName: string
  moduleColour: ModuleColour
  attemptNumber: number
}

export interface MissedQuestion {
  quizId: number
  quizTitle: string
  moduleName: string
  prompt: string
  topic: string | null
  seen: number
  missed: number
}

export interface TopicStat {
  topic: string
  moduleId: number
  moduleName: string
  awarded: number
  available: number
  percentage: number
  answered: number
}

export interface Dashboard {
  headline: {
    kind: 'empty' | 'recent' | 'recent-with-change' | 'stale'
    average: number | null
    change: number | null
    attemptsInWindow: number
    daysSinceLast: number | null
  }
  series: ScorePoint[]
  inProgress: AttemptListRow[]
  modules: ModuleRow[]
  missed: MissedQuestion[]
  topics: TopicStat[]
  recent: AttemptListRow[]
  totals: { attempts: number; questionsAnswered: number; secondsStudied: number }
  hasAnyQuiz: boolean
  hasAnyModule: boolean
  patterns: DashboardPatterns
}

export interface DashboardPatterns {
  /** One entry per local day for the last 12 weeks, oldest first. */
  activity: { date: string; seconds: number; attempts: number }[]
  timeByModule: { moduleId: number; name: string; colour: ModuleColour; seconds: number; attempts: number }[]
  /** Counts of official scores in ten-point bands: 0–9, 10–19, … 90–100. */
  distribution: number[]
  topicTime: { topic: string; moduleName: string; perQuestion: number; accuracy: number; answered: number }[]
  types: { type: QuestionType; answered: number; accuracy: number; perQuestion: number }[]
  weekly: { weekStart: string; attempts: number; seconds: number; average: number | null }[]
}

export interface ModuleDetail {
  module: ModuleRow
  quizzes: QuizRow[]
  series: ScorePoint[]
  attempts: AttemptListRow[]
  weakestQuizzes: QuizRow[]
  topics: TopicStat[]
  missed: MissedQuestion[]
  topicTime: DashboardPatterns['topicTime']
  /** Score per topic over time, or null with under two periods of answers. */
  topicProgress: { by: 'day' | 'week'; periods: string[]; topics: { topic: string; scores: (number | null)[] }[] } | null
}

/** Answers exported as a spreadsheet (CSV) or for scripts (JSON). */
export type ExportFormat = 'csv' | 'json'

export interface HistoryFilter {
  moduleId: number | null
  quizId: number | null
  from: string | null
  to: string | null
  minScore: number | null
  maxScore: number | null
  includePractice: boolean
}

// ---------------------------------------------------------------------------
// Data management

export interface BackupInfo {
  filename: string
  createdAt: string
  bytes: number
  reason: string
}

export interface DataInfo {
  dataDir: string
  dbPath: string
  dbBytes: number
  backups: BackupInfo[]
  summary: DataSummary
}

export interface UpdateInfo {
  current: string
  latest: string | null
  newer: boolean
  notes: string | null
  publishedAt: string | null
  pageUrl: string | null
  download: { name: string; url: string; bytes: number } | null
  /** True when this computer can download and install the release from inside Tally. */
  inApp: boolean
}

export interface UpdateProgress {
  state: 'idle' | 'downloading' | 'ready' | 'error'
  /** 0 to 100 while downloading. */
  percent: number
  version: string | null
  /** Why the last attempt stopped, or a note such as "already the latest". */
  error: string | null
}

export interface RestoreCheck {
  token: string
  filename: string
  summary: DataSummary
  schemaVersion: number
}

// ---------------------------------------------------------------------------
// AI quiz generation and written-answer marking

export type GenerateFormat = 'choice' | 'mixed' | 'written'
export type Difficulty = 'easy' | 'medium' | 'hard' | 'mixed'

export interface AiStatus {
  configured: boolean
  keyHint: string | null
  model: string | null
  aiMarking: boolean
  /** Linux only: which secret store protects the key ("basic_text" means weak protection). */
  backend: string
}

export interface AiModel {
  id: string
  name: string
  free: boolean
  contextLength: number
}

export interface SourceFile {
  token: string
  name: string
  kind: string
  chars: number
}

export interface GenerateRequest {
  moduleId: number
  topic: string
  count: number
  difficulty: Difficulty
  format: GenerateFormat
  instructions: string | null
  /** One-off files that are not saved to the module. */
  sourceTokens: string[]
  /** Saved module materials to base the quiz on. */
  materialIds: number[]
  /** Add new questions to this quiz's latest version instead of writing a fresh set. */
  extendQuizId: number | null
}

/** How a quiz version was generated, so it can be regenerated or extended later. */
export interface GenerationInfo {
  topic: string
  count: number
  difficulty: Difficulty
  format: GenerateFormat
  instructions: string | null
  model: string
  extended: boolean
  materials: { materialId: number | null; label: string; filename: string; available: boolean }[]
}

export interface MaterialRow {
  id: number
  moduleId: number
  label: string
  filename: string
  kind: string
  bytes: number
  chars: number
  addedAt: string
  /** Quiz versions generated from this material. */
  usedBy: number
  lastUsed: string | null
  hasCopy: boolean
}

export interface GenerateResult {
  preview: ImportPreview
  csv: string
  filename: string
  model: string
  /** Questions removed because they still broke the rules after a repair attempt. */
  dropped: number
  /** The material was longer than the limit and was shortened. */
  truncated: boolean
  /** Pass back to import:commit so the quiz remembers its sources. */
  generation: GenerationRecord
  /** When extending: how many questions were added to the existing ones. */
  added: number | null
}

export interface PointMark {
  awarded: number
  evidence: string
  reason: string
}

export interface WrittenMarking {
  points: PointMark[]
  feedback: string
  /** ai: Tally's own AI marking (OpenRouter). claude: Claude, through Connect to Claude. */
  markedBy: 'ai' | 'self' | 'auto' | 'claude'
  model: string | null
  markedAt: string
  /** The student changed a mark after it was given. */
  edited: boolean
}

// ---------------------------------------------------------------------------
// Connect to Claude (the MCP server)

export interface QuizDraftRow {
  id: number
  moduleId: number
  title: string
  questionCount: number
  singleCount: number
  multiCount: number
  writtenCount: number
  shortCount: number
  matchCount: number
  /** Questions' pictures that came with the draft. */
  imageCount: number
  topics: string[]
  /** Who wrote it, e.g. "Claude". */
  source: string
  /** Saved from New quiz by the student, rather than sent by Claude. */
  mine: boolean
  note: string | null
  /** Labels of the module materials it was written from. */
  materials: string[]
  createdAt: string
  valid: boolean
}

/** What Claude may do through the connection. Reading modules and quizzes is always allowed. */
export interface McpPermissions {
  progress: boolean
  materials: boolean
  createQuiz: boolean
  addMaterial: boolean
  markAnswers: boolean
  /** Make study packs, explain mistakes, answer questions about materials and quiz you on them. */
  studyHelp: boolean
}

/** What Tally has Claude do. Each kind can have its own model and instructions. */
export type ClaudeTaskKind = 'explain' | 'pack' | 'topic' | 'quiz' | 'mark' | 'ask'

export interface ClaudeTaskSettings {
  /** A model's name, or '' for the one Claude Code normally uses. */
  model: string
  /** Added to Claude's system prompt for this task. */
  instructions: string
}

export type ClaudeClient = 'desktop' | 'code'

export interface ClaudeStatus {
  permissions: McpPermissions
  /** Claude Desktop's config folder exists on this computer. */
  desktopFound: boolean
  /** Tally is listed in Claude Desktop's config. */
  desktopInstalled: boolean
  /** Where Claude Desktop's config lives, for the help text. */
  desktopConfigPath: string | null
  /** The command to add Tally to Claude Code. */
  codeCommand: string
  /** The last time a Claude app connected, and which one. */
  lastSeen: string | null
  lastClient: string | null
  /** False on platforms or builds where the server can't run (e.g. unpackaged without a build). */
  available: boolean
  /** Claude Code is installed, so Tally can ask it to mark answers in the background. */
  codeInstalled: boolean
}

export interface ClaudeMarkResult {
  /** Written answers Claude marked in this run. */
  marked: number
  /** Written answers still waiting for marks. */
  remaining: number
  /** Claude's short summary for the student. */
  summary: string
  result: AttemptResult
}

// ---------------------------------------------------------------------------
// Sync between computers

export type SyncMode = 'off' | 'drive' | 'folder'

/**
 *  idle      set up, nothing checked yet
 *  syncing   working (see `activity`)
 *  synced    this computer matches the shared copy
 *  behind    another computer saved newer progress; take it with "Get it now"
 *  conflict  both computers changed; the person chooses
 *  join      first connection to a folder that already has progress; the person chooses
 *  offline   the folder or Google could not be reached; retried automatically
 *  signin    Google needs signing in again
 *  error     something needs attention (see `error`)
 */
export type SyncState = 'idle' | 'syncing' | 'synced' | 'behind' | 'conflict' | 'join' | 'offline' | 'signin' | 'error'

export interface SyncDevice {
  name: string
  lastSyncAt: string
  isThis: boolean
}

export interface SyncSide {
  device: string
  quizzes: { title: string; at: string }[]
  savedAt: string | null
  counts: DataSummary | null
}

export interface SyncCopy {
  rev: string
  savedAt: string
  device: string
  note: string | null
  counts: DataSummary
  current: boolean
}

export interface SyncStatus {
  mode: SyncMode
  state: SyncState
  activity: 'checking' | 'saving' | 'getting' | 'combining' | 'signing-in' | null
  /** Bumps whenever this computer's data is replaced or combined, so screens reload. */
  generation: number
  googleAvailable: boolean
  email: string | null
  folder: string | null
  folderApp: string | null
  driveUrl: string | null
  lastSyncAt: string | null
  lastNote: string | null
  auto: boolean
  includeMaterials: boolean
  keepCopies: boolean
  materialBytes: number
  devices: SyncDevice[]
  /** The other computer with the newest progress, for "Newer progress" and folder warnings. */
  newestOther: { name: string; at: string } | null
  here: SyncSide | null
  there: SyncSide | null
  error: string | null
  /** What the last combine added, shown once. */
  combined: { attempts: number; quizzes: number; modules: number } | null
}

// ---------------------------------------------------------------------------
// The in-app viewer: course materials and study packs

export type ViewerTarget =
  | { kind: 'material'; id: number }
  | { kind: 'pack'; id: number; part: PackPart }
  | { kind: 'topic'; id: number }

export interface ViewerDocument {
  title: string
  /** The module it belongs to, for the way back. */
  moduleId: number
  moduleName: string
  filename: string
  /** The PDF's bytes, or null when there is no PDF to show (Word, slides, text, or a missing copy). */
  pdf: Uint8Array | null
  /** The text, split at its page or slide markers; what is shown when `pdf` is null. */
  pages: { label: string; text: string }[]
  /** Why the PDF can't be shown, in words for the student; null when it can or there never was one. */
  note: string | null
}

/** Where a question comes from in the module's materials. */
export interface SourceLocation {
  materialId: number
  label: string
  /** 1-based page or slide, or null when only the material is known. */
  page: number | null
  /** What the material calls its pages: 'slide' for PowerPoint. */
  unit?: 'page' | 'slide'
  /** 'cited': the question names it. 'matched': Tally found the closest page by its words. */
  how: 'cited' | 'matched'
  /** A short phrase from that page, to highlight. */
  quote: string | null
}

// ---------------------------------------------------------------------------
// Study packs

export type PackPart = 'report' | 'slides'

export interface PackScope {
  moduleId: number
  /** The quizzes to cover (every finished attempt of each is eligible). Ignored when attemptId is set. */
  quizIds: number[]
  /** One attempt only: the button on the results page. */
  attemptId: number | null
  /** 'latest': each question's latest answer. 'all': every answer. */
  answers: 'latest' | 'all'
  /** Only these topics; empty for all. */
  topics: string[]
  /** Most concept slides to make. */
  maxSlides: number
  /** Also write new practice questions, saved as a draft quiz. */
  practice: boolean
}

/** Numbers Tally works out itself, saved with the pack. */
export interface PackStats {
  quizzes: { quizId: number; title: string; attempts: number; percentage: number }[]
  questions: number
  wrong: number
  awarded: number
  available: number
  seconds: number
  topics: { topic: string; awarded: number; available: number; percentage: number; questions: number; wrong: number }[]
  traps: { trap: string; count: number }[]
}

/** What Claude writes. Every string may use Tally's Markdown, LaTeX, graph and chart blocks. */
export interface PackContent {
  /** Two to four sentences on how it went and what to do first. */
  summary: string
  /** Patterns across the mistakes, costliest first. */
  patterns: { title: string; detail: string }[]
  /** What to do next, in order. */
  plan: string[]
  concepts: PackConcept[]
}

export interface PackConcept {
  title: string
  topic: string | null
  /** Key terms and what they mean. */
  definitions: { term: string; meaning: string }[]
  /** Why the student's answers were wrong. */
  misunderstanding: string
  /** The right idea. */
  idea: string
  example: string | null
  /** A one-line thing to remember. */
  remember: string | null
  /** e.g. "Lecture 3, page 12". */
  source: string | null
}

export interface StudyPackRow {
  id: number
  moduleId: number
  title: string
  source: string
  createdAt: string
  concepts: number
  scope: PackScope
}

export interface StudyPack extends StudyPackRow {
  moduleName: string
  stats: PackStats
  content: PackContent
}

// ---------------------------------------------------------------------------
// Topic packs: a slideshow Claude writes to teach a topic

export type TopicPackLength = 'short' | 'standard' | 'detailed'

export interface TopicPackRequest {
  moduleId: number
  topic: string
  /** Study materials to base it on; empty to write from the topic alone. */
  materialIds: number[]
  length: TopicPackLength
  /** Anything else the student asked for. */
  instructions: string
  /** The question it was asked for from, when going over a finished quiz. */
  question: { attemptId: number; questionId: number } | null
}

/** A drawing Claude made, as checked SVG. */
export interface TopicDiagram {
  svg: string
  alt: string
}

/** What Claude writes. Every string may use Tally's Markdown, LaTeX, graph and chart blocks. */
export interface TopicContent {
  /** One to three sentences: what the topic is and why it matters. */
  overview: string
  /** What the student will be able to do. */
  outcomes: string[]
  explain: TopicSlide[]
  examples: TopicExample[]
  questions: TopicQuestion[]
  /** The points to remember, for the last slide. */
  recap: string[]
}

export interface TopicSlide {
  title: string
  body: string
  terms: { term: string; meaning: string }[]
  diagram: TopicDiagram | null
  remember: string | null
  /** e.g. "Lecture 3, page 12". */
  source: string | null
}

export interface TopicExample {
  title: string
  question: string
  /** The working, one step at a time. */
  steps: string[]
  answer: string
  diagram: TopicDiagram | null
}

export interface TopicQuestion {
  question: string
  marks: number | null
  diagram: TopicDiagram | null
  /** The full working, shown on the slide after the question. */
  solution: string
  answer: string
}

export interface TopicPackRow {
  id: number
  moduleId: number
  title: string
  /** What was asked for. */
  topic: string
  source: string
  createdAt: string
  slides: number
  examples: number
  questions: number
}

export interface TopicPack extends TopicPackRow {
  moduleName: string
  /** Labels of the materials it was based on. */
  materials: string[]
  content: TopicContent
}

/** A quiz in the study pack picker. */
export interface PackQuizChoice {
  quizId: number
  title: string
  /** Finished attempts, official and practice. 0: can't be chosen yet. */
  attempts: number
  /** Latest official score, or null. */
  latest: number | null
  /** Questions whose latest answer was wrong or partly wrong. */
  mistakes: number
  /** The topics answered; '' for questions with no topic. */
  topics: string[]
}

/** What a choice of quizzes covers, for the count shown while choosing. */
export interface PackPreview {
  /** Questions answered wrong or partly wrong. */
  mistakes: number
  /** Questions answered and marked. */
  questions: number
  /** Questions with a written answer still waiting for marks, which are left out. */
  unmarked: number
}

// ---------------------------------------------------------------------------
// Explain this mistake

export interface MistakeExplanation {
  /** Why the answer given was wrong. */
  why: string
  /** The right idea, step by step. */
  correct: string
  /** How to spot it next time; may be empty. */
  tip: string
  at: string
  /** Title of the draft quiz of similar questions made with it, or null. */
  similarDraft: string | null
  /** Follow-up questions about it, oldest first. */
  chat: FollowUp[]
}

export interface FollowUp {
  question: string
  answer: string
  at: string
}

// ---------------------------------------------------------------------------
// Cram mode

export interface CramRequest {
  moduleId: number
  minutes: number | null
  topics: string[]
  replaceInProgress: boolean
}

/** Where a cram session stands after a round. */
export interface CramStatus {
  moduleId: number
  moduleName: string
  cram: CramInfo
  /** Seconds left, or null for no limit. 0: time is up. */
  secondsLeft: number | null
  /** Questions asked so far, and how the session changed them. */
  asked: number
  /** Missed at some point in the session and right since. */
  fixed: { key: string; prompt: string; topic: string | null }[]
  /** Still not right at the latest try. */
  stillWeak: { key: string; prompt: string; topic: string | null }[]
  /** Finished rounds, oldest first. */
  rounds: { attemptId: number; right: number; questions: number }[]
  /** Whether another round would have questions to ask. */
  more: boolean
  /** An unfinished round to go back to. */
  inProgressAttemptId: number | null
}

// ---------------------------------------------------------------------------
// Quick search

export type SearchKind = 'page' | 'module' | 'quiz' | 'question' | 'material' | 'pack' | 'note'

export interface SearchHit {
  kind: SearchKind
  title: string
  /** Where it is: the module, the quiz, the page of a material. */
  detail: string
  /** The app route, as a hash (#/quiz/3). */
  href: string
  /** The words found, in one line, when the title doesn't show them. */
  snippet?: string
}

// ---------------------------------------------------------------------------
// Topic map and exam countdown

export interface TopicTile {
  topic: string
  questions: number
  weak: number
  learning: number
  secure: number
  unseen: number
  /** Marks won in it so far, or null when never answered. */
  percentage: number | null
}

export interface ExamCountdown {
  moduleId: number
  moduleName: string
  moduleColour: ModuleColour
  /** Local date, YYYY-MM-DD. */
  date: string
  /** Whole local days left: 0 is today, negative has passed. */
  daysLeft: number
  questions: number
  /** Not secure yet, unseen ones included. */
  toGo: number
  /** Seconds to get through them at the student's own pace, or null without enough answers to tell. */
  seconds: number | null
}

// ---------------------------------------------------------------------------
// Highlights, notes and questions on materials

export const MARK_COLOURS = ['yellow', 'green', 'blue', 'pink'] as const
export type MarkColour = (typeof MARK_COLOURS)[number]

/** A rectangle as fractions (0 to 1) of the unrotated page. */
export interface MarkRect {
  x: number
  y: number
  w: number
  h: number
}

/** Text selected in a material. */
export interface DocSelection {
  materialId: number
  page: number
  text: string
  /** Empty for text pages. */
  rects: MarkRect[]
}

export interface DocMark extends DocSelection {
  id: number
  colour: MarkColour
  note: string
  /** Asked Claude about it: the question, and the answer once it has come. */
  question: string | null
  answer: string | null
  createdAt: string
  updatedAt: string
}

/** A quiz for Claude to write, as chosen in the Make with Claude form. */
export interface MakeQuizRequest {
  moduleId: number
  count: number
  format: GenerateFormat
  difficulty: Difficulty
  /** What it should cover. May be empty when there are materials. */
  topic: string
  /** Anything else the student asked for. */
  instructions: string
  materialIds: number[]
  /** Multiple choice as "select all that apply", where wrong ticks lose marks. */
  negativeMarking: boolean
  /** Out of 100: how many of the questions to take from the module's own quizzes. */
  reusePercent: number
}

/** Passages to write questions from. */
export interface PassageQuizRequest {
  materialId: number
  from: 'selection' | 'page' | 'highlights'
  /** For 'page' the text may be empty: Tally uses the page's own text. */
  passages: { page: number; text: string }[]
  count: number
}
