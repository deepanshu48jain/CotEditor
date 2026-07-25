import { afterEach, describe, expect, it } from 'vitest'
import { ALL_COMMAND_IDS, Cmd } from '../src/renderer/commands/commandIds'
import { COMMAND_TITLES } from '../src/renderer/commands/commandTitles'
import { COMMAND_ACCELERATORS, MENU_SPEC } from '../src/renderer/commands/menuSpec'
import { registerCommands } from '../src/renderer/commands/registry'
import { resolveMenus } from '../src/renderer/commands/resolveMenu'
import type { MenuNode, TopLevelMenu } from '../src/renderer/commands/types'

const ACCELERATOR_PATTERN =
  /^((Ctrl|Alt|Shift)\+)*(F\d{1,2}|[A-Z0-9]|Escape|Enter|Backspace|Delete|Tab|Space|Arrow(Up|Down|Left|Right)|Plus|Minus|Comma|Period|Slash|Backslash|Bracket(Left|Right)|Backquote|Quote)$/

const collectCommands = (nodes: MenuNode[]): string[] =>
  nodes.flatMap((node) => {
    if (node.type === 'item') return [node.command]
    if (node.type === 'submenu') return collectCommands(node.items)
    return []
  })

/** the submenu titled `title` anywhere under `nodes` */
const findSubmenu = (nodes: MenuNode[], title: string): MenuNode[] | null => {
  for (const node of nodes) {
    if (node.type !== 'submenu') continue
    if (node.title === title) return node.items
    const nested = findSubmenu(node.items, title)
    if (nested) return nested
  }
  return null
}

/** menu shape as titles: items by command title, submenus by their own title */
const shapeOf = (nodes: MenuNode[]): string[] =>
  nodes.map((node) => {
    switch (node.type) {
      case 'item':
        return COMMAND_TITLES[node.command] ?? node.command
      case 'submenu':
        return node.title
      case 'heading':
        return `[${node.title}]`
      case 'separator':
        return '---'
      case 'dynamic':
        return `<${node.id}>`
    }
  })

