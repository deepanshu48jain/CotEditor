import React from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/base.css'
import { MenuHost } from '@renderer/ui/Menu/MenuHost'
import { FindPanelWindow } from '@renderer/find/FindPanelWindow'
import { MultipleReplaceWindow } from '@renderer/find/MultipleReplaceWindow'

/**
 * Entry point of the auxiliary panel windows (`panel.html`). Which panel to
 * mount comes from the `?panel=` query the main process loads the window with,
 * so one bundle serves every floating utility window:
 *
 *   ?panel=find            → the Find & Replace panel (macOS: the find NSPanel)
 *   ?panel=multipleReplace → the Multiple Replace panel
 *                            (macOS: MultipleReplacePanelController's NSPanel)
 *
 * Like the settings window, the panel mounts `MenuHost` so its history popups
 * and context menus render, and each panel root wires the shared appearance /
 * settings bootstrapping itself (see `FindPanelWindow`).
 */

const container = document.getElementById('root')
if (!container) throw new Error('missing #root')

function panelId(): string {
  return new URLSearchParams(window.location.search).get('panel') ?? ''
}

function PanelRoot() {
  switch (panelId()) {
    case 'find':
      return <FindPanelWindow />
    case 'multipleReplace':
      return <MultipleReplaceWindow />
    default:
      return <div className="window-chrome">Panel</div>
  }
}

createRoot(container).render(
  <React.StrictMode>
    <PanelRoot />
    {/* renders open menus (search history, Find All options) in a body portal */}
    <MenuHost />
  </React.StrictMode>,
)
