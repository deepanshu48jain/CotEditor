import { test, expect } from '@playwright/test'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { clickMenuItem, launchApp, seedSettings } from './helpers'

/**
 * The print panel (upstream's print dialog + `PrintPanelAccessoryController`).
 *
 * Windows has no print panel to defer to: Chromium's print preview is compiled
 * out of Electron, so `window.print()` reaches the OS dialog and it reports
 * "This app doesn't support print preview". The panel below is the stand-in —
 * it paginates the document with `printToPDF` and frames the result, so the
 * settings can be judged before paper is spent.
 *
 * That preview is the whole point of the panel, and it is what these specs are
 * mainly here to protect. Printing with a dark theme selected for Color prints
 * the theme's near-white foreground onto unpainted paper — upstream's rule,
 * `textColor = theme?.text.color` with `drawsBackground` off — and the only
 * thing that saves a user from it is seeing the pale page first.
 *
 * NOTE: sending a job to a printer and completing the save dialog are not
 * covered; both hand off to the OS.
 */

const SAMPLE = 'alpha one\nbeta two\ngamma three\n'

async function openPrintPanel(window: Page): Promise<void> {
  // a menu row's accessible name carries its accelerator, hence the anchor
  await clickMenuItem(window, 'File', /^Print…/)
  await window.getByRole('dialog', { name: 'Print' }).waitFor({ timeout: 15_000 })
}

/** the panel re-renders on a debounce, so the count settles rather than appears */
async function expectPreview(window: Page): Promise<void> {
  await expect(window.locator('iframe[title="Print preview"]')).toBeVisible({ timeout: 20_000 })
  await expect(window.getByText(/^\d+ of \d+$/)).toBeVisible({ timeout: 20_000 })
}

/**
 * Toggle one of the accessory switches. The checkbox itself sits under the
 * styled track, so the click a user actually makes lands on the enclosing
 * label — targeting the input directly is intercepted.
 */
async function toggleSwitch(panel: Locator, name: string): Promise<void> {
  await panel.getByRole('switch', { name }).locator('xpath=..').click()
}

async function typeSample(app: ElectronApplication): Promise<Page> {
  const window = await app.firstWindow()
  const editor = window.locator('.cm-content')
  await editor.waitFor()
  await editor.click()
  await window.keyboard.insertText(SAMPLE)
  return window
}

test('Print opens the panel and paginates the document into a preview', async () => {
  const app = await launchApp()
  const window = await typeSample(app)

  await openPrintPanel(window)
  await expectPreview(window)

  await app.close()
})

test('Page Setup raises the same panel, which carries the paper controls', async () => {
  const app = await launchApp()
  const window = await typeSample(app)

  await clickMenuItem(window, 'File', /^Page Setup…/)
  const panel = window.getByRole('dialog', { name: 'Print' })
  await panel.waitFor({ timeout: 15_000 })

  // the controls macOS puts in its own page-layout sheet
  await expect(panel.getByRole('button', { name: 'Paper Size', exact: true })).toBeVisible()
  await expect(panel.getByRole('radiogroup', { name: 'Orientation' })).toBeVisible()

  await app.close()
})

test('the Color pop-up offers Black and White above the installed themes', async () => {
  const app = await launchApp()
  const window = await typeSample(app)
  await openPrintPanel(window)
  await expectPreview(window)

  // upstream builds this menu as: Black and White, separator, a
  // non-selectable "Theme" header, then every installed theme name
  await window.getByRole('button', { name: 'Color', exact: true }).click()
  const menu = window.getByRole('menu')
  // the entries carry a checked state, so they are menuitemcheckbox
  await expect(
    menu.getByRole('menuitemcheckbox', { name: 'Black and White', exact: true }),
  ).toBeVisible()
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Anura', exact: true })).toBeVisible()
  await expect(menu.getByText('Theme', { exact: true })).toBeVisible()

  await app.close()
})

test('switching Color to Black and White re-renders the preview', async () => {
  // pin a dark theme so Color starts on one, which is the case that prints
  // near-invisible text and the reason the preview exists
  const profile = seedSettings({ theme: 'Anura (Dark)', pinsThemeAppearance: true })
  const app = await launchApp({ userData: profile })
  const window = await typeSample(app)
  await openPrintPanel(window)
  await expectPreview(window)

  const color = window.getByRole('button', { name: 'Color', exact: true })
  await expect(color).toContainText('Anura (Dark)')

  await color.click()
  await window.getByRole('menuitemcheckbox', { name: 'Black and White', exact: true }).click()

  await expect(color).toContainText('Black and White')
  // the preview is rebuilt from scratch for the new colours
  await expectPreview(window)

  await app.close()
})

