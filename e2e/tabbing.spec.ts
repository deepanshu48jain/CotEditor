import { test, expect } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clickMenuItem, documentWindows, invoke, launchApp, seedSettings } from './helpers'

/**
 * Window tabbing (`windowTabbing`, the port of `NSWindow.userTabbingPreference`).
 *
 * The default is -1 ("respect the system"), and since Windows has no system
 * tabbing preference it resolves the way macOS's factory default does — "in
 * full screen" — so File ▸ New spawns a WINDOW unless the frontmost one is full
 * screen. New Tab and New Window override the preference outright.
 */

/** the boot untitled document's tab title */
const UNTITLED = /Untitled/

test('File ▸ New opens a new window with the default preference', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  expect((await documentWindows(app)).length).toBe(1)

  const appeared = app.waitForEvent('window')
  await clickMenuItem(window, 'File', /^New Ctrl\+N$/)
  const created = await appeared
  await created.locator('.cm-content').first().waitFor({ timeout: 15_000 })

  expect((await documentWindows(app)).length).toBe(2)
  // …and the original window did NOT gain a tab
  await expect(window.getByRole('tab')).toHaveCount(0)
  await app.close()
})

test('Ctrl+T forces a tab in the same window', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()

  await window.keyboard.press('Control+t')
  await expect(window.getByRole('tab')).toHaveCount(2)
  await expect(window.getByRole('tab', { name: UNTITLED })).toHaveCount(2)
  // no second window came up
  expect((await documentWindows(app)).length).toBe(1)
  await app.close()
})

test('File ▸ New Window forces a window even when the preference says tab', async () => {
  // windowTabbing: 1 == "always tab"; New Window must still detach
  const app = await launchApp({ userData: seedSettings({ windowTabbing: 1 }) })
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const appeared = app.waitForEvent('window')
  await clickMenuItem(window, 'File', /^New Window/)
  const created = await appeared
  await created.locator('.cm-content').first().waitFor({ timeout: 15_000 })

  expect((await documentWindows(app)).length).toBe(2)
  await expect(window.getByRole('tab')).toHaveCount(0)
  await app.close()
})

test('with windowTabbing: 1 seeded, File ▸ New opens a tab instead of a window', async () => {
  const app = await launchApp({ userData: seedSettings({ windowTabbing: 1 }) })
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()

  await clickMenuItem(window, 'File', /^New Ctrl\+N$/)
  await expect(window.getByRole('tab')).toHaveCount(2)
  expect((await documentWindows(app)).length).toBe(1)
  await app.close()
})

test('windowTabbing: 0 (manual) keeps File ▸ New on a separate window', async () => {
  const app = await launchApp({ userData: seedSettings({ windowTabbing: 0 }) })
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const appeared = app.waitForEvent('window')
  await clickMenuItem(window, 'File', /^New Ctrl\+N$/)
  const created = await appeared
  await created.locator('.cm-content').first().waitFor({ timeout: 15_000 })
  expect((await documentWindows(app)).length).toBe(2)
  await app.close()
})

test('opening a file claims and replaces the transient untitled document', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-transient-'))
  const filePath = join(dir, 'claimed.txt')
  writeFileSync(filePath, 'the file that claims the placeholder\n', 'utf8')

  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  // the boot document is the transient placeholder
  await expect(window).toHaveTitle(UNTITLED)

  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never
  }, filePath)

  // File ▸ Open goes through the open pipeline, which claims the placeholder
  await invoke(window, 'doc:open-dialog')

  await expect(window.locator('.cm-content').first()).toContainText(
    'the file that claims the placeholder',
    { timeout: 10_000 },
  )
  // the untitled placeholder is gone: no second window, no leftover tab
  expect((await documentWindows(app)).length).toBe(1)
  await expect(window.getByRole('tab', { name: UNTITLED })).toHaveCount(0)
  await expect(window).toHaveTitle(/claimed\.txt/)
  await app.close()
})

test('a forced new-window open leaves the transient untitled alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-transient-'))
  const filePath = join(dir, 'standalone.txt')
  writeFileSync(filePath, 'opened into a window of its own\n', 'utf8')

  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never
  }, filePath)

  const appeared = app.waitForEvent('window')
  await invoke(window, 'doc:open-dialog-new-window')
  const created = await appeared
  await expect(created.locator('.cm-content').first()).toContainText(
    'opened into a window of its own',
    { timeout: 15_000 },
  )

  // the placeholder window survives untouched
  expect((await documentWindows(app)).length).toBe(2)
  await expect(window).toHaveTitle(UNTITLED)
  await app.close()
})
