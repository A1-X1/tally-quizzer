import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { spawn } from 'node:child_process'
import { APPLICATION_ID, MIGRATIONS } from '../../src/main/db/schema'
import fs from 'node:fs'
import path from 'node:path'
import {
  blockedRequests,
  close,
  dataDirOf,
  EXAMPLE_ANSWERS,
  executablePath,
  launch,
  newEnv,
  SAMPLE,
  setupDefault,
  stubOpenDialog,
  stubSaveDialog,
  type Env,
  type Running
} from './harness'

// ---------------------------------------------------------------------------
// Helpers that drive the real UI

async function createModule(page: Page, name: string): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/modules'
  })
  await expect(page.getByRole('heading', { level: 1, name: 'Modules' })).toBeVisible()
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create module' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

async function importCsv(r: Running, file: string): Promise<void> {
  const { app, page } = r
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'New quiz' })).toBeVisible()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(app, file)
  await page.getByTestId('choose-csv').click()
}

async function importSample(r: Running): Promise<void> {
  await importCsv(r, SAMPLE)
  await r.page.getByTestId('save-import').click()
  await expect(r.page.getByTestId('start-quiz')).toBeVisible()
}

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })

async function onQuestion(page: Page, n: number): Promise<void> {
  await expect(page.locator('.question-n')).toHaveText(new RegExp(`^Question ${n} of \\d+$`))
}

/** Answer with the keyboard: letters are pressed in turn, then Enter moves on. */
async function answer(page: Page, answers: string[]): Promise<void> {
  for (let i = 0; i < answers.length; i++) {
    await onQuestion(page, i + 1)
    for (const letter of answers[i].toLowerCase()) await page.keyboard.press(letter)
    for (const letter of answers[i]) {
      await expect(page.getByTestId(`option-${letter}`)).toHaveAttribute('aria-checked', 'true')
    }
    await page.keyboard.press('Enter')
  }
}

async function takeQuiz(page: Page, answers: string[], waitSeconds = 0): Promise<void> {
  await page.getByTestId('start-quiz').click()
  await onQuestion(page, 1)
  if (waitSeconds) await page.waitForTimeout(waitSeconds * 1000)
  await answer(page, answers)
  await expect(page.getByRole('heading', { name: 'Ready to submit?' })).toBeVisible()
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('result-pct')).toBeVisible()
}

// ---------------------------------------------------------------------------

/** Import a quiz with one choice and one written question, answer both, and submit. */
async function takeWrittenQuiz(r: Running, env: Env): Promise<void> {
    const file = path.join(env.root, 'written.csv')
    fs.writeFileSync(
      file,
      [
        'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic,model_answer,mark_scheme',
        '"Which organelle makes most ATP?",Nucleus,Mitochondrion,Ribosome,Golgi body,Lysosome,single,B,1,,Cells,,',
        '"Explain why enzymes stop working at high temperatures.",,,,,,written,,3,,Enzymes,"Bonds holding the tertiary structure break, so the enzyme denatures; the active site changes shape and the substrate no longer fits.","[1] The enzyme is denatured / loses its shape; [1] The active site changes shape; [1] The substrate no longer fits the active site"'
      ].join('\n')
    )
    await importCsv(r, file)
    await expect(r.page.getByText('Model answer').first()).toBeVisible()
    await r.page.getByTestId('save-import').click()
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    await r.page.keyboard.press('b')
    await r.page.keyboard.press('Enter')
    await onQuestion(r.page, 2)
    await expect(r.page.getByText('Written answer')).toBeVisible()
    const box = r.page.getByTestId('written-input')
    await box.click()
    // Letters typed in the box must not trigger shortcuts.
    await box.fill('')
    await r.page.keyboard.type('The heat denatures the enzyme. Flag: f')
    await expect(box).toHaveValue('The heat denatures the enzyme. Flag: f')
    await expect(r.page.locator('.nav-q.is-flagged')).toHaveCount(0)
    await expect(r.page.locator('.take-save')).toHaveText('Saved')
    await r.page.keyboard.press('Escape')
    await r.page.keyboard.press('Enter')
    await expect(r.page.getByRole('heading', { name: 'Ready to submit?' })).toBeVisible()
    await r.page.getByTestId('submit').click()
}

