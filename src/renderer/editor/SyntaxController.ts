import type { ChangeDesc, Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import type { Syntax } from '@shared/syntax/model'
import type { MergedHighlight, OutlineItem } from '@shared/syntax/highlightParser'
import {
  treeSitterModuleFor,
  TREE_SITTER_INJECTIONS,
  TREE_SITTER_OUTLINE_MODULES,
} from '@shared/syntax/treeSitter/languages'
import type { ChangedRange } from '@shared/syntax/treeSitter/incremental'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting } from '@renderer/app/stores/settingsStore'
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
 * Documents under {@link FULL_PARSE_CUTOFF} are parsed whole; above it, if a
 * viewport source is supplied, only the visible range (+margin) is classified
 * and scrolling the primary pane re-schedules a refresh. The tree-sitter path
 * re-parses incrementally: the worker keeps the previous tree and the
 * controller ships the edit deltas since the last request (`tsPending`), so
 * typing costs O(change) — only a document's first parse scales with its size.
 */

const HIGHLIGHT_DEBOUNCE_MS = 50
const OUTLINE_DEBOUNCE_MS = 300
/** above this UTF-16 length, restrict highlighting to the viewport (+margin) when available */
const FULL_PARSE_CUTOFF = 1_000_000
const VIEWPORT_MARGIN = 20_000
/**
 * Above this size the regex engine takes over. With incremental re-parsing
 * (the worker keeps the tree; a keystroke re-parse is ~30× cheaper than a
 * full one — ~340 ms at 10 MB, off the UI thread) and viewport-windowed
 * classification, only a document's FIRST parse scales with its size
 * (~0.5 s/MB). Beyond the cutoff — logs, dumps, minified bundles — the
 * windowed regex engine is the better engine anyway.
 */
const TREE_SITTER_CUTOFF = 10_000_000

/** grammar bytes cache (per renderer; shared by every document controller) */
const grammarBytes = new Map<string, Promise<Uint8Array | null>>()
/** modules that failed to load/parse: permanently regex for this session */
const failedModules = new Set<string>()
/** outline.scm sources cache (per renderer; shared by every document controller) */
const outlineQuerySources = new Map<string, Promise<string | null>>()
/** modules whose outline query failed to load/compile: regex outlines from now on */
const failedOutlineModules = new Set<string>()

function fetchGrammar(module: string): Promise<Uint8Array | null> {
  let cached = grammarBytes.get(module)
  if (!cached) {
    cached = (cotInvoke(Invoke.treeSitterGrammar, { module }) as Promise<Uint8Array | null>).catch(
      () => null,
    )
    grammarBytes.set(module, cached)
  }
  return cached
}

function fetchOutlineQuery(module: string): Promise<string | null> {
  let cached = outlineQuerySources.get(module)
  if (!cached) {
    cached = (
      cotInvoke(Invoke.treeSitterOutlineQuery, { module }) as Promise<string | null>
    ).catch(() => null)
    outlineQuerySources.set(module, cached)
  }
  return cached
}

