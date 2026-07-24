import { EditorSelection, type Extension } from '@codemirror/state'
import { EditorView, lineNumbers, type BlockInfo } from '@codemirror/view'

/**
 * The line-number gutter with macOS-ruler whole-line selection.
 *
 * A mousedown on a line number selects that whole line (from the line start to
 * the start of the next line, clamped at the document end). A window-level drag
 * extends the selection by whole lines, anchored at the initially clicked line;
 * dragging above the anchor reverses anchor/head so the caret leads upward, as
 * CotEditor's ruler does.
 */

/**
 * Selection spanning from the anchor line through the head line (whole lines).
 * Anchor and head are reversed when the head is above the anchor so the moving
 * end stays at the top of the range.
 */
function lineSelection(view: EditorView, anchorLine: number, headLine: number): EditorSelection {
  const doc = view.state.doc
  const low = Math.min(anchorLine, headLine)
  const high = Math.max(anchorLine, headLine)
  const blockStart = doc.line(low).from
  // start of the line after `high`, i.e. include the trailing line ending;
  // the last line has none, so clamp to the document end
  const blockEnd = high < doc.lines ? doc.line(high + 1).from : doc.length
  const dragUp = headLine < anchorLine
  return EditorSelection.single(
    dragUp ? blockEnd : blockStart,
    dragUp ? blockStart : blockEnd,
  )
}

/** The 1-based document line under the pointer (clamped; never null). */
function lineNumberAtEvent(view: EditorView, event: MouseEvent): number {
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
  return view.state.doc.lineAt(pos).number
}

function mousedown(view: EditorView, line: BlockInfo, event: Event): boolean {
  const mouseEvent = event as MouseEvent
  if (mouseEvent.button !== 0) return false

  const anchorLine = view.state.doc.lineAt(line.from).number
  view.dispatch({ selection: lineSelection(view, anchorLine, anchorLine), userEvent: 'select' })
  view.focus()

  const onMove = (moveEvent: MouseEvent): void => {
    const headLine = lineNumberAtEvent(view, moveEvent)
    view.dispatch({
      selection: lineSelection(view, anchorLine, headLine),
      scrollIntoView: true,
      userEvent: 'select',
    })
  }
  const onUp = (): void => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)

  // suppress CM's own gutter handling (which would place a caret)
  mouseEvent.preventDefault()
  return true
}

/** The line-number gutter with whole-line click/drag selection. */
export function selectableLineNumbers(): Extension {
  return lineNumbers({ domEventHandlers: { mousedown } })
}
