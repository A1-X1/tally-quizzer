import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { blockedRequests, close, EXAMPLE_ANSWERS, launch, newEnv, SAMPLE, stubOpenDialog, type Env, type Running } from './harness'
import { fakeGoogleEnv, startFakeGoogle } from '../fake-google'

// Two "computers": separate settings and data folders, sharing a sync folder or a fake Google Drive.

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })

async function createFolder(r: Running): Promise<void> {
  await r.page.getByRole('button', { name: /Create my data folder/ }).click()
  await r.page.getByTestId('onboarding').waitFor()
}

async function finishOnboarding(page: Page): Promise<void> {
  await page.getByTestId('skip-onboarding').click()
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
}

async function moduleWithSample(r: Running, name: string): Promise<void> {
  const { page, app } = r
  await page.evaluate(() => {
    location.hash = '#/modules'
  })
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create module' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(app, SAMPLE)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await expect(page.getByTestId('start-quiz')).toBeVisible()
}

/** Open the quiz from its module and take it. */
async function takeSample(page: Page, moduleName: string): Promise<void> {
  await page.locator('#main').getByRole('link', { name: moduleName }).first().waitFor()
  await page.locator('#main').getByRole('link', { name: moduleName }).first().click()
  await page.locator('.quiz-card').first().click()
  await page.getByTestId('start-quiz').click()
  for (let i = 0; i < EXAMPLE_ANSWERS.length; i++) {
    await expect(page.locator('.question-n')).toHaveText(new RegExp(`^Question ${i + 1} of \\d+$`))
    for (const letter of EXAMPLE_ANSWERS[i].toLowerCase()) await page.keyboard.press(letter)
    await page.keyboard.press('Enter')
  }
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('result-pct')).toBeVisible()
}

/** History lists exactly n attempts (it loads its rows after the heading appears). */
async function expectAttemptsInHistory(page: Page, n: number): Promise<void> {
  await nav(page, 'History').click()
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible()
  await expect(page.locator('#main tbody tr')).toHaveCount(n)
}

const sidebar = (page: Page) => page.getByTestId('sync-sidebar')

async function openSyncSettings(page: Page): Promise<void> {
  await nav(page, 'Settings').click()
  await page.getByTestId('sync-settings').or(page.getByTestId('sync-setup')).first().waitFor()
}

