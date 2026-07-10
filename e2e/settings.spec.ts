import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchApp } from './helpers'

/** open the settings window via the app menu and return its page */
async function openSettings(app: ElectronApplication, window: Page): Promise<Page> {
  const settingsPromise = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'CotEditor', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = await settingsPromise
  await settings.getByRole('button', { name: 'General' }).first().waitFor()
  return settings
}

test('snippet created in settings appears in the Insert Snippet menu and inserts', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await settings.getByRole('button', { name: 'Snippets' }).click()
  await settings.getByRole('button', { name: 'Add Snippet' }).click()

  // name + format for the new snippet
  const nameField = settings.locator('label', { hasText: 'Name' }).locator('input')
  await nameField.fill('Sig')
  const formatField = settings.locator('textarea')
  await formatField.fill('Hello <<<CURSOR>>> World')

  // back in the document window, insert it from the Text menu
  const editor = window.locator('.cm-content')
  await editor.click()
  await window.getByRole('menuitem', { name: 'Text', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Insert Snippet' }).click()
  await window.getByRole('menuitem', { name: 'Sig' }).click()
  await expect(editor).toContainText('Hello  World')
  await app.close()
})

test('duplicating a theme creates an editable user copy', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await settings.getByRole('button', { name: 'Theme' }).click()

  const list = settings.getByRole('listbox', { name: 'Themes' })
  await list.getByRole('option').first().waitFor()
  const firstName = await list.getByRole('option').first().textContent()

  await settings.getByRole('button', { name: 'Duplicate Theme' }).click()
  await expect(list.getByRole('option', { name: /copy/ })).toBeVisible()
  // the copy carries the custom badge and can be deleted
  await list.getByRole('option', { name: /copy/ }).click()
  await settings.getByRole('button', { name: 'Delete Theme' }).click()
  await expect(list.getByRole('option', { name: /copy/ })).toHaveCount(0)
  expect(firstName).toBeTruthy()
  await app.close()
})

test('key binding recorder overrides and restores a shortcut', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await settings.getByRole('button', { name: 'Key Bindings' }).click()

  await settings.getByLabel('Filter commands').fill('Go to Line')
  const row = settings.getByRole('row').filter({ hasText: 'Go to Line' })
  await expect(row).toContainText('Ctrl+L')

  // record a new shortcut
  await row.getByRole('button', { name: 'Ctrl+L' }).click()
  await settings.getByPlaceholder('Type shortcut…').press('Control+Alt+9')
  await expect(row).toContainText('Ctrl+Alt+9')

  // restore the default
  await row.getByRole('button', { name: /Restore default/ }).click()
  await expect(row).toContainText('Ctrl+L')
  await app.close()
})

test('syntax editor lists bundled syntaxes and duplicates one', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await settings.getByRole('button', { name: 'Syntax', exact: true }).click()

  const list = settings.getByRole('listbox', { name: 'Syntaxes' })
  await expect(list.getByRole('option', { name: /^JSON$/ })).toBeVisible()

  await list.getByRole('option', { name: /^JSON$/ }).click()
  await settings.getByRole('button', { name: 'Duplicate Syntax' }).click()
  await expect(list.getByRole('option', { name: 'JSON copy' })).toBeVisible()

  // the duplicate opens in the editor with the highlighting tab
  await list.getByRole('option', { name: 'JSON copy' }).click()
  await expect(settings.getByRole('tab', { name: 'Highlighting' })).toBeVisible()
  await settings.getByRole('button', { name: 'Delete Syntax' }).click()
  await expect(list.getByRole('option', { name: 'JSON copy' })).toHaveCount(0)
  await app.close()
})
