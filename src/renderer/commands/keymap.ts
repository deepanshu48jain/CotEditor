import { COMMAND_ACCELERATORS } from './menuSpec'
import { executeCommand } from './registry'
import { getSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'

/**
 * Resolves keyboard events against command accelerators (capture phase).
 * User overrides from the `keyBindings` setting (commandId -> accelerator,
 * '' = shortcut removed) layer over the storyboard defaults, matching
 * CotEditor's KeyBindings/Shortcuts.plist behavior.
 */

const CODE_TO_KEY: Record<string, string> = {
  Minus: 'Minus',
  Equal: 'Plus',
  NumpadAdd: 'Plus',
  NumpadSubtract: 'Minus',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  Backslash: 'Backslash',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Backquote: 'Backquote',
  Quote: 'Quote',
  Escape: 'Escape',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  Space: 'Space',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
}

export function acceleratorFromEvent(event: KeyboardEvent): string | null {
  const { code } = event
  let key: string | undefined
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^F([1-9]|1[0-2])$/.test(code)) key = code
  else key = CODE_TO_KEY[code]
  if (!key) return null

  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

let acceleratorIndex: Map<string, string> | null = null

/** normalize modifier order to Ctrl,Alt,Shift */
export function normalizeAccelerator(accel: string): string {
  const pieces = accel.split('+')
  const key = pieces[pieces.length - 1] ?? ''
  const mods = new Set(pieces.slice(0, -1))
  return [
    mods.has('Ctrl') ? 'Ctrl' : null,
    mods.has('Alt') ? 'Alt' : null,
    mods.has('Shift') ? 'Shift' : null,
    key,
  ]
    .filter(Boolean)
    .join('+')
}

/** commandId -> accelerator with user overrides applied ('' removals map to undefined) */
export function effectiveAccelerator(commandId: string): string | undefined {
  const override = getSetting('keyBindings')[commandId]
  if (override !== undefined) return override === '' ? undefined : override
  return COMMAND_ACCELERATORS[commandId]
}

/** every commandId with an effective accelerator (defaults + user additions) */
function effectiveEntries(): Array<[string, string]> {
  const overrides = getSetting('keyBindings')
  const entries = new Map<string, string>()
  for (const [commandId, accel] of Object.entries(COMMAND_ACCELERATORS)) {
    entries.set(commandId, accel)
  }
  for (const [commandId, accel] of Object.entries(overrides)) {
    if (accel === '') entries.delete(commandId)
    else entries.set(commandId, accel)
  }
  return [...entries]
}

function buildIndex(): Map<string, string> {
  const index = new Map<string, string>()
  for (const [commandId, accel] of effectiveEntries()) {
    index.set(normalizeAccelerator(accel), commandId)
  }
  return index
}

/** invalidate after user key-binding changes */
export function invalidateKeymap(): void {
  acceleratorIndex = null
}

export function commandForEvent(event: KeyboardEvent): string | null {
  const accel = acceleratorFromEvent(event)
  if (!accel) return null
  acceleratorIndex ??= buildIndex()
  return acceleratorIndex.get(accel) ?? null
}

/**
 * Window-level capture listener. Skips plain keys without Ctrl/Alt (except F-keys)
 * so typing is never intercepted; CM6 keymaps run after this for text commands.
 */
export function installKeymap(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    const isFKey = /^F([1-9]|1[0-2])$/.test(event.code)
    if (!event.ctrlKey && !event.altKey && !isFKey) return
    const commandId = commandForEvent(event)
    if (!commandId) return
    if (executeCommand(commandId)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  window.addEventListener('keydown', onKeyDown, { capture: true })
  // user overrides changed (this window or another): rebuild the index
  const unsubscribe = useSettingsStore.subscribe((state, previous) => {
    if (state.settings.keyBindings !== previous.settings.keyBindings) invalidateKeymap()
  })
  return () => {
    window.removeEventListener('keydown', onKeyDown, { capture: true })
    unsubscribe()
  }
}
