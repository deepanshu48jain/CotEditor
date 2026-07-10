import { describe, expect, it } from 'vitest'
import { ALL_COMMAND_IDS, Cmd } from '../src/renderer/commands/commandIds'
import { COMMAND_TITLES } from '../src/renderer/commands/commandTitles'
import { COMMAND_ACCELERATORS, MENU_SPEC } from '../src/renderer/commands/menuSpec'
import type { MenuNode } from '../src/renderer/commands/types'

const ACCELERATOR_PATTERN =
  /^((Ctrl|Alt|Shift)\+)*(F\d{1,2}|[A-Z0-9]|Escape|Enter|Backspace|Delete|Tab|Space|Arrow(Up|Down|Left|Right)|Plus|Minus|Comma|Period|Slash|Backslash|Bracket(Left|Right)|Backquote)$/

const collectCommands = (nodes: MenuNode[]): string[] =>
  nodes.flatMap((node) => {
    if (node.type === 'item') return [node.command]
    if (node.type === 'submenu') return collectCommands(node.items)
    return []
  })

describe('MENU_SPEC', () => {
  it('has the 10 CotEditor menus in order (incl. the Scripts menu)', () => {
    expect(MENU_SPEC.map((menu) => menu.title)).toEqual([
      'CotEditor',
      'File',
      'Edit',
      'Format',
      'View',
      'Text',
      'Find',
      'Scripts',
      'Window',
      'Help',
    ])
  })

  it('references only commands registered in COMMAND_TITLES', () => {
    const ids = new Set<string>(ALL_COMMAND_IDS)
    for (const menu of MENU_SPEC) {
      for (const command of collectCommands(menu.items)) {
        expect(COMMAND_TITLES[command], `title for ${command}`).toBeTypeOf('string')
        expect(ids.has(command), `registered id ${command}`).toBe(true)
      }
    }
  })

  it('does not reference any command twice in the menu bar', () => {
    const commands = MENU_SPEC.flatMap((menu) => collectCommands(menu.items))
    expect(new Set(commands).size).toBe(commands.length)
  })

  it('assigns every accelerator to exactly one command', () => {
    // normalize modifier order the way the keymap does before comparing
    const normalize = (accel: string): string => {
      const pieces = accel.split('+')
      const key = pieces[pieces.length - 1] ?? ''
      const mods = new Set(pieces.slice(0, -1))
      return [
        mods.has('Ctrl') ? 'Ctrl' : null,
        mods.has('Alt') ? 'Alt' : null,
        mods.has('Shift') ? 'Shift' : null,
        key,
      ]
        .filter(Boolean)
        .join('+')
    }
    const seen = new Map<string, string>()
    for (const [commandId, accel] of Object.entries(COMMAND_ACCELERATORS)) {
      const normalized = normalize(accel)
      const owner = seen.get(normalized)
      expect(owner, `${accel} used by both ${owner} and ${commandId}`).toBeUndefined()
      seen.set(normalized, commandId)
    }
  })

  it('avoids Windows-reserved shortcuts', () => {
    const reserved = new Set(['Alt+F4', 'Ctrl+Escape', 'Alt+Tab', 'Ctrl+Alt+Delete'])
    for (const accel of Object.values(COMMAND_ACCELERATORS)) {
      expect(reserved.has(accel), `${accel} is reserved by Windows`).toBe(false)
    }
  })
})

describe('command id registry', () => {
  it('has no duplicate command ids', () => {
    expect(new Set(ALL_COMMAND_IDS).size).toBe(ALL_COMMAND_IDS.length)
  })

  it('namespaces every id as group.key', () => {
    for (const [group, commands] of Object.entries(Cmd)) {
      for (const [key, id] of Object.entries(commands)) {
        expect(id).toBe(`${group}.${key}`)
      }
    }
  })

  it('has a title for every command id', () => {
    for (const id of ALL_COMMAND_IDS) {
      expect(COMMAND_TITLES[id], `title for ${id}`).toBeTypeOf('string')
      expect(COMMAND_TITLES[id]).not.toBe('')
    }
  })
})

describe('COMMAND_ACCELERATORS', () => {
  it('keys are registered command ids', () => {
    const ids = new Set<string>(ALL_COMMAND_IDS)
    for (const id of Object.keys(COMMAND_ACCELERATORS)) {
      expect(ids.has(id), `registered id ${id}`).toBe(true)
    }
  })

  it('every accelerator matches the AcceleratorString format', () => {
    for (const [id, accelerator] of Object.entries(COMMAND_ACCELERATORS)) {
      expect(accelerator, `accelerator for ${id}`).toMatch(ACCELERATOR_PATTERN)
    }
  })

  it('no two commands share an accelerator chord', () => {
    const normalize = (accelerator: string): string => {
      const parts = accelerator.split('+')
      const key = parts[parts.length - 1]
      const modifiers = parts.slice(0, -1).sort()
      return [...modifiers, key].join('+')
    }
    const chords = Object.values(COMMAND_ACCELERATORS).map(normalize)
    expect(new Set(chords).size).toBe(chords.length)
  })
})