test.describe('packaged app', () => {
  test('first run creates the chosen data folder and remembers it after restart', async () => {
    const env = newEnv()
    let r = await launch(env)
    await expect(r.page.getByRole('heading', { name: /Every quiz you take/ })).toBeVisible()
    await expect(r.page.getByTestId('data-path')).toHaveText(dataDirOf(env))
    await setupDefault(r.page)
    for (const p of ['userdata.sqlite', 'quizzes', 'backups']) {
      expect(fs.existsSync(path.join(dataDirOf(env), p))).toBe(true)
    }
    const config = JSON.parse(fs.readFileSync(path.join(env.userData, 'config.json'), 'utf8'))
    expect(config).toEqual({ dataDir: dataDirOf(env) })
    expect(r.consoleErrors).toEqual([])
    await close(r)

    r = await launch(env)
    await expect(r.page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    await expect(r.page.getByText('Nothing counted yet.')).toBeVisible()
    await close(r)
  })

  test('choosing a folder with existing data reuses it without overwriting', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Organic Chemistry')
    await close(r)

    const dbFile = path.join(dataDirOf(env), 'userdata.sqlite')
    const before = fs.readFileSync(dbFile)
    // A second device: fresh settings, same synced folder.
    const second = { ...env, userData: path.join(env.root, 'userData-2') }
    r = await launch(second)
    await expect(r.page.getByTestId('existing-data')).toContainText('1 module')
    expect(fs.readFileSync(dbFile).equals(before)).toBe(true)
    await r.page.getByRole('button', { name: 'Use this existing data' }).click()
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Organic Chemistry' })).toBeVisible()
    await close(r)
  })

  test('a missing data folder shows recovery and creates nothing', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await close(r)

    const moved = path.join(env.root, 'elsewhere')
    fs.renameSync(dataDirOf(env), moved)
    r = await launch(env)
    await expect(r.page.getByTestId('recovery')).toBeVisible()
    await expect(r.page.getByRole('button', { name: 'Retry' })).toBeVisible()
    await expect(r.page.getByRole('button', { name: /Locate folder/ })).toBeVisible()
    await expect(r.page.getByRole('button', { name: 'Choose new location' })).toBeVisible()
    expect(fs.existsSync(dataDirOf(env))).toBe(false)

    // Retry does not create anything either.
    await r.page.getByRole('button', { name: 'Retry' }).click()
    await expect(r.page.getByText(/Still not available/)).toBeVisible()
    expect(fs.existsSync(dataDirOf(env))).toBe(false)

    // Locate the moved folder.
    await stubOpenDialog(r.app, moved)
    await r.page.getByRole('button', { name: /Locate folder/ }).click()
    await expect(r.page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    expect(JSON.parse(fs.readFileSync(path.join(env.userData, 'config.json'), 'utf8')).dataDir).toBe(moved)
    await close(r)
  })

  test('create a module, import the sample, take it twice with both question types', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Foundations')
    await importSample(r)
    await expect(r.page.getByRole('heading', { level: 1, name: 'Example quiz' })).toBeVisible()
    expect(fs.existsSync(path.join(dataDirOf(env), 'quizzes', 'Foundations', 'Example quiz v1.csv'))).toBe(true)

    // Attempt 1: everything right except the last question (1 mark). 16 / 17.
    const first = [...EXAMPLE_ANSWERS.slice(0, 11), 'A']
    await takeQuiz(r.page, first, 3)
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^16\s*\/\s*17$/)
    await expect(r.page.getByTestId('result-pct')).toHaveText('94%')
    await expect(r.page.getByTestId('result-attempt')).toHaveText('#1')
    const time = await r.page.getByTestId('result-time').textContent()
    const seconds = Number(/(\d+)s/.exec(time ?? '')?.[1] ?? 0) + 60 * Number(/(\d+)m/.exec(time ?? '')?.[1] ?? 0)
    expect(seconds).toBeGreaterThanOrEqual(3)
    expect(seconds).toBeLessThan(120)
    await expect(r.page.getByTestId('review-item')).toHaveCount(12)

    // Attempt 2: all right.
    await r.page.getByRole('link', { name: 'Retry quiz' }).click()
    await takeQuiz(r.page, EXAMPLE_ANSWERS)
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^17\s*\/\s*17$/)
    await expect(r.page.getByTestId('result-pct')).toHaveText('100%')
    await expect(r.page.getByTestId('result-attempt')).toHaveText('#2')
    await expect(r.page.getByText('Your best on this quiz')).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)

    // Everything is still there after a restart.
    r = await launch(env)
    await nav(r.page, 'History').click()
    await expect(r.page.locator('table tbody tr')).toHaveCount(2)
    await expect(r.page.getByText('2 attempts')).toBeVisible()
    await close(r)
  })

  test('closing mid-quiz allows resuming with answers intact', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Resume test')
    await importSample(r)
    await r.page.getByTestId('start-quiz').click()
    await answer(r.page, EXAMPLE_ANSWERS.slice(0, 2))
    await onQuestion(r.page, 3)
    await r.page.keyboard.press('f')
    await expect(r.page.locator('.take-save')).toHaveText('Saved')
    await close(r)

    r = await launch(env)
    await expect(r.page.getByTestId('resume-card')).toBeVisible()
    await r.page.getByTestId('resume-card').getByRole('link', { name: /Resume/ }).click()
    await onQuestion(r.page, 3)
    await expect(r.page.locator('.nav-q.is-flagged')).toHaveCount(1)
    await r.page.keyboard.press('ArrowLeft')
    await r.page.keyboard.press('ArrowLeft')
    await onQuestion(r.page, 1)
    await expect(r.page.getByTestId('option-C')).toHaveAttribute('aria-checked', 'true')
    await r.page.keyboard.press('ArrowRight')
    await onQuestion(r.page, 2)
    for (const l of 'ACE') await expect(r.page.getByTestId(`option-${l}`)).toHaveAttribute('aria-checked', 'true')
    await expect(r.page.getByTestId('option-B')).toHaveAttribute('aria-checked', 'false')
    await close(r)
  })

  test('the quiz clock keeps running behind other windows, and stops only when paused', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Clock test')
    await importSample(r)
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    const seconds = async (): Promise<number> => {
      const [m, s] = (await r.page.getByTestId('timer').innerText()).trim().split(':').slice(-2).map(Number)
      return m * 60 + s
    }

    // Switch to another window: Tally is out of focus and out of sight, and the clock carries on.
    await r.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.hasFocus = () => false
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('blur'))
    })
    const before = await seconds()
    await r.page.waitForTimeout(3200)
    expect(await seconds()).toBeGreaterThanOrEqual(before + 2)
    await r.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.hasFocus = () => true
    })

    // Pause: the questions are hidden, the clock stops and keys do nothing.
    await r.page.getByTestId('pause').click()
    await expect(r.page.getByTestId('paused')).toBeVisible()
    await expect(r.page.locator('.question')).toBeHidden()
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/quiz-paused.png') })
    const atPause = await seconds()
    await r.page.keyboard.press('c')
    await r.page.waitForTimeout(2500)
    expect(await seconds()).toBe(atPause)
    await expect(r.page.getByTestId('pause')).toHaveText(/Resume/)

    // Resume: the question is back as it was, and the clock goes on from where it stopped.
    await r.page.getByTestId('resume').click()
    await expect(r.page.getByTestId('paused')).toHaveCount(0)
    await onQuestion(r.page, 1)
    await expect(r.page.getByTestId('option-C')).toHaveAttribute('aria-checked', 'false')
    await r.page.waitForTimeout(2200)
    expect(await seconds()).toBeGreaterThanOrEqual(atPause + 1)
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('an invalid CSV saves nothing and lists row-specific errors', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Errors')
    const bad = path.join(env.root, 'broken quiz.csv')
    fs.writeFileSync(
      bad,
      [
        'question,option_a,option_b,option_c,option_d,option_e,type,correct',
        'Fine?,a,b,c,d,e,single,A',
        'Two answers?,a,b,c,d,e,single,A;B',
        'Duplicate?,a,b,b,d,e,multi,A',
        // A blank last option is allowed; a blank option before a filled one is not.
        'Missing,a,b,c,,e,single,Z',
        'Four options,a,b,c,d,,single,D'
      ].join('\n')
    )
    await importCsv(r, bad)
    const table = r.page.getByTestId('import-errors')
    await expect(table).toBeVisible()
    await expect(table).toContainText('Nothing has been saved')
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(0)).toContainText('3')
    await expect(rows.nth(0)).toContainText('correct')
    await expect(rows.nth(1)).toContainText('option_c')
    await expect(rows.nth(2)).toContainText('option_d')
    await expect(rows.nth(3)).toContainText('"Z" is not an option letter')
    await expect(r.page.getByTestId('save-import')).toHaveCount(0)

    await nav(r.page, 'Modules').click()
    await r.page.locator('#main').getByRole('link', { name: 'Errors' }).click()
    await expect(r.page.getByText('No quizzes in this module yet.')).toBeVisible()
    expect(fs.readdirSync(path.join(dataDirOf(env), 'quizzes'))).toEqual([])
    await close(r)
  })

  test('maths and code render; HTML in a CSV is shown as text and never runs', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Rendering')
    const file = path.join(env.root, 'render.csv')
    fs.writeFileSync(
      file,
      [
        'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic',
        '"<img src=x onerror=""window.__pwned=1""> What is $\\frac{1}{2} + \\frac{1}{2}$?",$1$,$2$,`one`,<b>bold</b>,<script>window.__pwned=2</script>,single,A,1,"$$\\int_0^1 1\\,dx = 1$$",Maths'
      ].join('\n')
    )
    await importCsv(r, file)
    await expect(r.page.locator('.qpreview .katex').first()).toBeVisible()
    await r.page.getByTestId('save-import').click()
    await r.page.getByTestId('start-quiz').click()
    const prompt = r.page.locator('.question-prompt')
    await expect(prompt).toContainText('<img src=x onerror="window.__pwned=1">')
    await expect(prompt.locator('.katex')).toHaveCount(1)
    await expect(prompt.locator('img')).toHaveCount(0)
    await expect(r.page.locator('.opt code')).toHaveText('one')
    await expect(r.page.getByTestId('option-D')).toContainText('<b>bold</b>')
    await expect(r.page.locator('.opt b')).toHaveCount(0)
    await expect(r.page.locator('.question script')).toHaveCount(0)
    expect(await r.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
    expect(r.consoleErrors).toEqual([])
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)
  })

  test('export, restore, move the data folder, and startup backups', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Kept module')
    await close(r)

    // Startup backups: each launch with data takes one.
    r = await launch(env)
    await nav(r.page, 'Settings').click()
    await expect(r.page.getByRole('button', { name: 'Back up now' })).toBeVisible()
    const backups = fs.readdirSync(path.join(dataDirOf(env), 'backups')).filter((f) => f.endsWith('-startup.sqlite'))
    expect(backups.length).toBeGreaterThanOrEqual(1)

    // Export.
    const exported = path.join(env.root, 'export.sqlite')
    await stubSaveDialog(r.app, exported)
    await r.page.getByRole('button', { name: /Export…/ }).click()
    await expect(r.page.getByText('Export saved and verified.')).toBeVisible()
    expect(fs.statSync(exported).size).toBeGreaterThan(0)

    // Change something, then restore the export.
    await createModule(r.page, 'Added later')
    await nav(r.page, 'Settings').click()
    await stubOpenDialog(r.app, exported)
    await r.page.getByRole('button', { name: /Restore…/ }).click()
    await expect(r.page.getByText(/is a valid Tally file with 1 module/)).toBeVisible()
    await r.page.getByTestId('confirm-restore').click()
    await expect(r.page.getByText('Restored. Your previous data was backed up first.')).toBeVisible()
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Kept module' })).toBeVisible()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Added later' })).toHaveCount(0)
    expect(fs.readdirSync(path.join(dataDirOf(env), 'backups')).some((f) => f.endsWith('-pre-restore.sqlite'))).toBe(true)

    // Move.
    const target = path.join(env.root, 'Synced')
    fs.mkdirSync(target)
    await nav(r.page, 'Settings').click()
    await r.page.getByRole('button', { name: 'Move…' }).click()
    await stubOpenDialog(r.app, target)
    await r.page.getByRole('button', { name: /Choose new folder/ }).click()
    await expect(r.page.getByText('Data moved. The old copy was removed.')).toBeVisible()
    const newDir = path.join(target, 'Tally Data')
    await expect(r.page.getByTestId('settings-path')).toHaveText(newDir)
    expect(fs.existsSync(path.join(newDir, 'userdata.sqlite'))).toBe(true)
    expect(fs.existsSync(dataDirOf(env))).toBe(false)
    await close(r)

    r = await launch(env)
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Kept module' })).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('change the data folder: start new data elsewhere, switch back, and Tally remembers the choice', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Home module')
    const home = dataDirOf(env)

    // An empty folder: Tally starts new data there and leaves the old data alone.
    const other = path.join(env.root, 'Laptop copy')
    fs.mkdirSync(other)
    await nav(r.page, 'Settings').click()
    await stubOpenDialog(r.app, other)
    await r.page.getByTestId('change-folder').click()
    const dialog = r.page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Start with new, empty data here?' })).toBeVisible()
    await r.page.getByTestId('confirm-switch').click()
    await r.page.getByTestId('onboarding').waitFor()
    await r.page.getByTestId('skip-onboarding').click()
    const otherData = path.join(other, 'Tally Data')
    await expect(r.page.getByText(`Tally now uses ${otherData}.`)).toBeVisible()
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Home module' })).toHaveCount(0)
    await createModule(r.page, 'Laptop module')
    expect(fs.existsSync(path.join(home, 'userdata.sqlite'))).toBe(true)

    // Back to the first folder, which has data: Tally says what is in it, then uses it as it is.
    await nav(r.page, 'Settings').click()
    await stubOpenDialog(r.app, env.documents)
    await r.page.getByTestId('change-folder').click()
    await expect(dialog.getByRole('heading', { name: 'Use the data in this folder?' })).toBeVisible()
    await expect(r.page.getByTestId('switch-folder')).toContainText('1 module')
    await r.page.getByTestId('confirm-switch').click()
    await expect(r.page.getByText(`Tally now uses ${home}.`)).toBeVisible()
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Home module' })).toBeVisible()
    await expect(r.page.locator('#main').getByRole('link', { name: 'Laptop module' })).toHaveCount(0)

    // Choosing the folder already in use offers nothing to do.
    await nav(r.page, 'Settings').click()
    await stubOpenDialog(r.app, home)
    await r.page.getByTestId('change-folder').click()
    await expect(r.page.getByTestId('switch-folder')).toContainText('This is the data folder Tally is using now.')
    await expect(r.page.getByTestId('confirm-switch')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await close(r)

    // The laptop copy was left as it was, and the choice of folder is kept after a restart.
    expect(fs.existsSync(path.join(otherData, 'userdata.sqlite'))).toBe(true)
    r = await launch(env)
    await nav(r.page, 'Settings').click()
    await expect(r.page.getByTestId('settings-path')).toHaveText(home)
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('launching a second time focuses the original window', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    const signalled = r.app.evaluate(
      ({ app }) => new Promise<boolean>((resolve) => app.once('second-instance', () => resolve(true)))
    )
    const second = spawn(executablePath(), process.platform === 'linux' ? ['--no-sandbox'] : [], {
      env: { ...process.env, TALLY_USER_DATA: env.userData, TALLY_DEFAULT_LOCATION: env.documents },
      stdio: 'ignore'
    })
    const exitCode = await new Promise<number | null>((resolve) => second.on('exit', resolve))
    expect(exitCode).toBe(0)
    expect(await signalled).toBe(true)
    const windows = await r.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), minimized: w.isMinimized() }))
    )
    expect(windows).toEqual([{ visible: true, minimized: false }])
    await close(r)
  })

  test('the window enforces its minimum size and security settings', async () => {
    const env = newEnv()
    const r = await launch(env)
    const info = await r.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      const prefs = (w.webContents as unknown as { getLastWebPreferences(): Electron.WebPreferences | null }).getLastWebPreferences()
      return {
        min: w.getMinimumSize(),
        contextIsolation: prefs?.contextIsolation,
        sandbox: prefs?.sandbox,
        nodeIntegration: prefs?.nodeIntegration
      }
    })
    expect(info).toEqual({ min: [900, 620], contextIsolation: true, sandbox: true, nodeIntegration: false })
    expect(await r.page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined')
    expect(await r.page.evaluate(() => Object.keys((window as unknown as { tally: object }).tally).sort())).toEqual(['invoke', 'onSync', 'onSystemTheme', 'platform'])
    // In-app navigation away from the app is refused.
    await r.page.evaluate(() => {
      location.href = 'https://example.com/'
    })
    await r.page.waitForTimeout(500)
    expect(r.page.url()).toMatch(/^app:\/\/tally\//)
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)
  })

  test('updates: the in-app updater is idle, refuses where it cannot run, and its session reaches nothing unasked', async () => {
    const env = newEnv()
    const r = await launch(env)
    type Bridge = { tally: { invoke(c: string): Promise<unknown> } }
    expect(await r.page.evaluate(() => (window as unknown as Bridge).tally.invoke('updates:progress'))).toEqual({
      state: 'idle',
      percent: 0,
      version: null,
      error: null
    })
    // Tally has no Linux release to update to (Linux only runs these tests). A Mac can replace
    // itself, but only with an update that a check has found.
    if (process.platform !== 'win32') {
      const err = await r.page.evaluate(() =>
        (window as unknown as Bridge).tally.invoke('updates:download').then(
          () => 'started',
          (e: Error) => e.message
        )
      )
      expect(err).toMatch(process.platform === 'darwin' ? /Check for updates first/ : /cannot update itself on this computer/)
    }
    // Tally's own session can't fetch release files either, unless a macOS update is downloading.
    const file = 'https://github.com/A1-X1/tally-quizzer/releases/download/v9.9.9/Tally-9.9.9-arm64-mac.zip'
    const direct = await r.app.evaluate(async ({ net }, url) => {
      try {
        await net.fetch(url)
        return 'reached'
      } catch (e) {
        return String(e)
      }
    }, file)
    expect(direct).toMatch(/ERR_BLOCKED_BY_CLIENT/)
    // electron-updater's own session is blocked outside an update, even for this project's releases.
    const feed = 'https://github.com/A1-X1/tally-quizzer/releases.atom'
    const outcome = await r.app.evaluate(async ({ session }, url) => {
      try {
        await session.fromPartition('electron-updater', { cache: false }).fetch(url)
        return 'reached'
      } catch (e) {
        return String(e)
      }
    }, feed)
    expect(outcome).toMatch(/ERR_BLOCKED_BY_CLIENT/)
    expect(await blockedRequests(r.app)).toEqual([file, feed])
    await close(r)
  })

  test('opening data from an older version backs it up first, then upgrades it', async () => {
    const env = newEnv()
    const dir = dataDirOf(env)
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true })
    const db = new Database(path.join(dir, 'userdata.sqlite'))
    db.pragma('journal_mode = DELETE')
    db.pragma(`application_id = ${APPLICATION_ID}`)
    MIGRATIONS[0](db)
    db.pragma('user_version = 1')
    db.prepare(`INSERT INTO modules (name, colour, created_at) VALUES ('From v1', 'plum', '2026-01-01T00:00:00Z')`).run()
    db.prepare(`INSERT INTO settings (key, value) VALUES ('app_version', '0.9.0')`).run()
    db.close()
    const original = fs.readFileSync(path.join(dir, 'userdata.sqlite'))
    fs.mkdirSync(env.userData, { recursive: true })
    fs.writeFileSync(path.join(env.userData, 'config.json'), JSON.stringify({ dataDir: dir }))

    const r = await launch(env)
    await expect(r.page.getByText(/Updated to Tally .*Your data was backed up first\./)).toBeVisible()
    await r.page.getByTestId('skip-onboarding').click()
    const backups = fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.endsWith('-pre-upgrade.sqlite'))
    expect(backups).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, 'backups', backups[0])).equals(original)).toBe(true)
    await nav(r.page, 'Modules').click()
    await expect(r.page.locator('#main').getByRole('link', { name: 'From v1' })).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('exam features: groups, proofs, matching, answer rules, scoring modes and quiz settings', async () => {
    // Set TALLY_SHOTS to a folder to keep screenshots of each screen for a visual check.
    const shots = process.env.TALLY_SHOTS
    const shot = async (name: string): Promise<void> => {
      if (shots) await r.page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true })
    }
    const env = newEnv()
    const r = await launch(env)
    await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900))
    await setupDefault(r.page)
    await createModule(r.page, 'Logic')
    await importCsv(r, path.resolve(__dirname, '../../samples/example_exam_features.csv'))
    await expect(r.page.locator('.import-ok')).toContainText('Matching')
    // Choose quiz settings at import: partial credit and a two-hour limit.
    await r.page.getByTestId('import-settings').locator('summary').click()
    await r.page.locator('#imp-scoring').selectOption('moodle')
    await r.page.locator('#imp-limit').fill('120')
    await shot('01-import')
    await r.page.getByTestId('save-import').click()
    await expect(r.page.getByTestId('start-quiz')).toBeVisible()
    await expect(r.page.getByTestId('scoring-explain')).toContainText('as in Moodle')
    await expect(r.page.getByLabel('Time limit in minutes')).toHaveValue('120')
    // Back to all or nothing for this attempt, as the quiz default.
    await r.page.getByTestId('quiz-settings').click()
    await r.page.locator('#qs-scoring').selectOption('strict')
    await r.page.getByTestId('save-quiz-settings').click()
    await expect(r.page.getByTestId('scoring-explain')).toContainText('Full marks only for exactly the right answer')
    await shot('02-setup')
    await r.page.getByTestId('start-quiz').click()
    await expect(r.page.getByTestId('timer')).toBeVisible()

    const next = () => r.page.getByTestId('next').click()
    const short = async (text: string) => {
      await r.page.getByTestId('short-input').fill(text)
      await expect(r.page.locator('.take-save')).toHaveText('Saved')
    }
    // 1-3: a group sharing a trace table and code with line numbers.
    await expect(r.page.locator('.group-stem')).toBeVisible()
    await expect(r.page.locator('.group-stem pre.rich-code.is-numbered .code-line')).toHaveCount(3)
    await expect(r.page.locator('.group-stem table')).toBeVisible()
    await short('1')
    await shot('03-group')
    await next()
    await short('5')
    await next()
    await r.page.keyboard.press('b')
    await next()
    // 4: a proof block, boxed and numbered.
    await expect(r.page.locator('.proof .proof-row')).toHaveCount(6)
    await expect(r.page.locator('.proof .proof-box').first()).toBeVisible()
    await r.page.keyboard.press('a')
    await shot('04-proof')
    await next()
    // 5: matching, one dropdown per item.
    for (let i = 1; i <= 4; i++) await r.page.getByTestId(`match-${i}`).selectOption({ index: i })
    await expect(r.page.locator('.take-save')).toHaveText('Saved')
    await shot('05-match')
    await next()
    // 6-10: short answers under their rules.
    await short('0xb2')
    await next()
    await short('0010 1100')
    await next()
    await short('73.5ns')
    await next()
    await short('20.1')
    await next()
    await r.page.getByTestId('short-input').fill('')
    // Typing straight after a symbol button carries on after the symbol: no waiting for the cursor.
    await r.page.getByRole('button', { name: 'Insert ¬' }).click()
    await r.page.keyboard.type('q -> ~p')
    await expect(r.page.getByTestId('short-input')).toHaveValue('¬q -> ~p')
    await expect(r.page.getByTestId('short-input')).toBeFocused()
    await expect(r.page.locator('.take-save')).toHaveText('Saved')
    await shot('06-logic')
    await next()
    // 11-13: the same kind of question under each scoring mode, answered with one wrong tick.
    for (const letters of ['ACD', 'ACD', 'ACB']) {
      for (const l of letters.toLowerCase()) await r.page.keyboard.press(l)
      await next()
    }
    // 14: pinned options D and E stay last.
    await expect(r.page.getByTestId('option-E')).toContainText('None of the other answers')
    await r.page.keyboard.press('a')
    await r.page.keyboard.press('Enter')
    await expect(r.page.getByRole('heading', { name: 'Ready to submit?' })).toBeVisible()
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByTestId('result-pct')).toBeVisible()
    // Right: 1-10 and 14 (15 marks). 11 all or nothing: 0. 12 partial: 2 right of 3 (2) minus 1 wrong of 2 (1.5) = 0.5.
    // 13 custom: 5 + 5 - 5 = 5. Total 20.5 of 30.
    await expect(r.page.locator('.review-score')).toHaveText(['1/1', '1/1', '1/1', '2/2', '4/4', '1/1', '1/1', '1/1', '1/1', '1/1', '0/2', '0.5/3', '5/10', '1/1'])
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^20\.5\s*\/\s*30$/)
    await expect(r.page.locator('.review .match-item.match-right')).toHaveCount(4)
    await expect(r.page.locator('.review .opt-feedback').first()).toBeVisible()
    await shot('07-results')
    expect(r.consoleErrors).toEqual([])
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)
  })

  test('studying: settings file, blank warning, history, traps, pace, sets, mistakes and export', async () => {
    const shots = process.env.TALLY_SHOTS
    const shot = async (name: string): Promise<void> => {
      if (shots) await r.page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true })
    }
    const env = newEnv()
    const r = await launch(env)
    await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900))
    await setupDefault(r.page)
    await createModule(r.page, 'Python')
    // The module's topic list.
    await r.page.getByTestId('module-settings').click()
    await r.page.locator('#ms-topics').fill('Expressions\nLists\nLoops\nStrings\nRecursion')
    await r.page.getByTestId('save-module-settings').click()

    // A topic outside the module's list is a warning, not an error.
    const off = path.join(env.root, 'off-topic.csv')
    fs.writeFileSync(off, 'question,option_a,option_b,type,correct,topic\nQ?,a,b,single,A,Sorting\n')
    await importCsv(r, off)
    await expect(r.page.getByTestId('import-warnings')).toContainText('Sorting')
    await expect(r.page.getByTestId('save-import')).toBeVisible()

    // The sample, with its settings file beside it.
    await stubOpenDialog(r.app, path.resolve(__dirname, '../../samples/study_example.csv'))
    await r.page.getByTestId('choose-csv').click()
    await expect(r.page.getByTestId('settings-file')).toContainText('study_example.tally.json')
    await shot('r3-01-import')
    await r.page.getByTestId('save-import').click()
    await expect(r.page.getByTestId('start-quiz')).toBeVisible()
    await expect(r.page.getByTestId('scoring-explain')).toContainText('Full marks only for exactly the right answer')
    await expect(r.page.getByLabel('Time limit in minutes')).toHaveValue('24')

    // Answer only the first question (B is right); the pace note is on, from the settings file.
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    await expect(r.page.getByTestId('pace-indicator')).toHaveText('On pace')
    await r.page.keyboard.press('b')
    for (let i = 0; i < 5; i++) await r.page.getByTestId('next').click()
    await expect(r.page.getByTestId('blank-note')).toContainText('a guess can only help')
    // The settings file asks for a warning about blanks before submitting.
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByRole('heading', { name: '4 questions not answered' })).toBeVisible()
    await shot('r3-02-blanks')
    await r.page.getByTestId('submit-anyway').click()
    await expect(r.page.getByTestId('result-pct')).toBeVisible()
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^4\s*\/\s*20$/)
    await expect(r.page.getByTestId('review-source').first()).toContainText('Practice paper Q1')
    await expect(r.page.getByTestId('question-history').first()).toContainText('Right 1 of 1 time · Learning')
    await expect(r.page.getByTestId('traps-fallen')).toContainText('off-by-one')
    await expect(r.page.getByTestId('pace')).toContainText('4m 48s')
    await shot('r3-03-results')
    const attemptCsv = path.join(env.root, 'attempt.csv')
    await stubSaveDialog(r.app, attemptCsv)
    await r.page.getByTestId('export-attempt-csv').click()
    await expect.poll(() => fs.existsSync(attemptCsv)).toBe(true)
    const exported = fs.readFileSync(attemptCsv, 'utf8')
    expect(exported).toContain('question_id')
    expect(exported).toMatch(/study-01,1,Expressions,integer division,Practice paper Q1,single,B,B,4,4,yes/)

    // The module: four mistakes, all weak, and the one right answer is not secure yet.
    await r.page.locator('.crumbs').getByRole('link', { name: 'Python', exact: true }).click()
    await expect(r.page.getByTestId('mistake-count')).toHaveText('4')
    await expect(r.page.getByTestId('strength-weak')).toHaveText('Weak 4')
    await expect(r.page.getByTestId('to-secure-count')).toHaveText('5')
    await expect(r.page.getByTestId('start-review')).toBeEnabled()
    await expect(r.page.getByTestId('study-traps')).toContainText('off-by-one')
    await shot('r3-04-module')
    await r.page.getByTestId('start-mistakes').click()
    await onQuestion(r.page, 1)
    await expect(r.page.locator('.question-n')).toHaveText('Question 1 of 4')
    await expect(r.page.locator('.take-quiz')).toContainText('Your mistakes')
    await r.page.getByRole('button', { name: 'Exit quiz' }).click()
    await r.page.getByRole('button', { name: 'Discard attempt' }).click()
    await expect(r.page.getByTestId('study')).toBeVisible()

    // A set from one topic.
    await r.page.getByTestId('generate-set').click()
    await r.page.getByTestId('set-topics').getByText('Recursion').click()
    await shot('r3-05-set')
    await r.page.getByTestId('start-set').click()
    await expect(r.page.locator('.question-n')).toHaveText('Question 1 of 1')
    await expect(r.page.locator('.take-quiz')).toContainText('Recursion')
    await r.page.getByRole('button', { name: 'Exit quiz' }).click()
    await r.page.getByRole('button', { name: 'Discard attempt' }).click()

    // Every answer from History, as JSON.
    await nav(r.page, 'History').click()
    const answersJson = path.join(env.root, 'answers.json')
    await stubSaveDialog(r.app, answersJson)
    await r.page.getByTestId('export-answers-json').click()
    await expect.poll(() => fs.existsSync(answersJson)).toBe(true)
    const json = JSON.parse(fs.readFileSync(answersJson, 'utf8')) as { answers: { question_id: string; my_answer: string; correct_answer: string; traps: string[] }[] }
    expect(json.answers.map((a) => a.question_id)).toEqual(['study-01', 'study-02', 'study-03', 'study-04', 'study-05'])
    expect(json.answers[3]).toMatchObject({ my_answer: '', correct_answer: 'E', traps: ['off-by-one', 'None vs None of the other answers'] })
    expect(r.consoleErrors).toEqual([])
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)
  })

  test('written questions: typed answers are saved, then marked against the scheme by hand', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Biology')
    await takeWrittenQuiz(r, env)

    await expect(r.page.getByTestId('needs-marking')).toBeVisible()
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^1\s*\/\s*4$/)
    const editor = r.page.getByTestId('mark-editor')
    await expect(editor).toBeVisible()
    await editor.getByRole('radiogroup', { name: 'Marks for point 1' }).getByRole('radio', { name: '1' }).click()
    await editor.getByTestId('save-marks').click()
    await expect(r.page.getByTestId('needs-marking')).toHaveCount(0)
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^2\s*\/\s*4$/)
    await expect(r.page.getByTestId('result-pct')).toHaveText('50%')
    await expect(r.page.getByText('Marked by you.')).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('maths in questions, options, answers and mark schemes is typeset with LaTeX', async () => {
    const env = newEnv()
    const r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Calculus')
    const file = path.join(env.root, 'maths.csv')
    fs.writeFileSync(
      file,
      [
        'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic,model_answer,mark_scheme',
        '"Evaluate $\\int_0^1 x^2\\,dx$.",$\\frac{1}{3}$,$\\frac{1}{2}$,$1$,$\\frac{2}{3}$,$3$,single,A,1,"$\\left[\\frac{x^3}{3}\\right]_0^1 = \\frac{1}{3}$",Integration,,',
        '"Show that $\\frac{d}{dx}\\left(e^{x^2}\\right) = 2x e^{x^2}$.",,,,,,written,,2,,Differentiation,"By the chain rule, $\\frac{d}{dx} e^{u} = e^{u} \\frac{du}{dx}$ with $u = x^2$, so the derivative is $2x e^{x^2}$.","[1] Uses the chain rule with $u = x^2$; [1] Reaches $2x e^{x^2}$"'
      ].join('\n')
    )
    await importCsv(r, file)
    await r.page.getByTestId('save-import').click()
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    await expect(r.page.locator('.question-prompt .katex, .take-q .katex').first()).toBeVisible()
    const optionMaths = r.page.locator('[role=radiogroup] .katex, .option .katex, .take-option .katex')
    await expect(optionMaths.first()).toBeVisible()
    expect(await optionMaths.count()).toBeGreaterThanOrEqual(5)
    // No raw LaTeX left on screen.
    expect(await r.page.locator('#main').innerText()).not.toMatch(/\\frac|\\int|\$/)
    if (process.env.TALLY_LATEX_SHOTS) await r.page.screenshot({ path: path.join(process.env.TALLY_LATEX_SHOTS, 'question.png') })
    await r.page.keyboard.press('a')
    await r.page.keyboard.press('Enter')
    await onQuestion(r.page, 2)
    await r.page.getByTestId('written-input').fill('Chain rule: 2x e^(x^2).')
    await r.page.keyboard.press('Escape')
    await r.page.keyboard.press('Enter')
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByTestId('needs-marking')).toBeVisible()
    await expect(r.page.locator('.written-review .katex').first()).toBeVisible()
    expect(await r.page.locator('.written-review').innerText()).not.toMatch(/\\frac|\$/)
    if (process.env.TALLY_LATEX_SHOTS) {
      await r.page.locator('.written-review').scrollIntoViewIfNeeded()
      await r.page.screenshot({ path: path.join(process.env.TALLY_LATEX_SHOTS, 'results.png') })
    }
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('graphs and charts are drawn in questions, options and explanations; plain-text maths is turned into LaTeX at import', async () => {
    const env = newEnv()
    const r = await launch(env)
    await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900))
    await setupDefault(r.page)
    await createModule(r.page, 'Functions')
    const file = path.join(env.root, 'graphs.csv')
    const graph = (body: string): string => '```graph\n' + body + '\n```'
    fs.writeFileSync(
      file,
      [
        'question,option_a,option_b,option_c,type,correct,marks,explanation,topic',
        `"The graph shows f(x) = x^2 - 4x + 3. Where is f smallest?\n\n${graph('x: -1..5\ny: -2..8\ny = x^2 - 4x + 3 ""$f$""\npoint (1, 0) ""A""')}",$x = 2$,$x = 1$,$x = 3$,single,A,1,"The vertex is midway between the roots.\n\n${graph('x: -1..5\ny = x^2 - 4x + 3\npoint (2, -1) ""vertex""')}",Quadratics`,
        `"Which graph shows $y = \\sin x$?","${graph('x: -2pi..2pi step pi\ny = sin(x)')}","${graph('x: -2pi..2pi step pi\ny = cos(x)')}","${graph('x: -2pi..2pi step pi\ny = -sin(x)')}",single,A,1,,Trigonometry`,
        `"Which day sold the most?\n\n${'```chart\nbar\nMon: 3\nTue: 5\nWed: 2\n```'}",Mon,Tue,Wed,single,B,1,,Data`
      ].join('\n')
    )
    await importCsv(r, file)
    // "f(x) = x^2 - 4x + 3" is plain text: a warning, with a button that rewrites it as LaTeX.
    await expect(r.page.getByTestId('import-warnings')).toContainText('looks like maths written as plain text')
    await r.page.getByTestId('fix-maths').click()
    await expect(r.page.getByTestId('fix-maths')).toHaveCount(0)
    await expect(r.page.getByTestId('import-warnings')).not.toContainText('plain text')
    await r.page.getByTestId('save-import').click()
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    const q1 = r.page.locator('#main figure.graph')
    await expect(q1).toHaveCount(1)
    await expect(q1.locator('svg path.g-curve')).toHaveCount(1)
    await expect(q1).toHaveAttribute('aria-label', /Graph\. y = x\^2 - 4x \+ 3/)
    await expect(q1.locator('.g-point-label')).toHaveText('A')
    await expect(q1.locator('.g-curve-label .katex')).toBeVisible()
    expect(await r.page.locator('#main').innerText()).not.toMatch(/x\^2|```/)
    if (process.env.TALLY_GRAPH_SHOTS) await r.page.screenshot({ path: path.join(process.env.TALLY_GRAPH_SHOTS, 'question.png') })
    await r.page.keyboard.press('a')
    await r.page.keyboard.press('Enter')
    await onQuestion(r.page, 2)
    // Each option is its own graph, with π on the axis.
    await expect(r.page.locator('#main figure.graph')).toHaveCount(3)
    await expect(r.page.locator('#main .g-tick-label .katex').first()).toBeVisible()
    if (process.env.TALLY_GRAPH_SHOTS) await r.page.screenshot({ path: path.join(process.env.TALLY_GRAPH_SHOTS, 'options.png') })
    await r.page.keyboard.press('a')
    await r.page.keyboard.press('Enter')
    await onQuestion(r.page, 3)
    await expect(r.page.locator('#main figure.graph svg rect.g-bar')).toHaveCount(3)
    await expect(r.page.locator('#main figure.graph')).toHaveAttribute('aria-label', /Bar chart\. Mon 3, Tue 5, Wed 2/)
    await r.page.keyboard.press('b')
    await r.page.keyboard.press('Enter')
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByTestId('result-pct')).toHaveText('100%')
    // The explanation's graph shows in the review.
    await expect(r.page.locator('#main figure.graph').first()).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('written questions: Mark with Claude marks in the background through Claude Code', async () => {
    const env = newEnv()
    // A stand-in for the claude command that marks through Tally's own MCP server.
    const fake = path.resolve(__dirname, '..', 'fake-claude-code.mjs')
    let cli = fake
    if (process.platform === 'win32') {
      cli = path.join(env.root, 'claude.cmd')
      fs.writeFileSync(cli, `@node "${fake}" %*\r\n`)
    }
    const r = await launch(env, { TALLY_CLAUDE_CLI: cli })
    await setupDefault(r.page)
    await createModule(r.page, 'Biology')
    await takeWrittenQuiz(r, env)
    await expect(r.page.getByTestId('needs-marking')).toBeVisible()
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^1\s*\/\s*4$/)
    await r.page.getByTestId('mark-with-claude').click()
    try {
      await expect(r.page.getByTestId('needs-marking')).toHaveCount(0, { timeout: 30_000 })
    } catch (e) {
      // Show what Tally said, so a failure on another system can be understood from the log.
      throw new Error(`Claude did not mark the answer. Tally showed: ${JSON.stringify(await r.page.locator('.toast').allInnerTexts())}\n${String(e)}`)
    }
    // The stand-in gives the point whose words appear in the answer ("enzyme").
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^2\s*\/\s*4$/)
    await expect(r.page.getByText('Marked by Claude against the mark scheme.')).toBeVisible()
    await expect(r.page.getByText(/Claude marked 1 written answer/)).toBeVisible()
    // Feedback maths is typeset.
    await expect(r.page.locator('.marking-feedback .katex')).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('short answers with working: a right answer gets full marks, wrong working gets method marks from Claude', async () => {
    const env = newEnv()
    const fake = path.resolve(__dirname, '..', 'fake-claude-code.mjs')
    let cli = fake
    if (process.platform === 'win32') {
      cli = path.join(env.root, 'claude.cmd')
      fs.writeFileSync(cli, `@node "${fake}" %*\r\n`)
    }
    const r = await launch(env, { TALLY_CLAUDE_CLI: cli })
    await setupDefault(r.page)
    await createModule(r.page, 'Maths')
    const file = path.join(env.root, 'working.csv')
    const g = '```graph\nx: 0..5\ny: 0..10\ny = 2x\n```'
    fs.writeFileSync(
      file,
      [
        'question,type,correct,marks,topic,model_answer,mark_scheme',
        `"Find $y$ when $x = 2$.\n\n${g}",short,4 tol=0.1,2,Graphs,"Go up from $x = 2$ to the line, then across: $y = 4$.","[1] Reads upwards from $x = 2$ to the line; [1] Gets $y = 4$"`,
        `"Find $x$ when $y = 6$.\n\n${g}",short,3 tol=0.1,2,Graphs,"Go across from $y = 6$ to the line, then down: $x = 3$.","[1] Reads across from $y = 6$ to the line; [1] Gets $x = 3$"`
      ].join('\n')
    )
    await importCsv(r, file)
    await r.page.getByTestId('save-import').click()
    await r.page.getByTestId('start-quiz').click()
    await onQuestion(r.page, 1)
    await expect(r.page.locator('#main figure.graph')).toHaveCount(1)
    await r.page.getByTestId('short-input').fill('4')
    await expect(r.page.getByTestId('working-input')).toBeVisible()
    await r.page.keyboard.press('Escape')
    await r.page.keyboard.press('Enter')
    await onQuestion(r.page, 2)
    await r.page.getByTestId('short-input').fill('3.5')
    await r.page.getByTestId('working-input').fill('I went across from 6 to the line and down, reading 3.5')
    await expect(r.page.locator('.take-save')).toHaveText('Saved')
    await r.page.keyboard.press('Escape')
    await r.page.keyboard.press('Enter')
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^2\s*\/\s*4$/)
    await expect(r.page.getByTestId('needs-marking')).toBeVisible()
    await r.page.getByTestId('mark-with-claude').click()
    await expect(r.page.getByTestId('needs-marking')).toHaveCount(0, { timeout: 30_000 })
    // The stand-in gives the point whose words appear in the working ("across").
    await expect(r.page.getByTestId('result-mark')).toHaveText(/^3\s*\/\s*4$/)
    await expect(r.page.getByText('I went across from 6 to the line and down, reading 3.5')).toBeVisible()
    await expect(r.page.getByText('The final answer is right, so full marks.')).toBeVisible()
    await expect(r.page.getByText('Worked solution').first()).toBeVisible()
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('onboarding offers Claude first, then the chat prompt, then an OpenRouter key', async () => {
    const env = newEnv()
    const r = await launch(env)
    await r.page.getByRole('button', { name: /Create my data folder/ }).click()
    await expect(r.page.getByTestId('onboarding')).toBeVisible()
    await expect(r.page.getByRole('heading', { name: 'Already use Tally on another computer?' })).toBeVisible()
    await r.page.getByTestId('sync-first-skip').click()
    const order = await r.page.locator('.path-card').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-testid')))
    expect(order).toEqual(['path-claude', 'path-chat', 'path-ai'])
    await expect(r.page.getByTestId('path-claude')).toContainText('Recommended')
    await expect(r.page.getByTestId('onboarding-connect-claude')).toBeVisible()
    await r.page.getByTestId('onboarding-connect-claude').click()
    await expect(r.page.getByRole('heading', { name: 'Connect Tally to Claude' })).toBeVisible()
    await r.page.keyboard.press('Escape')
    await r.page.getByTestId('path-chat').click()
    for (const name of ['Claude', 'ChatGPT', 'Gemini']) {
      await r.page.getByRole('radio', { name, exact: true }).click()
      await expect(r.page.getByText(`For one quiz in ${name}`)).toBeVisible()
    }
    await r.page.getByRole('radio', { name: 'With written answers' }).click()
    await expect(r.page.locator('.prompt')).toContainText('mark_scheme')
    await r.page.getByTestId('path-ai').click()
    await r.page.getByTestId('ai-key').fill('not-a-key-at-all')
    await r.page.getByTestId('save-key').click()
    await expect(r.page.getByText(/does not look like an OpenRouter key/)).toBeVisible()
    await r.page.getByTestId('finish-onboarding').click()
    await expect(r.page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    expect(await blockedRequests(r.app)).toEqual([])
    await close(r)

    // Not shown again.
    const again = await launch(env)
    await expect(again.page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    await close(again)
  })

  // Live test against OpenRouter. Runs only when a key is provided in the environment;
  // the key is typed into the app like a user would and is never written to the repository.
  test('AI: connect a key, generate a mixed quiz from a PDF, and have written answers marked', async () => {
    const key = process.env.TALLY_E2E_OPENROUTER_KEY
    test.skip(!key, 'Set TALLY_E2E_OPENROUTER_KEY to run the live AI test')
    test.setTimeout(12 * 60_000)
    const env = newEnv()
    const r = await launch(env)
    await r.page.getByRole('button', { name: /Create my data folder/ }).click()
    await r.page.getByTestId('sync-first-skip').click()
    await r.page.getByTestId('path-ai').click()
    await r.page.getByTestId('ai-key').fill(key!)
    await r.page.getByTestId('save-key').click()
    await expect(r.page.getByTestId('ai-connected')).toBeVisible({ timeout: 30_000 })
    if (process.env.TALLY_E2E_MODEL) {
      await r.app.evaluate(() => undefined)
      await r.page.getByTestId('model-select').selectOption(process.env.TALLY_E2E_MODEL)
    }
    await r.page.getByTestId('finish-onboarding').click()
    await createModule(r.page, 'Plant biology')

    await r.page.getByRole('link', { name: 'New quiz' }).first().click()
    await r.page.getByTestId('method-ai').click()
    await r.page.getByTestId('gen-topic').fill('Photosynthesis: what it does and where it happens.')
    await stubOpenDialog(r.app, path.resolve(__dirname, '../fixtures/sample.pdf'))
    await r.page.getByRole('button', { name: /Add files/ }).click()
    await expect(r.page.getByRole('checkbox', { name: /Sample/ })).toBeChecked()
    await r.page.getByRole('radiogroup', { name: 'Question format' }).getByRole('radio', { name: 'Mixed' }).click()
    await r.page.locator('input[type=range]').fill('4')
    await r.page.getByTestId('generate').click()
    await expect(r.page.getByTestId('ai-generated')).toBeVisible({ timeout: 5 * 60_000 })
    await expect(r.page.getByTestId('import-errors')).toHaveCount(0)
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/ai-preview.png'), fullPage: true })
    await r.page.getByTestId('save-import').click()

    await r.page.getByTestId('start-quiz').click()
    const total = await r.page.locator('.nav-q:not(.nav-q-submit)').count()
    for (let i = 1; i <= total; i++) {
      await onQuestion(r.page, i)
      if (await r.page.getByTestId('written-input').count()) {
        await r.page.getByTestId('written-input').fill(
          'Photosynthesis converts light energy into chemical energy stored in glucose, and it takes place in the chloroplasts.'
        )
        await expect(r.page.locator('.take-save')).toHaveText('Saved')
        await r.page.keyboard.press('Escape')
      } else {
        await r.page.keyboard.press('a')
      }
      await r.page.keyboard.press('Enter')
    }
    await r.page.getByTestId('submit').click()
    await expect(r.page.getByTestId('result-pct')).toBeVisible({ timeout: 5 * 60_000 })
    if (process.env.TALLY_E2E_VERBOSE) {
      const mirror = path.join(dataDirOf(env), 'quizzes', 'Plant biology')
      for (const f of fs.readdirSync(mirror)) console.log(fs.readFileSync(path.join(mirror, f), 'utf8'))
      console.log(await r.page.locator('.written-review').allInnerTexts())
    }
    if (process.env.TALLY_SCREENSHOTS) {
      await r.page.locator('#review-h').scrollIntoViewIfNeeded()
      await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/ai-results.png') })
    }
    const written = await r.page.locator('.written-review').count()
    if (written > 0) {
      await expect(r.page.getByText(/Marked by .* against the mark scheme/).first()).toBeVisible()
    }

    // The PDF was saved to the module and the quiz remembers it.
    await r.page.locator('.eyebrow a').nth(1).click()
    await expect(r.page.getByTestId('generated-from')).toContainText('Sample')
    const before = Number((await r.page.locator('.facts dd').first().textContent()) ?? 0)
    await r.page.getByTestId('extend').click()
    await expect(r.page.getByText(/Adding new questions to/)).toBeVisible()
    await expect(r.page.getByRole('checkbox', { name: /Sample/ })).toBeChecked()
    await r.page.locator('input[type=range]').fill('3')
    await r.page.getByTestId('generate').click()
    await expect(r.page.getByTestId('ai-generated')).toContainText(/new questions? added/, { timeout: 5 * 60_000 })
    await expect(r.page.getByRole('button', { name: /Save as version 2/ })).toBeVisible()
    await r.page.getByTestId('save-import').click()
    await expect(r.page.getByText('v2').first()).toBeVisible()
    const after = Number((await r.page.locator('.facts dd').first().textContent()) ?? 0)
    expect(after).toBeGreaterThan(before)
    await nav(r.page, 'Modules').click()
    await r.page.locator('#main').getByRole('link', { name: 'Plant biology' }).click()
    await expect(r.page.getByTestId('materials')).toContainText('In 2 quiz versions')
    expect(await blockedRequests(r.app)).toEqual([])
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })

  test('module materials: add week by week, rename, see what is not quizzed yet, remove', async () => {
    const env = newEnv()
    let r = await launch(env)
    await setupDefault(r.page)
    await createModule(r.page, 'Cell Biology')
    const w1 = path.join(env.root, 'week_1_membranes.md')
    fs.writeFileSync(w1, '# Membranes\n\nThe phospholipid bilayer is selectively permeable. Osmosis moves water.')
    await stubOpenDialog(r.app, w1)
    await r.page.getByTestId('add-materials').click()
    const section = r.page.getByTestId('materials')
    await expect(section).toContainText('Week 1 membranes')
    await expect(section).toContainText('Not quizzed yet')
    await expect(section.getByTestId('quiz-unused')).toContainText('Quiz the new one')
    expect(fs.existsSync(path.join(dataDirOf(env), 'materials', 'Cell Biology', 'week_1_membranes.md'))).toBe(true)

    // Rename.
    await section.getByRole('button', { name: 'Rename Week 1 membranes', exact: true }).click()
    await section.getByLabel('Label').fill('Week 1 – Membranes')
    await section.getByRole('button', { name: 'Save' }).click()
    await expect(section).toContainText('Week 1 – Membranes')

    // The same file again is refused.
    await stubOpenDialog(r.app, w1)
    await r.page.getByTestId('add-materials').click()
    await expect(section).toContainText('already in Cell Biology')

    // A second week, then the generate shortcut preselects the unused ones.
    const w2 = path.join(env.root, 'week2.txt')
    fs.writeFileSync(w2, 'Active transport uses carrier proteins and ATP to move substances against a gradient.')
    await stubOpenDialog(r.app, w2)
    await r.page.getByTestId('add-materials').click()
    await expect(section.getByTestId('quiz-unused')).toContainText('Quiz the 2 new ones')
    await section.getByTestId('quiz-unused').click()
    await expect(r.page.getByRole('heading', { level: 1, name: 'New quiz' })).toBeVisible()
    await close(r)

    // Persisted after a restart; remove one.
    r = await launch(env)
    await nav(r.page, 'Modules').click()
    await r.page.locator('#main').getByRole('link', { name: 'Cell Biology' }).click()
    const again = r.page.getByTestId('materials')
    await expect(again).toContainText('2 files')
    await again.getByRole('button', { name: 'Remove Week2' }).click()
    await r.page.getByRole('button', { name: 'Remove material' }).click()
    await expect(again).toContainText('1 file')
    expect(fs.existsSync(path.join(dataDirOf(env), 'materials', 'Cell Biology', 'week2.txt'))).toBe(false)

    // Select several and delete them together.
    const more: [string, string][] = [
      ['week3.txt', 'Mitosis makes two identical diploid cells.'],
      ['week4.txt', 'Meiosis makes four haploid cells that differ.'],
      ['week5.txt', 'Enzymes lower the activation energy of reactions.']
    ]
    for (const [name, body] of more) {
      const f = path.join(env.root, name)
      fs.writeFileSync(f, body)
      await stubOpenDialog(r.app, f)
      await r.page.getByTestId('add-materials').click()
      await expect(again).toContainText(name.replace('.txt', '').replace('w', 'W'))
    }
    await expect(again).toContainText('4 files')
    await again.getByRole('checkbox', { name: 'Select Week3' }).click()
    // Shift-click selects the range up to here.
    await again.getByRole('checkbox', { name: 'Select Week5' }).click({ modifiers: ['Shift'] })
    await expect(r.page.getByTestId('materials-selection')).toContainText('3 selected')
    await again.getByRole('checkbox', { name: 'Select Week4' }).click()
    await expect(r.page.getByTestId('materials-selection')).toContainText('2 selected')
    await r.page.getByTestId('materials-delete-selected').click()
    await expect(r.page.getByRole('heading', { name: 'Remove 2 materials?' })).toBeVisible()
    await r.page.getByTestId('confirm-remove-materials').click()
    await expect(again).toContainText('2 files')
    await expect(again).not.toContainText('Week3')
    await expect(again).not.toContainText('Week5')
    await expect(r.page.getByTestId('materials-selection')).toHaveCount(0)
    expect(fs.existsSync(path.join(dataDirOf(env), 'materials', 'Cell Biology', 'week3.txt'))).toBe(false)
    expect(fs.existsSync(path.join(dataDirOf(env), 'materials', 'Cell Biology', 'week4.txt'))).toBe(true)
    // Select all, then clear.
    await again.getByTestId('materials-select-all').check()
    await expect(r.page.getByTestId('materials-selection')).toContainText('2 selected')
    await r.page.getByTestId('materials-selection').getByRole('button', { name: 'Clear' }).click()
    await expect(r.page.getByTestId('materials-selection')).toHaveCount(0)
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })
  test('Claude: connect to Claude Desktop, Claude makes a draft quiz through the packaged MCP server, then review and add it', async () => {
    const env = newEnv()
    const claudeDir = path.join(env.root, 'Claude')
    fs.mkdirSync(claudeDir)
    const claudeConfig = path.join(claudeDir, 'claude_desktop_config.json')
    fs.writeFileSync(claudeConfig, JSON.stringify({ mcpServers: { other: { command: 'other-server' } }, theme: 'dark' }))
    const r = await launch(env, { TALLY_CLAUDE_DESKTOP_CONFIG: claudeConfig })
    await r.app.evaluate(({ shell }) => {
      shell.openExternal = (async () => undefined) as typeof shell.openExternal
    })
    await setupDefault(r.page)
    await createModule(r.page, 'Cell Biology')

    // New quiz offers Claude; it isn't connected yet.
    await r.page.getByRole('link', { name: 'New quiz' }).first().click()
    await r.page.getByTestId('method-claude').click()
    const panel = r.page.getByTestId('make-with-claude')
    await expect(panel).toContainText("isn't connected to Claude")
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/claude-panel.png') })

    // Connect: Tally is added to Claude Desktop's config, keeping what was there.
    await panel.getByTestId('claude-connect').click()
    await expect(r.page.getByText('Found on this computer')).toBeVisible()
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/claude-connect.png') })
    await r.page.getByTestId('claude-connect-go').click()
    await expect(r.page.getByRole('heading', { name: 'Restart Claude Desktop' })).toBeVisible()
    const config = JSON.parse(fs.readFileSync(claudeConfig, 'utf8')) as {
      theme: string
      mcpServers: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
    }
    expect(config.theme).toBe('dark')
    expect(config.mcpServers.other.command).toBe('other-server')
    const tally = config.mcpServers.tally
    expect(tally.command).toBe(executablePath())
    expect(tally.args?.[0]).toContain('app.asar')
    expect(fs.existsSync(`${claudeConfig}.before-tally.bak`)).toBe(true)

    // Start the server the way Claude Desktop would, from the packaged app.
    const server = spawn(tally.command, tally.args ?? [], { env: { ...process.env, ...tally.env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const pending = new Map<number, (v: { result?: Record<string, unknown>; error?: unknown }) => void>()
    let buffer = ''
    server.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 1)
        if (!line.trim()) continue
        const msg = JSON.parse(line) as { id: number; result?: Record<string, unknown>; error?: unknown }
        pending.get(msg.id)?.(msg)
      }
    })
    let nextId = 1
    const call = (method: string, params: unknown = {}): Promise<{ result?: Record<string, unknown>; error?: unknown }> => {
      const id = nextId++
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      return new Promise((resolve) => pending.set(id, resolve))
    }
    const tool = async (name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> => {
      const res = (await call('tools/call', { name, arguments: args })).result as { isError?: boolean; content: { text: string }[] }
      return { isError: res.isError, text: res.content[0].text }
    }
    try {
      const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } })
      expect((init.result?.serverInfo as { name: string }).name).toBe('tally')
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)

      // Tally notices Claude connecting.
      await expect(r.page.getByRole('heading', { name: 'Claude is connected' })).toBeVisible({ timeout: 15_000 })
      await r.page.getByRole('button', { name: 'Done' }).click()

      const modules = await tool('list_modules', {})
      expect(modules.text).toContain('Cell Biology')

      // Creating quizzes is off until the person allows it.
      const quiz = {
        module: 'Cell Biology',
        title: 'Membranes',
        questions: [
          { type: 'single', question: 'What does osmosis move?', options: ['Water', 'Glucose', 'Ions', 'Proteins', 'Lipids'], correct: ['A'], topic: 'Transport', hint: 'Which molecule passes most easily through aquaporins?' },
          { type: 'multi', question: 'Which use ATP?', options: ['Active transport', 'Diffusion', 'Endocytosis', 'Osmosis', 'Exocytosis'], correct: ['A', 'C', 'E'], marks: 2, topic: 'Transport', hint: 'Which of them move something against its gradient, or move the membrane itself?' },
          {
            type: 'written',
            question: 'Explain why the bilayer is selectively permeable.',
            marks: 2,
            model_answer: 'Its hydrophobic core blocks ions and polar molecules.',
            mark_scheme: [
              { point: 'Hydrophobic core', marks: 1 },
              { point: 'Blocks ions and polar molecules', marks: 1 }
            ],
            topic: 'Membranes',
            hint: 'Start with what the inside of the bilayer is made of.'
          }
        ]
      }
      const refused = await tool('create_quiz', quiz)
      expect(refused.isError).toBe(true)
      expect(refused.text).toContain('Settings')

      // Allow it from the New quiz panel, which now shows the prompt to give Claude.
      await expect(panel.getByTestId('claude-prompt')).toContainText('quiz for Cell Biology')
      if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/claude-prompt.png') })
      await panel.getByText('Let Claude save quizzes to Tally').click()
      await expect(panel.getByRole('switch')).toHaveCount(0)

      const made = await tool('create_quiz', quiz)
      expect(made.isError).toBeFalsy()
      expect(made.text).toContain('draft')

      // A quiz with a picture Claude drew, and question types create_quiz can't make.
      const guide = await tool('get_quiz_csv_guide', {})
      expect(guide.text).toContain('create_quiz_from_csv')
      const pictured = await tool('create_quiz_from_csv', {
        module: 'Cell Biology',
        title: 'Cell diagram',
        csv: [
          'question,option_a,option_b,option_c,type,correct,marks,topic,image,items,hint',
          'Which part of the cell shown is labelled X?,Nucleus,Ribosome,Membrane,single,A,1,Cells,images/cell.svg,,What sits in the middle and holds the DNA?',
          'How many membranes does a mitochondrion have? Give a number.,,,,short,2,1,Organelles,,,Look for an inner one as well as an outer one.',
          'Match each organelle to its job.,Energy,Proteins,,match,1:A;2:B,2,Organelles,,Mitochondrion;Ribosome,Start with the one you know best.'
        ].join('\n'),
        images: [
          {
            path: 'images/cell.svg',
            svg: '<svg viewBox="0 0 120 80" width="120" height="80"><rect width="120" height="80" fill="white"/><ellipse cx="60" cy="40" rx="55" ry="35" fill="none" stroke="black" stroke-width="2"/><circle cx="60" cy="40" r="14" fill="none" stroke="black" stroke-width="2"/><text x="56" y="45" font-family="Arial" font-size="12">X</text></svg>'
          }
        ]
      })
      expect(pictured.isError).toBeFalsy()
      expect(JSON.parse(pictured.text)).toMatchObject({ saved_as_draft: true, questions: 3, pictures: 1 })
    } finally {
      server.kill()
    }

    // The draft waits in the module until it is reviewed.
    await nav(r.page, 'Modules').click()
    await r.page.locator('#main').getByRole('link', { name: 'Cell Biology' }).click()
    const drafts = r.page.getByTestId('drafts')
    await expect(drafts).toContainText('made a draft quiz: Membranes')
    await expect(drafts).toContainText('3 questions')
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/claude-draft-banner.png') })
    await drafts.getByRole('region', { name: /Membranes/ }).getByTestId('draft-review').click()
    await expect(r.page.getByText('Explain why the bilayer is selectively permeable.')).toBeVisible()
    if (process.env.TALLY_SCREENSHOTS) await r.page.screenshot({ path: path.resolve(__dirname, '../../screenshots/claude-draft-review.png') })
    await r.page.getByTestId('draft-add').click()
    await expect(r.page.getByRole('link', { name: 'Membranes' })).toBeVisible()

    // The draft with a picture shows it when reviewed, and the quiz keeps it.
    await expect(drafts).toContainText('made a draft quiz: Cell diagram')
    await expect(drafts).toContainText('1 picture')
    await drafts.getByTestId('draft-review').click()
    const dialog = r.page.getByRole('dialog')
    await expect(dialog).toContainText('1 short answer, 1 match')
    const picture = dialog.locator('img[src^="data:image/svg+xml"]')
    await expect(picture).toBeVisible()
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await r.page.getByTestId('draft-add').click()
    await expect(drafts).toHaveCount(0)
    await expect(r.page.getByRole('link', { name: 'Cell diagram' })).toBeVisible()

    // Settings shows the connection and can remove Tally from Claude Desktop again.
    await nav(r.page, 'Settings').click()
    const settings = r.page.getByTestId('claude-settings')
    await expect(settings.getByTestId('claude-status')).toContainText('Claude last used Tally: today')
    await expect(settings.getByTestId('claude-code-command')).toContainText('claude mcp add tally')
    await settings.getByRole('button', { name: 'Remove from Claude Desktop' }).click()
    await expect(settings.getByRole('button', { name: 'Remove from Claude Desktop' })).toHaveCount(0)
    const after = JSON.parse(fs.readFileSync(claudeConfig, 'utf8')) as { mcpServers: Record<string, unknown> }
    expect(Object.keys(after.mcpServers)).toEqual(['other'])
    expect(r.consoleErrors).toEqual([])
    await close(r)
  })
})
