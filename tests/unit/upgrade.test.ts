import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { APPLICATION_ID, MIGRATIONS, SCHEMA_VERSION } from '../../src/main/db/schema'
import { readVersions } from '../../src/main/db/connection'
import { createDataFolder, listBackups, openDataFolder, DATA_FOLDER_NAME } from '../../src/main/storage'
import { compareVersions, inAppChannelFile, isAllowedUpdaterRequest, pickAsset, pickMacUpdate, RELEASE_API } from '../../src/main/updates'
import * as attempts from '../../src/main/services/attempts'
import { dashboard } from '../../src/main/services/analytics'
import { quizDetail } from '../../src/main/services/quizzes'
import { readSample, seedQuiz, tmpDir } from './helpers'

/** Build a data folder exactly as version 1 of the schema left it. */
function v1Folder(): string {
  const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
  const db = new Database(path.join(dir, 'userdata.sqlite'))
  db.pragma('journal_mode = DELETE')
  db.pragma(`application_id = ${APPLICATION_ID}`)
  MIGRATIONS[0](db)
  db.pragma('user_version = 1')
  db.prepare(`INSERT INTO modules (name, colour, created_at) VALUES ('Old', 'plum', '2026-01-01T00:00:00Z')`).run()
  db.prepare(`INSERT INTO settings (key, value) VALUES ('app_version', '1.0.0')`).run()
  db.close()
  return dir
}

describe('pre-upgrade check', () => {
  it('backs up before migrating an older database, then migrates it', () => {
    const dir = v1Folder()
    const original = fs.readFileSync(path.join(dir, 'userdata.sqlite'))
    const res = openDataFolder(dir, '1.1.0')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.upgrade).toMatchObject({ fromVersion: '1.0.0', toVersion: '1.1.0', fromSchema: 1, toSchema: SCHEMA_VERSION })
    const backup = path.join(dir, 'backups', res.upgrade!.backup)
    expect(fs.readFileSync(backup).equals(original)).toBe(true)
    expect(listBackups(dir).map((b) => b.reason)).toContain('pre-upgrade')
    expect(res.db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(res.db.prepare('SELECT colour FROM modules').pluck().get()).toBe('violet')
    expect(res.db.prepare('SELECT visit_count FROM responses LIMIT 0').columns().map((c) => c.name)).toEqual(['visit_count'])
    res.db.close()
    expect(readVersions(path.join(dir, 'userdata.sqlite'))).toEqual({ schemaVersion: SCHEMA_VERSION, appVersion: '1.1.0' })
  })

  it('backs up when the app version changes even without a schema change, and not otherwise', () => {
    const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
    createDataFolder(dir, '1.0.0').close()
    const same = openDataFolder(dir, '1.0.0')
    expect(same.ok && same.upgrade).toBe(null)
    if (same.ok) same.db.close()
    const next = openDataFolder(dir, '1.0.1')
    expect(next.ok && next.upgrade?.fromSchema).toBe(SCHEMA_VERSION)
    if (next.ok) next.db.close()
  })

  it('puts the original back if the migration fails', () => {
    const dir = v1Folder()
    const file = path.join(dir, 'userdata.sqlite')
    // Sabotage: a table that makes migration 2's CREATE INDEX collide.
    const raw = new Database(file)
    raw.exec('CREATE INDEX attempts_started ON attempts(id)')
    raw.close()
    const before = fs.readFileSync(file)
    const res = openDataFolder(dir, '1.1.0')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toMatch(/left as it was/)
    expect(fs.readFileSync(file).equals(before)).toBe(true)
    expect(readVersions(file).schemaVersion).toBe(1)
  })
})

