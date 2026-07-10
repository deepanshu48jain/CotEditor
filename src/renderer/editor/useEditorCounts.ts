import { useEffect, useRef, useState } from 'react'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import type { DocumentSession } from './DocumentSession'
import type { EditorSelectionSnapshot } from './EditorPane'
import type {
  CounterInMessage,
  CounterReply,
} from '@renderer/workers/counter.worker'

/**
 * Live editor counts for the status bar — the renderer half of CotEditor's
 * EditorCounter.swift. Owns a lazy singleton module worker, debounces
 * invalidations (EditorCounter uses 20ms/200ms for content/selection; a
 * single 150ms here), resends the doc text only when the session version
 * changed, and requests only the counts enabled in settings
 * (statusBarRequirements in the original).
 */

/** EditorCounter.Count: whole-doc value + selected value */
export interface Count {
  entire: number | null
  selected: number
}

export interface CountsState {
  lines: Count
  chars: Count
  words: Count
  /** grapheme offset of the primary head from the doc start */
  location: number | null
  /** 1-based line of the primary head */
  line: number | null
  /** 1-based grapheme column of the primary head within its line */
  column: number | null
}

export const EMPTY_COUNTS: CountsState = {
  lines: { entire: null, selected: 0 },
  chars: { entire: null, selected: 0 },
  words: { entire: null, selected: 0 },
  location: null,
  line: null,
  column: null,
}

const DEBOUNCE_MS = 150

let sharedWorker: Worker | null = null
let seqCounter = 0
/** docId#version currently cached in the worker; avoids resending unchanged text */
let workerDocKey: string | null = null

function getCounterWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('../workers/counter.worker.ts', import.meta.url), {
      type: 'module',
    })
  }
  return sharedWorker
}

export function useEditorCounts(
  session: DocumentSession | null,
  selection: EditorSelectionSnapshot | null,
  /** request every count regardless of status-bar settings (document inspector open) */
  requireAll = false,
): CountsState {
  const [counts, setCounts] = useState<CountsState>(EMPTY_COUNTS)
  /** seq of this hook's latest request; replies with any other seq are stale (or another hook's) */
  const pendingSeqRef = useRef(0)
  const sessionRef = useRef<DocumentSession | null>(null)

  const settings = useSettingsStore((s) => s.settings)
  const needLines = settings.showStatusBarLines || requireAll
  const needChars = settings.showStatusBarChars || requireAll
  const needWords = settings.showStatusBarWords || requireAll
  const needLocation = settings.showStatusBarLocation || requireAll
  const needLine = settings.showStatusBarLine || requireAll
  const needColumn = settings.showStatusBarColumn || requireAll

  const version = session?.version ?? -1

  useEffect(() => {
    // each document owns fresh counts (CotEditor: one EditorCounter.Result per
    // Document); also drop any in-flight reply belonging to the previous doc
    if (sessionRef.current !== session) {
      sessionRef.current = session
      pendingSeqRef.current = 0
      setCounts(EMPTY_COUNTS)
    }
    if (!session) return
    if (!needLines && !needChars && !needWords && !needLocation && !needLine && !needColumn) {
      return
    }

    const worker = getCounterWorker()

    const onMessage = (event: MessageEvent) => {
      const reply = event.data as CounterReply
      if (reply.seq !== pendingSeqRef.current) return
      setCounts((prev) => ({
        // entire counts fall back to the previous value when not requested,
        // mirroring EditorCounter.Result keeping stale values until recomputed
        lines: { entire: reply.counts.lines ?? prev.lines.entire, selected: reply.counts.selLines ?? 0 },
        chars: { entire: reply.counts.chars ?? prev.chars.entire, selected: reply.counts.selChars ?? 0 },
        words: { entire: reply.counts.words ?? prev.words.entire, selected: reply.counts.selWords ?? 0 },
        location: reply.counts.location ?? null,
        line: prev.line,
        column: reply.counts.column ?? null,
      }))
    }
    worker.addEventListener('message', onMessage)

    const timer = window.setTimeout(() => {
      const docKey = `${session.docId}#${session.version}`
      if (docKey !== workerDocKey) {
        workerDocKey = docKey
        worker.postMessage({
          seq: ++seqCounter,
          docText: session.getText(),
        } satisfies CounterInMessage)
      }

      // the 1-based line number is O(log n) on the CM rope, so compute it
      // synchronously here; all grapheme math stays in the worker. For the
      // LF-normalized buffer Text.lineAt matches Swift lineNumber(at:).
      const line =
        needLine && selection
          ? session.doc.lineAt(Math.min(selection.mainHead, session.doc.length)).number
          : null
      setCounts((prev) => (prev.line === line ? prev : { ...prev, line }))

      const seq = ++seqCounter
      pendingSeqRef.current = seq
      worker.postMessage({
        seq,
        selection,
        need: {
          lines: needLines,
          chars: needChars,
          words: needWords,
          location: needLocation,
          line: false, // computed synchronously above
          column: needColumn,
        },
      } satisfies CounterInMessage)
    }, DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      worker.removeEventListener('message', onMessage)
    }
  }, [session, version, selection, needLines, needChars, needWords, needLocation, needLine, needColumn])

  return counts
}
