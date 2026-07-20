import { test, expect, _electron } from '@playwright/test'
import { basename, join } from 'node:path'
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
  // A folder window shows one child at a time (no tab bar); re-clicking the same
  // child keeps its single document shown instead of opening a duplicate.
  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')
  await app.close()
})

test('a folder window shows one child at a time with no tab bar', async () => {
  // upstream parity: a DirectoryDocument window swaps its single current child
  // (navigated from the sidebar) rather than accumulating tabs.
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')

  // clicking another child swaps the editor in place; the previous clean child is
  // released, and folder windows never show a tab bar for their children
  await sidebar.getByRole('treeitem', { name: /notes\.md/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('# notes')
  await expect(window.locator('.cm-content').first()).not.toContainText('hello from the browser')
  await expect(window.getByRole('tab', { name: /readme|notes/ })).toHaveCount(0)
  await app.close()
})

test('renaming or trashing an open folder file keeps its document lifecycle synchronized', async () => {
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await openFolder(window, dir)

  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await sidebar.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')

  const run = (payload: unknown) =>
    window.evaluate(async (request) => {
      const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
      return cot.invoke('folder:file-op', request)
    }, payload)

  const original = join(dir, 'readme.txt')
  const renamed = join(dir, 'renamed.txt')
  expect((await run({ op: 'rename', path: original, newName: 'renamed.txt' })) as { ok: boolean }).toMatchObject({
    ok: true,
  })
  // no tab bar in a folder window, so the sidebar row and the still-shown content
  // stand in for the open child's document following the rename
  await expect(sidebar.getByRole('treeitem', { name: /renamed\.txt/ })).toBeVisible()
  await expect(window.locator('.cm-content').first()).toContainText('hello from the browser')

  expect((await run({ op: 'trash', path: renamed })) as { ok: boolean }).toMatchObject({ ok: true })
  // trashing the open child closes its document: its content is no longer shown
  await expect(sidebar.getByRole('treeitem', { name: /renamed\.txt/ })).toHaveCount(0)
  await expect(window.locator('.cm-content').first()).not.toContainText('hello from the browser')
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

test('Open Folder opens a folder window; closing it closes the folder', async () => {
  // upstream parity: a folder is its own window (DirectoryDocument). Opening a
  // folder spawns a new window; closing that window closes the folder without
  // quitting, and there is no separate Close Folder command.
  const dir = makeFixtureFolder()
  const app = await launchApp()
  const docWindow = await app.firstWindow()
  await docWindow.locator('.cm-content').waitFor()

  const folderWindowPromise = app.waitForEvent('window')
  await docWindow.evaluate((folderPath) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    return cot.invoke('folder:new-window', { path: folderPath })
  }, dir)
  const folderWindow = await folderWindowPromise
  // a fresh folder window opens to an empty editor (no untitled), so wait on the sidebar
  await expect(folderWindow.getByRole('complementary', { name: 'File Browser' })).toBeVisible({
    timeout: 10_000,
  })
  expect(app.windows().length).toBe(2)

  // upstream: a DirectoryDocument window titles on the folder name (never "Untitled"),
  // with the current child file as the subtitle (none open here)
  await expect.poll(() => folderWindow.title()).toBe(basename(dir))
  await expect(folderWindow.getByText('Untitled', { exact: true })).toHaveCount(0)

  // closing the folder window ends the folder session; the document window stays.
  // (fire-and-forget: destroying the window tears its page down before evaluate resolves)
  await folderWindow
    .evaluate(() => {
      const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
      void cot.invoke('win:destroy')
    })
    .catch(() => {})
  await expect.poll(() => app.windows().length).toBe(1)
  await expect(docWindow.getByRole('complementary', { name: 'File Browser' })).toHaveCount(0)
  await app.close()
})

test('File > Open from a folder window opens the file in a separate window', async () => {
  // upstream parity: a folder window stays dedicated to its folder. File > Open
  // there spawns a standalone document window instead of adding a tab beside the
  // folder's children (upstream's File > Open never routes into a folder window).
  const dir = makeFixtureFolder()
  const outside = join(mkdtempSync(join(tmpdir(), 'cot-outside-')), 'loose.txt')
  writeFileSync(outside, 'a loose standalone file\n', 'utf8')

  const app = await launchApp()
  const docWindow = await app.firstWindow()
  await docWindow.locator('.cm-content').waitFor()

  // open a folder in its own window
  const folderWindowPromise = app.waitForEvent('window')
  await docWindow.evaluate((folderPath) => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    return cot.invoke('folder:new-window', { path: folderPath })
  }, dir)
  const folderWindow = await folderWindowPromise
  // a fresh folder window opens to an empty editor (no untitled), so wait on the sidebar
  await expect(folderWindow.getByRole('complementary', { name: 'File Browser' })).toBeVisible({
    timeout: 10_000,
  })
  expect(app.windows().length).toBe(2)

  // File > Open from the folder window; the open panel returns a loose file
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never
  }, outside)

  const openedWindowPromise = app.waitForEvent('window')
  await folderWindow.evaluate(() => {
    const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
    return cot.invoke('doc:open-dialog-new-window')
  })
  const openedWindow = await openedWindowPromise

  // the loose file opened in its own plain window, not inside the folder window
  await expect(openedWindow.locator('.cm-content').first()).toContainText('a loose standalone file')
  await expect(openedWindow.getByRole('complementary', { name: 'File Browser' })).toHaveCount(0)
  expect(app.windows().length).toBe(3)
  // the folder window is untouched: no loose tab, sidebar still present
  await expect(folderWindow.getByRole('tab', { name: /loose\.txt/ })).toHaveCount(0)
  await expect(folderWindow.getByRole('complementary', { name: 'File Browser' })).toBeVisible()

  await app.close()
})

