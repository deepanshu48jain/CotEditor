import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchApp } from './helpers'

/** open the settings window via the app menu and return its page */
async function openSettings(app: ElectronApplication, window: Page): Promise<Page> {
  const settingsPromise = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'CotEditor', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = await settingsPromise
  await settings.getByRole('tab', { name: 'General', exact: true }).waitFor()
  return settings
}

/** the horizontal strip of pane tabs across the top of the window */
function paneList(settings: Page) {
  return settings.getByRole('tablist', { name: 'Settings Panes' })
}

test('the tab strip lists exactly the nine upstream panes', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  // each tab is an aria-hidden SVG icon above the pane title, so the tab's
  // accessible text is exactly the title
  await expect(paneList(settings).getByRole('tab')).toHaveText([
    'General',
    'Appearance',
    'Window',
    'Edit',
    'Mode',
    'Format',
    'Snippets',
    'Key Bindings',
    'Donation',
  ])

  // the panes upstream keeps elsewhere are gone from the tab strip
  for (const gone of ['Syntax', 'Theme', 'File Drop', 'Print', 'Find', 'Multiple Replace', 'About']) {
    await expect(paneList(settings).getByRole('tab', { name: gone, exact: true })).toHaveCount(0)
  }
  await app.close()
})

test('the window title follows the selected pane', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await expect(settings.getByTestId('window-chrome')).toContainText('General')
  expect(await settings.title()).toBe('General')

  await paneList(settings).getByRole('tab', { name: 'Key Bindings' }).click()
  await expect
    .poll(async () => await settings.title(), { timeout: 5000 })
    .toBe('Key Bindings')
  await app.close()
})

test('the General pane matches upstream: startup, save, conflict radios, warnings, cot', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)

  // the invented "Launch and Documents" heading is gone; the rows are labelled
  await expect(settings.getByText('Launch and Documents')).toHaveCount(0)
  await expect(settings.getByText('On startup:')).toBeVisible()
  await expect(settings.getByText('When nothing else is open:')).toBeVisible()
  await expect(settings.getByText('Document save:')).toBeVisible()
  await expect(settings.getByText('Dialog warnings:')).toBeVisible()
  await expect(settings.getByText('Command-line tool:')).toBeVisible()

  // upstream's auto-save wording plus its explanatory footnote
  await expect(settings.getByRole('checkbox', { name: 'Enable Auto Save with Versions' })).toBeVisible()
  await expect(settings.getByText(/covertly creates a backup/)).toBeVisible()

  // the document-conflict choice is a radio group, not a popup
  const radios = settings.getByRole('radiogroup', {
    name: 'When document is changed by another application',
  })
  // the labels wrap the inputs, so assert accessible names rather than text content
  await expect(radios.getByRole('radio')).toHaveCount(3)
  for (const name of [
    "Keep CotEditor's version",
    'Ask how to resolve',
    'Update to modified version',
  ]) {
    await expect(radios.getByRole('radio', { name })).toBeVisible()
  }
  // the shipped default is "revert" — the third choice
  await expect(radios.getByRole('radio', { name: 'Update to modified version' })).toBeChecked()
  await radios.getByRole('radio', { name: 'Ask how to resolve' }).check()
  await expect(radios.getByRole('radio', { name: 'Ask how to resolve' })).toBeChecked()
  await expect(
    radios.getByRole('radio', { name: 'Update to modified version' }),
  ).not.toBeChecked()

  // the line-ending alert toggle moved into the Manage Warnings sheet
  await expect(
    settings.getByRole('checkbox', { name: 'Inconsistent line endings' }),
  ).toHaveCount(0)
  await settings.getByRole('button', { name: 'Manage Warnings…' }).click()
  const sheet = settings.getByRole('dialog', { name: 'Manage Warnings' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('Suppress the following warnings:')).toBeVisible()
  await sheet.getByRole('checkbox', { name: 'Inconsistent line endings' }).check()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)

  // the command-line tool row and the pane's help button
  await expect(settings.getByRole('button', { name: 'Learn More…' })).toBeVisible()
  await expect(settings.getByText(/command-line tool, you can launch CotEditor/)).toBeVisible()
  await expect(settings.getByRole('button', { name: 'Help' })).toBeVisible()
  await app.close()
})

test('the Window pane offers the window tabbing preference', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Window', exact: true }).click()

  const picker = settings.getByLabel('Open documents in tabs')
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('option')).toHaveText([
    'Respect System Setting',
    'Manual',
    'Always',
    'In Full Screen',
  ])
  await picker.selectOption({ label: 'Always' })
  await expect(picker).toHaveValue('1')
  await picker.selectOption({ label: 'Respect System Setting' })
  await expect(picker).toHaveValue('-1')
  await app.close()
})

