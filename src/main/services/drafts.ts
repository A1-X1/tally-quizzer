import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { validateQuizCsv } from '../csv/validate'
import type { GenerateFormat, ImportResult, QuizAssets, QuizDraftRow } from '../../shared/types'
import { PRESETS, type PresetId } from '../../shared/presets'
import { getModule } from './modules'
import { commitImport } from './quizzes'
import { readModuleSettings } from './quizSettings'
import { UserError } from './rows'

/**
 * Quizzes written outside the app (by Claude, through the MCP server) are kept as drafts.
 * A draft is stored as Tally CSV, already validated, and becomes a real quiz only when the
 * student adds it, which goes through the normal import path.
 */

interface RawDraft {
  id: number
  module_id: number
  title: string
  csv_text: string
  question_count: number
  source: string
  material_ids_json: string
  note: string | null
  created_at: string
  /** Images by path, as data: URLs. */
  assets_json: string
  /** An exam preset Claude chose; null uses the module's. */
  preset: string | null
}

const MAX_DRAFTS_PER_MODULE = 20

function materialIds(json: string): number[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []
  } catch {
    return []
  }
}

function assetsOf(json: string): QuizAssets {
  try {
    const v = JSON.parse(json) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

const presetOf = (p: string | null): PresetId | null => (p && p in PRESETS ? (p as PresetId) : null)

/** Check a draft as it will be added: with its images and the preset that applies. */
export function validateDraft(db: DB, moduleId: number, csv: string, assets: QuizAssets, preset: PresetId | null) {
  const settings = readModuleSettings(db, moduleId)
  return validateQuizCsv(csv, { images: new Set(Object.keys(assets)), preset: preset ?? settings.preset, topics: settings.topics })
}

function mapDraft(db: DB, r: RawDraft): QuizDraftRow {
  const assets = assetsOf(r.assets_json)
  const v = validateDraft(db, r.module_id, r.csv_text, assets, presetOf(r.preset))
  const ids = materialIds(r.material_ids_json)
  const labels = ids.length
    ? (db
        .prepare(`SELECT label FROM materials WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
        .pluck()
        .all(...ids) as string[])
    : []
  return {
    id: r.id,
    moduleId: r.module_id,
    title: r.title,
    questionCount: r.question_count,
    singleCount: v.questions.filter((q) => q.type === 'single').length,
    multiCount: v.questions.filter((q) => q.type === 'multi').length,
    writtenCount: v.questions.filter((q) => q.type === 'written').length,
    shortCount: v.questions.filter((q) => q.type === 'short').length,
    matchCount: v.questions.filter((q) => q.type === 'match').length,
    imageCount: v.imagePaths.filter((p) => p in assets).length,
    preset: presetOf(r.preset),
    topics: [...new Set(v.questions.map((q) => q.topic).filter((t): t is string => !!t))],
    source: r.source,
    note: r.note,
    materials: labels,
    createdAt: r.created_at,
    valid: v.ok
  }
}

export function createDraft(
  db: DB,
  input: {
    moduleId: number
    title: string
    csv: string
    source: string
    materialIds: number[]
    note: string | null
    /** Images the questions refer to, by path. */
    assets?: QuizAssets
    preset?: PresetId | null
  }
): QuizDraftRow {
  getModule(db, input.moduleId)
  const assets = input.assets ?? {}
  const v = validateDraft(db, input.moduleId, input.csv, assets, input.preset ?? null)
  if (!v.ok) throw new UserError('The quiz has errors.', 'INVALID_CSV')
  // Keep only the images the questions use.
  const used = Object.fromEntries(v.imagePaths.filter((p) => p in assets).map((p) => [p, assets[p]]))
  const count = db.prepare('SELECT COUNT(*) FROM quiz_drafts WHERE module_id = ?').pluck().get(input.moduleId) as number
  if (count >= MAX_DRAFTS_PER_MODULE) {
    throw new UserError(`This module already has ${MAX_DRAFTS_PER_MODULE} drafts waiting. Review or discard some in Tally first.`)
  }
  const ids = [...new Set(input.materialIds)]
  if (ids.length) {
    const found = db
      .prepare(`SELECT id FROM materials WHERE module_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
      .pluck()
      .all(input.moduleId, ...ids) as number[]
    if (found.length !== ids.length) throw new UserError('Some of the source materials are not in this module.')
  }
  const title = input.title.trim().replace(/\s+/g, ' ').slice(0, 200) || 'Untitled quiz'
  const info = db
    .prepare(
      `INSERT INTO quiz_drafts (module_id, title, csv_text, question_count, source, material_ids_json, note, created_at, assets_json, preset)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.moduleId,
      title,
      input.csv,
      v.questions.length,
      input.source.slice(0, 60),
      JSON.stringify(ids),
      input.note?.slice(0, 500) ?? null,
      nowIso(),
      JSON.stringify(used),
      input.preset ?? null
    )
  return getDraft(db, Number(info.lastInsertRowid))
}

function rawDraft(db: DB, id: number): RawDraft {
  const r = db.prepare('SELECT * FROM quiz_drafts WHERE id = ?').get(id) as RawDraft | undefined
  if (!r) throw new UserError('That draft no longer exists.', 'NOT_FOUND')
  return r
}

export function getDraft(db: DB, id: number): QuizDraftRow {
  return mapDraft(db, rawDraft(db, id))
}

export function draftCsv(db: DB, id: number): { title: string; moduleId: number; csv: string; assets: QuizAssets; preset: PresetId | null } {
  const r = rawDraft(db, id)
  return { title: r.title, moduleId: r.module_id, csv: r.csv_text, assets: assetsOf(r.assets_json), preset: presetOf(r.preset) }
}

/** Drafts in one module, or in every module when moduleId is null. Newest first. */
export function listDrafts(db: DB, moduleId: number | null): QuizDraftRow[] {
  return (
    db
      .prepare('SELECT * FROM quiz_drafts WHERE (@m IS NULL OR module_id = @m) ORDER BY created_at DESC, id DESC')
      .all({ m: moduleId }) as RawDraft[]
  ).map((r) => mapDraft(db, r))
}

export function discardDraft(db: DB, id: number): void {
  rawDraft(db, id)
  db.prepare('DELETE FROM quiz_drafts WHERE id = ?').run(id)
}

function formatOf(d: QuizDraftRow): GenerateFormat {
  if (d.writtenCount === 0) return 'choice'
  if (d.writtenCount === d.questionCount) return 'written'
  return 'mixed'
}

/** Add a draft to its module as a new quiz, then remove the draft. */
export function approveDraft(db: DB, id: number, title: string): ImportResult {
  const r = rawDraft(db, id)
  const d = mapDraft(db, r)
  const tx = db.transaction((): ImportResult => {
    const res = commitImport(db, {
      moduleId: r.module_id,
      filename: `${r.title}.csv`,
      text: r.csv_text,
      assets: assetsOf(r.assets_json),
      ...(presetOf(r.preset) ? { settings: { preset: presetOf(r.preset) } } : {}),
      title: title.trim() || r.title,
      mode: 'new',
      targetQuizId: null,
      generation: {
        topic: r.title,
        count: r.question_count,
        difficulty: 'mixed',
        format: formatOf(d),
        instructions: r.note,
        model: r.source,
        extended: false,
        materialIds: materialIds(r.material_ids_json),
        oneOffNames: []
      }
    })
    db.prepare('DELETE FROM quiz_drafts WHERE id = ?').run(id)
    return res
  })
  return tx()
}
