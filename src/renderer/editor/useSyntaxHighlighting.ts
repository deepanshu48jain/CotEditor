import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Extension } from '@codemirror/state'
import type { DocumentMeta } from '@shared/documents/types'
import type { Syntax } from '@shared/syntax/model'
import type { OutlineItem } from '@shared/syntax/highlightParser'
import { peekSyntax, useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import type { DocumentSession } from './DocumentSession'
import { SyntaxController, syntaxViewPlugin } from './SyntaxController'
import { highlightField } from './cm/highlightField'

/**
 * The one-call integration point for syntax highlighting + outline. Creates a
 * {@link SyntaxController} for the session, resolves the document's syntax
 * (by `meta.syntaxName`, otherwise by filename/first-line), and returns a CM
 * extension to drop into the pane plus the live outline.
 *
 * Drop-in usage in AppShell's DocumentArea:
 *
 *   const { highlightExtension, outline } = useSyntaxHighlighting(session, meta)
 *   // ...pass highlightExtension={highlightExtension} to <EditorPane />
 */
export interface UseSyntaxHighlighting {
  /**
   * Add to every pane of the document. It is a single shared extension: because
   * its view plugin instantiates once per view, each split pane registers its
   * own view with the one document-level controller, which broadcasts highlight
   * spans to all of them.
   */
  highlightExtension: Extension
  /** the current document outline (jump bar) */
  outline: OutlineItem[]
  /**
   * `true` once outline extraction has been running longer than a moment, so
   * the navigation bar can say so rather than look empty (Swift: NavigationBar's
   * `isLongExtraction`). Already debounced: it never flickers on for the normal
   * sub-second re-parse after a keystroke.
   */
  isExtractingOutline: boolean
  /** the active syntax, read live (for smart-indent / auto-pairs / completion) */
  getSyntax: () => Syntax | null
  /** resolved syntax value for extensions that must reconfigure when it changes */
  syntax: Syntax | null
  /** force an immediate re-parse (e.g. after a manual syntax change) */
  reparse: () => void
}

/** how long extraction must run before the navigation bar announces it */
const LONG_EXTRACTION_MS = 1000

export function useSyntaxHighlighting(
  session: DocumentSession | null,
  meta: DocumentMeta | null,
): UseSyntaxHighlighting {
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [syntax, setSyntax] = useState<Syntax | null>(null)
  /** current syntax, read lazily by the controller at parse time */
  const syntaxRef = useRef<Syntax | null>(null)

  // Outline extraction is worker-backed and debounced, so it is genuinely
  // pending for a while on large documents. Keep the pending flag in a timer
  // rather than in state: only crossing the one-second mark re-renders, so
  // typing (which invalidates the outline on every keystroke) costs nothing.
  const [isExtractingOutline, setExtractingOutline] = useState(false)
  const longExtractionTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onOutlineExtracting = useCallback((extracting: boolean): void => {
    if (extracting) {
      if (longExtractionTimer.current !== null) return // already timing this run
      longExtractionTimer.current = setTimeout(() => {
        longExtractionTimer.current = null
        setExtractingOutline(true)
      }, LONG_EXTRACTION_MS)
      return
    }
    if (longExtractionTimer.current !== null) {
      clearTimeout(longExtractionTimer.current)
      longExtractionTimer.current = null
    }
    setExtractingOutline(false)
  }, [])
  useEffect(
    () => () => {
      if (longExtractionTimer.current !== null) clearTimeout(longExtractionTimer.current)
      longExtractionTimer.current = null
    },
    [],
  )

  // ensure the theme CSS vars + `cm-cot-*` stylesheet exist (idempotent)
  useEffect(() => {
    useSyntaxThemeStore.getState().init()
  }, [])

  const controller = useMemo(() => {
    if (!session) return null
    return new SyntaxController(session, () => syntaxRef.current, {
      onOutline: setOutline,
      onOutlineExtracting,
    })
  }, [session, onOutlineExtracting])

  useEffect(() => {
    if (!controller) return
    return () => controller.destroy()
  }, [controller])

  const highlightExtension = useMemo<Extension>(
    () => (controller ? [highlightField, syntaxViewPlugin(controller)] : []),
    [controller],
  )

  const syntaxName = meta?.syntaxName ?? null
  const filename = meta?.displayName ?? null
  const docId = meta?.docId ?? null

  useEffect(() => {
    if (!controller || !session) return
    let cancelled = false
    const store = useSyntaxThemeStore.getState()

    // Seed synchronously when the target syntax is already resolved in this
    // renderer (or is the one we already hold); only clear to null when it is
    // genuinely unknown, so mode-dependent extensions never briefly inherit the
    // previous document's font profile. Seeding avoids the null→resolved
    // double parse and font flash on document switches and on the auto-resolve
    // meta write-back below (SyntaxController.setSyntax skips unchanged values).
    const seeded = syntaxName !== null ? (peekSyntax(syntaxName) ?? null) : null
    const immediate = syntaxRef.current?.name === syntaxName ? syntaxRef.current : seeded
    syntaxRef.current = immediate
    setSyntax(immediate)
    controller.setSyntax(immediate)
    if (immediate === null) setOutline([])

    const firstLine = session.doc.line(1).text
    const namePromise: Promise<string | null> = syntaxName
      ? Promise.resolve(syntaxName)
      : store.resolveSyntaxForDocument(filename, firstLine)

    void namePromise
      .then((name) => {
        // reflect an auto-resolved syntax in the document meta so the Syntax
        // menu checkmark and inspector match what's actually highlighting;
        // read the meta fresh so an encoding or line-ending change made while
        // the resolve was in flight is not reverted by this write-back
        if (name && !syntaxName && !cancelled && docId !== null) {
          const latest = useDocStore.getState().metas[docId]
          if (latest) useDocStore.getState().updateMeta({ ...latest, syntaxName: name })
        }
        return name ? store.getSyntax(name) : null
      })
      .then((syntax) => {
        if (cancelled) return
        syntaxRef.current = syntax
        setSyntax(syntax)
        controller.setSyntax(syntax)
      })

    return () => {
      cancelled = true
    }
  }, [controller, session, syntaxName, filename, docId])

  const reparse = useCallback(() => controller?.reparse(), [controller])
  const getSyntax = useCallback(() => syntaxRef.current, [])

  return { highlightExtension, outline, isExtractingOutline, getSyntax, syntax, reparse }
}