test('the Donation pane shows the badge picker and upstream links', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Donation' }).click()

  const badge = settings.getByLabel('Badge type')
  await expect(badge).toBeVisible()
  await expect(badge).toHaveValue('mug')
  await expect(settings.getByRole('button', { name: 'Donation page…' })).toBeVisible()
  await expect(settings.getByRole('button', { name: 'GitHub Sponsors…' })).toBeVisible()
  await app.close()
})

test('snippet created in settings appears in the Insert Snippet menu and inserts', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Snippets' }).click()
  // the Command tab is the default of the Snippets pane
  await expect(settings.getByRole('tab', { name: 'Command' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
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

test('file drop rules live in the second tab of the Snippets pane', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Snippets' }).click()
  await settings.getByRole('tab', { name: 'File Drop' }).click()

  const table = settings.getByRole('table', { name: 'File Drop Rules' })
  await expect(table).toBeVisible()
  await settings.getByRole('button', { name: 'Add Rule' }).click()
  await expect(table.getByRole('row')).not.toHaveCount(1)
  await settings.getByRole('button', { name: 'Remove Rule' }).click()
  await app.close()
})

test('duplicating a theme creates an editable user copy in the Appearance pane', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Appearance' }).click()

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
  await paneList(settings).getByRole('tab', { name: 'Key Bindings' }).click()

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

test('mode pane exposes the spelling toggles', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Mode', exact: true }).click()

  await expect(settings.getByText('Check spelling while typing')).toBeVisible()
  await expect(settings.getByText('Correct spelling automatically')).toBeVisible()
  await app.close()
})

test('syntax editor shows a warning badge for an invalid regular expression', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Format', exact: true }).click()

  // work on an editable copy so the broken rule can be added and cleaned up
  const list = settings.getByRole('listbox', { name: 'Syntaxes' })
  await list.getByRole('option', { name: /^JSON$/ }).click()
  await settings.getByRole('button', { name: 'Duplicate Syntax' }).click()
  await list.getByRole('option', { name: 'JSON copy' }).click()

  // the definition editor opens as a sheet over the Format pane
  await settings.getByRole('button', { name: 'Edit Syntax' }).click()
  const sheet = settings.getByRole('dialog', { name: 'Edit JSON copy' })
  await expect(sheet).toBeVisible()

  // add a regex highlight rule whose pattern does not compile
  await sheet.getByRole('button', { name: 'Add Rule' }).click()
  await sheet.getByRole('checkbox', { name: 'Regular expression' }).last().check()
  await sheet.getByRole('textbox', { name: 'Begin' }).last().fill('(')

  // close the sheet: the ⚠ badge appears beside the syntax's name in the list
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(settings.getByText(/⚠\s*1/)).toBeVisible()

  await settings.getByRole('button', { name: 'Delete Syntax' }).click()
  await expect(list.getByRole('option', { name: 'JSON copy' })).toHaveCount(0)
  await app.close()
})

test('the Format pane lists bundled syntaxes and duplicates one', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settings = await openSettings(app, window)
  await paneList(settings).getByRole('tab', { name: 'Format', exact: true }).click()

  const list = settings.getByRole('listbox', { name: 'Syntaxes' })
  await expect(list.getByRole('option', { name: /^JSON$/ })).toBeVisible()

  await list.getByRole('option', { name: /^JSON$/ }).click()
  await settings.getByRole('button', { name: 'Duplicate Syntax' }).click()
  await expect(list.getByRole('option', { name: 'JSON copy' })).toBeVisible()

  // double-clicking a row opens the definition editor sheet
  await list.getByRole('option', { name: 'JSON copy' }).dblclick()
  const sheet = settings.getByRole('dialog', { name: 'Edit JSON copy' })
  await expect(sheet.getByRole('tab', { name: 'Highlighting' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Done' }).click()

  await settings.getByRole('button', { name: 'Delete Syntax' }).click()
  await expect(list.getByRole('option', { name: 'JSON copy' })).toHaveCount(0)
  await app.close()
})

test('Customize Syntax Menu opens the Format pane', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const settingsPromise = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Syntax', exact: true }).click()
  // a plain action, not one of the checkable syntax choices, so it reports as
  // a menuitem (upstream's item carries no state either)
  await expect(
    window.getByRole('menuitemcheckbox', { name: 'Customize Syntax Menu…' }),
  ).toHaveCount(0)
  await window.getByRole('menuitem', { name: 'Customize Syntax Menu…' }).click()
  const settings = await settingsPromise

  await expect(settings.getByRole('listbox', { name: 'Syntaxes' })).toBeVisible()
  await app.close()
})
