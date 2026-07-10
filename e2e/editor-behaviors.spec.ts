import { test, expect } from '@playwright/test'
import { launchApp } from './helpers'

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

test('Unicode input panel inserts a character by code point', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()

  await window.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Insert by Unicode Code Point' }).click()

  const panel = window.getByRole('dialog', { name: 'Unicode Input' })
  await expect(panel).toBeVisible()
  await panel.getByLabel('Unicode code point').fill('U+2022')
  await expect(panel).toContainText('•')
  await panel.getByLabel('Unicode code point').press('Enter')
  await expect(editor).toContainText('•')
  await app.close()
})

test('Edit Color Code parses the selection and inserts the chosen format', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('#ff8000')
  await window.keyboard.press('Control+a')

  await window.getByRole('menuitem', { name: 'Text', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Edit Color Code' }).click()

  const panel = window.getByRole('dialog', { name: 'Edit Color Code' })
  await expect(panel).toBeVisible()
  // pre-loaded with the selected color, previewed in the source format
  await expect(panel).toContainText('#ff8000')

  await panel.getByLabel('Color code format').selectOption('rgb')
  await expect(panel).toContainText('rgb(255, 128, 0)')
  await panel.getByRole('button', { name: 'Insert' }).click()
  await expect(editor).toContainText('rgb(255, 128, 0)')
  await app.close()
})

test('Text menu transformations and line operations apply', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()

  // uppercase the selection
  await window.keyboard.type('hello world')
  await window.keyboard.press('Control+a')
  await window.getByRole('menuitem', { name: 'Text', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Transformations' }).hover()
  await window.getByRole('menuitem', { name: 'Make Upper Case' }).first().click()
  await expect(editor).toContainText('HELLO WORLD')

  // sort two lines (refocus the editor after the menu interaction)
  await editor.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.type('banana\napple')
  await window.keyboard.press('Control+a')
  await window.getByRole('menuitem', { name: 'Text', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Lines', exact: true }).hover()
  await window.getByRole('menuitem', { name: 'Sort', exact: true }).first().click()
  // the ascending sort puts "apple" on the first line
  await expect(window.locator('.cm-line').first()).toHaveText('apple')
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
