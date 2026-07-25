import { test, expect } from '@playwright/test'
import { launchApp, seedSettings } from './helpers'
import { COMMAND_ACCELERATORS, MENU_SPEC } from '../src/renderer/commands/menuSpec'
import { COMMAND_TITLES } from '../src/renderer/commands/commandTitles'
import type { MenuNode } from '../src/renderer/commands/types'

/**
 * The full menu walk: every command the menu bar references must have a
 * registered handler at runtime — no dead items. Commands that live only
 * inside dynamic submenus resolve their own handlers and are exempt.
 *
 * The window/document lifecycle rework made this the guard that catches a
 * command that was renamed, split (Save As… ↔ Duplicate) or moved (Revert to
 * Saved into Revert To ▸) without its handler following it. Visibility is a
 * runtime decision, so BOTH autosave modes are walked: an item that is hidden
 * under the defaults still needs a handler in the other mode.
 */

function collectCommands(nodes: MenuNode[]): string[] {
  const commands: string[] = []
  for (const node of nodes) {
    if (node.type === 'item') commands.push(node.command)
    else if (node.type === 'submenu') commands.push(...collectCommands(node.items))
  }
  return commands
}

const MENU_COMMANDS = MENU_SPEC.flatMap((menu) => collectCommands(menu.items))

/** the command ids the renderer actually registered handlers for */
async function registeredCommands(userData?: string): Promise<string[]> {
  const app = await launchApp(userData !== undefined ? { userData } : {})
  try {
    const window = await app.firstWindow()
    await window.locator('.cm-content').waitFor()
    return (await window.evaluate(() => {
      const hook = (globalThis as unknown as { __cotRegisteredCommands?: () => string[] })
        .__cotRegisteredCommands
      return hook ? hook() : []
    })) as string[]
  } finally {
    await app.close()
  }
}

test('every menu-bar command has a registered handler (no stubs)', async () => {
  const registered = await registeredCommands()
  expect(registered.length).toBeGreaterThan(50)

  const registeredSet = new Set(registered)
  const missing = MENU_COMMANDS.filter((command) => !registeredSet.has(command))
  expect(missing, `unregistered menu commands: ${missing.join(', ')}`).toEqual([])
})

test('the menu commands hidden by autosave-in-place are live in the other mode too', async () => {
  // Save As… / the flat Revert to Saved only appear with autosave off, and
  // Duplicate / Rename… / Move To… / Browse All Versions… only with it on.
  // Both halves must resolve, whichever half the menu is currently drawing.
  const registered = new Set(await registeredCommands(seedSettings({ enablesAutosaveInPlace: false })))
  const missing = MENU_COMMANDS.filter((command) => !registered.has(command))
  expect(missing, `unregistered menu commands (autosave off): ${missing.join(', ')}`).toEqual([])
})

test('every menu command carries a title and every accelerator a command', async () => {
  // an item with no title renders blank; a chord with no command is a dead key
  const untitled = MENU_COMMANDS.filter((command) => !(command in COMMAND_TITLES))
  expect(untitled, `menu commands with no title: ${untitled.join(', ')}`).toEqual([])

  const registered = new Set(await registeredCommands())
  const danglingChords = Object.keys(COMMAND_ACCELERATORS).filter(
    (command) => !registered.has(command),
  )
  expect(
    danglingChords,
    `accelerators bound to unregistered commands: ${danglingChords.join(', ')}`,
  ).toEqual([])
})
