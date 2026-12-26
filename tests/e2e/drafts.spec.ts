import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

const CSV = 'question,option_a,option_b,option_c,type,correct,hint\nWhich bond joins two amino acids?,Peptide,Glycosidic,Ester,single,A,Think of proteins.\nWhich are proteins?,Insulin,Starch,Haemoglobin,multi,A;C,Two of them.'

// Quizzes that wait: one from Claude and one saved from New quiz, kept, renamed, discarded and added.
test('Drafts: a quiz can wait in its module until it is added', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env) })
  const { page } = r
  page.setDefaultTimeout(10_000)
  const shots = process.env.TALLY_SHOTS
  if (shots) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false })
  }
  const shot = async (name: string): Promise<void> => {
    if (!shots) return
    await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 9000 }).catch(() => undefined)
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(shots, `dr-${name}.png`) })
  }
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  const drafts = page.getByTestId('drafts')
  const rows = page.getByTestId('draft-row')
  const cards = page.locator('.quiz-card')
  await expect(page.getByTestId('quizzes')).toBeVisible()
  await expect(drafts).toHaveCount(0)

  // New quiz: import a file, but keep it for later.
  const file = path.join(env.root, 'Proteins.csv')
  const toNewQuiz = async (): Promise<void> => {
    await page.getByRole('link', { name: 'New quiz' }).last().click()
    await page.getByTestId('method-file').click()
    fs.writeFileSync(file, CSV)
    await stubOpenDialog(r.app, file)
    await page.getByTestId('choose-csv').click()
    await expect(page.getByTestId('save-draft')).toBeVisible()
  }
  await toNewQuiz()
  await page.getByTestId('save-draft').scrollIntoViewIfNeeded()
  await shot('1-new-quiz')
  await page.getByTestId('save-draft').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Biology' })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Saved by you today')
  await expect(cards).toHaveCount(0)

  // The same quiz isn't saved twice.
  await toNewQuiz()
  await page.getByTestId('save-draft').click()
  await expect(page.locator('#main')).toContainText('already in Drafts as “Proteins”')

  // One from Claude opens the section by itself, even after it was folded away.
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.locator('#main').getByRole('link', { name: /Biology/ }).first().click()
  const toggle = page.getByTestId('drafts-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(rows.first()).toBeHidden()
  await page.getByTestId('make-quiz').click()
  await page.getByRole('dialog').getByLabel('What should it cover?').fill('Osmosis')
  await page.getByRole('dialog').getByTestId('make-quiz-start').click()
  await expect(rows).toHaveCount(2, { timeout: 30_000 })
  if (await page.getByRole('dialog').isVisible()) await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(rows.first()).toContainText('Written by Claude today')

  // Look through it, rename it, and leave it for later.
  await rows.filter({ hasText: 'Proteins' }).getByTestId('draft-review').click()
  const review = page.getByRole('dialog')
  await expect(review).toContainText('Which bond joins two amino acids?')
  await shot('3-review')
  await review.getByLabel('Title').fill('Protein bonds')
  await review.getByTestId('draft-keep').click()
  await expect(rows.filter({ hasText: 'Protein bonds' })).toBeVisible()
  await expect(cards).toHaveCount(0)

  // Add it.
  await rows.filter({ hasText: 'Protein bonds' }).getByTestId('draft-review').click()
  await review.getByTestId('draft-add').click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Protein bonds')
  await expect(rows).toHaveCount(1)

  if (shots) {
    fs.writeFileSync(file, CSV.replace('two amino acids', 'amino acids'))
    // A second of one's own, for the photo of the list.
    await page.evaluate((text) => window.tally.invoke('modules:list', { includeArchived: false }).then((m) => window.tally.invoke('drafts:save', { moduleId: (m as unknown as { data?: { id: number }[] }).data?.[0]?.id ?? (m as unknown as { id: number }[])[0].id, title: 'Enzymes', text })), CSV.replace('two amino acids', 'amino acids'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(rows).toHaveCount(2)
  }
  await drafts.scrollIntoViewIfNeeded()
  await shot('2-section')
  await toggle.click()
  await shot('4-folded')
  await toggle.click()

  // Discarding asks first.
  const last = rows.last()
  await last.getByRole('button', { name: /^Discard/ }).click()
  await shot('5-discard')
  await last.getByRole('button', { name: 'Keep' }).click()
  for (let n = await rows.count(); n > 0; n--) {
    await rows.first().getByRole('button', { name: /^Discard/ }).click()
    await rows.first().getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(rows).toHaveCount(n - 1)
  }
  await expect(drafts).toHaveCount(0)

  await page.evaluate(() => (location.hash = '#/settings'))
  const model = page.getByLabel('Model: Study packs')
  await model.selectOption({ label: 'Latest Opus' })
  await model.scrollIntoViewIfNeeded()
  await expect(model).toHaveValue('opus')
  await shot('6-models')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
