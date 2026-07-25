import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { fillFindField, findPanelPage, launchApp, openFindPanel } from './helpers'

/**
 * The detached Find & Replace panel WINDOW (upstream's floating find NSPanel).
 *
 * It lives outside the document windows and always acts on the frontmost one,
 * routing panel → `find:execute` → main → `find:perform` → document, and the
 * outcome back document → `find:report-result` → main → `find:result` → panel.
 *
 * NOTE: the panel is frameless with a `-webkit-app-region: drag` title band.
 * Playwright dispatches DOM events directly, so a green run here does NOT
 * prove the controls survive the drag-region hit test — that needs a human.
 */

const SAMPLE = 'alpha one\nbeta two\nalpha three\ngamma four\nalpha five'

/** the caret's 1-based line, as the status bar reports it */
function caretLine(window: Page): Promise<string | null> {
  return window.getByTestId('status-bar').textContent()
}

function visibleWindowCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible()).length,
  )
}

test('Ctrl+F opens a second window that owns the find fields', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  expect(app.windows().length).toBe(1)

  const panel = await openFindPanel(app, window)
  expect(app.windows().length).toBe(2)
  expect(panel).not.toBe(window)

  // the fields, the inline options and the actions all live in the panel …
  await expect(panel.getByPlaceholder('Find', { exact: true })).toBeVisible()
  await expect(panel.getByPlaceholder('Replace with')).toBeVisible()
  await expect(panel.getByText('Regular Expression', { exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Find All', exact: true })).toBeVisible()
  // … and nothing of the sort is left in the document window
  await expect(window.getByRole('dialog', { name: 'Find & Replace' })).toHaveCount(0)
  await expect(window.getByPlaceholder('Find', { exact: true })).toHaveCount(0)

  // it floats above the document windows
  const alwaysOnTop = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((w) => w.isAlwaysOnTop()),
  )
  expect(alwaysOnTop).toBe(true)
  await app.close()
})

test('Find Next in the panel moves the selection in the document window', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)
  await window.keyboard.press('Control+Home')
  await expect(window.getByTestId('status-bar')).toContainText('Line: 1')

  const panel = await openFindPanel(app, window)
  // the matches sit on lines 1, 3 and 5. Typing already runs the incremental
  // search, which selects the first match from the caret …
  await fillFindField(panel, 'alpha')
  await expect(window.locator('.cm-cot-find-current')).toHaveCount(1)
  await expect.poll(() => caretLine(window)).toContain('Line: 1')

  // … and Find Next / Find Previous step from there
  await panel.getByRole('button', { name: 'Find Next', exact: true }).click()
  await expect.poll(() => caretLine(window)).toContain('Line: 3')

  await panel.getByRole('button', { name: 'Find Next', exact: true }).click()
  await expect.poll(() => caretLine(window)).toContain('Line: 5')

  await panel.getByRole('button', { name: 'Find Previous', exact: true }).click()
  await expect.poll(() => caretLine(window)).toContain('Line: 3')
  await app.close()
})

test('Find All fills the panel result list and a row jumps the document', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)
  await window.keyboard.press('Control+Home')

  const panel = await openFindPanel(app, window)
  await fillFindField(panel, 'alpha')
  await panel.getByRole('button', { name: 'Find All', exact: true }).click()

  await expect(panel.getByText('Found 3 matches')).toBeVisible()
  const rows = panel.locator('tbody tr')
  await expect(rows).toHaveCount(3)
  // the rows carry 1-based line numbers and the matched line's text
  await expect(rows.nth(0)).toContainText('alpha one')
  await expect(rows.nth(1)).toContainText('alpha three')
  await expect(rows.nth(2)).toContainText('alpha five')

  // clicking the LAST row jumps the document window there
  await rows.nth(2).click()
  await expect(window.locator('.cm-cot-find-current')).toHaveCount(1)
  await expect.poll(() => caretLine(window)).toContain('Line: 5')
  await app.close()
})

test('the Find All list survives stepping to the next match', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)
  await window.keyboard.press('Control+Home')

  const panel = await openFindPanel(app, window)
  await fillFindField(panel, 'alpha')
  await panel.getByRole('button', { name: 'Find All', exact: true }).click()
  await expect(panel.getByText('Found 3 matches')).toBeVisible()

  // stepping reports no rows of its own, and must leave the list standing
  // (upstream keeps its FindPanelResultViewController attached while stepping)
  await panel.getByRole('button', { name: 'Find Next', exact: true }).click()
  await expect.poll(() => caretLine(window)).toContain('Line: 3')
  await expect(panel.getByText('Found 3 matches')).toBeVisible()
  await expect(panel.locator('tbody tr')).toHaveCount(3)

  // …so does replacing nothing, and a second step
  await panel.getByRole('button', { name: 'Find Next', exact: true }).click()
  await expect(panel.locator('tbody tr')).toHaveCount(3)

  // Esc collapses the list first — it is not a dead key — and only then does
  // the next Esc hide the panel window
  await panel.getByPlaceholder('Find', { exact: true }).press('Escape')
  await expect(panel.locator('tbody tr')).toHaveCount(0)
  await expect.poll(() => visibleWindowCount(app)).toBe(2)

  await panel.getByPlaceholder('Find', { exact: true }).press('Escape')
  await expect.poll(() => visibleWindowCount(app)).toBe(1)
  await app.close()
})

