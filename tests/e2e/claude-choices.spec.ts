import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// Choosing Claude's model and instructions, seeing it at work from any page, and reading the
// source in a window of its own. A stand-in plays Claude Code and logs what it was given.
test('a model and instructions for each task, progress in the sidebar, and the source in its own window', async () => {
  test.setTimeout(120_000)
  const env = newEnv()
  const log = path.join(env.root, 'claude.log')
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env), FAKE_CLAUDE_DELAY: '3000', FAKE_CLAUDE_LOG: log })
  const { page } = r
  page.setDefaultTimeout(10_000)
  const shots = process.env.TALLY_SHOTS
  const crisp = async (p: Page, width: number, height: number): Promise<void> => {
    if (!shots) return
    const cdp = await p.context().newCDPSession(p)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  }
  const shot = async (name: string, p: Page = page): Promise<void> => {
    if (shots) await p.screenshot({ path: path.join(shots, `cc-${name}.png`) })
  }
  const runs = (): { task: string; model: string; system: string }[] =>
    fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  await crisp(page, 1280, 860)
  await setupDefault(page)

  // A quiz that cites a three-page PDF, answered wrongly.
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
  await expect(page.getByTestId('materials').getByRole('link', { name: 'Lecture 3', exact: true })).toBeVisible()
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
  await page.getByTestId('start-quiz').click()
  await page.keyboard.press('b')
  await expect(page.getByTestId('option-B')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Enter')
  await expect(page.locator('.question-n')).toHaveText(/^Question 2 of 2$/)
  await page.keyboard.press('a')
  await expect(page.getByTestId('option-A')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Enter')
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('explain-similar').first()).toBeVisible()
  const result = await page.evaluate(() => location.hash)

  // Settings: a model that doesn't exist for study packs, and Opus with instructions for mistakes.
  await page.evaluate(() => (location.hash = '#/settings/claude'))
  const row = (kind: string) => page.getByTestId(`claude-task-${kind}`)
  await row('explain').getByRole('combobox').selectOption({ label: 'Opus 5.6' })
  await row('quiz').getByRole('combobox').selectOption({ label: 'Sonnet 5.6' })
  await row('explain').getByRole('button', { name: 'Add instructions' }).click()
  await row('explain').getByRole('textbox').fill('Start with an everyday analogy.\nThen give the exam wording, in 100% "plain" English.')
  await row('explain').scrollIntoViewIfNeeded()
  await page.waitForTimeout(shots ? 7000 : 0)
  await shot('1-settings')
  await row('explain').getByRole('button', { name: 'Save' }).click()
  await expect(row('explain')).toContainText('Start with an everyday analogy.')
  await row('pack').getByRole('combobox').selectOption({ label: 'Another model…' })
  await row('pack').getByLabel('Model name').fill('two words')
  await row('pack').getByRole('button', { name: 'Use this model' }).click()
  await expect(page.getByText('That isn’t a model name.')).toBeVisible()
  await row('pack').getByLabel('Model name').fill('no-such-model')
  await row('pack').getByRole('button', { name: 'Use this model' }).click()

  // Everything chosen is kept.
  await page.evaluate(() => (location.hash = '#/help'))
  await page.evaluate(() => (location.hash = '#/settings/claude'))
  await expect(row('explain').getByRole('combobox')).toHaveValue('claude-opus-5-6')
  await expect(row('pack').getByLabel('Model name')).toHaveValue('no-such-model')

  // Explaining uses them, and the ring follows from page to page.
  await page.evaluate((h) => (location.hash = h), result)
  await page.getByRole('button', { name: 'Explain with Claude' }).first().click()
  const ring = page.getByTestId('sidebar-claude')
  await expect(ring).toContainText('Explaining')
  await expect(ring).toContainText(/0:0[1-9]/)
  await shot('2-working')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Modules', exact: true }).click()
  await expect(ring).toBeVisible()
  await shot('3-other-page')
  await expect(ring).toHaveCount(0, { timeout: 20_000 })
  expect(runs()[0]).toMatchObject({ task: './fake-claude/mistake.mjs', model: 'claude-opus-5-6' })
  expect(runs()[0].system).toContain('Start with an everyday analogy.\nThen give the exam wording, in 100% "plain" English.')

  // Follow-ups turn the explanation into a conversation.
  await page.evaluate((h) => (location.hash = h), result)
  const chat = page.getByTestId('mistake-chat')
  const send = page.getByTestId('mistake-send')
  await expect(chat).toContainText('Why your answer was wrong')
  await page.waitForTimeout(shots ? 7000 : 0)
  await page.getByTestId('mistake-follow-up').scrollIntoViewIfNeeded()
  await expect(send).toBeDisabled()
  await shot('8-chat-start')
  await page.getByTestId('mistake-follow-up').fill('Can you explain osmosis with an everyday example?')
  await page.keyboard.press('Enter')
  await expect(chat).toContainText('Claude is thinking')
  await expect(page.getByTestId('mistake-follow-up')).toHaveValue('')
  await expect(ring).toContainText('Answering')
  await shot('9-chat-thinking')
  // Leaving and coming back while it is answered.
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.evaluate((h) => (location.hash = h), result)
  await expect(chat).toContainText('Can you explain osmosis')
  await expect(page.getByTestId('mistake-answer')).toHaveCount(1, { timeout: 15_000 })
  await expect(chat).toContainText('(Question 1.)')
  await page.getByTestId('mistake-follow-up').fill('Why can’t salt move too?')
  await send.click()
  await expect(page.getByTestId('mistake-answer')).toHaveCount(2, { timeout: 15_000 })
  // The newest question is scrolled to, with its answer.
  await expect(chat.locator('table')).toBeInViewport({ ratio: 0.9 })
  await page.getByTestId('mistake-follow-up').scrollIntoViewIfNeeded()
  await page.waitForTimeout(shots ? 6000 : 0)
  await shot('10-chat')
  // Stopping gives the question back.
  await page.getByTestId('mistake-follow-up').fill('One more?')
  await page.keyboard.press('Enter')
  await page.getByTestId('mistake-text').getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByTestId('mistake-follow-up')).toHaveValue('One more?')
  await expect(page.getByTestId('mistake-answer')).toHaveCount(2)
  await expect.poll(() => ring.allTextContents()).toEqual([])
  // Claude itself has stopped too: left alone it would have finished by now.
  await page.waitForTimeout(4000)
  expect(fs.readFileSync(`${log}.answers`, 'utf8')).toBe('done\ndone\n')
  expect(runs()[1]).toMatchObject({ task: './fake-claude/followUp.mjs', model: 'claude-opus-5-6' })
  expect(runs()[1].system).toContain('everyday analogy')

  // A failure says why, and stays until it is dismissed.
  await page.evaluate((h) => (location.hash = h), result)
  await page.getByTestId('attempt-pack-make').click()
  await expect(ring).toContainText('Study pack failed')
  await expect(ring).toContainText('Choose another in Settings')
  await page.waitForTimeout(shots ? 7500 : 0)
  await shot('4-failed')
  await ring.getByRole('button', { name: 'Dismiss' }).click()
  await expect(ring).toHaveCount(0)
  expect(runs().at(-1)).toMatchObject({ model: 'no-such-model', system: '' })

  // The source, beside the results, then in a window of its own at the same page.
  await page.getByTestId('open-source').first().click()
  const panel = page.getByTestId('source-panel')
  await expect(panel.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  await shot('5-panel')
  const opened = r.app.waitForEvent('window')
  await panel.getByTestId('viewer-window').click()
  const own = await opened
  own.setDefaultTimeout(10_000)
  await expect(own.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  expect(await own.evaluate(() => location.hash)).toMatch(/page=2&find=/)
  await expect(own.locator('.textLayer .highlight').first()).toBeVisible()
  await expect(own).toHaveTitle('Lecture 3')
  await expect(own.getByTestId('viewer-back')).toHaveCount(0)
  await expect(own.getByTestId('viewer-window')).toHaveCount(0)
  await expect(panel).toHaveCount(0)
  expect(await page.evaluate(() => location.hash)).toBe(result)
  await own.waitForTimeout(800)
  await expect(own.locator('.textLayer .highlight').first()).toBeVisible()
  await crisp(own, 820, 900)
  await own.waitForTimeout(shots ? 500 : 0)
  await shot('6-own-window', own)
  await shot('7-main-beside')

  // Another question's source goes to the same window.
  await page.getByTestId('open-source').last().click()
  await panel.getByTestId('viewer-window').click()
  await expect.poll(() => own.evaluate(() => location.hash)).toContain('page=3')
  // Its links open in the main window, and it stays on its document.
  await own.getByRole('link', { name: 'Biology' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Biology' })).toBeVisible()
  expect(await own.evaluate(() => location.hash)).toContain('#/view/material/')
  await expect(own.getByTestId('pdf-viewer')).toBeVisible()
  // The theme is the app's.
  await page.evaluate(() => (location.hash = '#/settings'))
  await page.getByText('Dark', { exact: true }).click()
  await expect(own.locator('html')).toHaveAttribute('data-theme', 'dark')

  expect(r.consoleErrors).toEqual([])
  // Closing the main window closes it too.
  const gone = own.waitForEvent('close')
  await page.close()
  await gone
  await close(r).catch(() => undefined)
})
