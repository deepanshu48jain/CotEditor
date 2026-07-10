import { test, expect } from '@playwright/test'
import { _electron as electron } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const ELECTRON_GPU_FLAGS = ['--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu']

/** launch with a profile that already carries a user script */
async function launchWithScript() {
  const profile = mkdtempSync(join(tmpdir(), 'cot-scripts-e2e-'))
  const scriptsDir = join(profile, 'Scripts')
  mkdirSync(scriptsDir, { recursive: true })
  writeFileSync(
    join(scriptsDir, '01) Upper.js'),
    [
      '// %%%{CotEditorXInput=Selection}%%%',
      '// %%%{CotEditorXOutput=ReplaceSelection}%%%',
      "let data = ''",
      "process.stdin.on('data', (c) => (data += c))",
      "process.stdin.on('end', () => process.stdout.write(data.toUpperCase()))",
    ].join('\n'),
    'utf8',
  )

  const app = await electron.launch({
    args: [...ELECTRON_GPU_FLAGS, join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, COT_TEST_USER_DATA: profile },
  })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
  })
  return app
}

test('a user script transforms the selection through stdin/stdout', async () => {
  const app = await launchWithScript()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('hello scripts')
  await window.keyboard.press('Control+a')

  await window.getByRole('menuitem', { name: 'Scripts', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Upper' }).click()

  await expect(editor).toContainText('HELLO SCRIPTS', { timeout: 15_000 })
  await app.close()
})

test('Window > Console toggles the console strip', async () => {
  const app = await launchWithScript()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await window.getByRole('menuitem', { name: 'Window', exact: true }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Console' }).click()
  await expect(window.getByRole('log', { name: 'Console' })).toBeVisible()

  await window.getByRole('button', { name: 'Close Console' }).click()
  await expect(window.getByRole('log', { name: 'Console' })).toHaveCount(0)
  await app.close()
})

test('the cot CLI pipe opens a file in the running instance', async () => {
  const app = await launchWithScript()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const dir = mkdtempSync(join(tmpdir(), 'cot-cli-doc-'))
  const filePath = join(dir, 'from-cli.txt')
  writeFileSync(filePath, 'opened by the cot pipe\n', 'utf8')

  // drive the real CLI end-to-end (it exits 0 once the app acknowledges)
  const cli = join(__dirname, '..', 'resources', 'cli', 'cot.js')
  await execFileAsync('node', [cli, filePath], { timeout: 15_000 })
  await expect(window.locator('.cm-content').first()).toContainText('opened by the cot pipe', {
    timeout: 10_000,
  })
  await app.close()
})
