import { Invoke, type SettingsFileDialogResult, type WindowListItem } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { activeMeta } from '@renderer/app/stores/docStore'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'

/**
 * Commands available from Phase 1 (window/app-level). Document, editor, and
 * panel commands register in their own phases; unregistered ids stay disabled.
 */
export function registerPhase1Commands(): () => void {
  let keepOnTop = false
  let windowListCache: WindowListItem[] = []

  const showMessage = (message: string, detail?: string) => {
    void cotInvoke(Invoke.appShowMessage, { message, detail })
  }

  const runSettingsFileDialog = async (
    channel: string,
    success: (result: Extract<SettingsFileDialogResult, { ok: true }>) => string,
  ) => {
    const result = (await cotInvoke(channel)) as SettingsFileDialogResult
    if (!result.ok) {
      if (!result.canceled) showMessage('Settings operation failed.', result.error)
      return
    }
    showMessage(success(result), result.warnings?.join('\n'))
  }

  const disposeCommands = registerCommands({
    [Cmd.app.about]: { run: () => void cotInvoke(Invoke.appShowAbout) },
    [Cmd.app.settings]: { run: () => void cotInvoke(Invoke.appOpenSettings) },
    [Cmd.file.newWindow]: { run: () => void cotInvoke(Invoke.winNew) },
    [Cmd.file.share]: {
      run: () => {
        const meta = activeMeta()
        if (!meta) return
        void cotInvoke(Invoke.docCopyPath, { docId: meta.docId }).then(() => {
          showMessage('File path copied.', meta.path ?? meta.displayName)
        })
      },
      isEnabled: () => activeMeta()?.path != null,
    },
    [Cmd.file.exportSettings]: {
      run: () =>
        void runSettingsFileDialog(
          Invoke.settingsExportDialog,
          (result) => `Settings exported to ${result.path}`,
        ),
    },
    [Cmd.file.importSettings]: {
      run: () =>
        void runSettingsFileDialog(
          Invoke.settingsImportDialog,
          (result) => `Imported ${result.imported ?? 0} settings from ${result.path}`,
        ),
    },
    [Cmd.file.pageSetup]: { run: () => void cotInvoke(Invoke.appPageSetup) },
    // Cmd.file.print is registered by printCommands.ts (dedicated print layout)
    [Cmd.window.minimize]: { run: () => void cotInvoke(Invoke.winMinimize) },
    [Cmd.window.zoom]: { run: () => void cotInvoke(Invoke.winToggleMaximize) },
    [Cmd.window.close]: { run: () => void cotInvoke(Invoke.winClose) },
    [Cmd.app.quit]: { run: () => void cotInvoke(Invoke.winClose) },
    [Cmd.view.toggleFullscreen]: { run: () => void cotInvoke(Invoke.winToggleFullscreen) },
    [Cmd.view.toggleToolbar]: {
      run: () => useUiStore.getState().toggleToolbar(),
      state: () => (useUiStore.getState().showToolbar ? 'on' : 'off'),
    },
    [Cmd.view.customizeToolbar]: {
      run: () =>
        showMessage(
          'Toolbar customization is Windows-adapted.',
          'Use View > Hide Toolbar for now. A full drag-to-customize sheet is tracked in the parity audit.',
        ),
    },
    [Cmd.view.showQuickActions]: {
      run: () => window.dispatchEvent(new Event('cot:show-quick-actions')),
    },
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
    [Cmd.window.bringAllToFront]: {
      run: () => {
        for (const item of windowListCache) void cotInvoke(Invoke.winFocus, { id: item.id })
      },
      isEnabled: () => windowListCache.length > 0,
    },
    [Cmd.window.console]: {
      run: () =>
        showMessage(
          'Console is not yet implemented.',
          'Script output and diagnostics will appear here when Windows scripting support lands.',
        ),
    },
    [Cmd.help.help]: {
      run: () => void cotInvoke(Invoke.shellOpenExternal, 'https://coteditor.com/help/'),
    },
    [Cmd.help.whatsNew]: {
      run: () =>
        void cotInvoke(Invoke.shellOpenExternal, 'https://github.com/coteditor/CotEditor/releases/latest'),
    },
    [Cmd.help.releaseNotes]: {
      run: () =>
        void cotInvoke(Invoke.shellOpenExternal, 'https://github.com/coteditor/CotEditor/releases'),
    },
    [Cmd.help.createIssueReport]: {
      run: () =>
        void cotInvoke(
          Invoke.shellOpenExternal,
          'https://github.com/coteditor/CotEditor/issues/new?template=bug_report.md',
        ),
    },
    [Cmd.help.reportIssue]: {
      run: () => void cotInvoke(Invoke.shellOpenExternal, 'https://github.com/coteditor/CotEditor/issues'),
    },
    [Cmd.help.website]: {
      run: () => void cotInvoke(Invoke.shellOpenExternal, 'https://coteditor.com'),
    },
  })

  const disposeWindows = registerDynamicMenu('windows', (): ResolvedMenuEntry[] =>
    windowListCache.map((item) => ({
      kind: 'item',
      id: `window:${item.id}`,
      title: item.title || 'Untitled',
      enabled: true,
      state: item.focused ? 'on' : 'off',
      onSelect: () => void cotInvoke(Invoke.winFocus, { id: item.id }),
    })),
  )

  const disposeRecents = registerDynamicMenu('recentDocuments', (): ResolvedMenuEntry[] => [
    {
      kind: 'item',
      id: 'recent:clear',
      title: 'Clear Menu',
      enabled: false,
      onSelect: () => {},
    },
  ])

  const refreshWindows = () => {
    void cotInvoke(Invoke.winList).then((windows) => {
      windowListCache = windows as WindowListItem[]
    })
  }
  refreshWindows()
  const windowsTimer = window.setInterval(refreshWindows, 2000)

  return () => {
    disposeCommands()
    disposeWindows()
    disposeRecents()
    window.clearInterval(windowsTimer)
  }
}
