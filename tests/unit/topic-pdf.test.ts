import { describe, expect, it, vi } from 'vitest'

const windows: string[] = []
vi.mock('electron', () => ({ app: { getVersion: () => '9.9.9' } }))
vi.mock('../../src/main/window', () => ({
  createPrintWindow: (hash: string) => {
    windows.push(hash)
    return {
      isDestroyed: () => false,
      destroy: () => undefined,
      webContents: { executeJavaScript: async () => 'ready', printToPDF: async () => Buffer.from('%PDF-topic') }
    }
  }
}))

import { adopt } from '../../src/main/context'
import { createModule } from '../../src/main/services/modules'
import { topicPdf } from '../../src/main/services/packPdf'
import * as topics from '../../src/main/services/topicPacks'
import { freshDb } from './helpers'

const content = {
  overview: 'o',
  outcomes: ['a', 'b'],
  explain: Array(3).fill({ title: 't', body: 'b', terms: [], diagram: null, remember: null, source: null }),
  examples: [{ title: 't', question: 'q', steps: ['s'], answer: 'a', diagram: null }],
  questions: Array(2).fill({ question: 'q', marks: null, diagram: null, solution: 's', answer: 'a' }),
  recap: ['a', 'b']
}

describe('a topic pack as a PDF', () => {
  it('prints the print-topic page once and names the file after the pack', async () => {
    const { db, dir } = freshDb()
    adopt(db, dir, false)
    const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
    const request = { moduleId, topic: 'Enzymes', materialIds: [], length: 'short' as const, instructions: '', question: null }
    const { id } = topics.save(db, { request, title: 'Enzymes: rates?', content, source: 'Claude' })
    const first = await topicPdf(id)
    await topicPdf(id)
    expect(windows).toEqual([`#/print-topic/${id}`])
    expect(first).toMatchObject({ filename: 'Enzymes rates (slides).pdf', moduleName: 'Biology', title: 'Enzymes: rates?' })
    expect(Buffer.from(first.pdf).toString()).toBe('%PDF-topic')
  })

  it('will not show saved content with an unsafe drawing, as another computer might send', () => {
    const { db } = freshDb()
    const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
    const bad = { ...content, explain: content.explain.map((s) => ({ ...s, diagram: { svg: '<svg viewBox="0 0 1 1"><script>x</script></svg>', alt: 'x' } })) }
    db.prepare('INSERT INTO topic_packs (module_id, title, topic, request_json, content_json, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(moduleId, 't', 't', '{}', JSON.stringify(bad), 'Claude', '2026-01-01')
    expect(() => topics.get(db, 1)).toThrow(/damaged/)
  })
})
