import { useRef, useState } from 'react'
import type { ResolvedMenuEntry } from '../Menu/model'
import { MenuHost } from '../Menu/MenuHost'
import { MenuBar, type MenuBarMenu } from '../../shell/MenuBar'
import { Popover, type PopoverAnchorRect } from '../Popover/Popover'

/**
 * Smoke-test harness for the menu system (not routed anywhere).
 * Render <MenuDemo /> in place of the app shell to exercise
 * MenuBar + MenuList (checks, disabled, 2-level submenu, separators,
 * headers, typeahead, keyboard nav) and the Popover.
 */

const log = (id: string) => () => console.log('[menu-demo] selected:', id)

function item(
  id: string,
  title: string,
  opts: { accelerator?: string; enabled?: boolean; state?: 'on' | 'mixed' | 'off' } = {},
): ResolvedMenuEntry {
  return {
    kind: 'item',
    id,
    title,
    accelerator: opts.accelerator,
    enabled: opts.enabled ?? true,
    state: opts.state ?? 'off',
    onSelect: log(id),
  }
}

const fileEntries = (): ResolvedMenuEntry[] => [
  item('file.new', 'New', { accelerator: 'Ctrl+N' }),
  item('file.open', 'Open…', { accelerator: 'Ctrl+O' }),
  {
    kind: 'submenu',
    id: 'file.openRecent',
    title: 'Open Recent',
    enabled: true,
    items: () => [
      item('file.recent.readme', 'README.md'),
      item('file.recent.notes', 'notes.txt'),
      { kind: 'separator' },
      {
        kind: 'submenu',
        id: 'file.recent.more',
        title: 'More',
        enabled: true,
        items: () => [item('file.recent.alpha', 'alpha.ts'), item('file.recent.beta', 'beta.ts')],
      },
      { kind: 'separator' },
      item('file.recent.clear', 'Clear Menu'),
    ],
  },
  { kind: 'separator' },
  item('file.close', 'Close', { accelerator: 'Ctrl+W' }),
  item('file.save', 'Save', { accelerator: 'Ctrl+S', enabled: false }),
  item('file.saveAs', 'Save As…', { accelerator: 'Ctrl+Shift+S' }),
  { kind: 'separator' },
  {
    kind: 'submenu',
    id: 'file.export',
    title: 'Export',
    enabled: false,
    items: () => [item('file.export.pdf', 'As PDF…')],
  },
]

const editEntries = (): ResolvedMenuEntry[] => [
  item('edit.undo', 'Undo', { accelerator: 'Ctrl+Z' }),
  item('edit.redo', 'Redo', { accelerator: 'Ctrl+Shift+Z', enabled: false }),
  { kind: 'separator' },
  item('edit.cut', 'Cut', { accelerator: 'Ctrl+X' }),
  item('edit.copy', 'Copy', { accelerator: 'Ctrl+C' }),
  item('edit.paste', 'Paste', { accelerator: 'Ctrl+V' }),
  { kind: 'separator' },
  item('edit.selectAll', 'Select All', { accelerator: 'Ctrl+A' }),
]

const viewEntries = (): ResolvedMenuEntry[] => [
  { kind: 'header', title: 'Appearance' },
  item('view.light', 'Light'),
  item('view.dark', 'Dark', { state: 'on' }),
  { kind: 'separator' },
  item('view.lineNumbers', 'Show Line Numbers', { state: 'on' }),
  item('view.invisibles', 'Show Invisibles', { state: 'mixed' }),
  item('view.wrapLines', 'Wrap Lines', { accelerator: 'Ctrl+L' }),
  { kind: 'separator' },
  item('view.fullscreen', 'Enter Full Screen', { accelerator: 'F11' }),
]

const formatEntries = (): ResolvedMenuEntry[] => [
  { kind: 'header', title: 'Font Type' },
  item('format.standard', 'Standard', { state: 'on' }),
  item('format.monospaced', 'Monospaced'),
  { kind: 'separator' },
  {
    kind: 'submenu',
    id: 'format.font',
    title: 'Font',
    enabled: true,
    items: () => [
      item('format.font.bigger', 'Bigger', { accelerator: 'Ctrl+Plus' }),
      item('format.font.smaller', 'Smaller', { accelerator: 'Ctrl+Minus' }),
      { kind: 'separator' },
      {
        kind: 'submenu',
        id: 'format.font.kern',
        title: 'Kern',
        enabled: true,
        items: () => [
          item('format.font.kern.default', 'Use Default', { state: 'on' }),
          item('format.font.kern.none', 'Use None'),
        ],
      },
    ],
  },
]

const demoMenus: MenuBarMenu[] = [
  { id: 'coteditor', title: 'CotEditor', entries: () => [item('app.about', 'About CotEditor'), { kind: 'separator' }, item('app.settings', 'Settings…', { accelerator: 'Ctrl+Comma' }), { kind: 'separator' }, item('app.quit', 'Quit CotEditor', { accelerator: 'Ctrl+Q' })] },
  { id: 'file', title: 'File', entries: fileEntries },
  { id: 'edit', title: 'Edit', entries: editEntries },
  { id: 'view', title: 'View', entries: viewEntries },
  { id: 'format', title: 'Format', entries: formatEntries },
]

export function MenuDemo() {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [popoverAnchor, setPopoverAnchor] = useState<PopoverAnchorRect | null>(null)

  const togglePopover = () => {
    if (popoverAnchor) {
      setPopoverAnchor(null)
      return
    }
    const r = buttonRef.current?.getBoundingClientRect()
    if (r) setPopoverAnchor({ x: r.left, y: r.top, width: r.width, height: r.height })
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <MenuBar menus={demoMenus} />
      <MenuHost />
      <div style={{ padding: 40, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <button ref={buttonRef} type="button" data-popover-anchor="true" onClick={togglePopover}>
          Toggle Popover
        </button>
        {popoverAnchor && (
          <Popover
            anchorRect={popoverAnchor}
            placement="below"
            onClose={() => setPopoverAnchor(null)}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 220 }}>
              <strong>Popover</strong>
              <input placeholder="First focusable gets focus" />
              <button type="button" onClick={() => setPopoverAnchor(null)}>
                Done
              </button>
            </div>
          </Popover>
        )}
      </div>
    </div>
  )
}
