import { ipcMain } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type { Syntax } from '@shared/syntax/model'
import { syntaxManager } from '../userdata/SyntaxManager'
import { themeManager } from '../userdata/ThemeManager'

/**
 * IPC surface for the syntax-highlighting engine. The renderer fetches the
 * bundled syntax/theme catalog and, per document, the already-normalized
 * {@link Syntax} (simplest for the renderer — no package re-parsing) and the raw
 * theme JSON (the renderer parses it with the shared {@link parseTheme}).
 */
export function registerSyntaxHandlers(): void {
  ipcMain.handle(Invoke.syntaxList, (): string[] => syntaxManager.list())

  ipcMain.handle(Invoke.syntaxGet, (_event, payload): Syntax | null => {
    const { name } = payload as { name: string }
    return syntaxManager.get(name)
  })

  ipcMain.handle(Invoke.syntaxResolve, (_event, payload): string | null => {
    const { filename, firstLine } = payload as {
      filename?: string | null
      firstLine?: string
    }
    return syntaxManager.resolveSyntaxName({
      filename: filename ?? undefined,
      firstLine,
    })
  })

  ipcMain.handle(Invoke.themeList, (): string[] => themeManager.list())

  ipcMain.handle(Invoke.themeGet, (_event, payload): string | null => {
    const { name } = payload as { name: string }
    return themeManager.getRaw(name)
  })
}
