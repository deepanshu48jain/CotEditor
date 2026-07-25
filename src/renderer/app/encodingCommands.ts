import { Invoke, Push } from '@shared/ipc/channels'
import type { ConvertCheck, EncodingMenuItem, ReinterpretResult } from '@shared/ipc/channels'
import { ENCODING_DISPLAY_NAMES } from '@shared/settings/defaults'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSession, isDocDirty, useDocStore } from '@renderer/app/stores/docStore'
import { getSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useInspectorStore } from '@renderer/app/stores/inspectorStore'
import { requestEncodingDialog } from '@renderer/panels/EncodingChangeDialog'

/**
 * The status-bar / Format-menu Text Encoding picker and the Convert-vs-Reinterpret
 * change flow (CotEditor's Document.askChangingEncoding). The dynamic menu
 * "encodings" is populated from the main process's encoding list (cached; the
 * status bar reuses it via dynamicMenuEntries('encodings')). Selecting a row runs
 * changeDocumentEncoding, which drives the modal alerts in EncodingChangeDialog.
 */

/** cached encoding rows so the dynamic menu can resolve synchronously on open */
let encodingsCache: EncodingMenuItem[] = []

function refreshEncodings(): void {
  void cotInvoke(Invoke.encodingsAvailable).then((list) => {
    encodingsCache = list as EncodingMenuItem[]
  })
}

/**
 * Whether the given encoding should be written with a BOM when set from the menu:
 * the bare BOM-carrying UTF labels ('utf-16'/'utf-32') always imply one, UTF-8
 * follows the "Save with BOM" preference, and every other label has no BOM form.
 */
function bomForSelectedEncoding(label: string): boolean {
  const lower = label.trim().toLowerCase()
  if (lower === 'utf-16' || lower === 'utf-32') return true
  if (lower === 'utf-8') return getSetting('saveUTF8BOM')
  return false
}

/** Convert: update the document's encoding/BOM in place (bytes re-encode on save). */
async function applyConvert(docId: string, encoding: string): Promise<void> {
  const hasBOM = bomForSelectedEncoding(encoding)
  await cotInvoke(Invoke.docSetEncoding, { docId, encoding, hasBOM })
  const store = useDocStore.getState()
  const meta = store.metas[docId]
  if (meta) store.updateMeta({ ...meta, encoding, hasBOM, dirty: true })
  store.markMetaDirty(docId, true)
}

/**
 * Runs the whole encoding-change flow for a document (used by both the menu and
 * the status-bar picker). Empty/untitled documents change immediately; a saved,
 * non-empty document is asked whether to Convert or Reinterpret.
 */
export async function changeDocumentEncoding(docId: string, encoding: string): Promise<void> {
  const store = useDocStore.getState()
  const meta = store.metas[docId]
  const session = getSession(docId)
  if (!meta || !session) return
  if (encoding === meta.encoding) return

  const encodingName = ENCODING_DISPLAY_NAMES[encoding] ?? encoding
  const text = session.getText()

  // nothing to lose: change the encoding without asking (CotEditor's early return)
  if (meta.path === null || text.length === 0) {
    await applyConvert(docId, encoding)
    return
  }

  const choice = await requestEncodingDialog({ type: 'choice', encodingName })

  if (choice === 'convert') {
    const check = (await cotInvoke(Invoke.docPrepareConvert, {
      docId,
      text,
      encoding,
    })) as ConvertCheck
    if (check.lossy) {
      const decision = await requestEncodingDialog({
        type: 'lossy',
        encodingName,
        incompatibles: check.incompatibles,
      })
      if (decision !== 'changeAnyway') return
      useInspectorStore.getState().show('warnings')
    }
    await applyConvert(docId, encoding)
    return
  }

  if (choice === 'reinterpret') {
    if (isDocDirty(docId)) {
      const decision = await requestEncodingDialog({ type: 'unsavedReinterpret', encodingName })
      if (decision !== 'discard') return
    }
    const result = (await cotInvoke(Invoke.docReinterpret, { docId, encoding })) as ReinterpretResult
    if (!result.ok) {
      await requestEncodingDialog({ type: 'error', encodingName, code: result.code })
      return
    }
    session.replaceAll(result.text)
    session.markSaved()
    const after = useDocStore.getState()
    after.updateMeta(result.meta)
    after.markMetaDirty(docId, false)
  }
  // choice === 'cancel': leave the document unchanged
}

/**
 * Registers the "encodings" dynamic menu and keeps its cache warm. Returns a
 * disposer. AppShell wires the status-bar picker to openMenu(dynamicMenuEntries('encodings')).
 */
export function registerEncodingCommands(): () => void {
  refreshEncodings()

  // "Review Incompatible Characters" in the save-time lossy alert: main asks
  // this window to open the Warnings pane (Swift: showWarningInspector)
  const bridge = (
    window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
  ).cot
  const unsubShowWarnings = bridge.on(Push.docShowWarnings, () => {
    useInspectorStore.getState().show('warnings')
  })

  // refresh whenever the user reorders/edits their encoding priority list
  const unsubscribe = useSettingsStore.subscribe((state, prev) => {
    if (state.settings.encodingList !== prev.settings.encodingList) refreshEncodings()
  })

  const disposeMenu = registerDynamicMenu('encodings', (): ResolvedMenuEntry[] => {
    const { activeDocId, metas } = useDocStore.getState()
    const meta = activeDocId ? (metas[activeDocId] ?? null) : null
    const current = meta?.encoding

    const entries: ResolvedMenuEntry[] = []
    let previousSection: number | null = null
    for (const item of encodingsCache) {
      if (previousSection !== null && item.section !== previousSection) {
        entries.push({ kind: 'separator' })
      }
      previousSection = item.section
      entries.push({
        kind: 'item',
        id: `encoding:${item.label}`,
        title: item.displayName,
        enabled: meta !== null,
        state: current === item.label ? 'on' : 'off',
        onSelect: () => {
          const target = useDocStore.getState().activeDocId
          if (target) void changeDocumentEncoding(target, item.label)
        },
      })
    }
    return entries
  })

  return () => {
    unsubscribe()
    unsubShowWarnings()
    disposeMenu()
  }
}
