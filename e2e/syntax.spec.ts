import { test, expect } from '@playwright/test'
import { launchApp } from './helpers'

test('bundled syntaxes and themes load over IPC', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const info = await window.evaluate(async () => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    const syntaxes = (await cot.invoke('syntax:list')) as string[]
    const themes = (await cot.invoke('theme:list')) as string[]
    const resolved = (await cot.invoke('syntax:resolve', { filename: 'x.py' })) as string | null
    return { syntaxCount: syntaxes.length, themeCount: themes.length, resolvedPy: resolved }
  })

  expect(info.syntaxCount).toBe(70)
  expect(info.themeCount).toBe(13)
  expect(info.resolvedPy).toBe('Python')
  await app.close()
})

test('setting a syntax highlights the document', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('def greet(name):\nreturn 42  # note\n')

  // Format > Syntax > Python (submenu opens on hover; long menu scrolls)
  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Syntax', exact: true }).hover()
  await window.getByRole('menuitemcheckbox', { name: 'Python' }).first().click()

  // keywords (def/return) + a comment must be tagged by the highlighter
  await expect(window.locator('.cm-cot-keywords').first()).toBeVisible()
  await expect(window.locator('.cm-cot-comments').first()).toBeVisible()
  await expect(window.locator('.cm-cot-numbers').first()).toBeVisible()
  await app.close()
})

test('tree-sitter highlights a JavaScript document', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('const greeting = "hello" // note')

  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Syntax', exact: true }).hover()
  await window.getByRole('menuitemcheckbox', { name: 'JavaScript' }).first().click()

  // keyword, string, and comment spans appear once the tree-sitter worker replies
  await expect(window.locator('.cm-cot-keywords').first()).toBeVisible({ timeout: 15_000 })
  await expect(window.locator('.cm-cot-strings').first()).toBeVisible()
  await expect(window.locator('.cm-cot-comments').first()).toBeVisible()

  // typing after the first parse goes through the incremental (tree.edit) path
  await editor.click()
  await window.keyboard.press('End')
  await window.keyboard.type('\nlet n = 3.14')
  await expect(window.locator('.cm-cot-numbers').first()).toBeVisible({ timeout: 15_000 })
  await app.close()
})

test('tree-sitter highlights Markdown with inline injection', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.type('# Title\n\nSome *emphasis* and **bold** and `code`.')

  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Syntax', exact: true }).hover()
  await window.getByRole('menuitemcheckbox', { name: 'Markdown' }).first().click()

  // block grammar: heading -> types; injected inline grammar: *emphasis* ->
  // attributes, **bold** -> commands, `code` -> strings
  await expect(window.locator('.cm-cot-types').first()).toBeVisible({ timeout: 15_000 })
  await expect(window.locator('.cm-cot-attributes').first()).toBeVisible()
  await expect(window.locator('.cm-cot-commands').first()).toBeVisible()
  await expect(window.locator('.cm-cot-strings').first()).toBeVisible()

  // typing after the first parse goes through the incremental (tree.edit) path
  await editor.click()
  await window.keyboard.press('Control+End')
  await window.keyboard.type('\n\n---\n')
  await expect(window.locator('.cm-cot-keywords').first()).toBeVisible({ timeout: 15_000 })

  // the tree-sitter outline reaches the navigation bar: the caret sits after
  // the '# Title' heading, so the outline picker shows its stripped title
  await expect(window.getByTitle('Outline Menu')).toContainText('Title', { timeout: 15_000 })
  await app.close()
})

test('theme switch recolors the editor', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const readBg = () =>
    window.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--editor-bg').trim(),
    )

  const before = await readBg()
  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Theme', exact: true }).hover()
  await window.getByRole('menuitemcheckbox', { name: 'Mono' }).first().click()
  await window.waitForTimeout(300)
  const after = await readBg()

  expect(after).not.toBe('')
  expect(after).not.toBe(before)
  await app.close()
})

test('the OS appearance flip swaps the theme to its paired variant', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const readBg = () =>
    window.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--editor-bg').trim(),
    )
  const setSystemDark = (dark: boolean) =>
    app.evaluate(({ nativeTheme }, value) => {
      nativeTheme.themeSource = value ? 'dark' : 'light'
    }, dark)

  // default theme Anura in a light appearance
  await setSystemDark(false)
  await expect.poll(readBg).not.toBe('')
  const lightBg = await readBg()

  // dark appearance: Anura (Dark) applies automatically, like upstream
  await setSystemDark(true)
  await expect.poll(readBg, { timeout: 10_000 }).not.toBe(lightBg)
  const darkBg = await readBg()
  expect(darkBg).not.toBe(lightBg)

  // and back
  await setSystemDark(false)
  await expect.poll(readBg, { timeout: 10_000 }).toBe(lightBg)
  await app.close()
})
