import { Invoke } from '@shared/ipc/channels'
import { parseTheme, type Theme } from '@shared/theme/model'
import { buildPrintHtml, type PrintColors, type PrintSpan } from '@shared/text/printHtml'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { activeMeta, activeSession } from '@renderer/app/stores/docStore'
import { getActiveView } from '@renderer/editor/activeView'
import { highlightField } from '@renderer/editor/cm/highlightField'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'

/**
 * File > Print (Swift: PrintTextView + PrintPanelAccessoryController).
 * Builds a static print document from the active buffer — line numbers,
 * invisibles, and theme colors per the Print settings — and hands it to the
 * hidden print window in main.
 */

/** current whole-document syntax spans from the focused view's decoration set */
function collectSpans(): PrintSpan[] {
  const view = getActiveView()
  if (!view) return []
  const spans: PrintSpan[] = []
  try {
    const decorations = view.state.field(highlightField)
    const iter = decorations.iter()
    while (iter.value !== null) {
      const className = (iter.value.spec as { class?: string }).class ?? ''
      const match = /cm-cot-([a-z]+)/.exec(className)
      if (match?.[1]) spans.push({ from: iter.from, to: iter.to, type: match[1] })
      iter.next()
    }
  } catch {
    // view without the highlight field (plain text): print uncolored
  }
  return spans
}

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
    spans: collectSpans(),
  })

  await cotInvoke(Invoke.appPrintHtml, { html, printBackground: getSetting('printBackground') })
}

export function registerPrintCommands(): () => void {
  return registerCommands({
    [Cmd.file.print]: {
      run: () => void printActiveDocument(),
      isEnabled: () => activeMeta() !== null,
    },
  })
}
