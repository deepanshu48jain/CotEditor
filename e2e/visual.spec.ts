import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fillFindField, launchApp, openFindPanel } from './helpers'

/**
 * Visual parity scenes mirroring the screenshots on coteditor.com
 * (img/screenshots/*.png): light editor + Find & Replace, dark editor, file
 * browser, character inspector + color panel, and the Settings window.
 *
 * Find & Replace is its own always-on-top window now, so the reference shot's
 * single frame becomes two scenes: `light-editor-find` (the document window
 * with the matches highlighted) and `find-panel` (the floating panel itself).
 *
 * Two modes:
 * - default: writes review PNGs to COT_VISUAL_DIR (or test-results/visual)
 *   for side-by-side comparison against the official screenshots.
 * - COT_VISUAL_BASELINE=1: asserts against committed Playwright baselines
 *   (record/refresh them with --update-snapshots after approving changes).
 */

const fixtureDir = join(__dirname, 'fixtures', 'visual')
const reviewDir = process.env.COT_VISUAL_DIR ?? join(__dirname, '..', 'test-results', 'visual')
const asBaseline = process.env.COT_VISUAL_BASELINE === '1'

async function capture(window: Page, name: string): Promise<void> {
  // the caret blinks; freeze it out of the shots
  await window.addStyleTag({ content: '.cm-cursor { display: none !important; }' })
  await window.waitForTimeout(400) // settle scrollbars/animations
  if (asBaseline) {
    await expect(window).toHaveScreenshot(`${name}.png`, { maxDiffPixelRatio: 0.02 })
  } else {
    mkdirSync(reviewDir, { recursive: true })
    await window.screenshot({ path: join(reviewDir, `${name}.png`) })
  }
}

/**
 * Wait until the print preview's PDF viewer has actually painted its page.
 *
 * The viewer is a separate process behind a cross-origin frame, so nothing in
 * the DOM says "painted" — and its backdrop is dark, so a screenshot taken too
 * early is a black rectangle rather than a sheet of paper. Sampling the frame's
 * own pixels is the only honest signal; a cold viewer takes several seconds.
 */
async function waitForPreviewPaint(app: ElectronApplication, window: Page): Promise<void> {
  const box = await window.locator('iframe[title="Print preview"]').boundingBox()
  if (!box) throw new Error('the print preview frame is not laid out')
  await expect
    .poll(
      () =>
        app.evaluate(async ({ BrowserWindow }, rect) => {
          const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())
          if (!win) return 0
          const shot = await win.webContents.capturePage({
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          })
          const pixels = shot.toBitmap()
          let total = 0
          // BGRA; sample sparsely, the page is either lit or it is not
          for (let i = 0; i < pixels.length; i += 4 * 97) total += pixels[i]!
          return total / Math.max(1, Math.ceil(pixels.length / (4 * 97)))
        }, box),
      { timeout: 30_000, intervals: [250], message: 'the preview page paints' },
    )
    .toBeGreaterThan(150)
  await window.waitForTimeout(300)
}

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    win?.setContentSize(size.width, size.height)
    win?.center()
  }, { width, height })
}

/** the reference screenshots are light-appearance unless a scene says otherwise */
async function forceLightAppearance(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'light'
  })
}

/** open a file into the window's UI: invoke the open, then push the result
 *  to the renderer exactly like main's `openFilesInWindow` does */
async function openPath(app: ElectronApplication, window: Page, path: string): Promise<void> {
  const result = await window.evaluate(async (p) => {
    const cot = (globalThis as unknown as {
      cot: { invoke: (c: string, payload?: unknown) => Promise<unknown> }
    }).cot
    return await cot.invoke('doc:open-path', { path: p })
  }, path)
  await app.evaluate(({ BrowserWindow }, payload) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('doc:open-in-window', payload)
  }, result)
}

async function clickMenu(window: Page, menu: string, item: string | RegExp): Promise<void> {
  await window.getByRole('menuitem', { name: menu, exact: true }).click()
  // toggles render as menuitemcheckbox, plain commands as menuitem
  await window
    .getByRole('menuitem', { name: item })
    .or(window.getByRole('menuitemcheckbox', { name: item }))
    .first()
    .click()
}

/** activate the tab named like `name` */
async function activateTab(window: Page, name: RegExp): Promise<void> {
  await window.getByRole('tab', { name }).first().click()
}

/** close the pristine untitled tab so the tab bar matches the reference shots */
async function closeUntitledTab(window: Page): Promise<void> {
  const untitled = window.getByRole('tab', { name: /untitled/i })
  if ((await untitled.count()) === 0) return
  await untitled.first().getByRole('button', { name: 'Close tab' }).click()
  await expect(untitled).toHaveCount(0)
}

