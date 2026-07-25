import { Invoke } from '@shared/ipc/channels'
import { parseTheme, type Theme } from '@shared/theme/model'
import { BLACK_AND_WHITE, type PrintColors, type PrintSpan } from '@shared/text/printHtml'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { activeMeta, activeSession } from '@renderer/app/stores/docStore'
import { getActiveView } from '@renderer/editor/activeView'
import { collectHighlightSpans } from '@renderer/editor/cm/highlightSpans'
import { resolveEditorFontOptions } from '@renderer/editor/EditorPane'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { showPrintPanel } from '@renderer/panels/PrintPanel'

/**
 * File > Print (Swift: Document.printOperation(withSettings:)).
 *
 * The command only snapshots what the *document* contributes to a print job —
 * text, syntax spans, the editor's font, and the per-job line-number/invisibles
 * seeds — then hands it to the print panel. The panel owns the print settings,
 * the live preview, and the render/print/save calls, mirroring how AppKit's
 * print panel owns NSPrintInfo while the document only seeds it.
 */

/** Everything a print job takes from the document, fixed at the moment Print is invoked. */
export interface PrintDocumentSource {
  text: string
  documentName: string
  filePath: string | null
  syntaxName: string | null
  /** epoch ms of the last save, for the Last Modified Date field */
  modifiedAt: number | null
  /** the font the editor actually renders this document with (Swift: viewController.font) */
  fontFamily: string
  lineHeight: number
  tabWidth: number
  /**
   * Seeded from the document's current view state, not from a stored default —
   * Swift sets `printInfo[.printsLineNumbers] = viewController.showsLineNumber`.
   */
  printsLineNumbers: boolean
  /** Swift: `printInfo[.printsInvisibles] = viewController.showsInvisibles` */
  printsInvisibles: boolean
  spans: readonly PrintSpan[]
}

function themeColors(theme: Theme): PrintColors {
  return {
    text: theme.text,
    background: theme.background,
    invisibles: theme.invisibles,
    syntax: theme.syntax,
  }
}

/**
 * Resolve a Color pop-up choice to print colors, or null for uncolored output.
 *
 * Swift resolves the selection with
 * `themeName.flatMap { try? ThemeManager.shared.setting(name: $0) }`, so a name
 * that is not installed falls back to nil — i.e. Black and White — rather than
 * erroring.
 */
export async function loadPrintColors(themeName: string): Promise<PrintColors | null> {
  if (themeName === BLACK_AND_WHITE) return null
  const raw = (await cotInvoke(Invoke.themeGet, { name: themeName })) as string | null
  if (raw === null) return null
  try {
    return themeColors(parseTheme(themeName, raw))
  } catch {
    return null
  }
}

/**
 * The Color pop-up's initial selection (Swift: `defaults[.printTheme] ??
 * ThemeManager.shared.userDefaultSettingName(inDarkMode:)`). The store's
 * `activeTheme` is already that appearance-resolved name — it runs the setting
 * through `resolveThemeName` with the window's effective appearance and
 * `pinsThemeAppearance`.
 */
export function defaultPrintThemeName(): string {
  return getSetting('printTheme') ?? useSyntaxThemeStore.getState().activeTheme
}

/** Snapshot the active document, or null when no document is frontmost. */
async function collectPrintSource(): Promise<PrintDocumentSource | null> {
  const session = activeSession()
  const meta = activeMeta()
  if (!session || !meta) return null

  // the print font is the editor font at the print size, so resolve the same
  // mode-aware font profile the editor renders with instead of assuming the
  // monospaced one (Swift: `printView.font = viewController.font?.withSize(…)`)
  const syntax = meta.syntaxName
    ? await useSyntaxThemeStore.getState().getSyntax(meta.syntaxName)
    : null
  const font = resolveEditorFontOptions(useSettingsStore.getState().settings, syntax)

  return {
    text: session.getText(),
    documentName: meta.displayName,
    filePath: meta.path,
    syntaxName: meta.syntaxName,
    modifiedAt: meta.modifiedAt,
    fontFamily: font.fontName,
    lineHeight: font.lineHeight,
    tabWidth: getSetting('tabWidth'),
    printsLineNumbers: getSetting('showLineNumbers'),
    printsInvisibles: getSetting('showInvisibles'),
    spans: collectHighlightSpans(getActiveView()),
  }
}

async function printActiveDocument(): Promise<void> {
  const source = await collectPrintSource()
  if (source === null) return
  showPrintPanel(source)
}

export function registerPrintCommands(): () => void {
  return registerCommands({
    [Cmd.file.print]: {
      run: () => void printActiveDocument(),
      isEnabled: () => activeMeta() !== null,
    },
    // Upstream's Page Setup opens NSPageLayout, a paper/orientation/scale sheet
    // separate from the print dialog. Those three controls live in the print
    // panel here, so Page Setup raises the same panel rather than a sheet that
    // would duplicate them.
    [Cmd.file.pageSetup]: {
      run: () => void printActiveDocument(),
      isEnabled: () => activeMeta() !== null,
    },
  })
}
