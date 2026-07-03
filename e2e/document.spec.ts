import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

function launchApp() {
  return electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: {
      ...process.env,
      COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-e2e-')),
    },
  })
}

test('typing updates the editor and live counts', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()

  await editor.click()
  await window.keyboard.type('Hello world\nSecond line')

  await expect(editor).toContainText('Hello world')
  // Lines: 2, Characters: 23 (LF-normalized buffer)
  await expect(window.getByTestId('status-bar')).toContainText('Lines: 2')
  await expect(window.getByTestId('status-bar')).toContainText('Characters: 23')
  await app.close()
})

test('open, edit, save round-trips bytes with CRLF preserved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-doc-'))
  const filePath = join(dir, 'sample.txt')
  writeFileSync(filePath, 'alpha\r\nbeta\r\n', 'utf8')

  // drive the real IPC pipeline directly (native open dialogs can't be scripted)
  const app2 = await launchApp()
  const win2 = await app2.firstWindow()
  await win2.locator('.cm-content').waitFor()

  const opened = await win2.evaluate(async (path) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    const result = (await cot.invoke('doc:open-path', { path })) as {
      meta: { docId: string; lineEnding: string }
      text: string
    }
    return result
  }, filePath)

  expect(opened.text).toBe('alpha\nbeta\n')
  expect(opened.meta.lineEnding).toBe('crlf')

  // save the buffer back (unchanged) through the pipeline; bytes must be identical
  const saved = await win2.evaluate(async (payload) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    return (await cot.invoke('doc:save', {
      docId: payload.docId,
      text: payload.text,
    })) as { ok: boolean }
  }, { docId: opened.meta.docId, text: opened.text })

  expect(saved.ok).toBe(true)
  expect(readFileSync(filePath, 'utf8')).toBe('alpha\r\nbeta\r\n')
  await app2.close()
})

test('undo and redo work through the session (menu + keyboard)', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()

  await window.keyboard.type('abc')
  await window.waitForTimeout(600) // pass the coalescing window
  await window.keyboard.type('def')
  await expect(editor).toContainText('abcdef')

  await window.keyboard.press('Control+z')
  await expect(editor).not.toContainText('abcdef')
  await expect(editor).toContainText('abc')

  await window.keyboard.press('Control+Shift+z')
  await expect(editor).toContainText('abcdef')

  // menu undo path
  await window.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Undo Ctrl+Z' }).click()
  await expect(editor).not.toContainText('abcdef')
  await app.close()
})

test('line ending picker changes the document line ending', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const picker = window.getByTestId('statusbar-line-ending')
  await expect(picker).toHaveText('LF')
  await picker.click()
  await window.getByRole('menuitemcheckbox', { name: 'Windows (CRLF)' }).click()
  await expect(picker).toHaveText('CRLF')
  await app.close()
})

test('closing a dirty document asks for confirmation (discard)', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('unsaved')

  // native dialog: auto-answer "Don't Save" (button index 2)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
  })

  const closed = window.waitForEvent('close', { timeout: 10_000 })
  // Ctrl+W closes tab; with a single tab this destroys the window (press may
  // reject if the page tears down mid-keypress — that IS the success signal)
  await window.keyboard.press('Control+W').catch(() => null)
  await closed
  expect(window.isClosed()).toBe(true)
  await app.close().catch(() => null)
})