/** toggle invisibles on and assert the glyphs actually rendered */
async function showInvisibles(window: Page): Promise<void> {
  await clickMenu(window, 'Format', 'Show Invisibles')
  await expect(window.locator('.cm-cot-invisible').first()).toBeVisible()
}

/** stage editor.svg with invisibles on and the cursor on line 18 (<defs>) */
async function stageEditorSvg(app: ElectronApplication, window: Page): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cot-visual-'))
  copyFileSync(join(fixtureDir, 'editor.svg'), join(dir, 'editor.svg'))
  copyFileSync(join(fixtureDir, 'svg.svg'), join(dir, 'svg.svg'))
  await openPath(app, window, join(dir, 'editor.svg'))
  await window.getByRole('tab', { name: 'editor.svg' }).waitFor({ timeout: 10_000 })
  await activateTab(window, /editor\.svg/)
  await window.locator('.cm-line', { hasText: 'besides editor' }).first().waitFor({ timeout: 10_000 })
  await showInvisibles(window)
  await window.locator('.cm-line', { hasText: '<defs>' }).first().click()
}

test('light editor with Find & Replace', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await resize(app, 660, 560)
  await forceLightAppearance(app)

  await stageEditorSvg(app, window)
  // second tab like the reference shot, then return to editor.svg
  const dir = mkdtempSync(join(tmpdir(), 'cot-visual-'))
  copyFileSync(join(fixtureDir, 'svg.svg'), join(dir, 'svg.svg'))
  await openPath(app, window, join(dir, 'svg.svg'))
  await window.getByRole('tab', { name: 'svg.svg' }).waitFor({ timeout: 10_000 })
  await closeUntitledTab(window)
  await activateTab(window, /editor\.svg/)
  await window.locator('.cm-line', { hasText: '<defs>' }).first().click()

  // the find panel is a window of its own now
  const panel = await openFindPanel(app, window)
  await panel.getByText('Regular Expression', { exact: true }).click()
  await panel.getByText('Ignore Case', { exact: true }).click()
  await fillFindField(panel, 'stroke-width="(\\d+)"')
  await panel.getByPlaceholder('Replace with').fill('$1px')
  await panel.getByRole('button', { name: 'Find All', exact: true }).click()
  await expect(panel.getByText('Found 4 matches')).toBeVisible()

  // the live search scrolls to the first match asynchronously — wait for it
  // to settle, then wheel back to the top like the reference and pin it
  await window.waitForTimeout(400)
  await window.mouse.move(100, 450)
  await window.mouse.wheel(0, -2000)
  await expect
    .poll(() => window.evaluate(() => document.querySelector('.cm-scroller')!.scrollTop))
    .toBeLessThan(5)

  await capture(window, 'light-editor-find')
  // and the floating panel, sized to the reference's find area
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isAlwaysOnTop())
    win?.setContentSize(480, 340)
    win?.center()
  })
  await panel.waitForTimeout(300)
  await capture(panel, 'find-panel')
  await app.close()
})

test('dark editor', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await resize(app, 660, 560)
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
  })

  await stageEditorSvg(app, window)
  await closeUntitledTab(window)
  await window.getByRole('menuitem', { name: 'Format', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Theme', exact: true }).hover()
  await window.getByRole('menuitemcheckbox', { name: 'Anura (Dark)' }).first().click()
  // the theme must actually land before capturing
  await expect
    .poll(async () =>
      window.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--editor-bg').trim(),
      ),
    )
    .toBe('#1f1f1f')
  await window.locator('.cm-line', { hasText: '<defs>' }).first().click()

  await capture(window, 'dark-editor')
  await app.close()
})