test('Find All right after typing is not wiped by the incremental search', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)
  await window.keyboard.press('Control+Home')

  const panel = await openFindPanel(app, window)
  // deliberately do NOT wait for the debounce: clicking inside the 200 ms
  // window is exactly the race a real user hits
  await panel.getByPlaceholder('Find', { exact: true }).fill('alpha')
  await panel.getByRole('button', { name: 'Find All', exact: true }).click()

  await expect(panel.getByText('Found 3 matches')).toBeVisible()
  await expect(panel.locator('tbody tr')).toHaveCount(3)
  // the pending incremental pass is cancelled, so nothing lands on top of it
  await window.waitForTimeout(600)
  await expect(panel.locator('tbody tr')).toHaveCount(3)
  await app.close()
})

test('a search with no match reports "Not found" without moving the caret', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)
  await window.keyboard.press('Control+Home')

  const panel = await openFindPanel(app, window)
  await fillFindField(panel, 'zzzz')
  await panel.getByRole('button', { name: 'Find Next', exact: true }).click()

  await expect(panel.getByText('Not found').first()).toBeVisible()
  await expect(window.locator('.cm-cot-find-current')).toHaveCount(0)
  await expect(window.getByTestId('status-bar')).toContainText('Line: 1')
  await app.close()
})

test('Esc hides the panel window; Ctrl+F brings the same one back', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const panel = await openFindPanel(app, window)
  await fillFindField(panel, 'remembered')
  await panel.getByPlaceholder('Find', { exact: true }).press('Escape')

  // hidden, not destroyed — the panel keeps its fields between uses
  await expect.poll(() => visibleWindowCount(app)).toBe(1)
  expect(await findPanelPage(app)).not.toBeNull()

  await window.locator('.cm-content').click()
  await window.keyboard.press('Control+f')
  await expect.poll(() => visibleWindowCount(app)).toBe(2)
  await expect(panel.getByPlaceholder('Find', { exact: true })).toHaveValue('remembered')
  await app.close()
})

test('Multiple Replace opens as its own floating window and acts on the document', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type(SAMPLE)

  // Find ▸ Multiple Replace ▸ Manage Multiple Replace…
  const appeared = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'Find', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Multiple Replace', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Manage Multiple Replace…' }).click()
  const panel = await appeared
  await panel.getByRole('dialog', { name: 'Multiple Replace' }).waitFor({ timeout: 15_000 })

  // it is a WINDOW: nothing of the sort is left inside the document window
  await expect(window.getByRole('dialog', { name: 'Multiple Replace' })).toHaveCount(0)
  const alwaysOnTop = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((w) => w.isAlwaysOnTop()),
  )
  expect(alwaysOnTop).toBe(true)

  // a definition made here replaces in the frontmost document window
  await panel.getByRole('button', { name: 'Add definition' }).click()
  await panel.getByRole('button', { name: 'Add rule' }).click()
  await panel.getByPlaceholder('Find String').first().fill('alpha')
  await panel.getByPlaceholder('Replacement String').first().fill('OMEGA')
  await panel.getByRole('button', { name: 'Replace All', exact: true }).click()

  await expect(editor).toContainText('OMEGA one')
  // the result HUD belongs to the document window, where the edit happened
  await expect(window.getByRole('status')).toContainText('3 replacements in 1 rule')

  // closing only hides it, so the definition list survives
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect.poll(() => visibleWindowCount(app)).toBe(1)
  await app.close()
})

test('the gear menu exposes the find options the Settings ▸ Find pane used to', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const panel = await openFindPanel(app, window)
  await panel.getByRole('button', { name: 'Find options' }).click()

  await expect(panel.getByText('Find Options')).toBeVisible()
  for (const label of [
    'Wrap search around',
    'Search incrementally',
    'Match only whole words',
    'Dot matches line separators',
    'Anchors match lines',
  ]) {
    await expect(panel.getByText(label, { exact: true })).toBeVisible()
  }
  await app.close()
})
