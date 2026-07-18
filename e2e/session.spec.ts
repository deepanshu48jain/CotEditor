import { test, expect } from '@playwright/test'
import { _electron as electron } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
