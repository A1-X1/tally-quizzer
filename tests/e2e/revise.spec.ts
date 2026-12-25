import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// Everything between a wrong answer and knowing better: the source page beside the result, an
// explanation, and a study pack read in the viewer. A stand-in plays Claude Code.
test('a mistake: open its source, have it explained, and make a study pack that opens in the viewer', async () => {
  const env = newEnv()
  const cli = fakeClaude(env)
  const r = await launch(env, { TALLY_CLAUDE_CLI: cli })
  const { page } = r
  const shots = process.env.TALLY_SHOTS
  const shot = async (name: string): Promise<void> => {
    if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) })
  }
  await setupDefault(page)

  // A three-page PDF, made by the app's own engine.
  const pdf = await r.app.evaluate(async ({ BrowserWindow }) => {
    const w = new BrowserWindow({ show: false })
    const body = ['Membranes keep a cell apart from its surroundings.', 'Osmosis is the net movement of water across a partially permeable membrane.', 'Mitochondria make most of the ATP in a cell.']
      .map((t, i) => `<section style="break-after:page"><h1>Slide ${i + 1}</h1><p>${t}</p></section>`)
      .join('')
    await w.loadURL(`data:text/html,${encodeURIComponent(body)}`)
    const b = await w.webContents.printToPDF({})
    w.destroy()
    return b.toString('base64')
  })
  const file = path.join(env.root, 'Lecture 3.pdf')
  fs.writeFileSync(file, Buffer.from(pdf, 'base64'))

  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  await stubOpenDialog(r.app, file)
  await page.getByTestId('add-materials').click()
  await page.getByTestId('materials').getByRole('link', { name: 'Lecture 3', exact: true }).click()
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  await expect(page.getByTestId('viewer-count')).toContainText(/[34]/)
  await expect(page.locator('.textLayer').first()).toContainText('Membranes keep a cell apart')
  await page.keyboard.press('ControlOrMeta+f')
  await page.getByLabel('Find in this document').fill('partially permeable')
  await expect(page.locator('.textLayer .highlight').first()).toBeVisible()
  await shot('1-viewer-find')
  await page.keyboard.press('Escape')
  await page.getByTestId('viewer-back').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Biology' })).toBeVisible()

  // A quiz that cites the PDF, answered wrongly.
  const csv = path.join(env.root, 'cells.csv')
  fs.writeFileSync(
    csv,
    [
      'question,option_a,option_b,option_c,type,correct,marks,explanation,topic,source',
      'What is osmosis the movement of?,Water,Salt,Sugar,single,A,2,Only water moves.,Osmosis,"Lecture 3, page 2"',
      'Which organelle makes most ATP?,Nucleus,Mitochondrion,Ribosome,single,B,1,,Cells,"Lecture 3, page 3"'
    ].join('\n')
  )
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  // No hints to offer here, which the page says rather than leaving the switch out.
  await expect(page.getByTestId('no-hints')).toBeVisible()
  await shot('0-quiz-page')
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

  // The source opens beside the question, at the page it names.
  const wrong = page.locator('.review li, li').filter({ hasText: 'What is osmosis the movement of?' }).last()
  await page.getByTestId('explain-similar').first().scrollIntoViewIfNeeded()
  await wrong.getByTestId('open-source').click()
  const source = page.getByRole('complementary', { name: /^Source:/ })
  await expect(source.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  await expect(source.getByTestId('viewer-page')).toHaveValue('2')
  await shot('2-source')
  await page.keyboard.press('Escape')
  await expect(source).toHaveCount(0)

  // Explained, with similar questions as a draft.
  if (!(await page.getByTestId('explain-similar').first().isChecked())) await page.getByTestId('explain-similar').first().check()
  await page.getByRole('button', { name: 'Explain with Claude' }).first().click()
  await expect(page.getByTestId('mistake-text')).toContainText('You chose B', { timeout: 30_000 })
  await expect(page.getByTestId('mistake-similar')).toBeVisible()
  await shot('3-explained')

  // A study pack from the module page, for every quiz.
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Biology' }).click()
  await expect(page.getByTestId('packs')).toBeVisible()
  await expect(page.getByTestId('quizzes').getByRole('button', { name: 'Make a study pack' })).toBeVisible()
  await shot('4-module-top')
  await page.getByTestId('quizzes').getByRole('button', { name: 'Make a study pack' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('pack-quizzes')).toContainText('cells', { ignoreCase: true })
  await expect(dialog.getByTestId('pack-total')).toContainText('1')
  await expect(dialog.getByRole('radio', { name: 'Ones I still get wrong' })).toBeChecked()
  await shot('4-pack-dialog')
  await dialog.getByRole('button', { name: /^Make/ }).last().click()

  // The report opens by itself, then the slides.
  await expect(page).toHaveURL(/#\/view\/pack\/\d+/, { timeout: 45_000 })
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })
  await expect(page.locator('.textLayer').first()).toContainText('Biology')
  await shot('5-report')
  await page.getByRole('link', { name: 'Slides', exact: true }).or(page.getByRole('button', { name: 'Slides', exact: true })).or(page.getByRole('radio', { name: 'Slides' })).or(page.getByRole('tab', { name: 'Slides' })).first().click()
  await expect(page).toHaveURL(/part=slides/)
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(500)
  await shot('6-slides')

  // Both drafts wait in the module.
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('link', { name: /Biology/ }).first().click()
  await expect(page.getByText('Practice from the test stand-in').first()).toBeVisible()
  await expect(page.getByText(/Like question \d of/).first()).toBeVisible()
  await expect(page.getByTestId('pack-row')).toHaveCount(1)
  await shot('7-module')
  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
