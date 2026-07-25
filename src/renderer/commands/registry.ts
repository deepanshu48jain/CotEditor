/**
 * Command registry: the single backbone behind the menu bar, keyboard
 * shortcuts, toolbar buttons, Quick Actions palette, and key-bindings UI.
 * Commands without a registered handler render disabled in menus.
 */

export type CommandState = 'on' | 'mixed' | 'off'

export interface CommandHandler {
  run: () => void
  isEnabled?: () => boolean
  /** absent = always visible; false hides the item from menus entirely (Swift: menu validation) */
  isVisible?: () => boolean
  state?: () => CommandState
}

const handlers = new Map<string, CommandHandler>()

export function registerCommand(id: string, handler: CommandHandler): () => void {
  handlers.set(id, handler)
  return () => {
    if (handlers.get(id) === handler) handlers.delete(id)
  }
}

export function registerCommands(record: Record<string, CommandHandler>): () => void {
  const disposers = Object.entries(record).map(([id, handler]) => registerCommand(id, handler))
  return () => disposers.forEach((dispose) => dispose())
}

export function isCommandRegistered(id: string): boolean {
  return handlers.has(id)
}

export function isCommandEnabled(id: string): boolean {
  const handler = handlers.get(id)
  if (!handler) return false
  return handler.isEnabled ? handler.isEnabled() : true
}

/**
 * Whether a command's menu item should be drawn at all. Unregistered commands
 * and commands without an `isVisible` are visible (and render disabled when no
 * handler is registered).
 */
export function isCommandVisible(id: string): boolean {
  const handler = handlers.get(id)
  if (!handler?.isVisible) return true
  return handler.isVisible()
}

export function commandState(id: string): CommandState {
  return handlers.get(id)?.state?.() ?? 'off'
}

/** true when the command exposes a checkable on/off state */
export function commandHasState(id: string): boolean {
  return handlers.get(id)?.state !== undefined
}

export function registeredCommandIds(): string[] {
  return [...handlers.keys()]
}

export function executeCommand(id: string): boolean {
  const handler = handlers.get(id)
  if (!handler || (handler.isEnabled && !handler.isEnabled())) return false
  handler.run()
  return true
}