test('the folder session restores on relaunch', async () => {
  // upstream parity: relaunching restores the browsed folder through the
  // Reopen Windows setting.
  const profile = mkdtempSync(join(tmpdir(), 'cot-fb-session-'))
  const dir = makeFixtureFolder()

  const launchWithProfile = async () => {
    const app = await _electron.launch({
      args: [
        '--disable-gpu',
        '--disable-gpu-compositing',
        '--in-process-gpu',
        join(__dirname, '..', 'out', 'main', 'index.js'),
      ],
      env: { ...process.env, COT_TEST_USER_DATA: profile },
    })
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
    })
    return app
  }

  const first = await launchWithProfile()
  const window1 = await first.firstWindow()
  await window1.locator('.cm-content').waitFor()
  await openFolder(window1, dir)
  const sidebar1 = window1.getByRole('complementary', { name: 'File Browser' })
  await sidebar1.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(window1.locator('.cm-content').first()).toContainText('hello from the browser')
  await window1.waitForTimeout(1000) // session file write debounce
  await first.close()

  const second = await launchWithProfile()
  const window2 = await second.firstWindow()
  await window2.locator('.cm-content').waitFor()
  const sidebar2 = window2.getByRole('complementary', { name: 'File Browser' })
  await expect(sidebar2).toBeVisible({ timeout: 10_000 })
  await expect(sidebar2.getByRole('treeitem', { name: /readme\.txt/ })).toBeVisible()
  await expect(window2.locator('.cm-content').first()).toContainText('hello from the browser')

  await second.close()
})

test('a folder window and a document window each restore as their own window', async () => {
  // #3: multi-window sessions no longer collapse — upstream reopens every window,
  // so a folder window and a separate document window both come back individually.
  const profile = mkdtempSync(join(tmpdir(), 'cot-multi-session-'))
  const dir = makeFixtureFolder()
  const loose = join(mkdtempSync(join(tmpdir(), 'cot-loose-')), 'loose.txt')
  writeFileSync(loose, 'loose window content\n', 'utf8')

  const invoke = (page: Page, channel: string, payload?: unknown) =>
    page.evaluate(
      ({ channel, payload }) => {
        const cot = (globalThis as unknown as { cot: { invoke: (c: string, p?: unknown) => Promise<unknown> } }).cot
        return cot.invoke(channel, payload)
      },
      { channel, payload },
    )

  const launchWithProfile = async () => {
    const app = await _electron.launch({
      args: [
        '--disable-gpu',
        '--disable-gpu-compositing',
        '--in-process-gpu',
        join(__dirname, '..', 'out', 'main', 'index.js'),
      ],
      env: { ...process.env, COT_TEST_USER_DATA: profile },
    })
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
    })
    return app
  }

  const first = await launchWithProfile()
  const docWindow = await first.firstWindow()
  await docWindow.locator('.cm-content').waitFor()

  // a folder window with a selected child
  const folderPromise = first.waitForEvent('window')
  await invoke(docWindow, 'folder:new-window', { path: dir })
  const folderWindow = await folderPromise
  await expect(folderWindow.getByRole('complementary', { name: 'File Browser' })).toBeVisible({
    timeout: 10_000,
  })
  await folderWindow.getByRole('treeitem', { name: /readme\.txt/ }).click()
  await expect(folderWindow.locator('.cm-content').first()).toContainText('hello from the browser')

  // a separate plain document window holding a loose file
  const loosePromise = first.waitForEvent('window')
  await invoke(docWindow, 'doc:open-new-window', { paths: [loose] })
  const looseWindow = await loosePromise
  await expect(looseWindow.locator('.cm-content').first()).toContainText('loose window content')

  await docWindow.waitForTimeout(1000) // session-file write debounce
  await first.close()

  // relaunch: two windows come back — the folder window and the document window
  const second = await launchWithProfile()
  await expect.poll(() => second.windows().length, { timeout: 15_000 }).toBe(2)
  for (const w of second.windows()) {
    await w.locator('.cm-content, [role="complementary"]').first().waitFor({ timeout: 10_000 })
  }

  const windows = second.windows()
  const sidebarCounts = await Promise.all(
    windows.map((w) => w.getByRole('complementary', { name: 'File Browser' }).count()),
  )
  const restoredFolder = windows[sidebarCounts.findIndex((c) => c > 0)]
  const restoredDoc = windows[sidebarCounts.findIndex((c) => c === 0)]
  expect(restoredFolder).toBeTruthy()
  expect(restoredDoc).toBeTruthy()

  await expect(restoredFolder!.getByRole('complementary', { name: 'File Browser' })).toBeVisible()
  await expect(restoredFolder!.locator('.cm-content').first()).toContainText('hello from the browser')
  await expect(restoredDoc!.getByRole('complementary', { name: 'File Browser' })).toHaveCount(0)
  await expect(restoredDoc!.locator('.cm-content').first()).toContainText('loose window content')

  await second.close()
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
