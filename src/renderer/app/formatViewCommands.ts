import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import type { Settings } from '@shared/settings/types'

/** Settings-backed Format/View toggles (Show Invisibles, guides, wrap, line numbers). */

function toggle(key: keyof Pick<
  Settings,
  'showInvisibles' | 'showIndentGuides' | 'showPageGuide' | 'wrapLines' | 'showLineNumbers' | 'showNavigationBar'
>) {
  return {
    run: () => setSetting(key, !getSetting(key)),
    state: () => (getSetting(key) ? ('on' as const) : ('off' as const)),
  }
}

export function registerFormatViewCommands(): () => void {
  return registerCommands({
    [Cmd.format.showInvisibles]: toggle('showInvisibles'),
    [Cmd.format.showIndentGuides]: toggle('showIndentGuides'),
    [Cmd.format.showPageGuide]: toggle('showPageGuide'),
    [Cmd.format.wrapLines]: toggle('wrapLines'),
    [Cmd.view.showLineNumbers]: toggle('showLineNumbers'),
    [Cmd.view.showNavigationBar]: toggle('showNavigationBar'),
  })
}
