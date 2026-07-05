import { test, expect } from '@playwright/test'
import { launchApp } from './helpers'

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

test('Windows-adapted toolbar customization command is enabled', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()

  await window.getByRole('menuitem', { name: 'View' }).click()
  const item = window.getByRole('menuitem', { name: 'Customize Toolbar…' })
  await expect(item).toBeVisible()
  await expect(item).not.toHaveAttribute('aria-disabled', 'true')
  await app.close()
})
