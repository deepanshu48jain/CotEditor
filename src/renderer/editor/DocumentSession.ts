import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  Text,
  Transaction,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state'
import { notifyDocumentChange } from './docChanges'

/**
 * One session per document. CM6 cannot share an EditorState between views, so
 * the session owns the authoritative document text and a single undo stack;
 * every split pane holds its own EditorState kept in sync through the session
 * (mirrors CotEditor's one-NSUndoManager-per-document semantics).
 */

/** marks transactions replayed into sibling panes / undo-redo applications */
export const syncAnnotation = Annotation.define<boolean>()

const TYPING_COALESCE_MS = 500

interface UndoEntry {
  /** applies to the CURRENT doc, producing the older doc */
  inverse: ChangeSet
  /** selection to restore in the origin pane after undoing */
  selectionBefore: EditorSelection
  originPaneId: string
  time: number
  /** userEvent of the forward edit; typing entries coalesce */
  userEvent: string | null
}

export interface PaneHandle {
  id: string
  /** replay a change coming from another pane or from undo/redo */
  applySync: (spec: TransactionSpec) => void
  /** current selection of this pane (for undo bookkeeping) */
  getSelection: () => EditorSelection
  setSelection: (selection: EditorSelection) => void
  focus: () => void
}

export interface DocumentSessionEvents {
  onDocChanged?: (session: DocumentSession) => void
  onDirtyChanged?: (dirty: boolean) => void
}

export class DocumentSession {
  readonly docId: string
  private text: Text
  private savedText: Text
  private undoStack: UndoEntry[] = []
  private redoStack: UndoEntry[] = []
  private panes = new Map<string, PaneHandle>()
  private events: DocumentSessionEvents
  private dirty = false
  /** bumps on every content change; used to invalidate async parse/count results */
  version = 0

  constructor(docId: string, initialText: string, events: DocumentSessionEvents = {}) {
    this.docId = docId
    this.text = Text.of(initialText.split('\n'))
    this.savedText = this.text
    this.events = events
  }

  get doc(): Text {
    return this.text
  }

  get isDirty(): boolean {
    return this.dirty
  }

  getText(): string {
    return this.text.toString()
  }

  registerPane(handle: PaneHandle): () => void {
    this.panes.set(handle.id, handle)
    return () => {
      if (this.panes.get(handle.id) === handle) this.panes.delete(handle.id)
    }
  }

  paneCount(): number {
    return this.panes.size
  }