describe('migration 9: question ids, presets, practice sets', () => {
  it('gives every existing question the id its content would get on import', async () => {
    const { contentKey } = await import('../../src/main/csv/qkey')
    const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
    const db = new Database(path.join(dir, 'userdata.sqlite'))
    db.pragma(`application_id = ${APPLICATION_ID}`)
    for (let i = 0; i < 8; i++) MIGRATIONS[i](db)
    db.pragma('user_version = 8')
    db.prepare(`INSERT INTO settings (key, value) VALUES ('app_version', '1.6.0')`).run()
    const m = db.prepare(`INSERT INTO modules (name, colour, created_at) VALUES ('Old', 'plum', '2026-01-01T00:00:00Z')`).run().lastInsertRowid
    const q = db.prepare(`INSERT INTO quizzes (module_id, title, created_at) VALUES (?, 'Q', '2026-01-01T00:00:00Z')`).run(m).lastInsertRowid
    const v = db
      .prepare(
        `INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at)
         VALUES (?, 1, 'x', '', 1, 1, '2026-01-01T00:00:00Z')`
      )
      .run(q).lastInsertRowid
    const qu = db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks) VALUES (?, 1, 'Is 2 prime?', 'single', 1)`).run(v).lastInsertRowid
    db.prepare(`INSERT INTO options (question_id, label, text, is_correct) VALUES (?, 'A', 'Yes', 1), (?, 'B', 'No', 0)`).run(qu, qu)
    db.close()

    const res = openDataFolder(dir, '1.7.0')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.db.prepare('SELECT qkey FROM questions').pluck().get()).toBe(contentKey('Is 2 prime?', ['Yes', 'No']))
    expect(res.db.prepare('SELECT kind FROM quizzes').pluck().get()).toBe('quiz')
    expect(res.db.prepare('SELECT settings_json FROM modules').pluck().get()).toBeNull()
    res.db.close()
  })
})

describe('update check helpers', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    expect(compareVersions('0.9', '1.0.0')).toBe(-1)
  })

  it('picks the right file for each computer', () => {
    const assets = ['Tally-Setup-1.1.0.exe', 'Tally-1.1.0-arm64.dmg', 'Tally-1.1.0-x64.dmg', 'Tally-1.1.0-x86_64.AppImage'].map((name) => ({
      name,
      browser_download_url: `https://github.com/aditya-66s/tally-quizzer/releases/download/v1.1.0/${name}`,
      size: 1
    }))
    expect(pickAsset(assets, 'win32', 'x64')?.name).toBe('Tally-Setup-1.1.0.exe')
    expect(pickAsset(assets, 'darwin', 'arm64')?.name).toBe('Tally-1.1.0-arm64.dmg')
    expect(pickAsset(assets, 'darwin', 'x64')?.name).toBe('Tally-1.1.0-x64.dmg')
    expect(pickAsset(assets, 'linux', 'x64')?.name).toBe('Tally-1.1.0-x86_64.AppImage')
  })

  it('checks this fork for releases, not the original project', () => {
    expect(RELEASE_API).toBe('https://api.github.com/repos/aditya-66s/tally-quizzer/releases/latest')
    expect(RELEASE_API).not.toMatch(/A1-X1/)
  })

  it('finds the macOS update .zip and its checksum for each Mac, only from this project', () => {
    const asset = (name: string, owner = 'aditya-66s') => ({ name, browser_download_url: `https://github.com/${owner}/tally-quizzer/releases/download/v1.7.0/${name}`, size: 1 })
    const assets = ['Tally-1.7.0-arm64.dmg', 'Tally-1.7.0-arm64-mac.zip', 'Tally-1.7.0-arm64-mac.zip.sha512', 'Tally-1.7.0-x64-mac.zip', 'Tally-1.7.0-x64-mac.zip.sha512'].map((n) => asset(n))
    expect(pickMacUpdate(assets, '1.7.0', 'arm64')?.zip.name).toBe('Tally-1.7.0-arm64-mac.zip')
    expect(pickMacUpdate(assets, '1.7.0', 'x64')?.sha.name).toBe('Tally-1.7.0-x64-mac.zip.sha512')
    // Releases from before macOS updated in the app have no .zip: download the .dmg instead.
    expect(pickMacUpdate([asset('Tally-1.6.0-arm64.dmg')], '1.6.0', 'arm64')).toBeNull()
    expect(pickMacUpdate(assets.filter((a) => !a.name.endsWith('.sha512')), '1.7.0', 'arm64')).toBeNull()
    expect(pickMacUpdate([asset('Tally-1.7.0-arm64-mac.zip', 'A1-X1'), asset('Tally-1.7.0-arm64-mac.zip.sha512', 'A1-X1')], '1.7.0', 'arm64')).toBeNull()
  })

  it('updates in the app on Windows and from an AppImage, never on macOS or unpackaged', () => {
    expect(inAppChannelFile('win32', {}, true)).toBe('latest.yml')
    expect(inAppChannelFile('linux', { APPIMAGE: '/home/me/Tally.AppImage' }, true)).toBe('latest-linux.yml')
    expect(inAppChannelFile('linux', {}, true)).toBeNull()
    expect(inAppChannelFile('darwin', {}, true)).toBeNull()
    expect(inAppChannelFile('win32', {}, false)).toBeNull()
  })

  it('lets the in-app updater reach only this project\'s releases, and only during an update', () => {
    const feed = 'https://github.com/aditya-66s/tally-quizzer/releases.atom'
    const file = 'https://github.com/aditya-66s/tally-quizzer/releases/download/v1.6.0/latest.yml'
    const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/1/abc?sp=r'
    for (const url of [feed, file, cdn]) {
      expect(isAllowedUpdaterRequest(url, true)).toBe(true)
      expect(isAllowedUpdaterRequest(url, false)).toBe(false)
    }
    expect(isAllowedUpdaterRequest('https://github.com/A1-X1/tally-quizzer/releases.atom', true)).toBe(false)
    expect(isAllowedUpdaterRequest('https://github.com/aditya-66s/other/releases.atom', true)).toBe(false)
    expect(isAllowedUpdaterRequest('http://github.com/aditya-66s/tally-quizzer/releases.atom', true)).toBe(false)
    expect(isAllowedUpdaterRequest('https://example.com/latest.yml', true)).toBe(false)
  })
})

