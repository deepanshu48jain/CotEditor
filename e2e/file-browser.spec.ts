import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { launchApp } from './helpers'
import type { Page } from '@playwright/test'

/** drive the real IPC pipeline (native folder dialogs can't be scripted) */
async function openFolder(window: Page, path: string): Promise<void> {
  await window.evaluate(async (folderPath) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    await cot.invoke('folder:open-path', { path: folderPath })
  }, path)
}

function makeFixtureFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cot-fb-'))
  writeFileSync(join(dir, 'readme.txt'), 'hello from the browser\n', 'utf8')
  writeFileSync(join(dir, 'notes.md'), '# notes\n', 'utf8')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'main.js'), 'console.log(1)\n', 'utf8')
  writeFileSync(join(dir, '.hidden'), 'secret', 'utf8')
  return dir
}

test('opening a folder shows the sidebar tree with hidden files filtered', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar).toBeVisible()
  await expect(sidebar.getByRole('treeitem', { name: /readme\.txt/ })).toBeVisible()
  await expect(sidebar.getByRole('treeitem', { name: /notes\.md/ })).toBeVisible()
  await expect(sidebar.getByRole('treeitem', { name: /src/ })).toBeVisible()
  await expect(sidebar.getByRole('treeitem', { name: /\.hidden/ })).toHaveCount(0)
  await app.close()
})

test('expanding a directory lazily loads its children; clicking a file opens it', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar.getByRole('treeitem', { name: /main\.js/ })).toHaveCount(0)
  await sidebar.getByRole('treeitem', { name: /src/ }).dblclick()
  await expect(sidebar.getByRole('treeitem', { name: /main\.js/ })).toBeVisible()

  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')
  await app.close()
})

test('filter narrows the tree to matching names', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await sidebar.getByLabel('Filter files').fill('readme')
  await expect(sidebar.getByRole('treeitem', { name: /readme\.txt/ })).toBeVisible()
  await expect(sidebar.getByRole('treeitem', { name: /notes\.md/ })).toHaveCount(0)
  await sidebar.getByLabel('Filter files').fill('')
  await expect(sidebar.getByRole('treeitem', { name: /notes\.md/ })).toBeVisible()
  await app.close()
})

test('external file creation refreshes the watched root', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar.getByRole('treeitem', { name: /readme\.txt/ })).toBeVisible()

  writeFileSync(join(dir, 'appeared.txt'), 'new\n', 'utf8')
  await expect(sidebar.getByRole('treeitem', { name: /appeared\.txt/ })).toBeVisible({
    timeout: 10_000,
  })
  await app.close()
})

test('file operations over IPC: create, rename, duplicate', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const run = (payload: unknown) =>
    window.evaluate(async (request) => {
      const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
      return cot.invoke('folder:file-op', request)
    }, payload)

  const created = (await run({ op: 'createFile', dir })) as { ok: boolean; path: string }
  expect(created.ok).toBe(true)
  expect(existsSync(join(dir, 'Untitled.txt'))).toBe(true)

  const renamed = (await run({
    op: 'rename',
    path: created.path,
    newName: 'renamed.txt',
  })) as { ok: boolean }
  expect(renamed.ok).toBe(true)
  expect(existsSync(join(dir, 'renamed.txt'))).toBe(true)

  const duplicated = (await run({ op: 'duplicate', path: join(dir, 'renamed.txt') })) as {
    ok: boolean
    path: string
  }
  expect(duplicated.ok).toBe(true)
  expect(existsSync(join(dir, 'renamed copy.txt'))).toBe(true)

  // the sidebar reflects the operations via the watcher
  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar.getByRole('treeitem', { name: /renamed copy\.txt/ })).toBeVisible({
    timeout: 10_000,
  })
  await app.close()
})

test('Find in Folder streams grouped matches and opens one', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  // switch the sidebar into find mode via the Find menu
  await window.getByRole('menuitem', { name: 'Find', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Find in Folder' }).click()

  const field = window.getByLabel('Folder search pattern')
  await field.fill('hello')
  await field.press('Enter')

  const results = window.getByRole('tree', { name: 'Search Results' })
  await expect(results.getByRole('treeitem', { name: /readme\.txt/ })).toBeVisible({
    timeout: 10_000,
  })
  await expect(window.getByText(/1 matches in 1 files/)).toBeVisible()

  // clicking the match opens the file at the range
  await results.getByRole('treeitem', { name: /hello from the browser/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')
  await app.close()
})

test('View > Sidebar toggles visibility once a folder is open', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar).toBeVisible()

  await window.keyboard.press('Alt+Control+s')
  await expect(sidebar).toHaveCount(0)
  await window.keyboard.press('Alt+Control+s')
  await expect(sidebar).toBeVisible()
  await app.close()
})

test('Close Folder closes the folder session and its open documents', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  // open a document belonging to the folder
  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')

  await window.getByRole('menuitem', { name: 'File', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Close Folder' }).click()

  // upstream parity: the folder's documents close with the folder
  await expect(sidebar).toHaveCount(0)
  await expect(window.getByRole('tab', { name: /readme\.txt/ })).toHaveCount(0)
  await expect(window.locator('.cm-content').first()).not.toContainText('hello from the browser')
  // the window is never left without a document
  await expect(window.locator('.cm-content').first()).toBeVisible()
  await app.close()
})

test('the zoom button fills the work area and restores the prior frame', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const bounds = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())
  const before = await bounds()

  await window.getByRole('button', { name: 'Zoom' }).click()
  await expect
    .poll(async () => {
      const zoomed = await bounds()
      return zoomed.width > before.width && zoomed.height > before.height
    })
    .toBe(true)

  await window.getByRole('button', { name: 'Zoom' }).click()
  await expect.poll(bounds).toEqual(before)
  await app.close()
})
