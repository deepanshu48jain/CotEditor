import type { ReactNode } from 'react'
import { useWindowState } from '@renderer/app/useWindowState'

interface WindowChromeProps {
  menuBar?: ReactNode
  toolbar?: ReactNode
  statusBar?: ReactNode
  children?: ReactNode
}

/**
 * Frameless-window chrome frame: {menuBar}{toolbar}{content}{statusBar}.
 * Mounting it also wires live window state onto <html> via useWindowState.
 */
export function WindowChrome({ menuBar, toolbar, statusBar, children }: WindowChromeProps) {
  useWindowState()
  return (
    <div className="window-chrome" data-testid="window-chrome">
      {menuBar}
      {toolbar}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
      {statusBar}
    </div>
  )
}
