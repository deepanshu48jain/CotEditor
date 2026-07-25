import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launchApp, seedSettings } from './helpers'

/**
 * The File menu is dynamic now, exactly as upstream's is: `NSDocument`'s
 * autosaving-in-place mode swaps Save As… for Duplicate / Rename… / Move To…
 * and moves Revert to Saved under a Revert To ▸ submenu that also offers
 * Browse All Versions…. Menu items carry `isVisible`, so the items are absent
 * rather than merely disabled.
 *
 * A menu item's accessible name carries its accelerator ("Save As… Ctrl+Shift+S"),
 * so items with a shortcut are matched by an anchored regex.
 */

const SAVE_AS = /^Save As…/
const REVERT_TO_SAVED = 'Revert to Saved'

async function openFileMenu(window: Page): Promise<void> {
  await window.getByRole('menuitem', { name: 'File', exact: true }).click()
  await expect(window.getByRole('menuitem', { name: /^New Window/ })).toBeVisible()
}

test('with autosave in place (the default) the File menu shows the document-management items', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await openFileMenu(window)
  for (const present of ['Duplicate', 'Rename…', 'Move To…', 'Revert To']) {
    await expect(window.getByRole('menuitem', { name: present, exact: true })).toBeVisible()
  }
  // the non-autosave forms are hidden, not just disabled
  await expect(window.getByRole('menuitem', { name: SAVE_AS })).toHaveCount(0)
  await expect(window.getByRole('menuitem', { name: REVERT_TO_SAVED, exact: true })).toHaveCount(0)

  // Revert To ▸ carries both of upstream's children
  await window.getByRole('menuitem', { name: 'Revert To', exact: true }).hover()
  await expect(
    window.getByRole('menuitem', { name: REVERT_TO_SAVED, exact: true }),
  ).toBeVisible()
  await expect(
    window.getByRole('menuitem', { name: 'Browse All Versions…', exact: true }),
  ).toBeVisible()
  await app.close()
})

test('with autosave off the File menu shows Save As… and the flat Revert instead', async () => {
  const app = await launchApp({ userData: seedSettings({ enablesAutosaveInPlace: false }) })
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await openFileMenu(window)
  await expect(window.getByRole('menuitem', { name: SAVE_AS })).toBeVisible()
  // the flat Revert to Saved is a direct child of File in this mode …
  await expect(window.getByRole('menuitem', { name: REVERT_TO_SAVED, exact: true })).toBeVisible()
  // … and the Revert To ▸ submenu is gone entirely, both its children hidden
  await expect(window.getByRole('menuitem', { name: 'Revert To', exact: true })).toHaveCount(0)

  for (const gone of ['Duplicate', 'Rename…', 'Move To…']) {
    await expect(window.getByRole('menuitem', { name: gone, exact: true })).toHaveCount(0)
  }
  await app.close()
})

test('flipping the setting at runtime reshapes the File menu', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await openFileMenu(window)
  await expect(window.getByRole('menuitem', { name: 'Duplicate', exact: true })).toBeVisible()
  await window.keyboard.press('Escape')

  // change the setting the way the Settings window would
  await invoke(window, 'settings:set', { key: 'enablesAutosaveInPlace', value: false })

  await expect
    .poll(async () => {
      await openFileMenu(window)
      const count = await window.getByRole('menuitem', { name: SAVE_AS }).count()
      await window.keyboard.press('Escape')
      return count
    })
    .toBe(1)

  await openFileMenu(window)
  await expect(window.getByRole('menuitem', { name: 'Duplicate', exact: true })).toHaveCount(0)
  await app.close()
})

test('Open Recent goes through the open pipeline and claims the untitled placeholder', async () => {
  // Every open route agrees on the destination and on who owns the transient
  // untitled document (Swift: DocumentController.openDocument). Open Recent
  // used to open straight into the current window, leaving "Untitled" beside
  // the file it just opened.
  const profile = seedSettings({ quitAlwaysKeepsWindows: false })
  const dir = mkdtempSync(join(tmpdir(), 'cot-recent-'))
  const filePath = join(dir, 'recent.txt')
  writeFileSync(filePath, 'a file worth remembering\n', 'utf8')

  // first run: open it once so it lands in the recents list. Going through the
  // open dialog (not doc:open-path, which opens in main without telling the
  // renderer) is what actually registers the recent document.
  const first = await launchApp({ userData: profile })
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await first.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never
  }, filePath)
  await invoke(window1, 'doc:open-dialog')
  await expect(window1.locator('.cm-content').first()).toContainText('a file worth remembering', {
    timeout: 10_000,
  })
  await first.close()

  // second run: a boot window holding only the untouched placeholder
  const second = await launchApp({ userData: profile })
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  await expect(window2).toHaveTitle(/Untitled/)

  await window2.getByRole('menuitem', { name: 'File', exact: true }).click()
  await window2.getByRole('menuitem', { name: 'Open Recent', exact: true }).hover()
  await window2.getByRole('menuitem', { name: /recent\.txt/ }).click()

  // Open Recent routes through the pipeline: it claims the placeholder rather
  // than opening beside it, so the file lands in this very window.
  await expect(window2.locator('.cm-content').first()).toContainText('a file worth remembering', {
    timeout: 10_000,
  })
  await expect(window2).toHaveTitle(/recent\.txt/)
  // the placeholder was taken over, not left standing beside the opened file
  await expect(window2.getByRole('tab', { name: /Untitled/ })).toHaveCount(0)
  expect(second.windows()).toHaveLength(1)
  await second.close()
})
