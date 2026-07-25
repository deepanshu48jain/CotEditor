import { ipcMain } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type { ConvertCheck, EncodingMenuItem, ReinterpretResult } from '@shared/ipc/channels'
import { ENCODING_DISPLAY_NAMES } from '@shared/settings/defaults'
import { settingsService } from '../userdata/SettingsService'
import { ReinterpretError, documentStore } from '../documents/DocumentStore'
import { clearLossySavingAllowance } from './documentHandlers'

/**
 * The Text Encoding menu list built from the user's encoding priority list.
 * Null entries in the list are section breaks: each one bumps the section
 * counter so the renderer can draw a separator wherever the section changes.
 */
function buildAvailableEncodings(): EncodingMenuItem[] {
  const items: EncodingMenuItem[] = []
  let section = 0
  for (const label of settingsService.get('encodingList')) {
    if (label === null) {
      section += 1
      continue
    }
    items.push({ label, displayName: ENCODING_DISPLAY_NAMES[label] ?? label, section })
  }
  return items
}

/** The encoding-change IPC surface: Convert dry-run, in-place set, and Reinterpret. */
export function registerEncodingHandlers(): void {
  ipcMain.handle(Invoke.encodingsAvailable, (): EncodingMenuItem[] => buildAvailableEncodings())

  ipcMain.handle(Invoke.docReinterpret, async (_event, payload): Promise<ReinterpretResult> => {
    const { docId, encoding } = payload as { docId: string; encoding: string }
    try {
      const { meta, text } = await documentStore.reinterpret(docId, encoding)
      return { ok: true, meta, text }
    } catch (error) {
      if (error instanceof ReinterpretError) return { ok: false, code: error.code }
      throw error
    }
  })

  ipcMain.handle(Invoke.docPrepareConvert, (_event, payload): ConvertCheck => {
    const { docId, text, encoding } = payload as { docId: string; text: string; encoding: string }
    return documentStore.prepareConvert(docId, text, encoding)
  })

  ipcMain.handle(Invoke.docSetEncoding, (_event, payload) => {
    const { docId, encoding, hasBOM } = payload as {
      docId: string
      encoding: string
      hasBOM: boolean
    }
    documentStore.setEncoding(docId, encoding, hasBOM)
    // a new encoding is a new question: ask about lossy saving again
    // (Swift: Document.fileEncoding's didSet clearing allowsLossySaving)
    clearLossySavingAllowance(docId)
  })
}