describe('time metrics', () => {
  it('records visits, answer changes and time to first answer, and summarises time by topic', () => {
    const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
    const db = createDataFolder(dir, '1.0.0')
    const { quizId } = seedQuiz(db, readSample('example_quiz.csv'))
    const a = attempts.startAttempt(db, {
      quizId,
      settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
      practiceFromAttemptId: null,
      replaceInProgress: false
    })
    const [q1, q2] = attempts.getSession(db, a).questions
    attempts.tick(db, { attemptId: a, questionId: q1.id, seconds: 0, position: 0, visit: true })
    attempts.tick(db, { attemptId: a, questionId: q1.id, seconds: 8, position: 0 })
    attempts.saveAnswer(db, { attemptId: a, questionId: q1.id, selected: [q1.options[0].id] })
    attempts.tick(db, { attemptId: a, questionId: q1.id, seconds: 4, position: 0 })
    attempts.saveAnswer(db, { attemptId: a, questionId: q1.id, selected: [q1.options[2].id] })
    attempts.tick(db, { attemptId: a, questionId: q2.id, seconds: 0, position: 1, visit: true })
    attempts.tick(db, { attemptId: a, questionId: q2.id, seconds: 20, position: 1 })
    attempts.tick(db, { attemptId: a, questionId: q1.id, seconds: 0, position: 0, visit: true })
    attempts.submitAttempt(db, a)

    const r = attempts.getResult(db, a)
    expect(r.questions[0]).toMatchObject({ timeSpent: 12, visits: 2, answerChanges: 1, firstAnswerSeconds: 8, isCorrect: true })
    expect(r.questions[1]).toMatchObject({ timeSpent: 20, visits: 1, answerChanges: 0, firstAnswerSeconds: null })
    expect(r.timing.questionSeconds).toBe(32)
    expect(r.timing.topics[0]).toMatchObject({ topic: 'Propositional logic', seconds: 32, share: 100 })
    expect(r.timing.rightPerQuestion).toBe(12)
    expect(r.timing.answerChanges).toBe(1)

    const d = quizDetail(db, quizId)
    expect(d.timing.questions[0]).toMatchObject({ position: 1, seen: 1, perQuestion: 12, accuracy: 100 })
    expect(d.timing.topics.find((t) => t.topic === 'Propositional logic')?.seconds).toBe(32)
    expect(d.timing.attempts).toHaveLength(1)

    const p = dashboard(db, null, 'all').patterns
    expect(p.activity).toHaveLength(84)
    expect(p.activity.reduce((s, x) => s + x.attempts, 0)).toBe(1)
    expect(p.distribution.reduce((a2, b) => a2 + b, 0)).toBe(1)
    expect(p.timeByModule[0].seconds).toBe(32)
    expect(p.types.map((t) => t.type).sort()).toEqual(['multi', 'single'])
    expect(p.weekly).toHaveLength(12)
    db.close()
  })
})

