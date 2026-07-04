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

test('Ctrl+F opens the find panel and Find All lists matches', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('alpha beta\nalpha gamma\ndelta alpha')

  await window.keyboard.press('Control+f')
  const panel = window.getByRole('dialog', { name: 'Find & Replace' })
  await expect(panel).toBeVisible()

  await panel.getByPlaceholder('Find').fill('alpha')
  await panel.getByRole('button', { name: 'Find All', exact: true }).click()

  await expect(panel.getByText('Found 3 matches')).toBeVisible()
  await expect(panel.getByText('3 found')).toBeVisible()
  // result rows carry 1-based line numbers
  const rows = panel.locator('tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toContainText('3')

  // clicking a row jumps: the current-match decoration lands in the editor
  await rows.nth(1).click()
  await expect(window.locator('.cm-cot-find-current')).toHaveCount(1)

  // Esc closes the result list first, then the panel
  await panel.getByPlaceholder('Find').press('Escape')
  await expect(panel.getByText('Found 3 matches')).toBeHidden()
  await panel.getByPlaceholder('Find').press('Escape')
  await expect(panel).toBeHidden()
  await app.close()
})

test('Replace All replaces every match in a single undo step', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('apple banana apple')

  await window.keyboard.press('Control+f')
  const panel = window.getByRole('dialog', { name: 'Find & Replace' })
  await panel.getByPlaceholder('Find').fill('apple')
  await panel.getByPlaceholder('Replace with').fill('kiwi')
  await panel.getByRole('button', { name: 'Replace All' }).click()

  await expect(editor).toContainText('kiwi banana kiwi')
  await expect(panel.getByText('2 replaced')).toBeVisible()

  // one Ctrl+Z in the editor restores the pre-replace text entirely
  await editor.click()
  await window.keyboard.press('Control+z')
  await expect(editor).toContainText('apple banana apple')
  await app.close()
})

test('Go to Line dialog jumps to the requested line', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('one\ntwo\nthree\nfour')

  await window.keyboard.press('Control+l')
  const dialog = window.getByRole('dialog', { name: 'Go to Line' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Line:').fill('2')
  await dialog.getByRole('button', { name: 'Go' }).click()
  await expect(dialog).toBeHidden()

  // the jump places the cursor at the start of line 2 and focuses the editor
  await window.keyboard.type('X')
  await expect(editor).toContainText('Xtwo')
  await app.close()
})
