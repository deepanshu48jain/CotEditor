import { ipcMain } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type { ScalarInfo } from '@shared/ipc/channels'
import { inspectText } from '../unicode/ucd'
import { textCodec } from '../documents/codec'

/** Character-inspector and byte-count lookups (small, stateless). */
export function registerUcdHandlers(): void {
  ipcMain.handle(Invoke.ucdInspect, (_event, payload): ScalarInfo[] => {
    const { text } = payload as { text: string }
    return inspectText(text)
  })

  ipcMain.handle(Invoke.textByteCount, (_event, payload): number | null => {
    const { text, encoding } = payload as { text: string; encoding: string }
    try {
      return textCodec.encode(text, encoding).byteLength
    } catch {
      return null
    }
  })
}
