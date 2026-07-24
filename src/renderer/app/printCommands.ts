import { Invoke } from '@shared/ipc/channels'
import { parseTheme, type Theme } from '@shared/theme/model'
import { buildPrintHtml, type PrintColors } from '@shared/text/printHtml'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { activeMeta, activeSession } from '@renderer/app/stores/docStore'
import { getActiveView } from '@renderer/editor/activeView'
import { collectHighlightSpans } from '@renderer/editor/cm/highlightSpans'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'

/**
 * File > Print (Swift: PrintTextView + PrintPanelAccessoryController).
 * Builds a static print document from the active buffer — line numbers,
 * invisibles, and theme colors per the Print settings — and hands it to the
 * hidden print window in main.
 */

function themeColors(theme: Theme): PrintColors {
  return {
    text: theme.text,
    background: theme.background,
    invisibles: theme.invisibles,
    syntax: theme.syntax,
  }
}

async function printActiveDocument(): Promise<void> {
  const session = activeSession()
  const meta = activeMeta()
  if (!session || !meta) return

  // resolve the print theme: named theme, or the active editor theme; the
  // classic "Black and White" choice prints uncolored
  const printThemeName = getSetting('printTheme')
  let colors: PrintColors | null = null
  const themeName =
    printThemeName && printThemeName !== 'Black and White'
      ? printThemeName
      : printThemeName === null
        ? useSyntaxThemeStore.getState().activeTheme
        : null
  if (themeName !== null) {
    const raw = (await cotInvoke(Invoke.themeGet, { name: themeName })) as string | null
    if (raw !== null) {
      try {
        colors = themeColors(parseTheme(themeName, raw))
      } catch {
        colors = null
      }
    }
  }

  const html = buildPrintHtml({
    text: session.getText(),
    documentName: meta.displayName,
    filePath: meta.path,
    syntaxName: meta.syntaxName,
    modifiedAt: meta.modifiedAt,
    fontFamily: getSetting('monospacedFontName'),
    fontSize: getSetting('printFontSize'),
    lineHeight: getSetting('lineHeight'),
    tabWidth: getSetting('tabWidth'),
    printsLineNumbers: getSetting('printsLineNumbers'),
    printsInvisibles: getSetting('printsInvisibles'),
    colors,
    printsBackground: getSetting('printBackground'),
    printsHeaderAndFooter: getSetting('printHeaderAndFooter'),
    primaryHeader: getSetting('primaryHeaderContent'),
    primaryHeaderAlignment: getSetting('primaryHeaderAlignment'),
    secondaryHeader: getSetting('secondaryHeaderContent'),
    secondaryHeaderAlignment: getSetting('secondaryHeaderAlignment'),
    primaryFooter: getSetting('primaryFooterContent'),
    primaryFooterAlignment: getSetting('primaryFooterAlignment'),
    secondaryFooter: getSetting('secondaryFooterContent'),
    secondaryFooterAlignment: getSetting('secondaryFooterAlignment'),
    spans: collectHighlightSpans(getActiveView()),
  })

  await cotInvoke(Invoke.appPrintHtml, { html })
}

export function registerPrintCommands(): () => void {
  return registerCommands({
    [Cmd.file.print]: {
      run: () => void printActiveDocument(),
      isEnabled: () => activeMeta() !== null,
    },
  })
}
