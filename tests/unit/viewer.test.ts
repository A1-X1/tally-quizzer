import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDataFolder, DATA_FOLDER_NAME } from '../../src/main/storage'
import { createModule } from '../../src/main/services/modules'
import { copyPath } from '../../src/main/services/materials'
import { questionSource } from '../../src/main/services/sources'
import { looksLikePdf, materialOriginal, openMaterial, splitPages } from '../../src/main/services/viewer'
import { tmpDir } from './helpers'

const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

function setup() {
  const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
  const db = createDataFolder(dataDir, '1.9.0')
  const m = createModule(db, { name: 'Logic', code: null, colour: 'teal', description: null })
  let n = 0
  const add = (filename: string, text: string, bytes: Uint8Array | null): number => {
    const kind = path.extname(filename).slice(1)
    if (bytes) {
      fs.mkdirSync(path.dirname(copyPath(dataDir, 'Logic', filename)), { recursive: true })
      fs.writeFileSync(copyPath(dataDir, 'Logic', filename), bytes)
    }
    return Number(
      db
        .prepare(
          `INSERT INTO materials (module_id, label, filename, kind, content_sha256, bytes, chars, text, copy_name, added_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, '2026-01-01')`
        )
        .run(m.id, filename.replace(/\..*/, ''), filename, kind, String(++n), text.length, text, filename).lastInsertRowid
    )
  }
  return { db, dataDir, moduleId: m.id, add }
}

