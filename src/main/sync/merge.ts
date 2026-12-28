import type { DB } from '../db/connection'
import { parseModuleSettings, readModuleSettings, setModuleSettings } from '../services/quizSettings'

/**
 * Combine another computer's data into this one.
 *
 * Records are matched by uid. Anything deleted on either side (a tombstone) is removed from
 * the result, so combining never brings a deleted record back. Quiz versions are never edited
 * after they are made, so a version that exists on both sides is the same version. An attempt
 * on both sides keeps whichever copy got further. A module on both sides keeps the
 * exam date set or removed last. Everything else that exists on both sides keeps this computer's copy.
 *
 * `other` must be on the same schema version as `local`. Runs in one transaction.
 */

export interface MergeReport {
  modules: number
  quizzes: number
  versions: number
  attempts: number
  updatedAttempts: number
  materials: number
  drafts: number
  deleted: number
}

type Row = Record<string, unknown> & { id: number; uid?: string }

const cols = (db: DB, table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)

function insert(db: DB, table: string, row: Row, overrides: Record<string, unknown> = {}): number {
  const names = cols(db, table).filter((c) => c !== 'id' && (c in row || c in overrides))
  const values = names.map((c) => (c in overrides ? overrides[c] : row[c]))
  const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`
  return Number(db.prepare(sql).run(...(values as never[])).lastInsertRowid)
}

function update(db: DB, table: string, id: number, row: Row, overrides: Record<string, unknown> = {}): void {
  const names = cols(db, table).filter((c) => c !== 'id' && c !== 'uid' && (c in row || c in overrides))
  const values = names.map((c) => (c in overrides ? overrides[c] : row[c]))
  db.prepare(`UPDATE ${table} SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...(values as never[]), id)
}

const all = (db: DB, sql: string, ...args: unknown[]): Row[] => db.prepare(sql).all(...(args as never[])) as Row[]

const STATUS_RANK: Record<string, number> = {
  in_progress: 1,
  abandoned: 2,
  submitted: 3
}

/** Whether the other computer's copy of an attempt got further than this one's. */
function otherIsFurther(local: Row, other: Row): boolean {
  const a = STATUS_RANK[String(local.status)] ?? 0
  const b = STATUS_RANK[String(other.status)] ?? 0
  if (a !== b) return b > a
  if (local.status === 'submitted') {
    // Both finished: prefer the one whose written answers are fully marked.
    if (Number(local.needs_marking) !== Number(other.needs_marking)) return Number(other.needs_marking) === 0
    return false
  }
  return Number(other.duration_seconds) > Number(local.duration_seconds)
}

function mapIds(json: unknown, map: Map<number, number>): string {
  try {
    const ids = JSON.parse(String(json ?? '[]')) as number[]
    return JSON.stringify(ids.map((i) => map.get(i)).filter((i): i is number => typeof i === 'number'))
  } catch {
    return '[]'
  }
}

/** The options matched to each item: a blank stays null, so the answers keep their places. */
function mapMatches(json: unknown, map: Map<number, number>): string | null {
  if (json === null || json === undefined) return null
  try {
    return JSON.stringify((JSON.parse(String(json)) as (number | null)[]).map((i) => (i === null ? null : (map.get(i) ?? null))))
  } catch {
    return null
  }
}

