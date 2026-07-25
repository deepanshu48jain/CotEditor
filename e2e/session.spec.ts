import { test, expect } from '@playwright/test'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ELECTRON_GPU_FLAGS = ['--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu']

/** launch against a SPECIFIC profile dir so two runs share session/autosave state */
async function launchWithProfile(userData: string, fileArgs: string[] = []) {
  const app = await electron.launch({
    args: [...ELECTRON_GPU_FLAGS, join(__dirname, '..', 'out', 'main', 'index.js'), ...fileArgs],
    env: { ...process.env, COT_TEST_USER_DATA: userData },
  })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
  })
  return app
}

/** drive a main-process handler the way the UI would */
function invoke(window: Page, channel: string, payload?: unknown): Promise<unknown> {
  return window.evaluate(
    ([ch, data]) => {
      const cot = (globalThis as unknown as {
        cot: { invoke: (c: string, p?: unknown) => Promise<unknown> }
      }).cot
      return cot.invoke(ch as string, data)
    },
    [channel, payload] as [string, unknown],
  )
}

/**
 * Quit the way File ▸ Quit does. Restorable state (each document's caret and
 * scroll offset) is snapshotted into the session file as the app quits, so a
 * test that wants it back has to go through the real quit rather than killing
 * the process.
 */
async function quitApp(app: ElectronApplication, window: Page): Promise<void> {
  // the app dies mid-call, so the invoke promise never settles: do not await it
  await window.evaluate(() => {
    const cot = (globalThis as unknown as {
      cot: { invoke: (c: string, p?: unknown) => Promise<unknown> }
    }).cot
    void cot.invoke('app:quit')
  })
  await app.close().catch(() => undefined)
}

const scrollTopOf = (window: Page): Promise<number> =>
  window
    .locator('.cm-scroller')
    .first()
    .evaluate((element) => element.scrollTop)

test('unsaved untitled work survives a relaunch via autosave', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))

  // first run: type without saving, wait for the autosave cadence, then quit
  const first = await launchWithProfile(profile)
  const window1 = await first.firstWindow()
  const editor1 = window1.locator('.cm-content')
  await editor1.waitFor()
  await editor1.click()
  await window1.keyboard.type('precious unsaved words')
  await window1.waitForTimeout(5500) // > AUTOSAVE_INTERVAL_MS
  await first.close()

  // second run: the buffer restores as a dirty untitled document
  const second = await launchWithProfile(profile)
  const window2 = await second.firstWindow()
  const editor2 = window2.locator('.cm-content')
  await editor2.waitFor()
  await expect(editor2).toContainText('precious unsaved words', { timeout: 10_000 })
  await second.close()
})

test('open saved documents reopen on relaunch (quitAlwaysKeepsWindows)', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const filePath = join(dir, 'kept.txt')
  writeFileSync(filePath, 'kept across relaunch\n', 'utf8')

  const first = await launchWithProfile(profile)
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  // open through main (records the path in the live session file)
  const opened = await window1.evaluate(async (path) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    return (await cot.invoke('doc:open-path', { path })) as { text: string }
  }, filePath)
  expect(opened.text).toContain('kept across relaunch')
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  const second = await launchWithProfile(profile)
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  await expect(window2.locator('.cm-content').first()).toContainText('kept across relaunch', {
    timeout: 10_000,
  })
  await expect(window2).toHaveTitle(/kept\.txt/)
  await second.close()
})

test('a file opened at cold start outranks the restored session tab', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const keptPath = join(dir, 'kept.txt')
  const argvPath = join(dir, 'argv.txt')
  writeFileSync(keptPath, 'the session file\n', 'utf8')
  writeFileSync(argvPath, 'the explicitly opened file\n', 'utf8')

  // first run: leave kept.txt in the session
  const first = await launchWithProfile(profile)
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await window1.evaluate(async (path) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    await cot.invoke('doc:open-path', { path })
  }, keptPath)
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  // second run: cold start "double-clicking" argv.txt — it must be frontmost
  const second = await launchWithProfile(profile, [argvPath])
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  await expect(window2.locator('.cm-content')).toContainText('the explicitly opened file', {
    timeout: 10_000,
  })
  await expect(window2).toHaveTitle(/argv\.txt/)
  // the session tab is restored in the background — no duplicates, no untitled
  await expect(window2.getByRole('tab')).toHaveCount(2)
  await expect(window2.getByRole('tab', { name: 'argv.txt' })).toHaveAttribute('aria-selected', 'true')
  await expect(window2.getByRole('tab', { name: 'kept.txt' })).toHaveAttribute('aria-selected', 'false')
  await second.close()
})

