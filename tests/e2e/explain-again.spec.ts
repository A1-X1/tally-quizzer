import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, fakeClaude, launch, newEnv, type Running } from './harness'
import { seedRealistic } from './seed'

test('a conversation about a mistake is still there after Tally closes, and quitting stops Claude', async () => {
  const env = newEnv()
  seedRealistic(env.userData, env.documents, 'light')
  const log = path.join(env.root, 'claude.log')
  const start = (): Promise<Running> => launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env), FAKE_CLAUDE_DELAY: '3000', FAKE_CLAUDE_LOG: log })
  const answers = (): string => fs.readFileSync(`${log}.answers`, 'utf8')

  let r = await start()
  await r.page.evaluate(() => (location.hash = '#/history'))
  await r.page.locator('#main a[href^="#/result/"]').first().click()
  await r.page.getByRole('button', { name: 'Explain with Claude' }).first().click()
  await r.page.getByTestId('mistake-follow-up').fill('Can you give an example?', { timeout: 15_000 })
  await r.page.keyboard.press('Enter')
  await expect(r.page.getByTestId('mistake-answer')).toHaveCount(1, { timeout: 15_000 })
  const result = await r.page.evaluate(() => location.hash)
  await close(r)

  r = await start()
  await r.page.evaluate((h) => (location.hash = h), result)
  await expect(r.page.getByTestId('mistake-chat')).toContainText('Why your answer was wrong')
  await expect(r.page.getByTestId('mistake-chat')).toContainText('Can you give an example?')
  await expect(r.page.getByTestId('mistake-answer')).toContainText('crowded room')
  // Coming back starts nothing: one run explained it, one answered.
  expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(2)

  // Quit while Claude is answering. Left alone, it would finish in the background.
  await r.page.getByTestId('mistake-follow-up').fill('Another one?')
  await r.page.keyboard.press('Enter')
  await expect.poll(() => fs.readFileSync(log, 'utf8').trim().split('\n').length).toBe(3)
  await close(r)
  await new Promise((resolve) => setTimeout(resolve, 4500))
  expect(answers()).toBe('done\n')
})
