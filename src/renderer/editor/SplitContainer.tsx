import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { EditorSelection, type Extension } from '@codemirror/state'
import type { Settings } from '@shared/settings/types'
import type { Syntax } from '@shared/syntax/model'
import type { OutlineItem } from '@shared/syntax/highlightParser'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import { beep } from '@renderer/app/useWindowState'
import { flushViewState, pushViewState } from '@renderer/app/documentCommands'
import { NavigationBar, outlineIndexAtLocation } from '@renderer/shell/NavigationBar'
import type { DocumentSession } from './DocumentSession'
import {
  EditorPane,
  type EditorPaneHandle,
  type EditorSelectionSnapshot,
} from './EditorPane'
import {
  FIRST_PANE_KEY,
  focusPaneView,
  paneIdFor,
  useSplitStore,
} from './splitStore'
import { isRestoringViewState } from './viewStateRestore'

/**
 * Renders a document's split editors: a flat, resizable row/column of panes
 * that all share the one {@link DocumentSession} (so typing, undo, encoding and
 * dirty state stay global) and the same syntax-highlight extension (so
 * highlighting shows in every pane). Layout comes from {@link useSplitStore};
 * orientation is the single global `splitViewVertical` toggle.
 *
 * Each pane carries its own {@link NavigationBar} whose current-outline item
 * tracks that pane's caret. The *focused* pane's selection is reported up via
 * `onFocusedSelectionChange` for the shared status bar, counts and inspector.
 */

export interface SplitContainerHandle {
  /** select a range in the focused pane (used by the outline inspector jump) */
  selectRangeInFocused: (from: number, to: number) => void
}

export interface SplitContainerProps {
  session: DocumentSession
  docId: string
  outline: OutlineItem[]
  /** outline extraction is still running and slow enough to say so in the bar */
  isExtractingOutline?: boolean
  highlightExtension: Extension
  getSyntax: () => Syntax | null
  /** resolved syntax, used to refresh mode-dependent visual compartments */
  syntax: Syntax | null
  getSettings?: () => Settings
  onFocusedSelectionChange: (sel: EditorSelectionSnapshot | null) => void
}

const MIN_WEIGHT = 0.12

