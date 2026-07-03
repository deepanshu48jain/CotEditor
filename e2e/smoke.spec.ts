import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

function launchApp() {
  return electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: {
      ...process.env,
      // isolated settings dir so tests never touch the real user profile
      COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-e2e-')),
    },
  })
}

test('app launches and renders the window chrome', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await expect(window.getByTestId('window-chrome')).toBeVisible()
  await expect(window.getByTestId('status-bar')).toBeVisible()
  await app.close()
})

test('menu bar opens menus and toggles the status bar', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()

  await window.getByRole('menuitem', { name: 'View' }).click()
  const statusBarItem = window.getByRole('menuitemcheckbox', { name: 'Show Status Bar' })
  await expect(statusBarItem).toBeVisible()
  await statusBarItem.click()
  await expect(window.getByTestId('status-bar')).toBeHidden()

  // toggle back via the menu again
  await window.getByRole('menuitem', { name: 'View' }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Show Status Bar' }).click()
  await expect(window.getByTestId('status-bar')).toBeVisible()

  // File menu contains New Window; Escape closes the menu
  await window.getByRole('menuitem', { name: 'File' }).click()
  await expect(window.getByRole('menuitem', { name: 'New Window' })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menuitem', { name: 'New Window' })).toBeHidden()

  await app.close()
})

test('keyboard accelerator toggles the tab bar', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  // ensure the renderer has focus so window-level keydown is delivered
  await window.locator('.cm-content').waitFor()
  await window.locator('.cm-content').click()
  await expect(window.getByTestId('tab-bar')).toHaveCount(0)
  await window.keyboard.press('Control+Shift+T')
  await expect(window.getByTestId('tab-bar')).toBeVisible()
  await window.keyboard.press('Control+Shift+T')
  await expect(window.getByTestId('tab-bar')).toHaveCount(0)
  await app.close()
})

test('unimplemented menu commands render disabled', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()

  // Reset Syntax Analysis has no handler until Phase 3
  await window.getByRole('menuitem', { name: 'Format' }).click()
  const item = window.getByRole('menuitem', { name: 'Reset Syntax Analysis Alt+Ctrl+R' })
  await expect(item).toBeVisible()
  await expect(item).toHaveAttribute('aria-disabled', 'true')
  await app.close()
})
