import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, dataDirOf, launch, newEnv, setupDefault, stubOpenDialog, type Running } from './harness'
import type { DocMark } from '../../src/shared/types'

const PAGE = '.page[data-page-number="1"] .textLayer'

async function call<T>(page: Page, channel: string, req: unknown): Promise<T> {
  return page.evaluate(([c, r]) => (window as unknown as { tally: { invoke: (c: string, r: unknown) => Promise<T> } }).tally.invoke(c as string, r), [channel, req])
}
const notes = async (page: Page, materialId = 1): Promise<string[]> => (await call<DocMark[]>(page, 'marks:list', { materialId })).map((m) => `${m.text}: ${m.note}`)

async function ready(page: Page): Promise<void> {
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator(PAGE)).toContainText('Osmosis')
  await page.waitForTimeout(500)
}

/** Drag over some words on the first page. */
async function select(page: Page, words: string): Promise<void> {
  const b = await page.evaluate(
    ([sel, w]) => {
      const walk = document.createTreeWalker(document.querySelector(sel) as Element, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const i = n.data.indexOf(w)
        if (i < 0) continue
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + w.length)
        const { left, right, top, height } = r.getBoundingClientRect()
        return { left, right, y: top + height / 2 }
      }
      throw new Error(`not on the page: ${w}`)
    },
    [PAGE, words]
  )
  await page.mouse.move(b.left + 0.5, b.y)
  await page.mouse.down()
  await page.mouse.move(b.right - 0.5, b.y, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByTestId('mark-menu')).toBeVisible()
}

async function startNote(page: Page, words: string, note: string): Promise<void> {
  await select(page, words)
  await page.getByTestId('mark-note').click()
  await expect(page.getByLabel('Note', { exact: true })).toBeFocused()
  await page.keyboard.type(note)
}

async function addPdf(r: Running, dir: string, name: string, text: string): Promise<void> {
  const pdf = await r.app.evaluate(async ({ BrowserWindow }, t) => {
    const w = new BrowserWindow({ show: false })
    await w.loadURL(`data:text/html,${encodeURIComponent(`<h1>Osmosis</h1><p>${t}</p>`)}`)
    const b = await w.webContents.printToPDF({})
    w.destroy()
    return b.toString('base64')
  }, text)
  const file = path.join(dir, `${name}.pdf`)
  fs.writeFileSync(file, Buffer.from(pdf, 'base64'))
  await stubOpenDialog(r.app, file)
  await r.page.getByTestId('add-materials').click()
  await expect(r.page.getByTestId('materials').getByRole('link', { name, exact: true })).toBeVisible()
}

