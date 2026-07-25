import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import type { IncompatibleChar, ReinterpretErrorCode } from '@shared/ipc/channels'
import styles from './EncodingChangeDialog.module.css'

/**
 * The modal alerts of the encoding-change flow (CotEditor's askChangingEncoding),
 * driven by a promise-based store so the flow in encodingCommands.ts can `await`
 * each decision. Mount <EncodingChangeDialog /> once near the app root; call
 * requestEncodingDialog(...) to raise an alert and resolve with the chosen action.
 */

/** the alert to raise; the resolved string is the id of the button the user chose */
export type EncodingDialogRequest =
  | { type: 'choice'; encodingName: string }
  | { type: 'lossy'; encodingName: string; incompatibles: IncompatibleChar[] }
  | { type: 'unsavedReinterpret'; encodingName: string }
  | { type: 'error'; encodingName: string; code: ReinterpretErrorCode }

interface EncodingDialogState {
  request: EncodingDialogRequest | null
  /** bumps per request so the component remounts (resets focus) */
  token: number
  ask: (request: EncodingDialogRequest) => Promise<string>
  respond: (value: string) => void
}

let pendingResolve: ((value: string) => void) | null = null

const useEncodingDialogStore = create<EncodingDialogState>((set) => ({
  request: null,
  token: 0,
  ask: (request) =>
    new Promise<string>((resolve) => {
      // a new request supersedes any unanswered one (treat the old as cancelled)
      pendingResolve?.('cancel')
      pendingResolve = resolve
      set((s) => ({ request, token: s.token + 1 }))
    }),
  respond: (value) => {
    const resolve = pendingResolve
    pendingResolve = null
    set({ request: null })
    resolve?.(value)
  },
}))

/** Raise an encoding alert and resolve with the chosen action id (or 'cancel'). */
export function requestEncodingDialog(request: EncodingDialogRequest): Promise<string> {
  return useEncodingDialogStore.getState().ask(request)
}

interface DialogButton {
  id: string
  label: string
  variant?: 'primary' | 'destructive'
}

interface DialogContent {
  title: string
  message: string
  buttons: DialogButton[]
  incompatibles?: IncompatibleChar[]
  /** the id resolved on Escape / backdrop dismissal */
  cancelId: string
}

function codePointLabel(char: string): string {
  const cp = char.codePointAt(0) ?? 0
  return 'U+' + cp.toString(16).toUpperCase().padStart(4, '0')
}

/** a printable glyph for the incompatible-character list (control chars show as a dot) */
function displayGlyph(char: string): string {
  const cp = char.codePointAt(0) ?? 0
  if (cp < 0x20 || cp === 0x7f) return '·'
  return char
}

function contentFor(request: EncodingDialogRequest): DialogContent {
  const name = request.encodingName
  switch (request.type) {
    case 'choice':
      return {
        title: 'Text encoding change',
        message: `Do you want to convert or reinterpret this document using “${name}”?`,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'reinterpret', label: 'Reinterpret' },
          { id: 'convert', label: 'Convert', variant: 'primary' },
        ],
        cancelId: 'cancel',
      }
    case 'lossy':
      return {
        // Swift: LossyEncodingError.description — the period is inside the quotes
        title: `The document contains characters incompatible with “${name}.”`,
        message:
          'Incompatible characters are either substituted or removed in saving. Do you want to change the text encoding and review the incompatible characters?',
        incompatibles: request.incompatibles,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'changeAnyway', label: 'Change Encoding', variant: 'primary' },
        ],
        cancelId: 'cancel',
      }
    case 'unsavedReinterpret':
      return {
        title: 'The document has unsaved changes.',
        message: `Are you sure you want to discard your changes and reopen the document using “${name}”?`,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'discard', label: 'Discard Changes', variant: 'destructive' },
        ],
        cancelId: 'cancel',
      }
    case 'error':
      return {
        title:
          request.code === 'noFile'
            ? 'The document doesn’t have a file to reinterpret.'
            : `The document could not be reinterpreted using text encoding “${name}.”`,
        message:
          request.code === 'noFile'
            ? ''
            : 'The document may have been saved using a different text encoding, or it may not be a text file.',
        buttons: [{ id: 'ok', label: 'OK', variant: 'primary' }],
        cancelId: 'ok',
      }
  }
}

/** Max incompatible characters listed inline before collapsing to "…and N more". */
const MAX_LISTED = 20

/** Mount exactly once near the app root; renders the active encoding alert in a body portal. */
export function EncodingChangeDialog() {
  const request = useEncodingDialogStore((s) => s.request)
  const token = useEncodingDialogStore((s) => s.token)
  const respond = useEncodingDialogStore((s) => s.respond)
  if (!request) return null
  return (
    <AlertLayer
      key={token}
      content={contentFor(request)}
      onRespond={respond}
    />
  )
}

function AlertLayer({
  content,
  onRespond,
}: {
  content: DialogContent
  onRespond: (value: string) => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // focus the primary (last) button so Enter confirms
    const buttons = panelRef.current?.querySelectorAll<HTMLButtonElement>('button')
    buttons?.[buttons.length - 1]?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onRespond(content.cancelId)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [content.cancelId, onRespond])

  const listed = content.incompatibles?.slice(0, MAX_LISTED) ?? []
  const overflow = (content.incompatibles?.length ?? 0) - listed.length

  return createPortal(
    <div
      className={styles.backdrop}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onRespond(content.cancelId)
      }}
    >
      <div ref={panelRef} className={styles.panel} role="alertdialog" aria-modal tabIndex={-1}>
        <div className={styles.icon} aria-hidden>
          🥚
        </div>
        <div className={styles.body}>
          <p className={styles.title}>{content.title}</p>
          {content.message ? <p className={styles.message}>{content.message}</p> : null}
          {content.incompatibles ? (
            <div className={styles.incompatibles}>
              {listed.map((entry, i) => (
                <div key={`${entry.index}:${i}`} className={styles.incompatibleRow}>
                  <span className={styles.glyph}>{displayGlyph(entry.char)}</span>
                  <span className={styles.codePoint}>{codePointLabel(entry.char)}</span>
                </div>
              ))}
              {overflow > 0 ? <div className={styles.more}>…and {overflow} more</div> : null}
            </div>
          ) : null}
          <div className={styles.buttons}>
            {content.buttons.map((button) => (
              <button
                key={button.id}
                className={[
                  styles.button,
                  button.variant === 'primary' ? styles.primary : '',
                  button.variant === 'destructive' ? styles.destructive : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => onRespond(button.id)}
              >
                {button.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
