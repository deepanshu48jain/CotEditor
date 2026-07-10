import { test, expect } from '@playwright/test'
import { _electron as electron } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Smoke test against the packaged build (dist/win-unpacked). Skipped unless
 * `npm run package` has produced it — CI/dev machines without a dist folder
 * still get a green suite.
 */
const packagedExe = join(__dirname, '..', 'dist', 'win-unpacked', 'CotEditor.exe')

test('packaged app launches, edits, and loads bundled resources', async () => {
  test.skip(!existsSync(packagedExe), 'packaged build not present (npm run package)')

  const app = await electron.launch({
    executablePath: packagedExe,
    args: ['--disable-gpu'],
    env: { ...process.env, COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-packaged-')) },
  })
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('packaged smoke')
  await expect(editor).toContainText('packaged smoke')

  // bundled resources resolve from process.resourcesPath in the packaged layout
  const info = await window.evaluate(async () => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    const syntaxes = (await cot.invoke('syntax:list')) as string[]
    const themes = (await cot.invoke('theme:list')) as string[]
    return { syntaxCount: syntaxes.length, themeCount: themes.length }
  })
  expect(info.syntaxCount).toBe(70)
  expect(info.themeCount).toBe(13)
  await app.close()
})
