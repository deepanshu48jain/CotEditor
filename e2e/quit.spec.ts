import { test, expect } from '@playwright/test'
import { CloseAnswer, invoke, launchApp, seedSettings, stubMessageBox } from './helpers'

/**
 * Ctrl+Q is a real application Quit (Swift: `NSApp.terminate`), not a window
 * close. It sweeps the document windows one at a time so at most one save
 * prompt is ever on screen; with the factory defaults
 * (`quitAlwaysKeepsWindows` + `enablesAutosaveInPlace`) it never prompts at
 * all, and a renderer that cancels a prompt aborts the whole quit.
 */

test('Ctrl+Q quits the app promptlessly with the default settings', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  // dirty on purpose: autosave-in-place means it still must not prompt
  await window.keyboard.type('unsaved but autosaved in place')

  // any prompt at all would be a failure, so make one impossible to answer
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (() => new Promise(() => {})) as never
  })

  const closed = app.waitForEvent('close', { timeout: 20_000 })
  await window.keyboard.press('Control+q').catch(() => null)
  await closed
  expect(app.windows().length).toBe(0)
})

test('Ctrl+Q with a second window closes both and quits', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const appeared = app.waitForEvent('window')
  await invoke(window, 'win:new')
  const second = await appeared
  await second.locator('.cm-content').first().waitFor({ timeout: 15_000 })

  const closed = app.waitForEvent('close', { timeout: 20_000 })
  await window.keyboard.press('Control+q').catch(() => null)
  await closed
  expect(app.windows().length).toBe(0)
})

test('with autosave off a dirty document prompts, and Cancel aborts the quit', async () => {
  const app = await launchApp({
    userData: seedSettings({ enablesAutosaveInPlace: false }),
    // "Cancel" on the [Save, Don’t Save, Cancel] prompt
    messageBoxResponse: CloseAnswer.cancel,
  })
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('work the user does not want to lose')

  // count the prompts main actually raises
  await app.evaluate(({ dialog, ipcMain }) => {
    const counter = globalThis as unknown as { __cotPrompts: number }
    counter.__cotPrompts = 0
    dialog.showMessageBox = (async () => {
      counter.__cotPrompts += 1
      return { response: 2, checkboxChecked: false }
    }) as never
    void ipcMain
  })

  await window.keyboard.press('Control+q')

  // the prompt was raised …
  await expect
    .poll(
      () => app.evaluate(() => (globalThis as unknown as { __cotPrompts: number }).__cotPrompts),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0)

  // … and cancelling it left the app — and its window — alive
  await window.waitForTimeout(1500)
  expect(app.windows().length).toBeGreaterThan(0)
  await expect(editor).toContainText('work the user does not want to lose')

  // answering "Don’t Save" the second time round lets the quit through
  await stubMessageBox(app, CloseAnswer.discard)
  const closed = app.waitForEvent('close', { timeout: 20_000 })
  await window.keyboard.press('Control+q').catch(() => null)
  await closed
  expect(app.windows().length).toBe(0)
})