describe('MENU_SPEC', () => {
  it('has the 10 CotEditor menus in order (incl. the Script menu)', () => {
    // titles match Main.storyboard exactly — including 'Script', singular
    expect(MENU_SPEC.map((menu) => menu.title)).toEqual([
      'CotEditor',
      'File',
      'Edit',
      'Format',
      'View',
      'Text',
      'Find',
      'Script',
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
    // Revert to Saved appears twice by title (flat with autosave off, inside
    // Revert To ▸ with autosave on) but under two distinct ids, so each can
    // carry its own isVisible and the menu bar stays duplicate-free.
    const commands = MENU_SPEC.flatMap((menu) => collectCommands(menu.items))
    expect(new Set(commands).size).toBe(commands.length)
  })

  it('keeps the upstream File save/revert block', () => {
    const file = MENU_SPEC.find((menu) => menu.id === 'file')!
    const titles = file.items.map((node) =>
      node.type === 'item' ? COMMAND_TITLES[node.command] : node.type === 'submenu' ? node.title : null,
    )
    expect(titles.slice(titles.indexOf('Close'), titles.indexOf('Revert To') + 1)).toEqual([
      'Close',
      'Save',
      'Save As…',
      'Duplicate',
      'Rename…',
      'Move To…',
      'Revert to Saved',
      'Revert To',
    ])
    const revertTo = file.items.find((node) => node.type === 'submenu' && node.title === 'Revert To')
    expect(collectCommands([revertTo!])).toEqual([Cmd.file.revertToSaved, Cmd.file.browseVersions])
  })

  it('has the Speech submenu after Substitutions in Edit', () => {
    const edit = MENU_SPEC.find((menu) => menu.id === 'edit')!
    const submenus = edit.items.filter((node) => node.type === 'submenu')
    expect(submenus.map((node) => node.title).slice(-2)).toEqual(['Substitutions', 'Speech'])
    const speech = submenus[submenus.length - 1]!
    expect(collectCommands([speech])).toEqual([Cmd.edit.startSpeaking, Cmd.edit.stopSpeaking])
  })

  it('leaves the new commands without accelerators (Ctrl+Shift+S stays Save As)', () => {
    for (const id of [
      Cmd.file.duplicate,
      Cmd.file.rename,
      Cmd.file.moveTo,
      Cmd.file.browseVersions,
      Cmd.edit.startSpeaking,
      Cmd.edit.stopSpeaking,
    ]) {
      expect(COMMAND_ACCELERATORS[id], `accelerator for ${id}`).toBeUndefined()
    }
    expect(COMMAND_ACCELERATORS[Cmd.file.saveAs]).toBe('Ctrl+Shift+S')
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

  it('adds nothing to the Find menu that upstream lacks', () => {
    // Folder Find is reached only through View ▸ Sidebar ▸ Folder Find, the
    // way upstream reaches it — there is no Find ▸ Find in Folder item.
    const find = MENU_SPEC.find((menu) => menu.id === 'find')!
    expect(shapeOf(find.items)).not.toContain('Find in Folder…')
    const sidebar = findSubmenu(MENU_SPEC.find((menu) => menu.id === 'view')!.items, 'Sidebar')!
    expect(shapeOf(sidebar)).toContain('Folder Find')
  })

  it('ends the Script menu at Open Scripts Folder, like ScriptManager', () => {
    // ScriptManager appends only [separator, Open Scripts Folder]; the scripts
    // folder is watched, so no Reload Scripts item exists.
    const scripts = MENU_SPEC.find((menu) => menu.id === 'scripts')!
    expect(shapeOf(scripts.items)).toEqual(['<scripts>', '---', 'Open Scripts Folder'])
  })

  it('keeps the upstream HeadingMenuItem labels', () => {
    // Main.storyboard marks these customClass="HeadingMenuItem": a small gray
    // label above the group, not a separator.
    const format = MENU_SPEC.find((menu) => menu.id === 'format')!
    expect(shapeOf(findSubmenu(format.items, 'Font')!)).toEqual([
      'Show Fonts',
      '---',
      '[Font Type]',
      'Standard',
      'Monospaced',
      '---',
      'Bigger',
      'Smaller',
      'Reset to Default',
      '---',
      'Antialias',
      'Ligatures',
    ])
    expect(shapeOf(findSubmenu(format.items, 'Writing Direction')!)).toEqual([
      '[Orientation]',
      'Horizontal',
      'Vertical',
      '---',
      '[Direction]',
      'Left to Right',
      'Right to Left',
    ])
  })

  it('binds the surround chords the storyboard does', () => {
    // upstream: Cmd+' , Cmd+" (shift+'), Cmd+( (shift+9), Cmd+Shift+L
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundSingleQuotes]).toBe('Ctrl+Quote')
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundDoubleQuotes]).toBe('Ctrl+Shift+Quote')
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundParentheses]).toBe('Ctrl+Shift+9')
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundCustom]).toBe('Ctrl+Shift+L')
    // Braces/Brackets carry no keyEquivalent upstream
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundBraces]).toBeUndefined()
    expect(COMMAND_ACCELERATORS[Cmd.text.surroundBrackets]).toBeUndefined()
  })

  it('resolves the Option/Control collision the same way every time', () => {
    // both Option+Cmd+↑ and Control+Cmd+↑ exist upstream and would collapse
    // onto one Windows chord; the Option+Cmd form keeps Alt+Ctrl.
    expect(COMMAND_ACCELERATORS[Cmd.find.selectPreviousOutlineItem]).toBe('Alt+Ctrl+ArrowUp')
    expect(COMMAND_ACCELERATORS[Cmd.find.selectNextOutlineItem]).toBe('Alt+Ctrl+ArrowDown')
    expect(COMMAND_ACCELERATORS[Cmd.text.moveLineUp]).toBe('Alt+ArrowUp')
    expect(COMMAND_ACCELERATORS[Cmd.text.moveLineDown]).toBe('Alt+ArrowDown')
  })

  it('leaves the Windows-conflicting storyboard chords unbound', () => {
    // Edit ▸ Delete is Cmd+Backspace upstream; Ctrl+Backspace is
    // delete-previous-word on Windows. Insert Backslash is Cmd+¥, a JIS key.
    expect(COMMAND_ACCELERATORS[Cmd.edit.delete]).toBeUndefined()
    expect(COMMAND_ACCELERATORS[Cmd.edit.insertBackslash]).toBeUndefined()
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

describe('resolveMenus visibility', () => {
  const disposers: (() => void)[] = []

  afterEach(() => {
    while (disposers.length > 0) disposers.pop()?.()
  })

  const register = (record: Parameters<typeof registerCommands>[0]): void => {
    disposers.push(registerCommands(record))
  }

  const entriesOf = (items: MenuNode[]) => {
    const spec: TopLevelMenu[] = [{ id: 'test', title: 'Test', items }]
    return resolveMenus(spec)[0]!.entries()
  }

  const item = (command: string): MenuNode => ({ type: 'item', command })
  const separator: MenuNode = { type: 'separator' }

  it('keeps items whose command has no handler or no isVisible', () => {
    register({ 'test.b': { run: () => {} } })
    const entries = entriesOf([item('test.a'), item('test.b')])
    expect(entries.map((e) => (e.kind === 'item' ? e.id : e.kind))).toEqual(['test.a', 'test.b'])
    // an unregistered command still renders, only disabled
    expect(entries[0]).toMatchObject({ kind: 'item', enabled: false })
    expect(entries[1]).toMatchObject({ kind: 'item', enabled: true })
  })

  it('drops items whose command reports isVisible() === false', () => {
    register({
      'test.a': { run: () => {} },
      'test.b': { run: () => {}, isVisible: () => false },
      'test.c': { run: () => {}, isVisible: () => true },
    })
    const entries = entriesOf([item('test.a'), item('test.b'), item('test.c')])
    expect(entries.map((e) => (e.kind === 'item' ? e.id : e.kind))).toEqual(['test.a', 'test.c'])
  })

  it('re-evaluates isVisible on every menu open', () => {
    let visible = true
    register({ 'test.a': { run: () => {}, isVisible: () => visible } })
    const spec: TopLevelMenu[] = [{ id: 'test', title: 'Test', items: [item('test.a')] }]
    const menu = resolveMenus(spec)[0]!
    expect(menu.entries()).toHaveLength(1)
    visible = false
    expect(menu.entries()).toHaveLength(0)
  })

  it('collapses the separator runs left behind by hidden items', () => {
    register({
      'test.a': { run: () => {} },
      'test.b': { run: () => {}, isVisible: () => false },
      'test.c': { run: () => {} },
    })
    const entries = entriesOf([
      item('test.a'),
      separator,
      item('test.b'),
      separator,
      item('test.c'),
    ])
    expect(entries.map((e) => (e.kind === 'item' ? e.id : e.kind))).toEqual([
      'test.a',
      'separator',
      'test.c',
    ])
  })

  it('drops leading and trailing separators', () => {
    register({
      'test.a': { run: () => {}, isVisible: () => false },
      'test.b': { run: () => {} },
      'test.c': { run: () => {}, isVisible: () => false },
    })
    const entries = entriesOf([
      separator,
      item('test.a'),
      separator,
      item('test.b'),
      separator,
      item('test.c'),
      separator,
    ])
    expect(entries.map((e) => (e.kind === 'item' ? e.id : e.kind))).toEqual(['test.b'])
  })

  it('renders group headings and drops the ones whose group went away', () => {
    register({
      'test.a': { run: () => {} },
      'test.hidden': { run: () => {}, isVisible: () => false },
    })
    const heading = (title: string): MenuNode => ({ type: 'heading', title })
    const entries = entriesOf([
      heading('Kept'),
      item('test.a'),
      separator,
      heading('Gone'),
      item('test.hidden'),
    ])
    expect(
      entries.map((e) => (e.kind === 'item' ? e.id : e.kind === 'header' ? `[${e.title}]` : e.kind)),
    ).toEqual(['[Kept]', 'test.a'])
  })

  it('drops a submenu left with nothing but headings', () => {
    register({ 'test.hidden': { run: () => {}, isVisible: () => false } })
    const entries = entriesOf([
      {
        type: 'submenu',
        title: 'Empty',
        items: [{ type: 'heading', title: 'Group' }, item('test.hidden')],
      },
    ])
    expect(entries).toHaveLength(0)
  })

  it('drops a submenu emptied by hidden items but keeps a partly visible one', () => {
    register({
      'test.a': { run: () => {} },
      'test.hidden1': { run: () => {}, isVisible: () => false },
      'test.hidden2': { run: () => {}, isVisible: () => false },
      'test.visible': { run: () => {} },
    })
    const entries = entriesOf([
      item('test.a'),
      { type: 'submenu', title: 'Empty', items: [item('test.hidden1'), separator, item('test.hidden2')] },
      { type: 'submenu', title: 'Partial', items: [item('test.hidden1'), separator, item('test.visible')] },
    ])
    expect(entries.map((e) => (e.kind === 'item' ? e.id : e.kind === 'submenu' ? e.title : e.kind))).toEqual([
      'test.a',
      'Partial',
    ])
    const partial = entries[1]!
    expect(partial.kind === 'submenu').toBe(true)
    if (partial.kind === 'submenu') {
      expect(partial.items().map((entry) => entry.kind)).toEqual(['item'])
    }
  })
})
