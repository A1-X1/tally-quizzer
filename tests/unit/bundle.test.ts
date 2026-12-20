import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { readCsvWithImages, unpackQuizZip } from '../../src/main/csv/bundle'
import { mergeInto } from '../../src/main/sync/merge'
import * as attempts from '../../src/main/services/attempts'
import { createModule } from '../../src/main/services/modules'
import { commitImport, previewImport } from '../../src/main/services/quizzes'
import { classifyImage, normaliseAssetPath, resolveImage } from '../../src/shared/assets'
import { freshDb, tmpDir } from './helpers'

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const PNG2 = Buffer.concat([PNG, Buffer.from([0])])
const CSV = [
  'question,option_a,option_b,type,correct,image',
  '"Which is a tree? ![graph](images/q.png)",![a](images/a.png),Neither,single,A,images/fig.png'
].join('\n')

async function zipOf(files: Record<string, string | Buffer>): Promise<Uint8Array> {
  const z = new JSZip()
  for (const [name, data] of Object.entries(files)) z.file(name, data)
  return z.generateAsync({ type: 'uint8array' })
}

describe('image paths', () => {
  it('normalises paths and refuses ones that leave the folder', () => {
    expect(normaliseAssetPath('./images\\a%20b.png')).toBe('images/a b.png')
    expect(normaliseAssetPath('images/../a.png')).toBe('a.png')
    expect(normaliseAssetPath('../a.png')).toBeNull()
  })

  it('classifies sources', () => {
    expect(classifyImage('https://x.org/a.png').kind).toBe('url')
    expect(classifyImage(`data:image/png;base64,${PNG.toString('base64')}`).kind).toBe('data')
    expect(classifyImage('data:text/html;base64,PGI+').kind).toBe('invalid')
    expect(classifyImage('javascript:alert(1)').kind).toBe('invalid')
    expect(classifyImage('images/a.png')).toEqual({ kind: 'path', src: 'images/a.png', path: 'images/a.png' })
  })

  it('resolves a relative image only through the bundled images', () => {
    expect(resolveImage('./images/a.png', { 'images/a.png': 'data:image/png;base64,AA==' })).toBe('data:image/png;base64,AA==')
    expect(resolveImage('images/b.png', {})).toBeNull()
    expect(resolveImage('javascript:alert(1)', {})).toBeNull()
  })
})

describe('unpackQuizZip', () => {
  it('finds the CSV and keys images by their path relative to it', async () => {
    const b = await unpackQuizZip(
      await zipOf({ 'exam/mock.csv': CSV, 'exam/images/q.png': PNG, 'exam/images/a.png': PNG, 'exam/notes.txt': 'x', '__MACOSX/exam/._mock.csv': 'junk', 'other.png': PNG }),
      'mock.zip'
    )
    expect(b.filename).toBe('mock.csv')
    expect(b.text).toBe(CSV)
    expect(Object.keys(b.assets).sort()).toEqual(['images/a.png', 'images/q.png'])
    expect(b.assets['images/a.png']).toBe(`data:image/png;base64,${PNG.toString('base64')}`)
  })

  it('explains a .zip without exactly one CSV, or that is not a zip', async () => {
    await expect(unpackQuizZip(await zipOf({ 'a.png': PNG }), 'x.zip')).rejects.toThrow(/no \.csv/)
    await expect(unpackQuizZip(await zipOf({ 'a.csv': CSV, 'b.csv': CSV }), 'x.zip')).rejects.toThrow(/2 CSV files/)
    await expect(unpackQuizZip(new Uint8Array([1, 2, 3]), 'x.zip')).rejects.toThrow(/not a \.zip/)
  })

  it('refuses an image over the size limit', async () => {
    await expect(unpackQuizZip(await zipOf({ 'q.csv': CSV, 'images/big.png': Buffer.alloc(6 * 1024 * 1024) }), 'x.zip')).rejects.toThrow(/at most 5 MB/)
  })
})

describe('readCsvWithImages', () => {
  it('reads the images the CSV refers to from its folder, and nothing outside it', () => {
    const root = tmpDir()
    const dir = path.join(root, 'quiz')
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'images', 'q.png'), PNG)
    fs.writeFileSync(path.join(dir, 'images', 'unused.png'), PNG)
    fs.writeFileSync(path.join(root, 'secret.png'), PNG)
    fs.symlinkSync(path.join(root, 'secret.png'), path.join(dir, 'images', 'a.png'))
    fs.writeFileSync(path.join(dir, 'mock.csv'), CSV)
    const b = readCsvWithImages(path.join(dir, 'mock.csv'))
    expect(b.filename).toBe('mock.csv')
    expect(Object.keys(b.assets)).toEqual(['images/q.png'])
  })
})