export const SplitContainer = forwardRef<SplitContainerHandle, SplitContainerProps>(
  function SplitContainer(
    {
      session,
      docId,
      outline,
      isExtractingOutline,
      highlightExtension,
      getSyntax,
      syntax,
      getSettings,
      onFocusedSelectionChange,
    },
    ref,
  ) {
    const storedKeys = useSplitStore((s) => s.panes[docId])
    const paneKeys = storedKeys && storedKeys.length > 0 ? storedKeys : [FIRST_PANE_KEY]
    const storedFocus = useSplitStore((s) => s.focused[docId])
    const focusedKey = storedFocus && paneKeys.includes(storedFocus) ? storedFocus : paneKeys[0]!
    const setFocused = useSplitStore((s) => s.setFocused)
    const addPane = useSplitStore((s) => s.addPane)
    const closePane = useSplitStore((s) => s.closePane)

    const vertical = useSettingsStore((s) => s.settings.splitViewVertical)
    const showNavigationBar = useSettingsStore((s) => s.settings.showNavigationBar)
    // NSSplitView semantics: isVertical == true ⇒ a vertical divider, panes laid
    // out side by side (a flex row); false ⇒ stacked top/bottom (a flex column).
    const flexDirection = vertical ? 'row' : 'column'

    const paneRefs = useRef<Record<string, EditorPaneHandle | null>>({})
    const [selections, setSelections] = useState<Record<string, EditorSelectionSnapshot | null>>({})

    // per-pane flex weights; reset to equal whenever the pane count changes
    const [weights, setWeights] = useState<number[]>(() => paneKeys.map(() => 1))
    const paneCount = paneKeys.length
    useEffect(() => {
      setWeights(Array.from({ length: paneCount }, () => 1))
    }, [paneCount])

    // the focused pane's selection drives the shared status bar / counts / inspector
    useEffect(() => {
      onFocusedSelectionChange(selections[focusedKey] ?? null)
    }, [focusedKey, selections, onFocusedSelectionChange])

    // move keyboard focus to the focused pane after splits / closes / focus
    // commands — but not on the initial mount, to avoid stealing focus on open
    const firstFocusRun = useRef(true)
    useEffect(() => {
      if (firstFocusRun.current) {
        firstFocusRun.current = false
        return
      }
      focusPaneView(paneIdFor(docId, focusedKey))
    }, [docId, focusedKey, paneCount])

    // seed a pane created by a split with its source pane's selection and
    // scroll both panes to it (Swift: openSplitTextView copies selectedRange
    // and calls scrollRangeToVisible on both text views)
    const prevKeysRef = useRef<string[]>(paneKeys)
    const paneKeysSignature = paneKeys.join(' ')
    useEffect(() => {
      const prevKeys = prevKeysRef.current
      prevKeysRef.current = paneKeys
      for (const [index, key] of paneKeys.entries()) {
        if (prevKeys.includes(key)) continue
        // the new pane sits right after the pane that was split
        const sourceKey = paneKeys[index - 1] ?? paneKeys[index + 1]
        const sourceView = sourceKey ? paneRefs.current[sourceKey]?.getView() : null
        const view = paneRefs.current[key]?.getView()
        if (!sourceView || !view) continue
        const length = view.state.doc.length
        const selection = EditorSelection.create(
          sourceView.state.selection.ranges.map((range) =>
            EditorSelection.range(Math.min(range.anchor, length), Math.min(range.head, length)),
          ),
          sourceView.state.selection.mainIndex,
        )
        view.dispatch({ selection, scrollIntoView: true })
        sourceView.dispatch({ scrollIntoView: true })
      }
      // paneKeys is rebuilt each render; the joined signature only changes on real layout changes
    }, [paneKeysSignature]) // eslint-disable-line react-hooks/exhaustive-deps

    // ---- restorable state (Swift: Document.restorableState) ----------------
    // A document is restored as a whole, so the *focused* pane's caret and
    // scroll offset are the ones remembered — several panes may show the same
    // document at different positions.

    /** last position reported for this document, for the flush on the way out */
    const lastViewState = useRef<{
      selection: { anchor: number; head: number }
      scrollTop: number
    } | null>(null)

    const captureViewState = useCallback(() => {
      // a restore in flight sets the caret/scroll itself; its echo (and the
      // pane's pre-restore empty state) must not overwrite what it is applying
      if (isRestoringViewState(docId)) return
      const view = paneRefs.current[focusedKey]?.getView()
      if (!view) return
      const { main } = view.state.selection
      const state = {
        selection: { anchor: main.anchor, head: main.head },
        scrollTop: view.scrollDOM.scrollTop,
      }
      lastViewState.current = state
      // pushViewState coalesces per document and flushes a second after the last
      // call — no extra debounce here, however fast the events arrive
      pushViewState(docId, state)
    }, [docId, focusedKey])

    // caret moves arrive as the focused pane's selection snapshot
    const focusedSelection = selections[focusedKey]
    useEffect(() => {
      if (focusedSelection === undefined) return
      captureViewState()
    }, [focusedSelection, captureViewState])

    // scrolling never touches the selection, so watch the scroller directly
    useEffect(() => {
      const view = paneRefs.current[focusedKey]?.getView()
      if (!view) return
      const scroller = view.scrollDOM
      const onScroll = (): void => captureViewState()
      scroller.addEventListener('scroll', onScroll, { passive: true })
      return () => scroller.removeEventListener('scroll', onScroll)
    }, [captureViewState, focusedKey, paneCount])

    // This container is keyed by document, so unmounting means the document is
    // leaving the screen (tab switch, close, window teardown): report where it
    // was and get it to main now, before its panes are gone.
    const captureRef = useRef(captureViewState)
    captureRef.current = captureViewState
    useEffect(
      () => () => {
        captureRef.current()
        const last = lastViewState.current
        if (last) pushViewState(docId, last)
        flushViewState()
      },
      [docId],
    )

    useImperativeHandle(
      ref,
      () => ({
        selectRangeInFocused: (from, to) =>
          paneRefs.current[focusedKey]?.selectRange(from, to),
      }),
      [focusedKey],
    )

    const handlePaneSelection = useCallback((key: string, sel: EditorSelectionSnapshot) => {
      setSelections((prev) => ({ ...prev, [key]: sel }))
    }, [])

    const containerRef = useRef<HTMLDivElement | null>(null)

    const startDrag = useCallback(
      (dividerIndex: number, event: ReactPointerEvent<HTMLDivElement>) => {
        const container = containerRef.current
        if (!container) return
        event.preventDefault()
        const rect = container.getBoundingClientRect()
        const length = vertical ? rect.width : rect.height
        if (length <= 0) return
        const start = vertical ? event.clientX : event.clientY
        const startWeights = weights.slice()
        const total = startWeights.reduce((a, b) => a + b, 0)
        const perPixel = total / length
        const left = dividerIndex // pane to the left/top of the divider
        const right = dividerIndex + 1
        const pairTotal = (startWeights[left] ?? 1) + (startWeights[right] ?? 1)

        const onMove = (move: PointerEvent) => {
          const current = vertical ? move.clientX : move.clientY
          const deltaWeight = (current - start) * perPixel
          let leftWeight = (startWeights[left] ?? 1) + deltaWeight
          let rightWeight = (startWeights[right] ?? 1) - deltaWeight
          const min = MIN_WEIGHT * pairTotal
          leftWeight = Math.max(min, Math.min(pairTotal - min, leftWeight))
          rightWeight = pairTotal - leftWeight
          setWeights((prev) => {
            const nextWeights = prev.slice()
            nextWeights[left] = leftWeight
            nextWeights[right] = rightWeight
            return nextWeights
          })
        }
        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
      },
      [vertical, weights],
    )

    return (
      <div
        ref={containerRef}
        style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection }}
      >
        {paneKeys.map((key, index) => {
          const paneId = paneIdFor(docId, key)
          const selection = selections[key] ?? null
          const currentIndex = outlineIndexAtLocation(outline, selection?.mainHead ?? 0)
          return (
            <Fragment key={key}>
              {index > 0 ? (
                <div
                  role="separator"
                  aria-orientation={vertical ? 'vertical' : 'horizontal'}
                  onPointerDown={(event) => startDrag(index - 1, event)}
                  style={{
                    flex: '0 0 auto',
                    background: 'var(--editor-divider, rgba(128,128,128,0.35))',
                    ...(vertical
                      ? { width: 1, cursor: 'col-resize', margin: '0 2px' }
                      : { height: 1, cursor: 'row-resize', margin: '2px 0' }),
                  }}
                />
              ) : null}
              <div
                style={{
                  flex: `${weights[index] ?? 1} 1 0`,
                  minWidth: 0,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                }}
                onPointerDownCapture={() => setFocused(docId, key)}
              >
                {showNavigationBar ? (
                  <NavigationBar
                    items={outline}
                    currentIndex={currentIndex}
                    isExtracting={isExtractingOutline}
                    onSelectItem={(range) => {
                      setFocused(docId, key)
                      paneRefs.current[key]?.selectRange(range[0], range[1])
                    }}
                    canClose={paneCount > 1}
                    onCloseSplit={() => closePane(docId, key)}
                    onSplit={() => {
                      setFocused(docId, key)
                      // at the pane cap the button stays enabled but beeps, as upstream
                      if (addPane(docId) === null) beep()
                    }}
                  />
                ) : null}
                <div style={{ flex: 1, minHeight: 0 }}>
                  <EditorPane
                    ref={(handle) => {
                      paneRefs.current[key] = handle
                    }}
                    session={session}
                    paneId={paneId}
                    getSettings={getSettings}
                    getSyntax={getSyntax}
                    syntax={syntax}
                    highlightExtension={highlightExtension}
                    onSelectionChange={(sel) => handlePaneSelection(key, sel)}
                    onFocus={() => setFocused(docId, key)}
                  />
                </div>
              </div>
            </Fragment>
          )
        })}
      </div>
    )
  },
)
