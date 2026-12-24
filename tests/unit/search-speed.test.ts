import { describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import { prepareSearch, search } from '../../src/main/services/search'
import { freshDb } from './helpers'

const WORDS =
  'the of and to in is that which with for as an energy membrane protein matrix vector theorem market demand supply enzyme reaction kinetic entropy eigenvalue determinant proof lemma graph node edge function derivative integral limit series bond acid electron orbital gene transcription neuron synapse policy inflation contract tort liability evidence statistic variance mean sample hypothesis regression algorithm complexity recursion pointer memory cache thread process network protocol encryption key signal filter frequency amplitude wave particle field charge current voltage'.split(
    ' '
  )

/** 200 quizzes of 50 questions in 10 modules, 50 materials of 200 pages (20 MB of text), 1,000 notes. */
function bigDb(): DB {
  const { db } = freshDb()
  let s = 7
  const rand = (n: number): number => (s = (s * 16807) % 2147483647) % n
  const words = (n: number): string => Array.from({ length: n }, () => WORDS[rand(WORDS.length)]).join(' ')
  db.transaction(() => {
    const module = db.prepare(`INSERT INTO modules (name, colour, created_at) VALUES (?, 'teal', 'x')`)
    const quiz = db.prepare(`INSERT INTO quizzes (module_id, title, created_at) VALUES (?, ?, 'x')`)
    const version = db.prepare(`INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at) VALUES (?, 1, ?, '', 50, 50, 'x')`)
    const question = db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks, topic) VALUES (?, ?, ?, 'single', 1, ?)`)
    const material = db.prepare(
      `INSERT INTO materials (module_id, label, filename, kind, content_sha256, bytes, chars, text, added_at) VALUES (?, ?, ?, 'pdf', ?, 1, 1, ?, 'x')`
    )
    const mark = db.prepare(`INSERT INTO doc_marks (material_id, page, quote, colour, note, created_at, updated_at) VALUES (?, ?, ?, 'yellow', ?, 'x', 'x')`)
    for (let m = 1; m <= 10; m++) module.run(`Module ${words(2)}`)
    for (let q = 1; q <= 200; q++) {
      quiz.run((q % 10) + 1, `Week ${q}: ${words(3)}`)
      version.run(q, `h${q}`)
      for (let i = 0; i < 50; i++) question.run(q, i, `**Given** $\\frac{x^2}{${i}} \\le \\alpha_${i}$, ${words(18)} in \`code_${i}\`?`, words(2))
    }
    for (let i = 1; i <= 50; i++) {
      const text = Array.from({ length: 200 }, (_, p) => `[Page ${p + 1}]\n${words(290)}${i === 49 && p === 150 ? ' zygomorphic' : ''}`).join('\n\n')
      material.run((i % 10) + 1, `Lecture ${i}`, `l${i}.pdf`, `m${i}`, text)
      for (let k = 1; k <= 20; k++) mark.run(i, k, words(20), words(8))
    }
  })()
  return db
}

const time = (fn: () => unknown): number => {
  const t = performance.now()
  fn()
  return performance.now() - t
}

describe('search with years of revision in it', () => {
  it('answers each letter at once', () => {
    const db = bigDb()
    const open = time(() => search(db, ''))
    const first = time(() => prepareSearch(db))
    const each: Record<string, number> = {}
    for (const q of ['e', 'en', 'enz', 'enzyme', 'enzyme kinetic', 'kinetic enzyme memb', 'zygomorphic', 'nothingatall', 'tion', 'x^2 alpha', 'the of and to in is', 'week 12'])
      each[q] = Math.min(...[1, 2, 3].map(() => time(() => search(db, q))))
    db.prepare('UPDATE modules SET code = ? WHERE id = 1').run('X')
    const again = time(() => search(db, 'enzyme'))
    expect(search(db, 'zygomorphic')[0].href).toBe('#/view/material/49?page=151&find=zygomorphic')
    expect(open).toBeLessThan(200)
    expect(first).toBeLessThan(8000)
    // Far looser than what it takes, so a busy computer doesn't fail it: this catches a mistake
    // that makes it many times slower.
    expect(Math.max(...Object.values(each))).toBeLessThan(400)
    expect(again).toBeLessThan(1500)
  }, 60_000)
})
