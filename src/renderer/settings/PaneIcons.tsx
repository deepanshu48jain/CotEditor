import type { ReactElement, ReactNode } from 'react'

/**
 * Toolbar icons of the settings window's pane tabs.
 *
 * Upstream (Swift: `SettingsPane.symbolName`) draws SF Symbols; these are
 * hand-traced equivalents in the codebase's established inline-SVG style —
 * 16×16 box, 1.3px `currentColor` stroke, round caps/joins, no fill — so the
 * active tab tints simply by setting `color`.
 *
 * | pane        | SF Symbol             |
 * | ----------- | --------------------- |
 * | general     | gearshape             |
 * | appearance  | eyeglasses            |
 * | window      | uiwindow.split.2x1    |
 * | edit        | square.and.pencil     |
 * | mode        | switch.2              |
 * | format      | text.document         |
 * | snippets    | text.viewfinder       |
 * | keyBindings | keyboard              |
 * | donation    | mug                   |
 */

function Icon({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** gearshape: a hub with eight teeth */
function GeneralIcon(): ReactElement {
  const teeth = Array.from({ length: 8 }, (_, index) => {
    const angle = (index * Math.PI) / 4
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return (
      <line
        key={index}
        x1={8 + cos * 4.1}
        y1={8 + sin * 4.1}
        x2={8 + cos * 6.2}
        y2={8 + sin * 6.2}
      />
    )
  })
  return (
    <Icon>
      <circle cx="8" cy="8" r="4.1" />
      <circle cx="8" cy="8" r="1.5" />
      {teeth}
    </Icon>
  )
}

/** eyeglasses: two lenses, a bridge and the temples */
function AppearanceIcon(): ReactElement {
  return (
    <Icon>
      <circle cx="4" cy="9.5" r="2.6" />
      <circle cx="12" cy="9.5" r="2.6" />
      <path d="M6.6 9.5C7.1 8.6 8.9 8.6 9.4 9.5" />
      <path d="M1.4 9.5C1.4 7 2.3 5.4 3.6 4.6" />
      <path d="M14.6 9.5C14.6 7 13.7 5.4 12.4 4.6" />
    </Icon>
  )
}

/** uiwindow.split.2x1: a window with a title bar, split into two panes */
function WindowIcon(): ReactElement {
  return (
    <Icon>
      <rect x="1.6" y="2.9" width="12.8" height="10.2" rx="1.8" />
      <path d="M1.6 5.9H14.4" />
      <path d="M6.4 5.9V13.1" />
    </Icon>
  )
}

/** square.and.pencil: a sheet open at one corner with a pencil across it */
function EditIcon(): ReactElement {
  return (
    <Icon>
      <path d="M13.1 8.6V12.4A1.8 1.8 0 0 1 11.3 14.2H3.6A1.8 1.8 0 0 1 1.8 12.4V4.7A1.8 1.8 0 0 1 3.6 2.9H7.4" />
      <path d="M10.4 2.3L13.7 5.6L8.5 10.8L5.9 11.4L6.5 8.8Z" />
    </Icon>
  )
}

/** switch.2: two sliders with their knobs on opposite sides */
function ModeIcon(): ReactElement {
  return (
    <Icon>
      <path d="M2 5.4H14" />
      <path d="M2 10.6H14" />
      <circle cx="5.4" cy="5.4" r="1.9" />
      <circle cx="10.6" cy="10.6" r="1.9" />
    </Icon>
  )
}

/** text.document: a page with a folded corner and lines of text */
function FormatIcon(): ReactElement {
  return (
    <Icon>
      <path d="M9.1 1.8H4.4A1.6 1.6 0 0 0 2.8 3.4V12.6A1.6 1.6 0 0 0 4.4 14.2H11.6A1.6 1.6 0 0 0 13.2 12.6V5.9Z" />
      <path d="M9.1 1.8V5.9H13.2" />
      <path d="M5.5 8.6H10.5" />
      <path d="M5.5 11.2H9" />
    </Icon>
  )
}

/** text.viewfinder: viewfinder corners framing two lines of text */
function SnippetsIcon(): ReactElement {
  return (
    <Icon>
      <path d="M2 5.2V3.6A1.6 1.6 0 0 1 3.6 2H5.2" />
      <path d="M10.8 2H12.4A1.6 1.6 0 0 1 14 3.6V5.2" />
      <path d="M14 10.8V12.4A1.6 1.6 0 0 1 12.4 14H10.8" />
      <path d="M5.2 14H3.6A1.6 1.6 0 0 1 2 12.4V10.8" />
      <path d="M5.2 6.6H10.8" />
      <path d="M5.2 9.4H9" />
    </Icon>
  )
}

/** keyboard: a key deck with three key rows and a space bar */
function KeyBindingsIcon(): ReactElement {
  return (
    <Icon>
      <rect x="1.4" y="3.6" width="13.2" height="8.8" rx="1.6" />
      <path d="M4 6.2H4.01" />
      <path d="M6.6 6.2H6.61" />
      <path d="M9.2 6.2H9.21" />
      <path d="M11.8 6.2H11.81" />
      <path d="M4 8.6H4.01" />
      <path d="M6.6 8.6H6.61" />
      <path d="M9.2 8.6H9.21" />
      <path d="M11.8 8.6H11.81" />
      <path d="M5.2 10.9H10.8" />
    </Icon>
  )
}

/** mug: the donation badge — a cup with a handle and rising steam */
function DonationIcon(): ReactElement {
  return (
    <Icon>
      <path d="M2.6 6.4H11.2V11A2.8 2.8 0 0 1 8.4 13.8H5.4A2.8 2.8 0 0 1 2.6 11Z" />
      <path d="M11.2 7.4H12.6A1.7 1.7 0 0 1 12.6 10.8H11.2" />
      <path d="M5.4 4.2C5.4 3.4 6.2 3.3 6.2 2.4" />
      <path d="M8.4 4.2C8.4 3.4 9.2 3.3 9.2 2.4" />
    </Icon>
  )
}

/** the tab icon for each settings pane, keyed by pane id */
export const PANE_ICONS: Record<string, () => ReactElement> = {
  general: GeneralIcon,
  appearance: AppearanceIcon,
  window: WindowIcon,
  edit: EditIcon,
  mode: ModeIcon,
  format: FormatIcon,
  snippets: SnippetsIcon,
  keyBindings: KeyBindingsIcon,
  donation: DonationIcon,
}

/** the green check beside "installed at …" in the command-line tool row */
export function InstalledIcon(): ReactElement {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      className="cot-installed-check"
    >
      <circle cx="8" cy="8" r="6.6" fill="currentColor" />
      <path
        d="M5 8.2L7.1 10.3L11 6"
        fill="none"
        stroke="var(--control-bg, #ffffff)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