describe('migration 7: any number of options, short answers, per-option marks, images', () => {
  it('keeps every question, option and answer of a version 6 database and keeps sync triggers', () => {
    const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
    const file = path.join(dir, 'userdata.sqlite')
    const raw = new Database(file)
    raw.pragma(`application_id = ${APPLICATION_ID}`)
    for (let v = 0; v < 6; v++) MIGRATIONS[v](raw)
    raw.pragma('user_version = 6')
    raw.prepare(`INSERT INTO settings (key, value) VALUES ('app_version', '1.5.0')`).run()
    raw.close()

    // Fill it through the services so the data is shaped as 1.5.0 would have left it.
    const older = new Database(file)
    older.prepare(`INSERT INTO modules (name, colour, created_at) VALUES ('Logic', 'cobalt', '2026-01-01T00:00:00Z')`).run()
    older.prepare(`INSERT INTO quizzes (module_id, title, created_at) VALUES (1, 'Q', '2026-01-01T00:00:00Z')`).run()
    older
      .prepare(
        `INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at)
         VALUES (1, 1, 'x', 'csv', 1, 2, '2026-01-01T00:00:00Z')`
      )
      .run()
    older.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks) VALUES (1, 1, 'Which?', 'multi', 2)`).run()
    for (const [i, l] of ['A', 'B', 'C', 'D', 'E'].entries()) {
      older.prepare('INSERT INTO options (question_id, label, text, is_correct) VALUES (1, ?, ?, ?)').run(l, `opt ${l}`, i % 2 === 0 ? 1 : 0)
    }
    older.close()

    const res = openDataFolder(dir, '1.6.0')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const db = res.db
    expect(db.prepare('SELECT id, label, text, is_correct, marks FROM options ORDER BY id').all()).toEqual(
      ['A', 'B', 'C', 'D', 'E'].map((l, i) => ({ id: i + 1, label: l, text: `opt ${l}`, is_correct: i % 2 === 0 ? 1 : 0, marks: null }))
    )
    expect(db.prepare('SELECT prompt, type, marks, image, answers_json FROM questions').get()).toEqual({
      prompt: 'Which?',
      type: 'multi',
      marks: 2,
      image: null,
      answers_json: null
    })
    // Labels past E, per-option marks and short-answer questions are now allowed.
    db.prepare(`INSERT INTO options (question_id, label, text, is_correct, marks) VALUES (1, 'F', 'six', 0, -1.5)`).run()
    db.prepare(`INSERT INTO options (question_id, label, text, is_correct) VALUES (1, 'AA', 'twenty-seven', 0)`).run()
    expect(() => db.prepare(`INSERT INTO options (question_id, label, text, is_correct) VALUES (1, 'a1', 'bad', 0)`).run()).toThrow()
    db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, answers_json) VALUES (1, 2, 'How many?', 'short', 1, '["4"]')`).run()
    // Sync still notices changes to the recreated tables and the new one.
    const clock = (): number => db.prepare('SELECT n FROM sync_clock').pluck().get() as number
    for (const sql of [
      `UPDATE options SET text = 'changed' WHERE id = 1`,
      `UPDATE questions SET prompt = 'Changed?' WHERE id = 1`,
      `INSERT INTO quiz_assets (quiz_version_id, path, mime, data) VALUES (1, 'images/a.png', 'image/png', x'89504e47')`
    ]) {
      const before = clock()
      db.prepare(sql).run()
      expect(clock()).toBeGreaterThan(before)
    }
    // Deleting a version still cascades to its questions, options and images.
    db.prepare('DELETE FROM quiz_versions WHERE id = 1').run()
    expect(db.prepare('SELECT COUNT(*) FROM options').pluck().get()).toBe(0)
    expect(db.prepare('SELECT COUNT(*) FROM quiz_assets').pluck().get()).toBe(0)
    db.close()
  })
})