describe('splitting text into pages', () => {
  it('splits at the page and slide markers', () => {
    expect(splitPages('[Page 1]\nOne\n\n[Page 2]\n\n[Page 3]\nThree')).toEqual([
      { label: 'Page 1', page: 1, text: 'One' },
      { label: 'Page 2', page: 2, text: '' },
      { label: 'Page 3', page: 3, text: 'Three' }
    ])
    expect(splitPages('[Slide 1]\nHello')[0]).toMatchObject({ label: 'Slide 1', page: 1 })
  })

  it('leaves text that only mentions a page alone', () => {
    expect(splitPages('See [Page 4] of the book.\n[Page 9]\nMore')).toHaveLength(1)
  })

  it('splits long files without pages at paragraphs, losing nothing', () => {
    const paras = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}. ${'word '.repeat(40).trim()}`)
    const parts = splitPages(paras.join('\n\n'))
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.every((p) => p.page === null && p.text.length < 5000 && p.text.startsWith('Paragraph'))).toBe(true)
    expect(parts.map((p) => p.text).join('\n\n')).toBe(paras.join('\n\n'))
    expect(splitPages('x'.repeat(9000)).map((p) => p.text).join('')).toBe('x'.repeat(9000))
    expect(splitPages('  ')).toEqual([])
  })
})

describe('opening a material', () => {
  it('returns the PDF and its text', async () => {
    const s = setup()
    const id = s.add('a.pdf', '[Page 1]\nOne', enc('%PDF-1.7 body'))
    const d = await openMaterial(s.db, s.dataDir, id)
    expect(d).toMatchObject({ title: 'a', moduleName: 'Logic', filename: 'a.pdf', note: null, pages: [{ label: 'Page 1', text: 'One' }] })
    expect(new TextDecoder().decode(d.pdf!)).toBe('%PDF-1.7 body')
  })

  it('falls back to the text when the copy is missing or is not a PDF', async () => {
    const s = setup()
    const missing = await openMaterial(s.db, s.dataDir, s.add('b.pdf', '[Page 1]\nOne', null))
    expect(missing.pdf).toBeNull()
    expect(missing.note).toMatch(/isn’t on this computer/)
    const broken = await openMaterial(s.db, s.dataDir, s.add('c.pdf', '[Page 1]\nOne', enc('<html>')))
    expect(broken.pdf).toBeNull()
    expect(broken.note).toMatch(/damaged/)
  })

  it('shows Word, slides and text files as text, with no warning', async () => {
    const s = setup()
    expect(await openMaterial(s.db, s.dataDir, s.add('d.pptx', '[Slide 1]\nHi', enc('PK')))).toMatchObject({ pdf: null, note: null, pages: [{ label: 'Slide 1' }] })
    await expect(openMaterial(s.db, s.dataDir, 999)).rejects.toThrow(/no longer exists/)
  })

  it('finds the original to save, or says why not', () => {
    const s = setup()
    expect(materialOriginal(s.db, s.dataDir, s.add('e.pdf', 'x', enc('%PDF-')))).toMatchObject({ filename: 'e.pdf' })
    expect(() => materialOriginal(s.db, s.dataDir, s.add('f.pdf', 'x', null))).toThrow(/isn’t on this computer/)
  })

  it('checks the PDF header', () => {
    expect(looksLikePdf(enc('%PDF-1.4'))).toBe(true)
    expect(looksLikePdf(enc('\n\njunk%PDF-1.4'))).toBe(true)
    expect(looksLikePdf(enc('GIF89a'))).toBe(false)
    expect(looksLikePdf(new Uint8Array())).toBe(false)
  })
})

describe('the source of an answered question', () => {
  function attempt(s: ReturnType<typeof setup>, status: string): { attemptId: number; questionId: number; versionId: number } {
    const run = (sql: string, ...a: unknown[]): number => Number(s.db.prepare(sql).run(...a).lastInsertRowid)
    const quiz = run(`INSERT INTO quizzes (module_id, title, created_at) VALUES (?, 'Quiz', '2026-01-01')`, s.moduleId)
    const versionId = run(`INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at) VALUES (?, 1, 'h', '', 1, 1, '2026-01-01')`, quiz)
    const questionId = run(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, explanation, source) VALUES (?, 1, 'Which?', 'single', 1, NULL, 'p. 2')`, versionId)
    run(`INSERT INTO options (question_id, label, text, is_correct) VALUES (?, 'A', 'modus ponens', 1)`, questionId)
    const attemptId = run(
      `INSERT INTO attempts (quiz_id, quiz_version_id, status, marking_mode, feedback_mode, settings_json, started_at, marks_available)
       VALUES (?, ?, ?, 'strict', 'end', '{}', '2026-01-01', 1)`,
      quiz,
      versionId,
      status
    )
    run(`INSERT INTO responses (attempt_id, question_id, display_position, option_order_json) VALUES (?, ?, 1, '[]')`, attemptId, questionId)
    return { attemptId, questionId, versionId }
  }

  it('uses the material the quiz was made from, only once the attempt is finished', async () => {
    const s = setup()
    const id = s.add('a.pdf', '[Page 1]\nOne\n\n[Page 2]\nInference by modus ponens', null)
    const done = attempt(s, 'submitted')
    expect(await questionSource(s.db, done.attemptId, done.questionId)).toBeNull()
    s.db.prepare(`INSERT INTO quiz_version_materials (quiz_version_id, material_id, label, filename) VALUES (?, ?, 'a', 'a.pdf')`).run(done.versionId, id)
    expect(await questionSource(s.db, done.attemptId, done.questionId)).toEqual({ materialId: id, label: 'a', page: 2, unit: 'page', how: 'cited', quote: 'modus ponens' })
    // A second source that has since been removed: the page could have been in either.
    s.db.prepare(`INSERT INTO quiz_version_materials (quiz_version_id, material_id, label, filename) VALUES (?, NULL, 'gone', 'gone.pdf')`).run(done.versionId)
    expect(await questionSource(s.db, done.attemptId, done.questionId)).toBeNull()
  })

  it('refuses while the attempt is still open', async () => {
    const s = setup()
    const open = attempt(s, 'in_progress')
    await expect(questionSource(s.db, open.attemptId, open.questionId)).rejects.toThrow(/finished attempt/)
  })
})
