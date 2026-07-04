import type { ChangeDesc, Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import type { Syntax } from '@shared/syntax/model'
import type { MergedHighlight, OutlineItem } from '@shared/syntax/highlightParser'
import type { DocumentSession } from './DocumentSession'
import { dispatchHighlights } from './cm/highlightField'
import type {
  HighlightInMessage,
  HighlightOutMessage,
} from '@renderer/workers/highlight.worker'

/**
 * Drives syntax parsing for one document. Owns a single highlight worker,
 * debounces re-parses on document changes, maps freshly parsed spans through the
 * edits that landed while the worker was busy (so the decoration hand-off is
 * seamless), and drops stale replies. Attach it to a pane via
 * {@link syntaxViewPlugin}; it observes changes and (by default) dispatches
 * highlights into the bound view.
 *
 * Phase 3 does a full-document parse under {@link FULL_PARSE_CUTOFF}; above it,
 * if a viewport source is supplied, only the visible range (+margin) is parsed.
 * Scroll-driven re-parsing of large documents is deferred to a later phase.
 */

const HIGHLIGHT_DEBOUNCE_MS = 50
const OUTLINE_DEBOUNCE_MS = 300
/** above this UTF-16 length, restrict highlighting to the viewport (+margin) when available */
const FULL_PARSE_CUTOFF = 1_000_000
const VIEWPORT_MARGIN = 20_000

export interface SyntaxControllerOptions {
  /** receives mapped, prioritized spans; defaults to dispatching into the bound view */
  onSpans?: (spans: MergedHighlight[]) => void
  /** receives the document outline items */
  onOutline?: (items: OutlineItem[]) => void
  /** viewport source, consulted only for documents larger than the cutoff */
  getViewport?: () => { from: number; to: number } | null
}

export class SyntaxController {
  private readonly session: DocumentSession
  private readonly getSyntax: () => Syntax | null
  private readonly options: SyntaxControllerOptions
  /** `undefined` = defer to `getSyntax`; a value (incl. null) overrides it */
  private syntaxOverride: Syntax | null | undefined = undefined

  private worker: Worker | null = null
  /**
   * Every pane view registered for this document. Highlight spans are
   * broadcast to all of them; the first-registered view is the "primary" that
   * drives re-parsing (see {@link handleUpdate}). Insertion order is preserved
   * by `Set`, so removing the primary promotes the next one.
   */
  private views = new Set<EditorView>()
  /** most recent spans, replayed into panes that register later (e.g. a new split) */
  private lastSpans: readonly MergedHighlight[] = []

  private seq = 0
  private pendingHighlightSeq: number | null = null
  private pendingOutlineSeq: number | null = null
  /** edits accumulated since the in-flight highlight request, to map its spans forward */
  private highlightPending: ChangeDesc | null = null

  private highlightTimer: ReturnType<typeof setTimeout> | null = null
  private outlineTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    session: DocumentSession,
    getSyntax: () => Syntax | null,
    options: SyntaxControllerOptions = {},
  ) {
    this.session = session
    this.getSyntax = getSyntax
    this.options = options
  }

  private resolveSyntax(): Syntax | null {
    return this.syntaxOverride !== undefined ? this.syntaxOverride : this.getSyntax()
  }

  private getWorker(): Worker {
    if (this.worker === null) {
      this.worker = new Worker(new URL('../workers/highlight.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker.addEventListener('message', this.onMessage)
    }
    return this.worker
  }

  private onMessage = (event: MessageEvent): void => {
    const reply = event.data as HighlightOutMessage
    if ('spans' in reply) {
      if (reply.seq !== this.pendingHighlightSeq) return
      this.pendingHighlightSeq = null
      const pending = this.highlightPending
      this.highlightPending = null
      this.deliverSpans(pending ? mapSpans(reply.spans, pending) : reply.spans)
    } else {
      if (reply.seq !== this.pendingOutlineSeq) return
      this.pendingOutlineSeq = null
      this.options.onOutline?.(reply.outline)
    }
  }

  /** The primary view: the first still-registered pane, or `null` when none. */
  private get primaryView(): EditorView | null {
    const first = this.views.values().next()
    return first.done ? null : first.value
  }

  private deliverSpans(spans: MergedHighlight[]): void {
    this.lastSpans = spans
    if (this.options.onSpans) {
      this.options.onSpans(spans)
      return
    }
    for (const view of this.views) {
      try {
        dispatchHighlights(view, spans)
      } catch {
        // a view may be tearing down between schedule and delivery
      }
    }
  }

  /**
   * Registers a pane view. The first registration triggers the initial parse;
   * later panes (a new split) receive the current spans right away via a
   * microtask (a plugin may not dispatch during its own construction).
   */
  registerView(view: EditorView): void {
    if (this.views.has(view)) return
    const wasEmpty = this.views.size === 0
    this.views.add(view)
    if (wasEmpty) {
      this.scheduleHighlight()
      this.scheduleOutline()
    } else if (this.lastSpans.length > 0) {
      const spans = this.lastSpans
      queueMicrotask(() => {
        if (!this.views.has(view)) return
        try {
          dispatchHighlights(view, spans)
        } catch {
          // view torn down before the microtask ran
        }
      })
    }
  }

  unregisterView(view: EditorView): void {
    this.views.delete(view)
  }

  /** Called from the view plugin on every update; schedules a re-parse on content change. */
  handleUpdate(update: ViewUpdate): void {
    // Only the primary view drives re-parsing: sibling panes receive the same
    // edit mirrored through the session, so counting them would map the pending
    // spans through the same change more than once.
    if (!update.docChanged || update.view !== this.primaryView) return
    if (this.pendingHighlightSeq !== null) {
      this.highlightPending =
        this.highlightPending === null
          ? update.changes.desc
          : this.highlightPending.composeDesc(update.changes.desc)
    }
    this.scheduleHighlight()
    this.scheduleOutline()
  }

  /** Overrides the active syntax and re-parses (used when resolution completes or changes). */
  setSyntax(syntax: Syntax | null): void {
    this.syntaxOverride = syntax
    this.reparse()
  }

  /** Forces an (almost) immediate re-parse of highlights and outline. */
  reparse(): void {
    this.scheduleHighlight(0)
    this.scheduleOutline(0)
  }

  private scheduleHighlight(delay = HIGHLIGHT_DEBOUNCE_MS): void {
    if (this.highlightTimer !== null) clearTimeout(this.highlightTimer)
    this.highlightTimer = setTimeout(() => {
      this.highlightTimer = null
      this.runHighlight()
    }, delay)
  }

  private scheduleOutline(delay = OUTLINE_DEBOUNCE_MS): void {
    if (this.outlineTimer !== null) clearTimeout(this.outlineTimer)
    this.outlineTimer = setTimeout(() => {
      this.outlineTimer = null
      this.runOutline()
    }, delay)
  }

  private runHighlight(): void {
    const syntax = this.resolveSyntax()
    if (syntax === null) {
      // no syntax (e.g. Plain Text): clear any decorations
      this.pendingHighlightSeq = null
      this.highlightPending = null
      this.deliverSpans([])
      return
    }
    const text = this.session.getText()
    const seq = ++this.seq
    this.pendingHighlightSeq = seq
    this.highlightPending = null

    let from = 0
    let to = text.length
    if (text.length > FULL_PARSE_CUTOFF && this.options.getViewport) {
      const viewport = this.options.getViewport()
      if (viewport) {
        from = Math.max(0, viewport.from - VIEWPORT_MARGIN)
        to = Math.min(text.length, viewport.to + VIEWPORT_MARGIN)
      }
    }

    this.getWorker().postMessage({ seq, syntax, text, from, to } satisfies HighlightInMessage)
  }

  private runOutline(): void {
    const syntax = this.resolveSyntax()
    if (syntax === null) {
      this.pendingOutlineSeq = null
      this.options.onOutline?.([])
      return
    }
    const text = this.session.getText()
    const seq = ++this.seq
    this.pendingOutlineSeq = seq
    this.getWorker().postMessage({
      seq,
      kind: 'outline',
      syntax,
      text,
    } satisfies HighlightInMessage)
  }

  destroy(): void {
    if (this.highlightTimer !== null) clearTimeout(this.highlightTimer)
    if (this.outlineTimer !== null) clearTimeout(this.outlineTimer)
    this.highlightTimer = null
    this.outlineTimer = null
    this.views.clear()
    this.pendingHighlightSeq = null
    this.pendingOutlineSeq = null
    if (this.worker !== null) {
      this.worker.removeEventListener('message', this.onMessage)
      this.worker.terminate()
      this.worker = null
    }
  }
}

/** Maps parsed spans forward through the edits that landed since the request (non-inclusive marks). */
function mapSpans(spans: MergedHighlight[], changes: ChangeDesc): MergedHighlight[] {
  const result: MergedHighlight[] = []
  for (const span of spans) {
    const from = changes.mapPos(span.from, 1)
    const to = changes.mapPos(span.to, -1)
    if (to > from) result.push({ from, to, type: span.type })
  }
  return result
}

/**
 * The CM extension that binds a pane to a controller: it registers the view on
 * mount and forwards updates so the controller can re-parse on change. One
 * instance is created per pane, so a single shared extension registers every
 * split pane with the same document-level controller (see `useSyntaxHighlighting`).
 * Combine with `highlightField`.
 */
export function syntaxViewPlugin(controller: SyntaxController): Extension {
  return ViewPlugin.define((view) => {
    controller.registerView(view)
    return {
      update: (update: ViewUpdate) => controller.handleUpdate(update),
      destroy: () => controller.unregisterView(view),
    }
  })
}
