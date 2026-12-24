import { z } from 'zod'
import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import type { McpPermissions } from '../../shared/types'

/**
 * Settings shared by the app and the MCP server process. Both read them from the
 * database, so a change in Tally's settings applies to Claude's next request.
 */
const KEYS: Record<keyof McpPermissions, string> = {
  progress: 'mcp_progress',
  materials: 'mcp_materials',
  createQuiz: 'mcp_create_quiz',
  addMaterial: 'mcp_add_material',
  markAnswers: 'mcp_mark_answers',
  studyHelp: 'mcp_study_help'
}

/**
 * What the app may ask to change, one switch or several. Written with every key of
 * McpPermissions required, so a new permission doesn't compile until it is added here too.
 */
const SWITCHES: Record<keyof McpPermissions, z.ZodBoolean> = {
  progress: z.boolean(),
  materials: z.boolean(),
  createQuiz: z.boolean(),
  addMaterial: z.boolean(),
  markAnswers: z.boolean(),
  studyHelp: z.boolean()
}
export const permissionsSchema = z.object(SWITCHES).partial().strict()

export const DEFAULT_PERMISSIONS: McpPermissions = { progress: true, materials: true, createQuiz: false, addMaterial: false, markAnswers: false, studyHelp: false }

function get(db: DB, key: string): string | undefined {
  return db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string | undefined
}

function set(db: DB, key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function readPermissions(db: DB): McpPermissions {
  const out = { ...DEFAULT_PERMISSIONS }
  for (const k of Object.keys(KEYS) as (keyof McpPermissions)[]) {
    const v = get(db, KEYS[k])
    if (v === '1' || v === '0') out[k] = v === '1'
  }
  return out
}

export function writePermissions(db: DB, p: Partial<McpPermissions>): McpPermissions {
  for (const k of Object.keys(KEYS) as (keyof McpPermissions)[]) {
    if (typeof p[k] === 'boolean') set(db, KEYS[k], p[k] ? '1' : '0')
  }
  return readPermissions(db)
}

/** Recorded by the server each time a Claude app connects, so the app can show it as connected. */
export function recordConnection(db: DB, client: string): void {
  set(db, 'mcp_last_seen', nowIso())
  set(db, 'mcp_last_client', client.slice(0, 80))
}

export function lastConnection(db: DB): { at: string | null; client: string | null } {
  return { at: get(db, 'mcp_last_seen') ?? null, client: get(db, 'mcp_last_client') ?? null }
}

/**
 * Pages the student asked for a quiz on. With "Read study materials" off, Claude may read these
 * and nothing else, for a day: long enough to paste a prompt into Claude Desktop later.
 */
const PAGES_KEY = 'mcp_quiz_pages'
const PAGES_FOR_MS = 24 * 3600_000

interface AllowedPages {
  /** The material's uid: its number can go to another material, or change when a synced copy replaces the data. */
  material: string
  pages: number[]
  at: number
}

function allowedPages(db: DB, now: Date): AllowedPages[] {
  try {
    const v = JSON.parse(get(db, PAGES_KEY) ?? '[]') as AllowedPages[]
    return v.filter((x) => now.getTime() - x.at < PAGES_FOR_MS)
  } catch {
    return []
  }
}

const uidOf = (db: DB, materialId: number): string | undefined =>
  db.prepare('SELECT uid FROM materials WHERE id = ?').pluck().get(materialId) as string | undefined

export function allowPages(db: DB, materialId: number, pages: number[], now: Date = new Date()): void {
  const material = uidOf(db, materialId)
  if (!material) return
  set(db, PAGES_KEY, JSON.stringify([...allowedPages(db, now), { material, pages, at: now.getTime() }].slice(-50)))
}

export function mayReadPages(db: DB, materialId: number, pages: number[], now: Date = new Date()): boolean {
  if (readPermissions(db).materials) return true
  const material = uidOf(db, materialId)
  if (!material) return false
  const ok = new Set(allowedPages(db, now).flatMap((x) => (x.material === material ? x.pages : [])))
  return pages.every((p) => ok.has(p))
}