test.describe('sync between computers', () => {
  test('folder: set up on one computer, join on another, bring progress across, and combine when both studied', async () => {
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-dropbox-'))
    const dropbox = path.join(shared, 'Dropbox')
    fs.mkdirSync(dropbox)
    const syncDir = path.join(dropbox, 'Tally sync')
    const home: Env = newEnv()
    const laptop: Env = newEnv()

    // Home: make a module, then sync it to the Dropbox folder from Settings.
    let a = await launch(home)
    await createFolder(a)
    await finishOnboarding(a.page)
    await moduleWithSample(a, 'Discrete Mathematics')
    await openSyncSettings(a.page)
    await a.page.getByTestId('sync-method-folder').click()
    await stubOpenDialog(a.app, dropbox)
    await a.page.getByTestId('sync-choose-folder').click()
    await expect(a.page.getByTestId('sync-pill')).toHaveText('Up to date')
    await expect(a.page.getByTestId('sync-folder')).toHaveText(syncDir)
    await expect(a.page.getByText('Kept in sync by Dropbox')).toBeVisible()
    await expect(sidebar(a.page)).toContainText('Synced to Dropbox')
    expect(fs.readdirSync(syncDir).some((f) => f.startsWith('snapshot-'))).toBe(true)
    expect(a.consoleErrors).toEqual([])
    await close(a)

    // Laptop: first launch, "Already use Tally on another computer?" → the same folder.
    let b = await launch(laptop)
    await createFolder(b)
    await expect(b.page.getByTestId('sync-first')).toBeVisible()
    await stubOpenDialog(b.app, dropbox)
    await b.page.getByTestId('sync-first-folder').click()
    // Progress arrives, then onboarding moves on to the AI step.
    await expect(b.page.getByText('Step 3 of 3')).toBeVisible()
    await finishOnboarding(b.page)
    await nav(b.page, 'Modules').click()
    await takeSample(b.page, 'Discrete Mathematics')
    await expect(sidebar(b.page)).toContainText('Synced to Dropbox')
    expect(b.consoleErrors).toEqual([])
    await close(b)

    // Home opens and picks up the laptop's quiz by itself.
    a = await launch(home)
    await expect(sidebar(a.page)).toContainText('Synced to Dropbox')
    await expectAttemptsInHistory(a.page, 1)
    await openSyncSettings(a.page)
    await expect(a.page.getByTestId('sync-devices')).toContainText('(this computer)')
    await expect(a.page.getByTestId('sync-devices').locator('li')).toHaveCount(2)

    // Both study while the folder is away (sync app not running), then it comes back.
    fs.renameSync(syncDir, `${syncDir}-away`)
    await nav(a.page, 'Modules').click()
    await takeSample(a.page, 'Discrete Mathematics')
    await expect(sidebar(a.page)).toContainText('Sync folder not found')
    await close(a)
    b = await launch(laptop)
    await nav(b.page, 'Modules').click()
    await takeSample(b.page, 'Discrete Mathematics')
    fs.renameSync(`${syncDir}-away`, syncDir)
    await openSyncSettings(b.page)
    await b.page.getByTestId('sync-now').click()
    await expect(b.page.getByTestId('sync-pill')).toHaveText('Up to date')
    await close(b)

    a = await launch(home)
    // Home saved its quiz while the folder was away, then the laptop saved: both changed.
    await expect(a.page.getByRole('heading', { name: 'Both computers have new progress' })).toBeVisible()
    await expect(a.page.getByTestId('sync-here')).toContainText('Example quiz')
    await a.page.getByTestId('sync-combine').click()
    await expect(sidebar(a.page)).toContainText('Synced to Dropbox')
    await expectAttemptsInHistory(a.page, 3)
    const backups = fs.readdirSync(path.join(home.documents, 'Tally Data', 'backups'))
    expect(backups.some((f) => f.includes('pre-sync'))).toBe(true)
    expect(a.consoleErrors).toEqual([])
    await close(a)

    b = await launch(laptop)
    await expectAttemptsInHistory(b.page, 3)
    await close(b)
  })

  test('Google Drive: sign in, join from a second computer, and sign in again when access lapses', async () => {
    const google = await startFakeGoogle('student@example.com')
    const env = fakeGoogleEnv(google)
    // The "browser": follows Google's page straight back to Tally, as if the person allowed access.
    const stubBrowser = (r: Running) =>
      r.app.evaluate(({ shell }) => {
        shell.openExternal = (async (url: string) => {
          void fetch(url).catch(() => undefined)
        }) as typeof shell.openExternal
      })
    const home = newEnv()
    const laptop = newEnv()
    try {
      let a = await launch(home, env)
      await stubBrowser(a)
      await createFolder(a)
      await finishOnboarding(a.page)
      await moduleWithSample(a, 'Cell Biology')
      await openSyncSettings(a.page)
      await expect(a.page.getByTestId('sync-method-drive')).toHaveAttribute('aria-checked', 'true')
      await a.page.getByTestId('sync-google').click()
      await expect(a.page.getByTestId('sync-pill')).toHaveText('Up to date')
      await expect(a.page.getByText('student@example.com')).toBeVisible()
      await expect(sidebar(a.page)).toContainText('Synced to Google Drive')
      const names = [...google.files.values()].map((f) => f.name)
      expect(names).toContain('Tally sync')
      expect(names).toContain('state.json')
      expect(names.some((n) => n.startsWith('snapshot-'))).toBe(true)
      // Only Google's endpoints were used, and nothing was blocked.
      expect((await blockedRequests(a.app)).filter((u) => u.startsWith(google.url))).toEqual([])
      // The sign-in is kept encrypted or private on this computer, never in the data folder.
      expect(fs.existsSync(path.join(home.userData, 'sync-auth.json'))).toBe(true)
      expect(JSON.stringify(fs.readdirSync(path.join(home.documents, 'Tally Data')))).not.toContain('auth')
      await close(a)

      const b = await launch(laptop, env)
      await stubBrowser(b)
      await createFolder(b)
      await b.page.getByTestId('sync-google').click()
      await expect(b.page.getByText('Step 3 of 3')).toBeVisible()
      await finishOnboarding(b.page)
      await nav(b.page, 'Modules').click()
      await expect(b.page.locator('#main').getByRole('link', { name: 'Cell Biology' })).toBeVisible()
      await takeSample(b.page, 'Cell Biology')
      expect(b.consoleErrors).toEqual([])
      await close(b)

      // Access is removed in the Google account: sync pauses, then signing in again resumes it.
      google.revokeAll()
      a = await launch(home, env)
      await stubBrowser(a)
      await expect(sidebar(a.page)).toContainText('Sync paused')
      await sidebar(a.page).click()
      await a.page.getByTestId('sync-google').click()
      await expect(a.page.getByTestId('sync-pill')).toHaveText('Up to date')
      await expectAttemptsInHistory(a.page, 1)

      // Stopping keeps everything.
      await openSyncSettings(a.page)
      await a.page.getByTestId('sync-stop').click()
      await expect(a.page.getByTestId('sync-setup')).toBeVisible()
      await expect(sidebar(a.page)).toHaveCount(0)
      expect([...google.files.values()].some((f) => f.name === 'state.json')).toBe(true)
      expect(fs.existsSync(path.join(home.userData, 'sync-auth.json'))).toBe(false)
      await close(a)
    } finally {
      await google.close()
    }
  })
})