describe('importing with images', () => {
  async function bundle(extra: Record<string, Buffer> = {}) {
    return unpackQuizZip(await zipOf({ 'mock.csv': CSV, 'images/q.png': PNG, 'images/a.png': PNG, 'images/fig.png': PNG, ...extra }), 'mock.zip')
  }

  it('reports missing images in the preview with row and column', async () => {
    const { db } = freshDb()
    const m = createModule(db, { name: 'Graphs', code: null, colour: 'teal', description: null })
    const b = await bundle()
    delete b.assets['images/a.png']
    const p = previewImport(db, m.id, b.filename, b.text, b.assets)
    expect(p.ok).toBe(false)
    expect(p.errors).toEqual([expect.objectContaining({ row: 2, column: 'option_a' })])
    const bare = previewImport(db, m.id, b.filename, b.text)
    expect(bare.errors.map((e) => e.column).sort()).toEqual(['image', 'option_a', 'question'])
  })

  it('stores the images used, serves them with sessions and results, and hashes them', async () => {
    const { db } = freshDb()
    const m = createModule(db, { name: 'Graphs', code: null, colour: 'teal', description: null })
    const b = await bundle({ 'images/unused.png': PNG })
    const p = previewImport(db, m.id, b.filename, b.text, b.assets)
    expect(p.errors).toEqual([])
    expect(Object.keys(p.assets).sort()).toEqual(['images/a.png', 'images/fig.png', 'images/q.png'])
    const r = commitImport(db, { moduleId: m.id, filename: b.filename, text: b.text, assets: b.assets, title: 'Trees', mode: 'new', targetQuizId: null })
    expect(db.prepare('SELECT path, mime FROM quiz_assets ORDER BY path').all()).toEqual([
      { path: 'images/a.png', mime: 'image/png' },
      { path: 'images/fig.png', mime: 'image/png' },
      { path: 'images/q.png', mime: 'image/png' }
    ])
    const a = attempts.startAttempt(db, { quizId: r.quizId, settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' }, practiceFromAttemptId: null, replaceInProgress: false })
    const s = attempts.getSession(db, a)
    expect(s.questions[0].image).toBe('images/fig.png')
    expect(Object.keys(s.assets).sort()).toEqual(['images/a.png', 'images/fig.png', 'images/q.png'])

    // Same CSV, same images: a duplicate. A changed image: a new version.
    expect(previewImport(db, m.id, b.filename, b.text, b.assets).duplicateOf).not.toBeNull()
    const changed = { ...b.assets, 'images/q.png': `data:image/png;base64,${PNG2.toString('base64')}` }
    expect(previewImport(db, m.id, b.filename, b.text, changed).duplicateOf).toBeNull()
  })

  it('hashes a CSV without images exactly as before', async () => {
    const { db } = freshDb()
    const m = createModule(db, { name: 'Plain', code: null, colour: 'teal', description: null })
    const text = 'question,option_a,option_b,type,correct\nQ?,a,b,single,A\n'
    const { createHash } = await import('node:crypto')
    expect(previewImport(db, m.id, 'q.csv', text).sha256).toBe(createHash('sha256').update(text.replace(/\n+$/, ''), 'utf8').digest('hex'))
  })

  it('syncs the images with their quiz version', async () => {
    const { db: home } = freshDb()
    const { db: laptop } = freshDb()
    const m = createModule(laptop, { name: 'Graphs', code: null, colour: 'teal', description: null })
    const b = await bundle()
    commitImport(laptop, { moduleId: m.id, filename: b.filename, text: b.text, assets: b.assets, title: 'Trees', mode: 'new', targetQuizId: null })
    mergeInto(home, laptop)
    expect(home.prepare('SELECT COUNT(*) FROM quiz_assets').pluck().get()).toBe(3)
    const data = home.prepare(`SELECT data FROM quiz_assets WHERE path = 'images/q.png'`).pluck().get() as Buffer
    expect(Buffer.from(data).equals(PNG)).toBe(true)
    // Combining again adds nothing twice.
    mergeInto(home, laptop)
    expect(home.prepare('SELECT COUNT(*) FROM quiz_assets').pluck().get()).toBe(3)
  })
})

describe('the images-and-every-type prompt', () => {
  it('a .zip made as the prompt asks (the CSV, images/, tally.json) imports with its picture and settings', async () => {
    const { FULL_EXAMPLE, FULL_EXAMPLE_SVG } = await import('../../src/shared/prompts')
    const zip = await zipOf({ 'graph-theory.csv': FULL_EXAMPLE, 'images/graph.svg': FULL_EXAMPLE_SVG, 'tally.json': '{"scoring": "partial"}' })
    const b = await unpackQuizZip(zip, 'quiz.zip')
    expect(b.filename).toBe('graph-theory.csv')
    expect(b.settings?.name).toBe('tally.json')
    const { db } = freshDb()
    const m = createModule(db, { name: 'Revision', code: null, colour: 'teal', description: null })
    const p = previewImport(db, m.id, b.filename, b.text, b.assets, { settings: b.settings })
    expect(p.errors).toEqual([])
    expect(Object.keys(p.assets)).toEqual(['images/graph.svg'])
    expect(p.fileSettings).toEqual({ scoring: 'moodle' })
    expect(p.suggestedTitle).toBe('Graph theory')
    const r = commitImport(db, { moduleId: m.id, filename: b.filename, text: b.text, assets: b.assets, title: 'Revision', mode: 'new', targetQuizId: null })
    expect(db.prepare('SELECT path, mime FROM quiz_assets').all()).toEqual([{ path: 'images/graph.svg', mime: 'image/svg+xml' }])
    expect(db.prepare('SELECT question_count FROM quiz_versions WHERE quiz_id = ?').pluck().get(r.quizId)).toBe(6)
  })
})
