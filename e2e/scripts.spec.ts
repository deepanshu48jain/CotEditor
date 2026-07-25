import { test, expect } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { launchApp, makeProfile } from './helpers'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

const execFileAsync = promisify(execFile)

/** launch with a profile that already carries a user script */
async function launchWithScript() {
  const profile = makeProfile('cot-scripts-e2e-')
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
  // A PowerShell script as well as the JS one: the host runs PowerShell under
  // `-ExecutionPolicy RemoteSigned` rather than `Bypass`, and RemoteSigned only
  // exempts *local* scripts from the signature requirement. This script is
  // written straight to disk, so it carries no Mark-of-the-Web and must run —
  // if that ever stops being true, the Script menu is broken for .ps1 and this
  // is where it shows up.
  writeFileSync(
    join(scriptsDir, '02) Reverse.ps1'),
    [
      '# %%%{CotEditorXInput=Selection}%%%',
      '# %%%{CotEditorXOutput=ReplaceSelection}%%%',
      '$input_text = [Console]::In.ReadToEnd()',
      '$chars = $input_text.ToCharArray()',
      '[Array]::Reverse($chars)',
      '[Console]::Out.Write(-join $chars)',
    ].join('\n'),
    'utf8',
  )

  return launchApp({ userData: profile })
}

test('a user script transforms the selection through stdin/stdout', async () => {
  const app = await launchWithScript()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('hello scripts')
  await window.keyboard.press('Control+a')

  // upstream titles the menu 'Script' (singular), and there is no Reload
  // Scripts item any more — the scripts folder is watched
  await window.getByRole('menuitem', { name: 'Script', exact: true }).click()
  await expect(window.getByRole('menuitem', { name: /Reload Scripts/ })).toHaveCount(0)
  await window.getByRole('menuitem', { name: 'Upper' }).click()

  await expect(editor).toContainText('HELLO SCRIPTS', { timeout: 15_000 })
  await app.close()
})

test('a PowerShell script runs under RemoteSigned', async () => {
  const app = await launchWithScript()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('abcdef')
  await window.keyboard.press('Control+a')

  await window.getByRole('menuitem', { name: 'Script', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Reverse' }).click()

  await expect(editor).toContainText('fedcba', { timeout: 20_000 })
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