test('the previously selected tab is frontmost after a plain relaunch', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const firstPath = join(dir, 'first.txt')
  const secondPath = join(dir, 'second.txt')
  writeFileSync(firstPath, 'contents of first\n', 'utf8')
  writeFileSync(secondPath, 'contents of second\n', 'utf8')

  // first run: open both from the command line — the last argv file starts
  // frontmost — then select the first tab and let the session record it
  const first = await launchWithProfile(profile, [firstPath, secondPath])
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await expect(window1.locator('.cm-content')).toContainText('contents of second', { timeout: 10_000 })
  await window1.getByRole('tab', { name: 'first.txt' }).click()
  await expect(window1.locator('.cm-content')).toContainText('contents of first')
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  // second run: the remembered tab — not the last in tab order — is frontmost
  const second = await launchWithProfile(profile)
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  await expect(window2.locator('.cm-content')).toContainText('contents of first', { timeout: 10_000 })
  await expect(window2.getByRole('tab', { name: 'first.txt' })).toHaveAttribute('aria-selected', 'true')
  await second.close()
})

test('a document reopens at its remembered caret and scroll offset', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const filePath = join(dir, 'long.txt')
  // long enough that the caret at the end is far below the fold
  const lines = Array.from({ length: 400 }, (_, index) => `line ${index + 1}`)
  writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8')

  // open it the way a double-click would, so the window really shows it
  const first = await launchWithProfile(profile, [filePath])
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await expect(window1.locator('.cm-content').first()).toContainText('line 1', { timeout: 10_000 })

  // move the caret to the end of the document, which scrolls there too
  await window1.locator('.cm-content').first().click()
  await window1.keyboard.press('Control+End')
  await expect(window1.getByTestId('status-bar')).toContainText('Line: 401')
  const scrolledTo = await scrollTopOf(window1)
  expect(scrolledTo).toBeGreaterThan(0)
  await window1.waitForTimeout(1500) // > the view-state coalescing window
  await quitApp(first, window1)

  // relaunch: the caret is where it was left, and so is the scroll offset
  const second = await launchWithProfile(profile)
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  await expect(window2.getByTestId('status-bar')).toContainText('Line: 401', { timeout: 10_000 })
  await expect.poll(() => scrollTopOf(window2), { timeout: 10_000 }).toBeGreaterThan(0)
  await expect(window2).toHaveTitle(/long\.txt/)
  // the same offset, not merely "somewhere below the top"
  await expect
    .poll(async () => Math.abs((await scrollTopOf(window2)) - scrolledTo), { timeout: 10_000 })
    .toBeLessThan(40)
  // …so the end of the document is on screen again
  await expect(window2.locator('.cm-content').first()).toContainText('line 400')
  await second.close()
})

test('each window comes back at its own frame', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const filePath = join(dir, 'framed.txt')
  writeFileSync(filePath, 'a window with a frame to remember\n', 'utf8')

  const first = await launchWithProfile(profile, [filePath])
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await expect(window1.locator('.cm-content').first()).toContainText('frame to remember', {
    timeout: 10_000,
  })

  // moving/resizing is what records the window's own frame in its session entry
  await first.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win?.setBounds({ x: 140, y: 110, width: 960, height: 660 })
  })
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  const second = await launchWithProfile(profile)
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  const bounds = await second.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBounds(),
  )
  expect(bounds).toBeTruthy()
  expect(Math.abs((bounds?.width ?? 0) - 960)).toBeLessThanOrEqual(20)
  expect(Math.abs((bounds?.height ?? 0) - 660)).toBeLessThanOrEqual(20)
  expect(Math.abs((bounds?.x ?? 0) - 140)).toBeLessThanOrEqual(20)
  expect(Math.abs((bounds?.y ?? 0) - 110)).toBeLessThanOrEqual(20)
  await second.close()
})