test('notes on a material are never lost, and stay with their own document', async () => {
  const env = newEnv()
  const cli = path.resolve(__dirname, '..', 'fake-claude-code.mjs')
  const extra = { TALLY_CLAUDE_CLI: cli, FAKE_CLAUDE_DELAY: '3000' }
  let r = await launch(env, extra)
  let { page } = r
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  await addPdf(r, env.root, 'Lecture 1', 'Water crosses a membrane. It needs no energy. Salt stays behind.')
  await addPdf(r, env.root, 'Lecture 2', 'Mitochondria make most of the ATP in a cell.')

  // Closing the window straight after typing keeps the note.
  await page.evaluate(() => (location.hash = '#/view/material/1'))
  await ready(page)
  await startNote(page, 'crosses a membrane', 'typed, then closed')
  const shut = page.waitForEvent('close')
  const gone = r.app.waitForEvent('close')
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => undefined)
  await shut
  // On a Mac, Tally stays open without a window.
  if (process.platform === 'darwin') await r.app.evaluate(({ app }) => app.quit()).catch(() => undefined)
  await gone
  r = await launch(env, extra)
  page = r.page
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  expect(await notes(page)).toEqual(['crosses a membrane: typed, then closed'])

  // The same words noted on another computer too: undoing a delete brings back both notes.
  const [first] = await call<DocMark[]>(page, 'marks:list', { materialId: 1 })
  await call(page, 'marks:add', { materialId: 1, page: 1, text: first.text, rects: first.rects, colour: 'pink', note: 'from the laptop' })
  await page.evaluate(() => (location.hash = '#/view/material/1'))
  await ready(page)
  const box = await page.locator('.mark-layer i').first().boundingBox()
  await page.mouse.click(box!.x + 8, box!.y + box!.height / 2)
  await page.getByTestId('mark-delete').click()
  await expect.poll(() => notes(page)).toEqual([])
  await page.getByTestId('mark-undo').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await notes(page)).sort()).toEqual(['crosses a membrane: from the laptop', 'crosses a membrane: typed, then closed'])

  // Deleted on another computer while its note is being written: the note is kept.
  await startNote(page, 'needs no energy', 'half')
  await expect.poll(() => notes(page)).toContain('needs no energy: half')
  const half = (await call<DocMark[]>(page, 'marks:list', { materialId: 1 })).find((m) => m.note === 'half')
  await call(page, 'marks:remove', { id: half!.id })
  await page.keyboard.type(' and whole')
  await page.keyboard.press('Control+Enter')
  await expect.poll(async () => (await notes(page)).some((n) => n === 'needs no energy: half and whole')).toBe(true)

  // Beside the results, an answer that arrives after another source was opened stays out of it.
  const csv = path.join(env.root, 'q.csv')
  fs.writeFileSync(
    csv,
    'question,option_a,option_b,type,correct,marks,explanation,topic,source\nWhat crosses?,Water,Salt,single,A,1,,Osmosis,"Lecture 1, page 1"\nWhat makes ATP?,Nucleus,Mitochondria,single,B,1,,Cells,"Lecture 2, page 1"'
  )
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').click()
  await page.keyboard.press('b')
  await expect(page.getByTestId('option-B')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Enter')
  await expect(page.locator('.question-n')).toHaveText(/^Question 2 of 2$/)
  await page.keyboard.press('b')
  await expect(page.getByTestId('option-B')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Enter')
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('result-pct')).toBeVisible()
  await call(page, 'marks:add', { materialId: 2, page: 1, text: 'Mitochondria', rects: [{ x: 0.1, y: 0.1, w: 0.1, h: 0.02 }], colour: 'green', note: '' })
  // A question's source is looked up as it comes near the view, which on a small screen takes scrolling.
  await page.getByTestId('explain-similar').first().scrollIntoViewIfNeeded()
  await expect(page.getByTestId('open-source')).toHaveCount(2)
  await page.getByTestId('open-source').first().click()
  await ready(page)
  await select(page, 'Salt stays')
  await page.getByTestId('mark-ask').click()
  await page.getByTestId('ask-explain').click()
  await expect(page.getByTestId('ask-task-busy')).toBeVisible()
  await page.getByTestId('open-source').last().click()
  await expect(page.locator(PAGE)).toContainText('Mitochondria')
  await expect(page.locator('.mark-layer .mark')).toHaveCount(1)
  await expect.poll(async () => (await call<DocMark[]>(page, 'marks:list', { materialId: 1 })).some((m) => m.answer), { timeout: 15_000 }).toBe(true)
  await page.waitForTimeout(500)
  await expect(page.locator('.mark-layer .mark')).toHaveCount(1)
  await expect(page.locator('.mark-layer .mark')).toHaveClass(/mark-green/)

  // Without the original file, as after syncing, the notes are on its text.
  for (const f of fs.readdirSync(dataDirOf(env), { recursive: true, encoding: 'utf8' })) if (f.endsWith('.pdf')) fs.unlinkSync(path.join(dataDirOf(env), f))
  await page.evaluate(() => (location.hash = '#/view/material/1'))
  await expect(page.getByTestId('text-viewer')).toBeVisible()
  await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('mark-noted') ?? [])].map(String))).toContain('needs no energy')
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