describe('migration 8: matching, scoring per question, groups, option feedback and pins, quiz settings', () => {
  it('keeps a version 7 database intact, adds the new columns and keeps sync and cascades working', () => {
    const dir = path.join(tmpDir(), DATA_FOLDER_NAME)
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
    const file = path.join(dir, 'userdata.sqlite')
    const raw = new Database(file)
    raw.pragma(`application_id = ${APPLICATION_ID}`)
    for (let v = 0; v < 7; v++) MIGRATIONS[v](raw)
    raw.pragma('user_version = 7')
    raw.prepare(`INSERT INTO settings (key, value) VALUES ('app_version', '1.6.0')`).run()
    raw.prepare(`INSERT INTO modules (name, colour, created_at) VALUES ('Logic', 'cobalt', '2026-01-01T00:00:00Z')`).run()
    raw.prepare(`INSERT INTO quizzes (module_id, title, created_at) VALUES (1, 'Q', '2026-01-01T00:00:00Z')`).run()
    raw
      .prepare(
        `INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at)
         VALUES (1, 1, 'x', 'csv', 2, 3, '2026-01-01T00:00:00Z')`
      )
      .run()
    raw.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, image) VALUES (1, 1, 'Which?', 'multi', 2, 'a.png')`).run()
    raw.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, answers_json) VALUES (1, 2, 'How many?', 'short', 1, '["4"]')`).run()
    raw.prepare(`INSERT INTO options (question_id, label, text, is_correct, marks) VALUES (1, 'A', 'yes', 1, 2)`).run()
    raw.prepare(`INSERT INTO options (question_id, label, text, is_correct, marks) VALUES (1, 'B', 'no', 0, -1)`).run()
    raw
      .prepare(
        `INSERT INTO attempts (quiz_id, quiz_version_id, status, marking_mode, feedback_mode, settings_json, started_at, marks_available)
         VALUES (1, 1, 'in_progress', 'strict', 'end', '{}', '2026-01-01T00:00:00Z', 3)`
      )
      .run()
    raw.prepare(`INSERT INTO responses (attempt_id, question_id, display_position, option_order_json) VALUES (1, 1, 1, '[1,2]')`).run()
    raw.close()

    const res = openDataFolder(dir, '1.7.0')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const db = res.db
    expect(db.prepare('SELECT id, prompt, type, marks, image, answers_json, scoring, group_key FROM questions ORDER BY id').all()).toEqual([
      { id: 1, prompt: 'Which?', type: 'multi', marks: 2, image: 'a.png', answers_json: null, scoring: null, group_key: null },
      { id: 2, prompt: 'How many?', type: 'short', marks: 1, image: null, answers_json: '["4"]', scoring: null, group_key: null }
    ])
    expect(db.prepare('SELECT label, marks, feedback, pinned FROM options ORDER BY id').all()).toEqual([
      { label: 'A', marks: 2, feedback: null, pinned: 0 },
      { label: 'B', marks: -1, feedback: null, pinned: 0 }
    ])
    expect(db.prepare('SELECT settings_json FROM quizzes').pluck().get()).toBeNull()
    db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, items_json, match_json) VALUES (1, 3, 'Match', 'match', 2, '["x","y"]', '["A","B"]')`).run()
    expect(() => db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, scoring) VALUES (1, 4, 'Bad', 'single', 1, 'lenient')`).run()).toThrow()
    const clock = (): number => db.prepare('SELECT n FROM sync_clock').pluck().get() as number
    const before = clock()
    db.prepare(`UPDATE questions SET group_stem = 'Shared' WHERE id = 1`).run()
    expect(clock()).toBeGreaterThan(before)
    // Responses still point at the recreated questions and cascade with them.
    db.prepare('DELETE FROM quiz_versions WHERE id = 1').run()
    expect(db.prepare('SELECT COUNT(*) FROM responses').pluck().get()).toBe(0)
    db.close()
  })
})
