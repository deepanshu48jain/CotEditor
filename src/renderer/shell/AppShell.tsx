import { useEffect, useMemo } from 'react'
import { WindowChrome } from './WindowChrome'
import { MenuBar } from './MenuBar'
import { Toolbar } from './Toolbar'
import { StatusBar } from './StatusBar'
import { TabBar } from './TabBar'
import { MenuHost } from '@renderer/ui/Menu/MenuHost'
import { MENU_SPEC } from '@renderer/commands/menuSpec'
import { resolveMenus } from '@renderer/commands/resolveMenu'
import { installKeymap } from '@renderer/commands/keymap'
import { initSettingsStore, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { registerPhase1Commands } from '@renderer/app/phase1Commands'

export function AppShell() {
  const showStatusBar = useSettingsStore((s) => s.settings.showStatusBar)
  const showTabBar = useUiStore((s) => s.showTabBar)

  useEffect(() => {
    initSettingsStore()
    const disposeCommands = registerPhase1Commands()
    const disposeKeymap = installKeymap()
    return () => {
      disposeCommands()
      disposeKeymap()
    }
  }, [])

  const menus = useMemo(() => resolveMenus(MENU_SPEC), [])

  return (
    <>
      <MenuHost />
      <WindowChrome
        menuBar={<MenuBar menus={menus} />}
        toolbar={<Toolbar title="Untitled" />}
        statusBar={showStatusBar ? <StatusBar /> : undefined}
      >
        {showTabBar ? (
          <TabBar tabs={[{ id: 'untitled', title: 'Untitled', edited: false, active: true }]} />
        ) : null}
        <div style={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', opacity: 0.4 }}>
          Editor arrives in Phase 2
        </div>
      </WindowChrome>
    </>
  )
}
