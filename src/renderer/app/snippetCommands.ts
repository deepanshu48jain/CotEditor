import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import { acceleratorFromEvent, normalizeAccelerator } from '@renderer/commands/keymap'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { getActiveView } from '@renderer/editor/activeView'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { activeMeta } from '@renderer/app/stores/docStore'
import { renderSnippet, snippetsForScope } from '@shared/text/snippet'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'

/**
 * Snippet insertion (Swift: SnippetManager). The Insert Snippet submenu lists
 * the snippets whose scope matches the active document's syntax; snippets with
 * a shortcut also fire from the keyboard via a capture listener that runs
 * after the command keymap (which preventDefaults on its own matches).
 */

function insertSnippet(view: EditorView, format: string): void {
  if (view.state.readOnly) return
  const range = view.state.selection.main
  const selection = view.state.sliceDoc(range.from, range.to)
  const { text, cursorOffset } = renderSnippet(format, selection)
  const caret = range.from + (cursorOffset ?? text.length)
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: EditorSelection.cursor(caret),
    scrollIntoView: true,
    userEvent: 'input',
  })
  view.focus()
}

export function registerSnippetCommands(): () => void {
  const disposeMenu = registerDynamicMenu('snippets', (): ResolvedMenuEntry[] => {
    const view = getActiveView()
    const scoped = snippetsForScope(getSetting('snippets'), activeMeta()?.syntaxName ?? null)
    const items: ResolvedMenuEntry[] = scoped.map((snippet, index) => ({
      kind: 'item',
      id: `snippet:${index}:${snippet.name}`,
      title: snippet.name || '(untitled)',
      accelerator: snippet.shortcut,
      enabled: view !== null && !view.state.readOnly,
      onSelect: () => {
        const target = getActiveView()
        if (target) insertSnippet(target, snippet.format)
      },
    }))
    return [
      ...items,
      ...(items.length > 0 ? [{ kind: 'separator' } as const] : []),
      {
        kind: 'item',
        id: Cmd.text.editSnippets,
        title: 'Edit Snippets…',
        enabled: true,
        onSelect: () => void cotInvoke(Invoke.appOpenSettings, { pane: 'snippets' }),
      },
    ]
  })

  const disposeCommands = registerCommands({
    [Cmd.text.editSnippets]: {
      run: () => void cotInvoke(Invoke.appOpenSettings, { pane: 'snippets' }),
    },
  })

  // snippet shortcuts: run after the command keymap (both capture; the keymap
  // installs first and preventDefaults its matches, which we respect)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (!event.ctrlKey && !event.altKey) return
    const accel = acceleratorFromEvent(event)
    if (accel === null) return
    const normalized = normalizeAccelerator(accel)
    const scoped = snippetsForScope(getSetting('snippets'), activeMeta()?.syntaxName ?? null)
    const snippet = scoped.find(
      (item) => item.shortcut && normalizeAccelerator(item.shortcut) === normalized,
    )
    if (!snippet) return
    const view = getActiveView()
    if (!view || view.state.readOnly) return
    insertSnippet(view, snippet.format)
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('keydown', onKeyDown, { capture: true })

  return () => {
    disposeMenu()
    disposeCommands()
    window.removeEventListener('keydown', onKeyDown, { capture: true })
  }
}
