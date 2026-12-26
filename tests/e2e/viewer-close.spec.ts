import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// Leaving a document while its pages are still being fetched is nothing to report.
test('a document can be closed while its pages are still being fetched', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  page.setDefaultTimeout(10_000)
  await setupDefault(page)
  const pdf = await r.app.evaluate(async ({ BrowserWindow }) => {
    const w = new BrowserWindow({ show: false })
    await w.loadURL(`data:text/html,${encodeURIComponent(Array.from({ length: 12 }, (_, i) => `<section style="break-after:page"><h1>Slide ${i + 1}</h1></section>`).join(''))}`)
    const b = await w.webContents.printToPDF({})
    w.destroy()
    return b.toString('base64')
  })
  const file = path.join(env.root, 'Slides.pdf')
  fs.writeFileSync(file, Buffer.from(pdf, 'base64'))
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  await stubOpenDialog(r.app, file)
  await page.getByTestId('add-materials').click()
  const doc = (await page.getByTestId('materials').getByRole('link', { name: 'Slides', exact: true }).getAttribute('href'))!

  // Leave as page 9 is asked for, and hold back the replies until the document has gone.
  await page.evaluate(() => {
    const hold = window as unknown as { leaving: boolean; left: number }
    hold.leaving = true
    hold.left = 0
    const { addEventListener: add, postMessage: post } = Worker.prototype
    Worker.prototype.addEventListener = function (this: Worker, type: string, f: (e: Event) => void, o?: AddEventListenerOptions) {
      add.call(this, type, type === 'message' ? (e: Event) => (hold.leaving ? setTimeout(() => f.call(this, e), 150) : f.call(this, e)) : f, o)
    } as typeof add
    Worker.prototype.postMessage = function (this: Worker, m: { action?: string; data?: { pageIndex?: number } }, ...rest: [StructuredSerializeOptions?]) {
      if (hold.leaving && m.action === 'GetPage' && m.data?.pageIndex === 8) {
        hold.left++
        location.hash = '#/modules'
      }
      post.call(this, m, ...rest)
    } as typeof post
  })
  for (let i = 1; i <= 3; i++) {
    await page.evaluate((h) => (location.hash = `${h}?page=9`), doc)
    await expect.poll(() => page.evaluate(() => (window as unknown as { left: number }).left)).toBe(i)
    await expect(page.getByTestId('pdf-viewer')).toHaveCount(0)
    await page.waitForTimeout(600)
  }
  expect(r.consoleErrors).toEqual([])

  // And it still opens properly.
  await page.evaluate(() => ((window as unknown as { leaving: boolean }).leaving = false))
  await page.evaluate((h) => (location.hash = `${h}?page=9`), doc)
  await expect(page.locator('.page[data-page-number="9"] canvas').first()).toBeVisible()
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