test('file browser with Markdown document', async () => {
  // mimic the CotEditor repository root from the reference shot
  const dir = mkdtempSync(join(tmpdir(), 'cot-visual-repo-'))
  for (const sub of [
    'build',
    'Configurations',
    'CotEditor',
    'CotEditor.xcodeproj',
    'Packages',
    'Scripts',
    'Test Files',
    'Tests',
    'UI Tests',
  ]) {
    mkdirSync(join(dir, sub))
  }
  for (const f of ['CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'LICENSE']) {
    writeFileSync(join(dir, f), `${f}\n`, 'utf8')
  }
  // 1×1 png so the tree shows an image icon like the reference
  writeFileSync(
    join(dir, 'screenshot@2x.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  copyFileSync(join(fixtureDir, 'README.md'), join(dir, 'README.md'))

  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await resize(app, 780, 560)
  await forceLightAppearance(app)

  await window.evaluate(async (p) => {
    const cot = (globalThis as unknown as {
      cot: { invoke: (c: string, payload?: unknown) => Promise<unknown> }
    }).cot
    await cot.invoke('folder:open-path', { path: p })
  }, dir)
  const sidebar = window.getByRole('complementary', { name: 'File Browser' })
  await sidebar.getByRole('treeitem', { name: /README\.md/ }).click()
  await window.locator('.cm-line', { hasText: 'lightweight plain' }).first().waitFor({ timeout: 10_000 })
  await closeUntitledTab(window)
  await showInvisibles(window)
  await window.locator('.cm-content').first().click()
  await window.keyboard.press('Control+Home')

  await capture(window, 'file-browser')
  await app.close()
})

/** open releasenotes.css as the only tab, invisibles on, pane focused */
async function stageReleaseNotes(app: ElectronApplication, window: Page): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cot-visual-'))
  copyFileSync(join(fixtureDir, 'releasenotes.css'), join(dir, 'releasenotes.css'))
  await openPath(app, window, join(dir, 'releasenotes.css'))
  await window.getByRole('tab', { name: 'releasenotes.css' }).waitFor({ timeout: 10_000 })
  await activateTab(window, /releasenotes\.css/)
  await window.locator('.cm-line', { hasText: 'charset' }).first().waitFor({ timeout: 10_000 })
  await closeUntitledTab(window)
  await showInvisibles(window)
  await window.locator('.cm-content').first().click() // focus the pane (commands track the active view)
}

/** select `query` in the editor via the find panel window, then hide the panel */
async function selectViaFind(
  app: ElectronApplication,
  window: Page,
  query: string,
): Promise<void> {
  const panel = await openFindPanel(app, window)
  await fillFindField(panel, query)
  const field = panel.getByPlaceholder('Find', { exact: true })
  await field.press('Enter')
  await expect(window.locator('.cm-cot-find-current')).toHaveCount(1)
  await field.press('Escape')
  // the panel window hides; only the document window is left on screen
  await expect
    .poll(() =>
      app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
      ),
    )
    .toBe(1)
  // …leaving the match selected in the editor for the command under test
}

test('character inspector popover', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await resize(app, 660, 560)
  await forceLightAppearance(app)

  await stageReleaseNotes(app, window)
  await selectViaFind(app, window, '💬')
  await clickMenu(window, 'Text', 'Inspect Character')
  await window.getByText('SPEECH BALLOON').waitFor({ timeout: 10_000 })

  await capture(window, 'character-inspector')
  await app.close()
})

test('color code panel', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await resize(app, 660, 560)
  await forceLightAppearance(app)

  await stageReleaseNotes(app, window)
  await selectViaFind(app, window, 'hsl(70,60%,70%)')
  await clickMenu(window, 'Text', /Edit Color Code/)
  await window.getByRole('button', { name: 'Insert' }).waitFor({ timeout: 10_000 })

  await capture(window, 'color-code-panel')
  await app.close()
})

test('settings window, General pane', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()
  await forceLightAppearance(app)

  const settingsPromise = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'CotEditor', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = await settingsPromise
  await settings.getByRole('tab', { name: 'General' }).first().waitFor()
  await settings.getByRole('tab', { name: 'General' }).first().click()
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()
      .find((w) => w.getTitle().includes('Settings') || w.getTitle().includes('General'))
    win?.setContentSize(620, 660)
    win?.center()
  })
  await settings.waitForTimeout(300)

  await capture(settings, 'settings-general')
  await app.close()
})

test('print panel with preview', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await forceLightAppearance(app)
  await resize(app, 1040, 720)

  await editor.click()
  await window.keyboard.insertText('alpha one\nbeta two\ngamma three\n')

  await clickMenu(window, 'File', /^Print…/)
  await window.getByRole('dialog', { name: 'Print' }).waitFor({ timeout: 15_000 })

  // the secondary header defaults to Print Date, which would bake a changing
  // timestamp into the page and make this baseline drift; the remaining fields
  // (File Path, Page Number) are stable
  await window.getByRole('button', { name: 'Content', exact: true }).first().click()
  await window.getByRole('menuitemcheckbox', { name: 'None', exact: true }).click()

  // the page count comes from our own parse of the PDF, so it appears well
  // before Chromium's viewer has painted the sheet
  await window.getByText(/^\d+ of \d+$/).waitFor({ timeout: 20_000 })
  await waitForPreviewPaint(app, window)

  await capture(window, 'print-panel')
  await app.close()
})
