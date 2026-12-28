import { mayHavePicture } from '../../shared/assets'
import type { DB } from '../db/connection'
import { nowIso } from '../db/connection'
import { MAX_TOPIC_INSTRUCTIONS, MAX_TOPIC_MATERIALS, tidyTopic, topicPrompt, topicSlideCount } from '../../shared/topicPrompt'
import type { TopicContent, TopicPack, TopicPackRequest, TopicPackRow } from '../../shared/types'
import { readPermissions } from '../mcp/permissions'
import { getModule } from './modules'
import { describeAnswered } from './packs'
import { UserError } from './rows'
import { readContent } from './topicContent'

// Topic packs: a slideshow Claude writes to teach a topic, saved and laid out as a PDF.

interface Material {
  id: number
  label: string
}

/** Check a request and tidy it. Everything in it must belong to its module. */
export function checkRequest(db: DB, asked: TopicPackRequest): { request: TopicPackRequest; materials: Material[] } {
  const mod = getModule(db, asked.moduleId)
  const topic = tidyTopic(asked.topic)
  const ids = [...new Set(asked.materialIds)].slice(0, MAX_TOPIC_MATERIALS)
  if (!topic && !ids.length) throw new UserError('Write a topic or tick a study material first, so Claude knows what to explain.')
  const find = db.prepare('SELECT id, label FROM materials WHERE id = ? AND module_id = ?')
  const materials = ids.map((id) => {
    const m = find.get(id, mod.id) as Material | undefined
    if (!m) throw new UserError('One of those study materials is not in this module any more. Close this and open it again.', 'NOT_FOUND')
    return m
  })
  if (asked.question) {
    const { attemptId, questionId } = asked.question
    const a = db
      .prepare('SELECT a.status, q.module_id AS moduleId FROM attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE a.id = ?')
      .get(attemptId) as { status: string; moduleId: number } | undefined
    if (!a || a.moduleId !== mod.id) throw new UserError('That attempt is not in this module.', 'NOT_FOUND')
    if (a.status !== 'submitted') throw new UserError('That attempt is not finished yet. Submit it first.')
    if (!db.prepare('SELECT 1 FROM responses WHERE attempt_id = ? AND question_id = ?').get(attemptId, questionId)) {
      throw new UserError('That question is not in that attempt.', 'NOT_FOUND')
    }
  }
  return { request: { ...asked, topic, materialIds: ids, instructions: asked.instructions.trim().slice(0, MAX_TOPIC_INSTRUCTIONS) }, materials }
}

/** What to ask Claude for a topic pack chosen in the form, or a message saying what stops it. */
export function plan(db: DB, asked: TopicPackRequest): string {
  const { request, materials } = checkRequest(db, asked)
  const mod = getModule(db, request.moduleId)
  if (mod.archivedAt !== null) throw new UserError(`${mod.name} is archived, so a new topic pack would be out of sight. Restore the module first.`)
  if (materials.length && !readPermissions(db).materials) {
    throw new UserError('Claude isn’t allowed to read your study materials. Turn on Read study materials in Settings, or untick them and write a topic.')
  }
  return topicPrompt(request, mod.name, materials)
}

/** The question a pack was asked for from, described for Claude. */
export function askedQuestion(db: DB, request: TopicPackRequest): Record<string, unknown> | null {
  return request.question ? describeAnswered(db, request.question.attemptId, request.question.questionId) : null
}

interface RawTopicPack {
  id: number
  uid: string
  module_id: number
  title: string
  topic: string
  request_json: string
  materials_json: string
  content_json: string
  source: string
  created_at: string
}

function rowOf(r: RawTopicPack): TopicPackRow {
  const c = readContent(r.content_json)
  return {
    id: r.id,
    moduleId: r.module_id,
    title: r.title,
    topic: r.topic,
    source: r.source,
    createdAt: r.created_at,
    slides: c ? topicSlideCount(c) : 0,
    examples: c?.examples.length ?? 0,
    questions: c?.questions.length ?? 0
  }
}

export function list(db: DB, moduleId: number): TopicPackRow[] {
  return (db.prepare('SELECT * FROM topic_packs WHERE module_id = ? ORDER BY created_at DESC, id DESC').all(moduleId) as RawTopicPack[]).map(rowOf)
}

function raw(db: DB, id: number): RawTopicPack {
  const r = db.prepare('SELECT * FROM topic_packs WHERE id = ?').get(id) as RawTopicPack | undefined
  if (!r) throw new UserError('That topic pack no longer exists.', 'NOT_FOUND')
  return r
}

export function get(db: DB, id: number): TopicPack {
  const r = raw(db, id)
  const content = readContent(r.content_json)
  if (!content || mayHavePicture(r.title)) throw new UserError("This topic pack is damaged and can't be shown. Delete it and make a new one.", 'DAMAGED')
  let materials: string[] = []
  try {
    materials = (JSON.parse(r.materials_json) as unknown[]).filter((x): x is string => typeof x === 'string')
  } catch {
    /* show none */
  }
  return { ...rowOf(r), moduleName: getModule(db, r.module_id).name, materials, content }
}

/** A pack's own id, which is never reused, unlike its row id. */
export const uid = (db: DB, id: number): string => raw(db, id).uid

export function remove(db: DB, id: number): void {
  raw(db, id)
  db.prepare('DELETE FROM topic_packs WHERE id = ?').run(id)
}

export function save(db: DB, p: { request: TopicPackRequest; title: string; content: TopicContent; source: string }): TopicPackRow {
  const { request, materials } = checkRequest(db, p.request)
  const id = db
    .prepare('INSERT INTO topic_packs (module_id, title, topic, request_json, materials_json, content_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(
      request.moduleId,
      p.title.trim().replace(/\s+/g, ' ').slice(0, 160),
      request.topic,
      // Without the row ids, which mean nothing on another computer.
      JSON.stringify({ topic: request.topic, length: request.length, instructions: request.instructions }),
      JSON.stringify(materials.map((m) => m.label)),
      JSON.stringify(p.content),
      p.source.slice(0, 60),
      nowIso()
    ).lastInsertRowid
  return rowOf(raw(db, Number(id)))
}

/** The packs a module has now, to tell which one a Claude run added. */
export const uids = (db: DB, moduleId: number): Set<string> => new Set(db.prepare('SELECT uid FROM topic_packs WHERE module_id = ?').pluck().all(moduleId) as string[])

/** The pack added since `before`: the one on this topic if there is a choice, else the newest. */
export function addedSince(db: DB, before: Set<string>, request: TopicPackRequest): TopicPackRow | null {
  const added = (db.prepare('SELECT * FROM topic_packs WHERE module_id = ? ORDER BY id DESC').all(request.moduleId) as RawTopicPack[]).filter((r) => !before.has(r.uid))
  const topic = tidyTopic(request.topic)
  const hit = added.find((r) => r.topic === topic) ?? added[0]
  return hit ? rowOf(hit) : null
}