export function mergeInto(local: DB, other: DB): MergeReport {
  const report: MergeReport = {
    modules: 0,
    quizzes: 0,
    versions: 0,
    attempts: 0,
    updatedAttempts: 0,
    materials: 0,
    drafts: 0,
    deleted: 0
  }

  const run = local.transaction(() => {
    // 1. Deletions from both sides.
    const otherTombs = all(other, 'SELECT uid, kind, deleted_at FROM sync_tombstones')
    const addTomb = local.prepare('INSERT OR IGNORE INTO sync_tombstones (uid, kind, deleted_at) VALUES (?, ?, ?)')
    for (const t of otherTombs) addTomb.run(t.uid, t.kind, t.deleted_at)
    const gone = new Set(local.prepare('SELECT uid FROM sync_tombstones').pluck().all() as string[])
    for (const t of otherTombs) {
      const table = String(t.kind)
      if (!/^[a-z_]+$/.test(table)) continue
      const r = local.prepare(`DELETE FROM ${table} WHERE uid = ?`).run(t.uid)
      report.deleted += r.changes
    }
    const alive = (r: Row): boolean => !r.uid || !gone.has(String(r.uid))
    const localIdByUid = (table: string, uid: unknown): number | undefined =>
      local.prepare(`SELECT id FROM ${table} WHERE uid = ?`).pluck().get(uid) as number | undefined

    // 2. Modules: by uid, or by name, since names are unique.
    const moduleMap = new Map<number, number>()
    for (const m of all(other, 'SELECT * FROM modules')) {
      if (!alive(m)) continue
      let id = localIdByUid('modules', m.uid)
      if (id === undefined) id = local.prepare('SELECT id FROM modules WHERE name = ? COLLATE NOCASE').pluck().get(m.name) as number | undefined
      if (id === undefined) {
        id = insert(local, 'modules', m)
        report.modules++
      } else {
        const mine = readModuleSettings(local, id)
        const { examDate, examSetAt } = parseModuleSettings(m.settings_json as string | null)
        const newer = (examSetAt ?? '') > (mine.examSetAt ?? '')
        if (newer || (examDate && !mine.examDate && !mine.examSetAt)) setModuleSettings(local, id, { ...mine, examDate, examSetAt })
      }
      moduleMap.set(m.id, id)
    }

    // 3. Materials: by uid, or by the same file in the same module.
    const materialMap = new Map<number, number>()
    for (const m of all(other, 'SELECT * FROM materials')) {
      const moduleId = moduleMap.get(Number(m.module_id))
      if (!alive(m) || moduleId === undefined) continue
      let id = localIdByUid('materials', m.uid)
      if (id === undefined) {
        id = local.prepare('SELECT id FROM materials WHERE module_id = ? AND content_sha256 = ?').pluck().get(moduleId, m.content_sha256) as
          | number
          | undefined
      }
      if (id === undefined) {
        id = insert(local, 'materials', m, { module_id: moduleId })
        report.materials++
      }
      materialMap.set(m.id, id)
    }

    // 3b. Highlights and notes on materials: the copy edited last wins, but an answer from Claude stays.
    for (const d of all(other, 'SELECT * FROM doc_marks')) {
      const materialId = materialMap.get(Number(d.material_id))
      if (!alive(d) || materialId === undefined) continue
      // A question still waiting for Claude belongs to the computer it was asked on.
      if (d.question !== null && d.answer === null && d.note === '') continue
      const mine = local.prepare('SELECT id, updated_at, answer FROM doc_marks WHERE uid = ?').get(d.uid) as Row | undefined
      if (!mine) insert(local, 'doc_marks', d, { material_id: materialId })
      else if (String(d.updated_at) > String(mine.updated_at)) update(local, 'doc_marks', mine.id, d, { material_id: materialId, answer: d.answer ?? mine.answer })
      // Noted here while the other computer was still waiting for Claude: an answer is never lost to an edit.
      else if (mine.answer === null && d.answer !== null) local.prepare('UPDATE doc_marks SET answer = ? WHERE id = ?').run(d.answer, mine.id)
    }

    // 4. Quizzes.
    const quizMap = new Map<number, number>()
    for (const q of all(other, 'SELECT * FROM quizzes')) {
      const moduleId = moduleMap.get(Number(q.module_id))
      if (!alive(q) || moduleId === undefined) continue
      let id = localIdByUid('quizzes', q.uid)
      // Each computer makes its own hidden holder for a module's practice sets: keep one.
      if (id === undefined && q.kind === 'bank') {
        id = local.prepare(`SELECT id FROM quizzes WHERE module_id = ? AND kind = 'bank' ORDER BY id LIMIT 1`).pluck().get(moduleId) as
          | number
          | undefined
      }
      if (id === undefined) {
        id = insert(local, 'quizzes', q, { module_id: moduleId })
        report.quizzes++
      }
      quizMap.set(q.id, id)
    }

    // 5. Quiz versions with their questions, options and sources.
    const versionMap = new Map<number, number>()
    const questionMap = new Map<number, number>()
    const optionMap = new Map<number, number>()
    for (const v of all(other, 'SELECT * FROM quiz_versions ORDER BY quiz_id, version_no')) {
      const quizId = quizMap.get(Number(v.quiz_id))
      if (!alive(v) || quizId === undefined) continue
      let id = localIdByUid('quiz_versions', v.uid)
      // A practice-set holder has one empty version; the other computer's is the same thing.
      if (id === undefined && local.prepare('SELECT kind FROM quizzes WHERE id = ?').pluck().get(quizId) === 'bank') {
        id = local.prepare('SELECT id FROM quiz_versions WHERE quiz_id = ? ORDER BY version_no LIMIT 1').pluck().get(quizId) as number | undefined
      }
      const isNew = id === undefined
      if (id === undefined) {
        const taken = local.prepare('SELECT 1 FROM quiz_versions WHERE quiz_id = ? AND version_no = ?').get(quizId, v.version_no)
        const versionNo = taken
          ? ((local.prepare('SELECT MAX(version_no) FROM quiz_versions WHERE quiz_id = ?').pluck().get(quizId) as number) ?? 0) + 1
          : v.version_no
        id = insert(local, 'quiz_versions', v, {
          quiz_id: quizId,
          version_no: versionNo
        })
        report.versions++
      }
      versionMap.set(v.id, id)
      const localQuestions = new Map(
        (all(local, 'SELECT id, position FROM questions WHERE quiz_version_id = ?', id) as Row[]).map((q) => [Number(q.position), q.id])
      )
      for (const q of all(other, 'SELECT * FROM questions WHERE quiz_version_id = ? ORDER BY position', v.id)) {
        let qid = localQuestions.get(Number(q.position))
        if (qid === undefined) qid = insert(local, 'questions', q, { quiz_version_id: id })
        questionMap.set(q.id, qid)
        const localOptions = new Map(
          (all(local, 'SELECT id, label FROM options WHERE question_id = ?', qid) as Row[]).map((o) => [String(o.label), o.id])
        )
        for (const o of all(other, 'SELECT * FROM options WHERE question_id = ?', q.id)) {
          let oid = localOptions.get(String(o.label))
          if (oid === undefined) oid = insert(local, 'options', o, { question_id: qid })
          optionMap.set(o.id, oid)
        }
      }
      if (isNew) {
        for (const a of all(other, 'SELECT * FROM quiz_assets WHERE quiz_version_id = ?', v.id)) {
          insert(local, 'quiz_assets', a, { quiz_version_id: id })
        }
        for (const s of all(other, 'SELECT * FROM quiz_version_materials WHERE quiz_version_id = ?', v.id)) {
          const mid = s.material_id === null ? null : (materialMap.get(Number(s.material_id)) ?? null)
          insert(local, 'quiz_version_materials', s, {
            quiz_version_id: id,
            material_id: mid
          })
        }
      }
    }

    // 6. Drafts waiting for review.
    for (const d of all(other, 'SELECT * FROM quiz_drafts')) {
      const moduleId = moduleMap.get(Number(d.module_id))
      if (!alive(d) || moduleId === undefined || localIdByUid('quiz_drafts', d.uid) !== undefined) continue
      let ids: number[] = []
      try {
        ids = (JSON.parse(String(d.material_ids_json)) as number[]).map((i) => materialMap.get(i)).filter((i): i is number => typeof i === 'number')
      } catch {
        /* keep none */
      }
      insert(local, 'quiz_drafts', d, {
        module_id: moduleId,
        material_ids_json: JSON.stringify(ids)
      })
      report.drafts++
    }

    // 6b. Study packs: made once and never edited.
    for (const p of all(other, 'SELECT * FROM study_packs')) {
      const moduleId = moduleMap.get(Number(p.module_id))
      if (!alive(p) || moduleId === undefined || localIdByUid('study_packs', p.uid) !== undefined) continue
      insert(local, 'study_packs', p, { module_id: moduleId })
    }

    // 6c. Topic packs: the same.
    for (const p of all(other, 'SELECT * FROM topic_packs')) {
      const moduleId = moduleMap.get(Number(p.module_id))
      if (!alive(p) || moduleId === undefined || localIdByUid('topic_packs', p.uid) !== undefined) continue
      insert(local, 'topic_packs', p, { module_id: moduleId })
    }

    // 7. Attempts and their responses.
    const touchedQuizzes = new Set<number>()
    const attemptMap = new Map<number, number>()
    const parents: { localId: number; otherParent: number }[] = []
    const copyResponses = (otherAttempt: number, localAttempt: number): void => {
      for (const r of all(other, 'SELECT * FROM responses WHERE attempt_id = ?', otherAttempt)) {
        const qid = questionMap.get(Number(r.question_id))
        if (qid === undefined) continue
        insert(local, 'responses', r, {
          attempt_id: localAttempt,
          question_id: qid,
          option_order_json: mapIds(r.option_order_json, optionMap),
          selected_option_ids_json: mapIds(r.selected_option_ids_json, optionMap),
          match_json: mapMatches(r.match_json, optionMap)
        })
      }
    }
    for (const a of all(other, 'SELECT * FROM attempts ORDER BY started_at')) {
      const quizId = quizMap.get(Number(a.quiz_id))
      const versionId = versionMap.get(Number(a.quiz_version_id))
      if (!alive(a) || quizId === undefined || versionId === undefined) continue
      const existing = local.prepare('SELECT * FROM attempts WHERE uid = ?').get(a.uid) as Row | undefined
      if (existing) {
        attemptMap.set(a.id, existing.id)
        if (otherIsFurther(existing, a)) {
          local.prepare('DELETE FROM responses WHERE attempt_id = ?').run(existing.id)
          update(local, 'attempts', existing.id, a, {
            quiz_id: quizId,
            quiz_version_id: versionId,
            attempt_number: null,
            parent_attempt_id: existing.parent_attempt_id
          })
          copyResponses(a.id, existing.id)
          touchedQuizzes.add(quizId)
          report.updatedAttempts++
        } else {
          // The same attempt on both sides: take explanations of mistakes made, or asked for again, on the other one.
          for (const r of all(other, 'SELECT question_id, mistake_json FROM responses WHERE attempt_id = ? AND mistake_json IS NOT NULL', a.id)) {
            const qid = questionMap.get(Number(r.question_id))
            if (qid !== undefined)
              local
                .prepare(`UPDATE responses SET mistake_json = ? WHERE attempt_id = ? AND question_id = ? AND (mistake_json IS NULL OR mistake_json ->> '$.at' < ? ->> '$.at')`)
                .run(r.mistake_json, existing.id, qid, r.mistake_json)
          }
        }
        continue
      }
      const id = insert(local, 'attempts', a, {
        quiz_id: quizId,
        quiz_version_id: versionId,
        attempt_number: null,
        parent_attempt_id: null
      })
      attemptMap.set(a.id, id)
      if (a.parent_attempt_id !== null) parents.push({ localId: id, otherParent: Number(a.parent_attempt_id) })
      copyResponses(a.id, id)
      touchedQuizzes.add(quizId)
      report.attempts++
    }
    for (const p of parents) {
      const parent = attemptMap.get(p.otherParent)
      if (parent !== undefined) local.prepare('UPDATE attempts SET parent_attempt_id = ? WHERE id = ?').run(parent, p.localId)
    }

    // 8. Number the official attempts of each changed quiz in the order they were finished.
    for (const quizId of touchedQuizzes) renumberAttempts(local, quizId)
  })
  run()
  return report
}

export function renumberAttempts(db: DB, quizId: number): void {
  const official = db
    .prepare(
      `SELECT id FROM attempts WHERE quiz_id = ? AND status = 'submitted' AND is_practice = 0
       ORDER BY submitted_at, started_at, id`
    )
    .pluck()
    .all(quizId) as number[]
  const current = db
    .prepare('SELECT id FROM attempts WHERE quiz_id = ? AND attempt_number IS NOT NULL ORDER BY attempt_number')
    .pluck()
    .all(quizId) as number[]
  if (current.length === official.length && current.every((id, i) => id === official[i])) return
  db.prepare('UPDATE attempts SET attempt_number = NULL WHERE quiz_id = ?').run(quizId)
  const set = db.prepare('UPDATE attempts SET attempt_number = ? WHERE id = ?')
  official.forEach((id, i) => set.run(i + 1, id))
}
