import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

function launchApp() {
  return electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-e2e-')) },
  })
}

test('split editor mirrors edits and shares undo', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('shared text')

  await window.getByRole('menuitem', { name: 'View', exact: true }).click()
  await window.getByRole('menuitem', { name: /Split Editor/ }).first().click()
  await expect(window.locator('.cm-editor')).toHaveCount(2)

  await window.locator('.cm-content').first().click()
  await window.keyboard.press('Control+End')
  await window.keyboard.type(' mirrored')
  await expect(window.locator('.cm-content').nth(1)).toContainText('mirrored')

  // global undo removes it from both panes
  await window.keyboard.press('Control+z')
  await expect(window.locator('.cm-content').first()).not.toContainText('mirrored')
  await expect(window.locator('.cm-content').nth(1)).not.toContainText('mirrored')

  // close the split
  await window.getByRole('menuitem', { name: 'View', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Close Split Editor' }).click()
  await expect(window.locator('.cm-editor')).toHaveCount(1)
  await app.close()
})

test('Show Invisibles renders whitespace glyphs', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('one two\tthree\nfour')

  await expect(window.locator('.cm-cot-invisible')).toHaveCount(0)
  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Show Invisibles' }).click()
  // decorations appear after the settings round-trip + compartment reconfigure
  await expect
    .poll(() => window.locator('.cm-cot-invisible').count(), { timeout: 5000 })
    .toBeGreaterThan(0)
  await app.close()
})

test('auto indent copies indentation on Enter', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('    indented')
  await window.keyboard.press('Enter')
  await window.keyboard.type('x')

  const text = await editor.textContent()
  // second line should start at the same 4-space indent
  expect(text).toContain('    x')
  await app.close()
})