  /**
   * Called from a pane's dispatch wrapper AFTER the transaction was applied
   * locally. Ignores sync-annotated transactions (they originate here).
   */
  applyFromPane(paneId: string, tr: Transaction): void {
    if (!tr.docChanged || tr.annotation(syncAnnotation)) return

    const inverse = tr.changes.invert(tr.startState.doc)
    const userEvent = tr.annotation(Transaction.userEvent) ?? null
    const now = Date.now()

    const last = this.undoStack[this.undoStack.length - 1]
    const coalesce =
      last !== undefined &&
      userEvent !== null &&
      userEvent.startsWith('input.type') &&
      userEvent === last.userEvent &&
      last.originPaneId === paneId &&
      now - last.time < TYPING_COALESCE_MS

    if (coalesce && last) {
      // combined inverse: undo this change first, then the earlier ones
      last.inverse = inverse.compose(last.inverse)
      last.time = now
    } else {
      this.undoStack.push({
        inverse,
        selectionBefore: tr.startState.selection,
        originPaneId: paneId,
        time: now,
        userEvent,
      })
    }
    this.redoStack = []

    this.text = tr.newDoc
    this.version++
    notifyDocumentChange(this.docId, tr.changes, this.text.length)

    // replay into sibling panes
    for (const [id, pane] of this.panes) {
      if (id === paneId) continue
      pane.applySync({
        changes: tr.changes,
        annotations: [syncAnnotation.of(true), Transaction.addToHistory.of(false)],
      })
    }

    this.updateDirty()
    this.events.onDocChanged?.(this)
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  undo(focusedPaneId?: string): boolean {
    const entry = this.undoStack.pop()
    if (!entry) return false
    this.applyHistoryEntry(entry, this.redoStack, focusedPaneId)
    return true
  }

  redo(focusedPaneId?: string): boolean {
    const entry = this.redoStack.pop()
    if (!entry) return false
    this.applyHistoryEntry(entry, this.undoStack, focusedPaneId)
    return true
  }

  /**
   * Ends the current typing group so later keystrokes never merge across an
   * undo/redo or save boundary (CotEditor calls breakUndoCoalescing() on save).
   */
  private breakCoalescing(): void {
    const last = this.undoStack[this.undoStack.length - 1]
    if (last) last.userEvent = null
  }

  private applyHistoryEntry(
    entry: UndoEntry,
    oppositeStack: UndoEntry[],
    focusedPaneId: string | undefined,
  ): void {
    this.breakCoalescing()
    const changes = entry.inverse
    const selectionNow =
      this.panes.get(entry.originPaneId)?.getSelection() ??
      this.panes.get(focusedPaneId ?? '')?.getSelection() ??
      EditorSelection.single(0)

    oppositeStack.push({
      inverse: changes.invert(this.text),
      selectionBefore: selectionNow,
      originPaneId: entry.originPaneId,
      time: Date.now(),
      userEvent: null,
    })

    this.text = changes.apply(this.text)
    this.version++
    notifyDocumentChange(this.docId, changes, this.text.length)

    for (const pane of this.panes.values()) {
      pane.applySync({
        changes,
        annotations: [syncAnnotation.of(true), Transaction.addToHistory.of(false)],
      })
    }

    // restore the recorded selection in the origin pane (or the focused one)
    const target =
      this.panes.get(entry.originPaneId) ?? (focusedPaneId ? this.panes.get(focusedPaneId) : undefined)
    if (target) {
      const clamped = clampSelection(entry.selectionBefore, this.text.length)
      target.setSelection(clamped)
      target.focus()
    }

    this.updateDirty()
    this.events.onDocChanged?.(this)
  }

  /** replace the whole buffer (revert, reinterpret, multi-file replace); undoable */
  replaceAll(newText: string, originPaneId = 'session'): void {
    if (newText === this.text.toString()) return
    const changes = ChangeSet.of(
      { from: 0, to: this.text.length, insert: newText },
      this.text.length,
    )
    const inverse = changes.invert(this.text)
    this.undoStack.push({
      inverse,
      selectionBefore:
        this.panes.values().next().value?.getSelection() ?? EditorSelection.single(0),
      originPaneId,
      time: Date.now(),
      userEvent: null,
    })
    this.redoStack = []
    this.text = changes.apply(this.text)
    this.version++
    notifyDocumentChange(this.docId, changes, this.text.length)
    for (const pane of this.panes.values()) {
      pane.applySync({
        changes,
        annotations: [syncAnnotation.of(true), Transaction.addToHistory.of(false)],
      })
    }
    this.updateDirty()
    this.events.onDocChanged?.(this)
  }

  /** mark the current content as the on-disk state */
  markSaved(): void {
    this.savedText = this.text
    this.breakCoalescing()
    this.updateDirty()
  }

  /** state for a new pane joining this session */
  createPaneState(extensions: Extension[]): EditorState {
    return EditorState.create({ doc: this.text, extensions })
  }

  private updateDirty(): void {
    const dirty = !this.text.eq(this.savedText)
    if (dirty !== this.dirty) {
      this.dirty = dirty
      this.events.onDirtyChanged?.(dirty)
    }
  }
}

function clampSelection(selection: EditorSelection, docLength: number): EditorSelection {
  const ranges = selection.ranges.map((range) =>
    EditorSelection.range(
      Math.min(range.anchor, docLength),
      Math.min(range.head, docLength),
    ),
  )
  return EditorSelection.create(ranges, selection.mainIndex < ranges.length ? selection.mainIndex : 0)
}
