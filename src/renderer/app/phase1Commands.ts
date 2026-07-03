import { Invoke } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'

/**
 * Commands available from Phase 1 (window/app-level). Document, editor, and
 * panel commands register in their own phases; unregistered ids stay disabled.
 */
export function registerPhase1Commands(): () => void {
  let keepOnTop = false

  const disposeCommands = registerCommands({
    [Cmd.file.newWindow]: { run: () => void cotInvoke(Invoke.winNew) },
    [Cmd.file.new]: { run: () => void cotInvoke(Invoke.winNew) },
    [Cmd.window.minimize]: { run: () => void cotInvoke(Invoke.winMinimize) },
    [Cmd.window.zoom]: { run: () => void cotInvoke(Invoke.winToggleMaximize) },
    [Cmd.window.close]: { run: () => void cotInvoke(Invoke.winClose) },
    [Cmd.file.close]: { run: () => void cotInvoke(Invoke.winClose) },
    [Cmd.app.quit]: { run: () => void cotInvoke(Invoke.winClose) },
    [Cmd.view.toggleFullscreen]: { run: () => void cotInvoke(Invoke.winToggleFullscreen) },
    [Cmd.window.keepOnTop]: {
      run: () => {
        keepOnTop = !keepOnTop
        void cotInvoke(Invoke.winSetAlwaysOnTop, keepOnTop)
      },
      state: () => (keepOnTop ? 'on' : 'off'),
    },
    [Cmd.view.showStatusBar]: {
      run: () => setSetting('showStatusBar', !getSetting('showStatusBar')),
      state: () => (getSetting('showStatusBar') ? 'on' : 'off'),
    },
    [Cmd.view.showTabBar]: {
      run: () => useUiStore.getState().toggleTabBar(),
      state: () => (useUiStore.getState().showTabBar ? 'on' : 'off'),
    },
    [Cmd.help.website]: {
      run: () => void cotInvoke(Invoke.shellOpenExternal, 'https://coteditor.com'),
    },
    [Cmd.help.releaseNotes]: {
      run: () =>
        void cotInvoke(Invoke.shellOpenExternal, 'https://github.com/coteditor/CotEditor/releases'),
    },
  })

  const disposeWindows = registerDynamicMenu('windows', (): ResolvedMenuEntry[] => [
    {
      kind: 'item',
      id: 'window:current',
      title: document.title || 'Untitled',
      enabled: true,
      state: 'on',
      onSelect: () => {},
    },
  ])

  const disposeRecents = registerDynamicMenu('recentDocuments', (): ResolvedMenuEntry[] => [
    {
      kind: 'item',
      id: 'recent:clear',
      title: 'Clear Menu',
      enabled: false,
      onSelect: () => {},
    },
  ])

  return () => {
    disposeCommands()
    disposeWindows()
    disposeRecents()
  }
}