export interface SyntaxControllerOptions {
  /** receives mapped, prioritized spans; defaults to dispatching into the bound view */
  onSpans?: (spans: MergedHighlight[]) => void
  /** receives the document outline items */
  onOutline?: (items: OutlineItem[]) => void
  /**
   * `true` when the outline goes stale and extraction is (re)scheduled, `false`
   * once items are delivered. Mirrors upstream's `outlineItems: [OutlineItem]?`
   * dropping to nil while the parser runs, which is what lets the navigation bar
   * tell "no outline" apart from "not parsed yet".
   */
  onOutlineExtracting?: (extracting: boolean) => void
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
  /** module of the in-flight tree-sitter request (for failure bookkeeping) */
  private lastTsModule: string | null = null
  /** module of the in-flight tree-sitter outline request (for failure bookkeeping) */
  private lastTsOutlineModule: string | null = null
  /** wasm payloads this controller's worker has already received */
  private sentCore = false
  private readonly sentGrammars = new Set<string>()
  /** outline query sources this controller's worker has already received */
  private readonly sentOutlineQueries = new Set<string>()
  /** edits accumulated since the in-flight highlight request, to map its spans forward */
  private highlightPending: ChangeDesc | null = null
  /** edits accumulated since the last posted tree-sitter request (drives `tree.edit()`) */
  private tsPending: ChangeDesc | null = null
  /** module of the tree the worker has cached, or null when a full parse is needed */
  private workerTreeModule: string | null = null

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
      if (reply.tsFailed) {
        // the tree-sitter engine could not handle this grammar: regex from now on
        if (this.lastTsModule !== null) failedModules.add(this.lastTsModule)
        this.highlightPending = null
        this.recycleWorker() // a crashed parse leaves the wasm heap suspect
        this.scheduleHighlight(0)
        return
      }
      const pending = this.highlightPending
      this.highlightPending = null
      this.deliverSpans(pending ? mapSpans(reply.spans, pending) : reply.spans)
    } else {
      if (reply.seq !== this.pendingOutlineSeq) return
      this.pendingOutlineSeq = null
      if (reply.tsFailed) {
        // the query didn't compile against this grammar (or the parse failed):
        // regex outlines from now on
        if (this.lastTsOutlineModule !== null) failedOutlineModules.add(this.lastTsOutlineModule)
        this.recycleWorker()
        this.scheduleOutline(0)
        return
      }
      this.deliverOutline(reply.outline)
    }
  }

  private deliverOutline(items: OutlineItem[]): void {
    this.options.onOutlineExtracting?.(false)
    this.options.onOutline?.(items)
  }

  /**
   * Terminates the worker and forgets what it was sent, so the next request
   * starts a fresh one (payloads are re-attached on demand).
   */
  private terminateWorker(): void {
    if (this.worker !== null) {
      this.worker.removeEventListener('message', this.onMessage)
      this.worker.terminate()
      this.worker = null
    }
    this.sentCore = false
    this.sentGrammars.clear()
    this.sentOutlineQueries.clear()
    this.workerTreeModule = null
  }

  /**
   * Terminates the worker after a tree-sitter failure — a crashed wasm parse
   * can silently corrupt the worker's heap for every later parse — and
   * re-schedules whichever requests were in flight on it.
   */
  private recycleWorker(): void {
    this.terminateWorker()
    if (this.pendingHighlightSeq !== null) {
      this.pendingHighlightSeq = null
      this.scheduleHighlight(0)
    }
    if (this.pendingOutlineSeq !== null) {
      this.pendingOutlineSeq = null
      this.scheduleOutline(0)
    }
  }

  /**
   * A worker only ever hosts ONE grammar (plus its injected companion):
   * web-tree-sitter 0.20.8 can silently corrupt parse trees when a grammar
   * loads after another grammar's query allocations. On a syntax switch the
   * worker is recycled, keeping every load ahead of every query in the fresh
   * one. `preserve` names the request being built for the new worker; the
   * sibling in-flight request (if any) died with the old worker, so it is
   * re-scheduled.
   */
  private ensureSingleModuleWorker(module: string, preserve: 'highlight' | 'outline'): void {
    const injectionModule = TREE_SITTER_INJECTIONS[module]?.module ?? null
    let foreign = false
    for (const loaded of this.sentGrammars) {
      if (loaded !== module && loaded !== injectionModule) {
        foreign = true
        break
      }
    }
    if (!foreign) return
    this.terminateWorker()
    if (preserve !== 'highlight' && this.pendingHighlightSeq !== null) {
      this.pendingHighlightSeq = null
      this.highlightPending = null
      this.scheduleHighlight(0)
    }
    if (preserve !== 'outline' && this.pendingOutlineSeq !== null) {
      this.pendingOutlineSeq = null
      this.scheduleOutline(0)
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
    if (update.view !== this.primaryView) return
    if (!update.docChanged) {
      // scrolling a windowed (large) document: refresh spans for the new
      // viewport — with the worker's cached tree this is parse-free
      if (update.viewportChanged && update.state.doc.length > FULL_PARSE_CUTOFF) {
        this.scheduleHighlight()
      }
      return
    }
    if (this.pendingHighlightSeq !== null) {
      this.highlightPending =
        this.highlightPending === null
          ? update.changes.desc
          : this.highlightPending.composeDesc(update.changes.desc)
    }
    this.tsPending =
      this.tsPending === null
        ? update.changes.desc
        : this.tsPending.composeDesc(update.changes.desc)
    this.scheduleHighlight()
    this.scheduleOutline()
  }

  /** Overrides the active syntax and re-parses (used when resolution completes or changes). */
  setSyntax(syntax: Syntax | null): void {
    if (this.syntaxOverride === syntax) return // unchanged: skip the re-parse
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
    // the outline is stale from this moment, not from when the worker is posted
    this.options.onOutlineExtracting?.(true)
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
      this.tsPending = null
      this.workerTreeModule = null
      this.deliverSpans([])
      return
    }
    const text = this.session.getText()
    const seq = ++this.seq
    this.pendingHighlightSeq = seq
    this.highlightPending = null
    this.lastTsModule = null

    let from = 0
    let to = text.length
    if (text.length > FULL_PARSE_CUTOFF && this.options.getViewport) {
      const viewport = this.options.getViewport()
      if (viewport) {
        from = Math.max(0, viewport.from - VIEWPORT_MARGIN)
        to = Math.min(text.length, viewport.to + VIEWPORT_MARGIN)
      }
    }

    // tree-sitter path (7.0 parity) when the grammar is bundled and enabled
    const module = treeSitterModuleFor(syntax.name)
    if (
      module !== null &&
      !failedModules.has(module) &&
      text.length <= TREE_SITTER_CUTOFF &&
      getSetting('usesTreeSitter')
    ) {
      void this.runTreeSitterHighlight(seq, module, text, from, to)
      return
    }
    if (module === null || failedModules.has(module)) {
      // no tree-sitter consumer for this syntax: stop accumulating deltas
      // (the toggle/cutoff cases keep them — the cached tree stays reusable)
      this.tsPending = null
      this.workerTreeModule = null
    }

    this.getWorker().postMessage({ seq, syntax, text, from, to } satisfies HighlightInMessage)
  }

  /** fetch wasm payloads (first use) and post the tree-sitter request */
  private async runTreeSitterHighlight(
    seq: number,
    module: string,
    text: string,
    from: number,
    to: number,
  ): Promise<void> {
    // a syntax switch recycles the worker (one grammar per worker; see
    // ensureSingleModuleWorker) — before the edits capture, so a fresh worker
    // gets a full parse
    this.ensureSingleModuleWorker(module, 'highlight')
    // Capture the edit deltas SYNCHRONOUSLY (before any await): they map the
    // worker's cached text to this exact snapshot. `[]` = unchanged text
    // (viewport refresh); `undefined` = no usable cache, full parse.
    let edits: ChangedRange[] | undefined
    if (this.workerTreeModule === module) {
      const captured: ChangedRange[] = []
      this.tsPending?.iterChangedRanges((fromA, toA, fromB, toB) => {
        captured.push({ fromA, toA, fromB, toB })
      })
      edits = captured
    }
    this.tsPending = null
    this.workerTreeModule = module

    const injectionModule = TREE_SITTER_INJECTIONS[module]?.module ?? null
    const needsCore = !this.sentCore
    const needsGrammar = !this.sentGrammars.has(module)
    const needsInjection = injectionModule !== null && !this.sentGrammars.has(injectionModule)
    const [core, grammar, injection] = await Promise.all([
      needsCore ? fetchGrammar('core') : Promise.resolve(null),
      needsGrammar ? fetchGrammar(module) : Promise.resolve(null),
      needsInjection ? fetchGrammar(injectionModule) : Promise.resolve(null),
    ])
    if (seq !== this.pendingHighlightSeq) {
      // superseded while fetching: the captured edits never reach the worker,
      // so its cached tree no longer lines up — force a full parse next time
      this.workerTreeModule = null
      return
    }
    if (
      (needsCore && core === null) ||
      (needsGrammar && grammar === null) ||
      (needsInjection && injection === null)
    ) {
      // grammar not bundled after all: regex, permanently
      failedModules.add(module)
      this.workerTreeModule = null
      this.scheduleHighlight(0)
      return
    }
    this.lastTsModule = module
    if (needsCore) this.sentCore = true
    if (needsGrammar) this.sentGrammars.add(module)
    if (needsInjection && injectionModule !== null) this.sentGrammars.add(injectionModule)
    this.getWorker().postMessage({
      seq,
      kind: 'tree-sitter',
      module,
      text,
      from,
      to,
      ...(edits !== undefined ? { edits } : {}),
      ...(needsCore && core ? { coreWasm: core.buffer as ArrayBuffer } : {}),
      ...(needsGrammar && grammar ? { grammarWasm: grammar.buffer as ArrayBuffer } : {}),
      ...(needsInjection && injection ? { injectionWasm: injection.buffer as ArrayBuffer } : {}),
    } satisfies HighlightInMessage)
  }

  private runOutline(): void {
    const syntax = this.resolveSyntax()
    if (syntax === null) {
      this.pendingOutlineSeq = null
      this.deliverOutline([])
      return
    }
    const text = this.session.getText()
    const seq = ++this.seq
    this.pendingOutlineSeq = seq
    this.lastTsOutlineModule = null

    // tree-sitter outline (7.0 parity): grammars with a bundled outline.scm
    // extract the jump bar from the parse tree; regex is the fallback
    const module = treeSitterModuleFor(syntax.name)
    if (
      module !== null &&
      TREE_SITTER_OUTLINE_MODULES.has(module) &&
      !failedModules.has(module) &&
      !failedOutlineModules.has(module) &&
      text.length <= TREE_SITTER_CUTOFF &&
      getSetting('usesTreeSitter')
    ) {
      void this.runTreeSitterOutline(seq, module, text)
      return
    }

    this.getWorker().postMessage({
      seq,
      kind: 'outline',
      syntax,
      text,
    } satisfies HighlightInMessage)
  }

  /** fetch the wasm/query payloads (first use) and post the tree-sitter outline request */
  private async runTreeSitterOutline(seq: number, module: string, text: string): Promise<void> {
    this.ensureSingleModuleWorker(module, 'outline')
    const injectionModule = TREE_SITTER_INJECTIONS[module]?.module ?? null
    const needsCore = !this.sentCore
    const needsGrammar = !this.sentGrammars.has(module)
    const needsInjection = injectionModule !== null && !this.sentGrammars.has(injectionModule)
    const needsQuery = !this.sentOutlineQueries.has(module)
    const [core, grammar, injection, querySource] = await Promise.all([
      needsCore ? fetchGrammar('core') : Promise.resolve(null),
      needsGrammar ? fetchGrammar(module) : Promise.resolve(null),
      needsInjection ? fetchGrammar(injectionModule) : Promise.resolve(null),
      needsQuery ? fetchOutlineQuery(module) : Promise.resolve(null),
    ])
    if (seq !== this.pendingOutlineSeq) return
    if (
      (needsCore && core === null) ||
      (needsGrammar && grammar === null) ||
      (needsInjection && injection === null) ||
      (needsQuery && querySource === null)
    ) {
      // query or grammar not bundled after all: regex outlines, permanently
      failedOutlineModules.add(module)
      this.scheduleOutline(0)
      return
    }
    this.lastTsOutlineModule = module
    if (needsCore) this.sentCore = true
    if (needsGrammar) this.sentGrammars.add(module)
    if (needsInjection && injectionModule !== null) this.sentGrammars.add(injectionModule)
    if (needsQuery) this.sentOutlineQueries.add(module)
    this.getWorker().postMessage({
      seq,
      kind: 'ts-outline',
      module,
      text,
      ...(needsQuery && querySource !== null ? { querySource } : {}),
      ...(needsCore && core ? { coreWasm: core.buffer as ArrayBuffer } : {}),
      ...(needsGrammar && grammar ? { grammarWasm: grammar.buffer as ArrayBuffer } : {}),
      ...(needsInjection && injection ? { injectionWasm: injection.buffer as ArrayBuffer } : {}),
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
    this.options.onOutlineExtracting?.(false)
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
