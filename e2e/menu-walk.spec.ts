import { test, expect } from '@playwright/test'
import { launchApp } from './helpers'
import { MENU_SPEC } from '../src/renderer/commands/menuSpec'
import type { MenuNode } from '../src/renderer/commands/types'

/**
 * The Phase-17 "full menu walk": every command the menu bar references must
 * have a registered handler at runtime — no dead items. Commands that live
 * only inside dynamic submenus resolve their own handlers and are exempt.
 */

function collectCommands(nodes: MenuNode[]): string[] {
  const commands: string[] = []
  for (const node of nodes) {
    if (node.type === 'item') commands.push(node.command)
    else if (node.type === 'submenu') commands.push(...collectCommands(node.items))
  }
  return commands
}

test('every menu-bar command has a registered handler (no stubs)', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const registered = (await window.evaluate(() => {
    const hook = (globalThis as unknown as { __cotRegisteredCommands?: () => string[] })
      .__cotRegisteredCommands
    return hook ? hook() : []
  })) as string[]
  expect(registered.length).toBeGreaterThan(50)

  const registeredSet = new Set(registered)
  const menuCommands = MENU_SPEC.flatMap((menu) => collectCommands(menu.items))
  const missing = menuCommands.filter((command) => !registeredSet.has(command))
  expect(missing, `unregistered menu commands: ${missing.join(', ')}`).toEqual([])
  await app.close()
})
