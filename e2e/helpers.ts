import { _electron as electron, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ELECTRON_GPU_FLAGS = ['--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu']

/** the main entry of the electron-vite build the e2e suite drives */
export const MAIN_ENTRY = join(__dirname, '..', 'out', 'main', 'index.js')

/** a fresh, throwaway user-data directory */
export function makeProfile(prefix = 'cot-e2e-'): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/**
 * Pre-seed `<userData>/settings.json` so a spec can pin the settings a flow
 * depends on instead of being reshaped by a later change of default.
 *
 * `SettingsService` reads this file on first access and only keeps the keys
 * that differ from `DEFAULT_SETTINGS`, so writing a partial object is exactly
 * what the app itself would have persisted.
 *
 * Returns the profile directory, ready to hand to {@link launchApp}.
 */
export function seedSettings(
  overrides: Record<string, unknown>,
  profile: string = makeProfile('cot-e2e-seed-'),
): string {
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'settings.json'), JSON.stringify(overrides, null, 2), 'utf8')
  return profile
}

export interface LaunchOptions {
  /** an existing profile dir (from {@link seedSettings} or a previous run) */
  userData?: string
  /** extra argv entries, e.g. files to open at cold start */
  args?: string[]
  /**
   * what a scripted `dialog.showMessageBox` answers, as a button index.
   *
   * Defaults to 1, which is "Don’t Save" on the unsaved-changes prompt
   * (buttons are `[Save | Save Available Text, Don’t Save, Cancel]`), so a
   * test that leaves a dirty buffer behind still tears down promptlessly.
   * Specs that need Save or Cancel pass their own index.
   */
  messageBoxResponse?: number
}

/** the close prompt's button indices, from `closeAlertContent` in main */
export const CloseAnswer = { save: 0, discard: 1, cancel: 2 } as const

export async function launchApp(options: LaunchOptions = {}): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: [...ELECTRON_GPU_FLAGS, MAIN_ENTRY, ...(options.args ?? [])],
    env: {
      ...process.env,
      COT_TEST_USER_DATA: options.userData ?? makeProfile(),
    },
  })
  await stubMessageBox(app, options.messageBoxResponse ?? CloseAnswer.discard)
  return app
}

/** make every native message box answer `response` without showing anything */
export async function stubMessageBox(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showMessageBox = (async () => ({ response: answer, checkboxChecked: false })) as never
  }, response)
}

/** drive a main-process handler exactly the way the renderer would */
export function invoke(page: Page, channel: string, payload?: unknown): Promise<unknown> {
  return page.evaluate(
    ({ channel, payload }) => {
      const cot = (globalThis as unknown as {
        cot: { invoke: (c: string, p?: unknown) => Promise<unknown> }
      }).cot
      return cot.invoke(channel, payload)
    },
    { channel, payload },
  )
}

/** the app's document windows: every window that renders an editor */
export async function documentWindows(app: ElectronApplication): Promise<Page[]> {
  const windows = app.windows()
  const counts = await Promise.all(windows.map((w) => w.locator('.cm-content').count()))
  return windows.filter((_, index) => counts[index]! > 0)
}

/**
 * The detached Find & Replace panel window, opening it with Ctrl+F from
 * `window` if it is not up yet. Find is a WINDOW now, not an in-window overlay,
 * so every find assertion has to run against this page.
 */
export async function openFindPanel(app: ElectronApplication, window: Page): Promise<Page> {
  const existing = await findPanelPage(app)
  if (existing) {
    await window.keyboard.press('Control+f')
    return existing
  }
  const appeared = app.waitForEvent('window')
  await window.keyboard.press('Control+f')
  const panel = await appeared
  await panel.getByRole('dialog', { name: 'Find & Replace' }).waitFor({ timeout: 15_000 })
  return panel
}

/**
 * Type into the find panel's find field and wait for the DEBOUNCED incremental
 * search to report back.
 *
 * "Search incrementally" is on by default, so every keystroke arms a 200 ms
 * timer. Waiting for it is no longer a race workaround — a deliberate action
 * now cancels a pending incremental search and discards a stale one — but the
 * specs below assert on what the incremental pass itself does (the first match
 * selected from the caret), so they still need it to have run.
 */
export async function fillFindField(panel: Page, value: string): Promise<void> {
  await panel.getByPlaceholder('Find', { exact: true }).fill(value)
  await expect(
    panel.getByText(/^(\d+ match(es)?|Not found)$/).first(),
  ).toBeVisible({ timeout: 15_000 })
}

/** the find panel page if it exists (it is hidden, never destroyed, on close) */
export async function findPanelPage(app: ElectronApplication): Promise<Page | null> {
  for (const page of app.windows()) {
    if ((await page.getByRole('dialog', { name: 'Find & Replace' }).count()) > 0) return page
  }
  return null
}

/** open the Settings window from the app menu and return its page */
export async function openSettings(app: ElectronApplication, window: Page): Promise<Page> {
  const settingsPromise = app.waitForEvent('window')
  await window.getByRole('menuitem', { name: 'CotEditor', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = await settingsPromise
  await settings.getByRole('button', { name: 'General' }).first().waitFor()
  return settings
}

/**
 * Click `menu` in the menu bar, then the item named `item` inside it.
 *
 * A menu row's accessible name carries its accelerator ("New Ctrl+N"), so pass
 * an anchored regex when several items share a prefix.
 */
export async function clickMenuItem(
  window: Page,
  menu: string,
  item: string | RegExp,
): Promise<void> {
  await window.getByRole('menuitem', { name: menu, exact: true }).click()
  await window
    .getByRole('menuitem', { name: item })
    .or(window.getByRole('menuitemcheckbox', { name: item }))
    .first()
    .click()
}
