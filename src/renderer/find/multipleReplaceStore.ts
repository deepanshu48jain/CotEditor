import { create } from 'zustand'
import { Invoke, type MultipleReplaceExecuteRequest } from '@shared/ipc/channels'
import {
  serializeMultipleReplace,
  type MultipleReplaceDefinition,
} from '@shared/find/multipleReplace'
import { cotInvoke } from '@renderer/app/useWindowState'

/**
 * State shared by the two halves of the Multiple Replace feature.
 *
 * Upstream, Multiple Replace is a floating utility window owned by a singleton
 * `MultipleReplacePanelController`, acting on whichever document window is
 * frontmost. This port matches that: `MultipleReplaceWindow` is a separate
 * panel window and each document window keeps only the definition-name cache
 * (for the Find ▸ Multiple Replace submenu) and the result HUD.
 *
 * Both renderer processes instantiate this module, so each holds its own copy —
 * deliberately, exactly like the per-window find stores.
 */

const HUD_DURATION_MS = 2800

interface MultipleReplaceStore {
  /** saved definition names, mirrored from main for the panel + dynamic menu */
  names: string[]
  /** transient result message ("N replacements in M rules") */
  hud: string | null
  setNames: (names: string[]) => void
  showHud: (message: string) => void
}

let hudTimer: ReturnType<typeof setTimeout> | null = null

export const useMultipleReplaceStore = create<MultipleReplaceStore>((set) => ({
  names: [],
  hud: null,
  setNames: (names) => set({ names }),
  showHud: (message) => {
    if (hudTimer !== null) clearTimeout(hudTimer)
    hudTimer = setTimeout(() => set({ hud: null }), HUD_DURATION_MS)
    set({ hud: message })
  },
}))

/** Re-fetches the saved definition names from main into the store. */
export async function refreshReplacementNames(): Promise<string[]> {
  const names = (await cotInvoke(Invoke.replacementsList)) as string[]
  useMultipleReplaceStore.getState().setNames(names)
  return names
}

/** Find ▸ Multiple Replace ▸ Manage Multiple Replace…: reveal the panel window. */
export function openMultipleReplacePanel(): void {
  void cotInvoke(Invoke.multipleReplaceShowPanel)
}

/** Hides the panel window (its close button / Esc). */
export function hideMultipleReplacePanel(): void {
  void cotInvoke(Invoke.multipleReplaceHidePanel)
}

/**
 * Asks the frontmost document window to apply `definition` (main routes it as
 * `multiple-replace:perform`). The definition travels as its `.cotrpl` JSON.
 */
export function sendMultipleReplaceExecute(
  action: MultipleReplaceExecuteRequest['action'],
  definition: MultipleReplaceDefinition,
): void {
  const request: MultipleReplaceExecuteRequest = {
    action,
    json: serializeMultipleReplace(definition),
  }
  void cotInvoke(Invoke.multipleReplaceExecute, request)
}

/** "1 rule" / "3 rules" — shared by both halves' result messages. */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}
