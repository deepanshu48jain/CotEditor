import { Invoke, Push } from '@shared/ipc/channels'
import type { DocExternalConflictPayload, DocExternalUpdatePayload } from '@shared/ipc/channels'
import type { DocumentOpenResult } from '@shared/documents/types'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSession, isDocDirty, useDocStore } from '@renderer/app/stores/docStore'

/**
 * Renderer half of external file-change handling (CotEditor's
 * `presentedItemDidChange` UI). The main process watches each document's file
 * and, per the user's documentConflictOption, pushes one of:
 *   - Push.docExternalUpdate ("revert", clean buffer): silently replace it.
 *   - Push.docExternalConflict ("notify", or "revert" with unsaved changes):
 *     prompt Keep / Update here — upstream never discards unsaved work
 *     silently, so a dirty buffer always reaches this prompt.
 *   - Push.docExternalChanged ("ignore"): a hook for a subtle indicator (no-op).
 *
 * Wiring: AppShell's setup effect calls `registerExternalChangeHandler()` once
 * and disposes it on unmount (alongside the other command registrations).
 */

interface CotBridge {
  on(channel: string, callback: (payload: unknown) => void): () => void
}

function bridge(): CotBridge {
  return (window as unknown as { cot: CotBridge }).cot
}

/** Replace the document buffer with fresh on-disk contents and mark it saved. */
function applyExternalUpdate(docId: string, text: string, meta: DocExternalUpdatePayload['meta']): void {
  const session = getSession(docId)
  if (!session) return
  session.replaceAll(text)
  session.markSaved()
  const store = useDocStore.getState()
  store.updateMeta(meta)
  store.markMetaDirty(docId, false)
}

/** docIds with a conflict prompt already on screen, so we never stack duplicates */
const activePrompts = new Set<string>()

async function handleConflict(payload: DocExternalConflictPayload): Promise<void> {
  const { docId, displayName } = payload
  if (activePrompts.has(docId)) return
  // the document may have been closed between the push and now
  if (!useDocStore.getState().metas[docId]) return
  activePrompts.add(docId)
  try {
    const choice = await showConflictModal(displayName, isDocDirty(docId))
    if (choice !== 'update') return
    const result = (await cotInvoke(Invoke.docReloadFromDisk, { docId }).catch(
      () => null,
    )) as DocumentOpenResult | null
    if (result) applyExternalUpdate(docId, result.text, result.meta)
  } finally {
    activePrompts.delete(docId)
  }
}

/**
 * Subscribe to the three external-change pushes. Returns a disposer that
 * removes every listener.
 */
export function registerExternalChangeHandler(): () => void {
  const cot = bridge()
  const unsubUpdate = cot.on(Push.docExternalUpdate, (payload) => {
    const { docId, text, meta } = payload as DocExternalUpdatePayload
    applyExternalUpdate(docId, text, meta)
  })
  const unsubConflict = cot.on(Push.docExternalConflict, (payload) => {
    void handleConflict(payload as DocExternalConflictPayload)
  })
  // "ignore" policy: a place to surface a subtle indicator later; nothing to do now
  const unsubChanged = cot.on(Push.docExternalChanged, () => {})
  return () => {
    unsubUpdate()
    unsubConflict()
    unsubChanged()
  }
}

// MARK: - Modal

type ConflictChoice = 'keep' | 'update'

/**
 * A self-contained Keep/Update modal (mirrors CotEditor's
 * `showUpdatedByExternalProcessAlert`). Built with plain DOM so it needs no
 * slot in the React tree; styled from the app's chrome CSS variables.
 */
function showConflictModal(displayName: string, edited: boolean): Promise<ConflictChoice> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '10000',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(0, 0, 0, 0.28)',
    } satisfies Partial<CSSStyleDeclaration>)

    const card = document.createElement('div')
    Object.assign(card.style, {
      minWidth: '360px',
      maxWidth: '460px',
      padding: '20px 22px 16px',
      borderRadius: '12px',
      background: 'var(--chrome-bg, #ececec)',
      color: 'var(--text-primary, #272727)',
      border: '1px solid var(--window-border, rgba(0,0,0,0.18))',
      boxShadow: 'var(--shadow-window, 0 18px 50px rgba(0,0,0,0.35))',
      fontFamily: 'var(--chrome-font, system-ui, sans-serif)',
    } satisfies Partial<CSSStyleDeclaration>)

    const title = document.createElement('div')
    // wording verbatim from upstream Document.swift (…"changed by another
    // application", not "modified"), with the filename added for context
    title.textContent = edited
      ? `The file “${displayName}” has been changed by another application. There are also unsaved changes in CotEditor.`
      : `The file “${displayName}” has been changed by another application.`
    Object.assign(title.style, { fontSize: '13px', fontWeight: '600', lineHeight: '1.35' })

    const detail = document.createElement('div')
    detail.textContent = 'Do you want to keep CotEditor’s version or update it to the modified version?'
    Object.assign(detail.style, {
      marginTop: '8px',
      fontSize: '12px',
      lineHeight: '1.4',
      color: 'var(--text-secondary, #7c7778)',
    } satisfies Partial<CSSStyleDeclaration>)

    const buttons = document.createElement('div')
    Object.assign(buttons.style, {
      marginTop: '18px',
      display: 'flex',
      justifyContent: 'flex-end',
      gap: '10px',
    } satisfies Partial<CSSStyleDeclaration>)

    const styleButton = (button: HTMLButtonElement, primary: boolean): void => {
      Object.assign(button.style, {
        minWidth: '96px',
        padding: '5px 14px',
        borderRadius: '7px',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: 'pointer',
        border: '1px solid var(--control-border, rgba(0,0,0,0.16))',
        background: primary ? 'var(--accent, #0a60ff)' : 'var(--control-bg, #ffffff)',
        color: primary ? '#ffffff' : 'var(--text-primary, #272727)',
      } satisfies Partial<CSSStyleDeclaration>)
    }

    const keepButton = document.createElement('button')
    keepButton.textContent = 'Keep CotEditor’s Version'
    styleButton(keepButton, true)

    const updateButton = document.createElement('button')
    updateButton.textContent = 'Update'
    styleButton(updateButton, false)

    let settled = false
    const finish = (choice: ConflictChoice): void => {
      if (settled) return
      settled = true
      document.removeEventListener('keydown', onKeyDown, true)
      overlay.remove()
      resolve(choice)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault()
        finish('keep')
      }
    }

    keepButton.addEventListener('click', () => finish('keep'))
    updateButton.addEventListener('click', () => finish('update'))
    overlay.addEventListener('mousedown', (event) => {
      if (event.target === overlay) finish('keep')
    })
    document.addEventListener('keydown', onKeyDown, true)

    // Update sits left of the default Keep button, macOS-style
    buttons.append(updateButton, keepButton)
    card.append(title, detail, buttons)
    overlay.append(card)
    document.body.append(overlay)
    keepButton.focus()
  })
}