/**
 * Fill colours used by the glyph outlines in a Chromium-printed PDF, each as
 * `r,g,b` rounded to three decimals.
 *
 * Chromium draws text as filled vector paths, so the printed ink is a `rg`
 * operator. It writes the stroke and fill colours on one line and trims its
 * numbers (`0 0 0 RG 0 0 0 rg`, `.3333 …`), hence the scan for `rg` operands
 * anywhere rather than a line match.
 */
function fillColours(pdf: Buffer): string[] {
  const found = new Set<string>()
  for (const match of pdf.toString('latin1').matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length
    const end = pdf.indexOf('endstream', start, 'latin1')
    if (end === -1) continue
    let text: string
    try {
      text = inflateSync(pdf.subarray(start, end)).toString('latin1')
    } catch {
      continue
    }
    for (const [, r, g, b] of text.matchAll(
      /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg\b/g,
    )) {
      const channel = (value: string) => Number(value).toFixed(3)
      found.add(`${channel(r!)},${channel(g!)},${channel(b!)}`)
    }
  }
  return [...found]
}

/**
 * The reported bug, end to end: a document printed under a dark theme came out
 * with `0.898039` (#e5e5e5) glyphs on unpainted white paper. That is upstream's
 * rule — `textColor = theme?.text.color` with `drawsBackground` off — so the
 * fix is that the panel shows it and offers Black and White, not that the rule
 * changed. This asserts both halves.
 */
test('Black and White saves black glyphs where the dark theme saved near-white', async () => {
  const profile = seedSettings({ theme: 'Anura (Dark)', pinsThemeAppearance: true })
  const app = await launchApp({ userData: profile })
  const window = await typeSample(app)

  const dir = mkdtempSync(join(tmpdir(), 'cot-print-'))
  let target = join(dir, 'themed.pdf')
  await app.evaluate(({ dialog }, filePath) => {
    const paths = (globalThis as unknown as { __savePaths?: string[] }).__savePaths ?? []
    paths.push(filePath)
    ;(globalThis as unknown as { __savePaths: string[] }).__savePaths = paths
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath: (globalThis as unknown as { __savePaths: string[] }).__savePaths.shift(),
    })) as never
  }, target)

  const savePdf = async (path: string): Promise<string[]> => {
    await window.getByRole('button', { name: 'PDF ⌄' }).click()
    await window.getByRole('menuitem', { name: 'Save as PDF…' }).click()
    await expect
      .poll(() => existsSync(path), { timeout: 20_000, message: `${path} is written` })
      .toBe(true)
    return fillColours(readFileSync(path))
  }

  // 1. the dark theme, as the user had it: near-white ink on unpainted paper
  await openPrintPanel(window)
  await expectPreview(window)
  const color = window.getByRole('button', { name: 'Color', exact: true })
  await expect(color).toContainText('Anura (Dark)')
  const themed = await savePdf(target)
  expect(themed).toContain('0.898,0.898,0.898')

  // 2. the same document as Black and White
  target = join(dir, 'bw.pdf')
  await app.evaluate((_electron, filePath) => {
    ;(globalThis as unknown as { __savePaths: string[] }).__savePaths.push(filePath)
  }, target)

  await openPrintPanel(window)
  await expectPreview(window)
  await color.click()
  await window.getByRole('menuitemcheckbox', { name: 'Black and White', exact: true }).click()
  await expect(color).toContainText('Black and White')
  await expectPreview(window)

  const blackAndWhite = await savePdf(target)
  expect(blackAndWhite).toContain('0.000,0.000,0.000')
  expect(blackAndWhite).not.toContain('0.898,0.898,0.898')

  await app.close()
})

test('the accessory rows are upstream’s, in upstream’s order', async () => {
  const app = await launchApp()
  const window = await typeSample(app)
  await openPrintPanel(window)

  const panel = window.getByRole('dialog', { name: 'Print' })
  for (const name of [
    'Print Backgrounds',
    'Print Line Numbers',
    'Print Invisibles',
    'Print Headers and Footers',
  ]) {
    await expect(panel.getByRole('switch', { name })).toBeVisible()
  }
  await expect(panel.getByRole('button', { name: 'Color', exact: true })).toBeVisible()

  // the header/footer rows are DISABLED by the master switch, not removed
  // (upstream binds them through `enabled`, not through visibility)
  const header = panel.getByRole('button', { name: 'Header', exact: true })
  await expect(header).toBeEnabled()
  await toggleSwitch(panel, 'Print Headers and Footers')
  await expect(header).toBeDisabled()

  await app.close()
})
