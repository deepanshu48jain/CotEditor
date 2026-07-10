import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { EditorSelection } from '@codemirror/state'
import type { FileDropItem } from '@shared/settings/types'
import { fileDropItemFor, renderFileDrop, type DroppedFileInfo } from '@shared/text/snippet'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'

/**
 * File-drop insertion (Swift: EditorTextView+FileDrop): dropping files onto
 * the editor inserts text built from the matching file-drop rule's format.
 * Files with no matching rule fall back to inserting their path. The drop
 * position follows the pointer, like the native text view.
 */

export interface FileDropContext {
  getItems: () => FileDropItem[]
  getSyntaxName: () => string | null
  getDocumentPath: () => string | null
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'])

function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : ''
}

/** natural size of an image file (via the preview IPC), or null */
async function imageSize(path: string): Promise<{ width: number; height: number } | null> {
  const dataUrl = (await cotInvoke(Invoke.folderReadImage, { path })) as string | null
  if (dataUrl === null) return null
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => resolve(null)
    image.src = dataUrl
  })
}

async function buildInsertion(context: FileDropContext, path: string): Promise<string> {
  const ext = extensionOf(path)
  const item = fileDropItemFor(context.getItems(), ext, context.getSyntaxName())
  if (!item) return path
  const info: DroppedFileInfo = {
    path,
    documentPath: context.getDocumentPath(),
  }
  // probe dimensions only when the format actually asks for them
  if (/<<<IMAGE(WIDTH|HEIGHT)>>>/.test(item.format) && IMAGE_EXTENSIONS.has(ext.toLowerCase())) {
    const size = await imageSize(path)
    if (size) {
      info.imageWidth = size.width
      info.imageHeight = size.height
    }
  }
  return renderFileDrop(item.format, info)
}

export function fileDropExtension(context: FileDropContext): Extension {
  return EditorView.domEventHandlers({
    drop: (event, view) => {
      const files = event.dataTransfer?.files
      if (!files || files.length === 0) return false
      if (view.state.readOnly) return true

      const bridge = (window as unknown as { cot?: { pathForFile?: (f: File) => string } }).cot
      if (!bridge?.pathForFile) return false
      const paths: string[] = []
      for (const file of files) {
        try {
          const path = bridge.pathForFile(file)
          if (path) paths.push(path)
        } catch {
          // synthetic File without a backing path: skip
        }
      }
      if (paths.length === 0) return false

      event.preventDefault()
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
      void Promise.all(paths.map((path) => buildInsertion(context, path))).then((parts) => {
        const text = parts.join('\n')
        view.dispatch({
          changes: { from: pos, to: pos, insert: text },
          selection: EditorSelection.cursor(pos + text.length),
          scrollIntoView: true,
          userEvent: 'input.drop',
        })
        view.focus()
      })
      return true
    },
  })
}
