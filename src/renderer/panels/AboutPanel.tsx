import { create } from 'zustand'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import styles from './AboutPanel.module.css'

/**
 * The About and What's New overlays (Swift: the About window and the 7.x
 * What's New panel). What's New shows itself once per port version at launch;
 * both are simple in-window modal cards.
 */

export const PORT_VERSION = '1.21.0'

interface AboutState {
  aboutOpen: boolean
  whatsNewOpen: boolean
}

export const useAboutStore = create<AboutState>(() => ({
  aboutOpen: false,
  whatsNewOpen: false,
}))

export function showAboutPanel(): void {
  useAboutStore.setState({ aboutOpen: true })
}

export function showWhatsNewPanel(): void {
  useAboutStore.setState({ whatsNewOpen: true })
}

/** show What's New once after an update (called at startup) */
export function maybeShowWhatsNew(): void {
  const previous = getSetting('lastWhatsNewVersion')
  if (previous === PORT_VERSION) return
  setSetting('lastWhatsNewVersion', PORT_VERSION)
  // only after an update, not on the very first launch
  if (previous !== '') useAboutStore.setState({ whatsNewOpen: true })
}

const HIGHLIGHTS: Array<[string, string]> = [
  ['Folder sidebar', 'Open a folder to browse, filter, and manage its files — with Find in Folder.'],
  ['Tree-sitter highlighting', '22 languages parse with tree-sitter; every other syntax keeps the regex engine.'],
  ['Full settings editors', 'Syntaxes, themes, key bindings, snippets, and per-mode behaviors are all editable.'],
  ['Scripts menu', 'Run PowerShell, Python, Node, and more against the document, plus the cot command-line tool.'],
  ['Session restore', 'Windows, tabs, and unsaved work come back after a relaunch.'],
]

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div
        className={styles.card}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
        }}
      >
        {children}
      </div>
    </div>
  )
}

export function AboutHost() {
  const aboutOpen = useAboutStore((s) => s.aboutOpen)
  const whatsNewOpen = useAboutStore((s) => s.whatsNewOpen)

  if (aboutOpen) {
    return (
      <Overlay onClose={() => useAboutStore.setState({ aboutOpen: false })}>
        <h2 className={styles.title}>CotEditor for Windows</h2>
        <p className={styles.version}>Version {PORT_VERSION} (unofficial port)</p>
        <p className={styles.body}>
          An unofficial Windows port of CotEditor, the lightweight plain-text editor for macOS,
          tracking upstream 7.x behavior.
        </p>
        <p className={styles.body}>
          Bundled syntax and theme definitions are Copyright © the CotEditor Project (Apache-2.0).
          This port is not affiliated with or endorsed by the CotEditor Project.
        </p>
        <div className={styles.links}>
          <button
            type="button"
            onClick={() => void cotInvoke(Invoke.shellOpenExternal, 'https://coteditor.com')}
          >
            coteditor.com
          </button>
          <button
            type="button"
            onClick={() =>
              void cotInvoke(Invoke.shellOpenExternal, 'https://github.com/coteditor/CotEditor')
            }
          >
            Upstream source
          </button>
        </div>
        <div className={styles.footerRow}>
          <button type="button" className={styles.ok} onClick={() => useAboutStore.setState({ aboutOpen: false })}>
            OK
          </button>
        </div>
      </Overlay>
    )
  }

  if (whatsNewOpen) {
    return (
      <Overlay onClose={() => useAboutStore.setState({ whatsNewOpen: false })}>
        <h2 className={styles.title}>What’s New</h2>
        <p className={styles.version}>CotEditor for Windows {PORT_VERSION}</p>
        <ul className={styles.highlights}>
          {HIGHLIGHTS.map(([head, detail]) => (
            <li key={head}>
              <strong>{head}</strong> — {detail}
            </li>
          ))}
        </ul>
        <div className={styles.footerRow}>
          <button
            type="button"
            className={styles.secondary}
            onClick={() =>
              void cotInvoke(
                Invoke.shellOpenExternal,
                'https://github.com/coteditor/CotEditor/releases',
              )
            }
          >
            Release Notes
          </button>
          <button
            type="button"
            className={styles.ok}
            onClick={() => useAboutStore.setState({ whatsNewOpen: false })}
          >
            Continue
          </button>
        </div>
      </Overlay>
    )
  }

  return null
}
