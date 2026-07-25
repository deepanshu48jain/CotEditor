import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './helpers'

/**
 * File ▸ Revert To ▸ Browse All Versions… (Swift: `NSDocument.browseVersions`).
 * Windows has no OS-level version store, so every save is snapshotted into the
 * app's own revision store; restoring one replaces the buffer and leaves the
 * document DIRTY — the file itself is only rewritten when the user saves.
 */

/** open File ▸ Revert To ▸ Browse All Versions… */
async function openVersionBrowser(window: Page): Promise<void> {
  await window.getByRole('menuitem', { name: 'File', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Revert To', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Browse All Versions…' }).first().click()
}

/** how many revisions main has recorded for `path` */
function versionCount(window: Page, path: string): Promise<number> {
  return window.evaluate(async (target) => {
    const cot = (globalThis as unknown as {
      cot: { invoke: (c: string, p?: unknown) => Promise<unknown> }
    }).cot
    return ((await cot.invoke('versions:list', { path: target })) as unknown[]).length
  }, path)
}

test('Browse All Versions lists each save and restores an older one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-versions-'))
  const filePath = join(dir, 'history.txt')
  writeFileSync(filePath, 'revision zero\n', 'utf8')

  const app = await launchApp({ args: [filePath] })
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content').first()
  await editor.waitFor()
  await expect(editor).toContainText('revision zero', { timeout: 15_000 })

  // save #1
  await editor.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.type('revision one')
  await window.keyboard.press('Control+s')
  await expect.poll(() => versionCount(window, filePath), { timeout: 10_000 }).toBe(1)
  // snapshot ids are the save time in ms; keep the two saves distinguishable
  await window.waitForTimeout(1100)

  // save #2
  await editor.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.type('revision two')
  await window.keyboard.press('Control+s')
  await expect.poll(() => versionCount(window, filePath), { timeout: 10_000 }).toBe(2)
  expect(readFileSync(filePath, 'utf8')).toContain('revision two')

  await openVersionBrowser(window)
  const browser = window.getByRole('dialog', { name: 'Browse All Versions' })
  await expect(browser).toBeVisible()
  await expect(browser).toContainText('Versions of “history.txt”')

  // both snapshots are listed, newest first, and the newest is preselected
  const rows = browser.getByRole('listbox', { name: 'Saved versions' }).getByRole('option')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true')
  await expect(browser.locator('pre')).toContainText('revision two')

  // pick the OLDER snapshot: its text previews …
  await rows.nth(1).click()
  await expect(browser.locator('pre')).toContainText('revision one')

  // … and restoring pushes it into the buffer
  await browser.getByRole('button', { name: 'Restore' }).click()
  await expect(browser).toHaveCount(0)
  await expect(editor).toContainText('revision one')
  await expect(editor).not.toContainText('revision two')

  // upstream semantics: the restore leaves the document unsaved, so the file on
  // disk is untouched until the user saves — and then it takes the old text
  expect(readFileSync(filePath, 'utf8')).toContain('revision two')
  await editor.click()
  await window.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(filePath, 'utf8')).toContain('revision one')
  await app.close()
})

test('Browse All Versions is disabled for a document that was never saved', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await window.getByRole('menuitem', { name: 'File', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Revert To', exact: true }).hover()
  const item = window.getByRole('menuitem', { name: 'Browse All Versions…' }).first()
  await expect(item).toBeVisible()
  await expect(item).toHaveAttribute('aria-disabled', 'true')
  await app.close()
})