test('a multi-window layout restores each window with its own documents', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-doc-'))
  const alpha = join(dir, 'alpha.txt')
  const beta = join(dir, 'beta.txt')
  const gamma = join(dir, 'gamma.txt')
  writeFileSync(alpha, 'the alpha document\n', 'utf8')
  writeFileSync(beta, 'the beta document\n', 'utf8')
  writeFileSync(gamma, 'the gamma document\n', 'utf8')

  // window one keeps two tabs …
  const first = await launchWithProfile(profile, [alpha, beta])
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await expect(window1.getByRole('tab', { name: /alpha\.txt/ })).toBeVisible({ timeout: 10_000 })
  await expect(window1.getByRole('tab', { name: /beta\.txt/ })).toBeVisible()
  // … while the third document gets a window of its own
  const gammaWindowPromise = first.waitForEvent('window')
  await invoke(window1, 'doc:open-new-window', { paths: [gamma] })
  const gammaWindow = await gammaWindowPromise
  await expect(gammaWindow.locator('.cm-content').first()).toContainText('the gamma document', {
    timeout: 10_000,
  })
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  // relaunch: both windows return, each holding what it held
  const second = await launchWithProfile(profile)
  await expect.poll(() => second.windows().length, { timeout: 15_000 }).toBe(2)
  for (const w of second.windows()) {
    await w.locator('.cm-content').first().waitFor({ timeout: 10_000 })
  }

  const tabCounts = await Promise.all(second.windows().map((w) => w.getByRole('tab').count()))
  const multiTab = second.windows()[tabCounts.findIndex((count) => count > 1)]
  const singleTab = second.windows()[tabCounts.findIndex((count) => count <= 1)]
  expect(multiTab).toBeTruthy()
  expect(singleTab).toBeTruthy()
  await expect(multiTab!.getByRole('tab', { name: /alpha\.txt/ })).toBeVisible()
  await expect(multiTab!.getByRole('tab', { name: /beta\.txt/ })).toBeVisible()
  await expect(multiTab!.getByRole('tab', { name: /gamma\.txt/ })).toHaveCount(0)
  await expect(singleTab!.locator('.cm-content').first()).toContainText('the gamma document')
  await second.close()
})

test('a folder window restores its folder and the child it was showing', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'cot-session-e2e-'))
  const dir = mkdtempSync(join(tmpdir(), 'cot-session-folder-'))
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'readme.txt'), 'the readme child\n', 'utf8')
  writeFileSync(join(dir, 'src', 'main.js'), 'console.log("the main child")\n', 'utf8')

  const first = await launchWithProfile(profile)
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  const folderPromise = first.waitForEvent('window')
  await invoke(window1, 'folder:new-window', { path: dir })
  const folderWindow = await folderPromise
  const sidebar = folderWindow.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar).toBeVisible({ timeout: 10_000 })
  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(folderWindow.locator('.cm-content').first()).toContainText('the readme child')
  await folderWindow.waitForTimeout(1000) // session file write debounce
  await first.close()

  // relaunch: the folder window is back on its folder, showing the same child
  const second = await launchWithProfile(profile)
  // the sidebar is what marks a window as the folder one; it renders once the
  // restored window has pulled its folder session
  const findFolderWindow = async (): Promise<Page | undefined> => {
    const windows = second.windows()
    const counts = await Promise.all(
      windows.map((w) => w.getByRole('complementary', { name: 'File Browser' }).count()),
    )
    return windows[counts.findIndex((count) => count > 0)]
  }
  await expect.poll(async () => (await findFolderWindow()) !== undefined, { timeout: 20_000 }).toBe(
    true,
  )
  const restoredFolder = await findFolderWindow()
  expect(restoredFolder).toBeTruthy()
  await expect(restoredFolder!.getByRole('complementary', { name: 'File Browser' })).toBeVisible()
  await expect(restoredFolder!.locator('.cm-content').first()).toContainText('the readme child', {
    timeout: 10_000,
  })
  // a folder window is titled after its folder, not after the child
  await expect(restoredFolder!).toHaveTitle(new RegExp(dir.split(/[\\/]/).pop() ?? ''))
  await second.close()
})
