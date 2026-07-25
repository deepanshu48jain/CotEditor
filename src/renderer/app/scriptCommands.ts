import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { Invoke, Push } from '@shared/ipc/channels'
import type { ScriptIO, ScriptMenuItem, ScriptRunResult } from '@shared/scripting/model'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import { acceleratorFromEvent, normalizeAccelerator } from '@renderer/commands/keymap'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { getActiveView } from '@renderer/editor/activeView'
import { cotInvoke } from '@renderer/app/useWindowState'
import { newUntitledDocument } from '@renderer/app/documentCommands'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { useConsoleStore } from '@renderer/panels/ScriptConsole'

/**
 * The Scripts menu (Swift: ScriptManager). Scripts read their input from
 * stdin (selection / whole text / current line, per the source directives)
 * and their stdout lands back per the output directive. Every run logs to
 * the console strip, which opens automatically on errors or discard output.
 */

/** the current input text for a script, per its input directive */
function inputFor(io: ScriptIO, view: EditorView | null): string {
  if (!view) return ''
  switch (io.input) {
    case 'selection': {
      const range = view.state.selection.main
      return view.state.sliceDoc(range.from, range.to)
    }
    case 'allText':
      return view.state.doc.toString()
    case 'currentLine': {
      const line = view.state.doc.lineAt(view.state.selection.main.head)
      return line.text
    }
    case 'none':
      return ''
  }
}

/** apply script stdout per the output directive */
async function applyOutput(io: ScriptIO, output: string, view: EditorView | null): Promise<boolean> {
  switch (io.output) {
    case 'discard':
      return false
    case 'pasteboard':
      await cotInvoke(Invoke.clipboardWrite, { text: output })
      return true
    case 'newDocument': {
      await newUntitledDocument()
      const docId = useDocStore.getState().activeDocId
      if (docId) getSession(docId)?.replaceAll(output)
      return true
    }
    default: {
      if (!view || view.state.readOnly) return false
      const range = view.state.selection.main
      let from: number
      let to: number
      switch (io.output) {
        case 'replaceSelection':
          from = range.from
          to = range.to
          break
        case 'replaceAllText':
          from = 0
          to = view.state.doc.length
          break
        case 'replaceCurrentLine': {
          const line = view.state.doc.lineAt(range.head)
          from = line.from
          to = line.to
          break
        }
        case 'insertAfterSelection':
          from = range.to
          to = range.to
          break
        case 'appendToAllText':
          from = view.state.doc.length
          to = from
          break
      }
      view.dispatch({
        changes: { from, to, insert: output },
        selection: EditorSelection.cursor(from + output.length),
        scrollIntoView: true,
        userEvent: 'input',
      })
      view.focus()
      return true
    }
  }
}

async function runScript(path: string, title: string): Promise<void> {
  const io = (await cotInvoke(Invoke.scriptsDescribe, { path })) as ScriptIO
  const view = getActiveView()
  const input = inputFor(io, view)
  const result = (await cotInvoke(Invoke.scriptsRun, { path, input })) as ScriptRunResult

  let applied = false
  if (result.ok && result.stdout.length > 0) {
    applied = await applyOutput(io, result.stdout, view)
  }

  const console = useConsoleStore.getState()
  console.append({
    title,
    stdout: applied ? '' : result.stdout,
    stderr: result.stderr,
    error: result.error ?? null,
    exitCode: result.exitCode,
  })
  // surface failures and unconsumed output
  if (!result.ok || result.stderr.length > 0 || (!applied && result.stdout.length > 0)) {
    console.setVisible(true)
  }
}

/** flatten the menu tree into resolved entries (folders become submenus) */
function menuEntries(items: ScriptMenuItem[]): ResolvedMenuEntry[] {
  return items.map((item): ResolvedMenuEntry => {
    if (item.kind === 'folder') {
      const children = item.children ?? []
      return {
        kind: 'submenu',
        id: `scriptdir:${item.path}`,
        title: item.title,
        enabled: children.length > 0,
        items: () => menuEntries(children),
      }
    }
    return {
      kind: 'item',
      id: `script:${item.path}`,
      title: item.title,
      accelerator: item.shortcut ?? undefined,
      enabled: true,
      onSelect: () => void runScript(item.path, item.title),
    }
  })
}

/** every script with a shortcut, flattened (for the key listener) */
function shortcutScripts(items: ScriptMenuItem[]): Array<{ path: string; title: string; shortcut: string }> {
  const found: Array<{ path: string; title: string; shortcut: string }> = []
  for (const item of items) {
    if (item.kind === 'folder') found.push(...shortcutScripts(item.children ?? []))
    else if (item.shortcut) found.push({ path: item.path, title: item.title, shortcut: item.shortcut })
  }
  return found
}

export function registerScriptCommands(): () => void {
  let cache: ScriptMenuItem[] = []
  const refresh = () => {
    void cotInvoke(Invoke.scriptsList).then((items) => {
      cache = items as ScriptMenuItem[]
    })
  }
  refresh()
  // main watches the Scripts folder and pushes; upstream's ScriptManager does
  // the same, which is why neither has a "Reload Scripts" command.
  const unsubChanged = (
    window as unknown as { cot: { on: (ch: string, cb: () => void) => () => void } }
  ).cot.on(Push.scriptsChanged, refresh)

  const disposeMenu = registerDynamicMenu('scripts', (): ResolvedMenuEntry[] => {
    if (cache.length === 0) {
      return [
        { kind: 'item', id: 'scripts:empty', title: 'No Scripts', enabled: false, onSelect: () => {} },
      ]
    }
    return menuEntries(cache)
  })

  const disposeCommands = registerCommands({
    [Cmd.scripts.openFolder]: {
      run: () => void cotInvoke(Invoke.scriptsOpenFolder),
    },
    [Cmd.window.console]: {
      run: () => useConsoleStore.getState().toggle(),
      state: () => (useConsoleStore.getState().visible ? 'on' : 'off'),
    },
  })

  // script shortcuts, after the command keymap (which preventDefaults its own)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (!event.ctrlKey && !event.altKey) return
    const accel = acceleratorFromEvent(event)
    if (accel === null) return
    const normalized = normalizeAccelerator(accel)
    const match = shortcutScripts(cache).find(
      (script) => normalizeAccelerator(script.shortcut) === normalized,
    )
    if (!match) return
    event.preventDefault()
    event.stopPropagation()
    void runScript(match.path, match.title)
  }
  window.addEventListener('keydown', onKeyDown, { capture: true })

  return () => {
    disposeMenu()
    disposeCommands()
    unsubChanged()
    window.removeEventListener('keydown', onKeyDown, { capture: true })
  }
}
