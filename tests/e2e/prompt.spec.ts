import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { expect, test } from '@playwright/test'
import { FULL_EXAMPLE, FULL_EXAMPLE_SVG } from '../../src/shared/prompts'
import { close, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// The "Images and every type" prompt in Help, and a .zip made the way it asks: the CSV, its
// images folder and a tally.json settings file. The quiz imports with its picture, settings and title.
test('the images-and-every-type prompt: Help shows it, and a .zip made as it asks imports', async () => {
  const r = await launch(newEnv())
  const { page, app } = r
  await setupDefault(page)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Help', exact: true }).click()
  await page.getByRole('radio', { name: 'Images and every type' }).click()
  await expect(page.getByTestId('full-prompt-saving')).toBeVisible()

  const z = new JSZip()
  z.file('graph-theory.csv', FULL_EXAMPLE)
  z.file('images/graph.svg', FULL_EXAMPLE_SVG)
  z.file('tally.json', '{"scoring": "partial"}')
  const zipPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tz-')), 'quiz.zip')
  fs.writeFileSync(zipPath, await z.generateAsync({ type: 'nodebuffer' }))

  await page.evaluate(() => {
    location.hash = '#/modules'
  })
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Revision')
  await page.getByRole('button', { name: 'Create module' }).click()
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(app, zipPath)
  await page.getByTestId('choose-csv').click()
  await expect(page.getByTestId('save-import')).toBeVisible()
  await expect(page.getByLabel('Title', { exact: false }).first()).toHaveValue('Graph theory')
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').click()
  await expect(page.locator('.question-n')).toHaveText(/^Question 1 of 7$/)
  const img = page.locator('#main img').first()
  await expect(img).toBeVisible()
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
