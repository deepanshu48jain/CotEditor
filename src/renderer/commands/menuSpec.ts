import type {
  AcceleratorString,
  DynamicMenuId,
  MenuDynamicNode,
  MenuHeadingNode,
  MenuItemNode,
  MenuNode,
  MenuSeparatorNode,
  MenuSubmenuNode,
  TopLevelMenu,
} from './types'
import { Cmd } from './commandIds'

/**
 * Menu bar spec ported from CotEditor's Main.storyboard (macOS ground truth).
 *
 * Modifier mapping:
 * - Cmd -> Ctrl, Option -> Alt, macOS Control -> Alt (Control+Cmd -> Alt+Ctrl).
 * - macOS has two modifiers (Option and Control) that both collapse onto the
 *   single Windows Alt once Cmd has taken Ctrl, so a few upstream chords
 *   collide. Where they do, the Option+Cmd form keeps Alt+Ctrl and the
 *   Control+Cmd form drops to plain Alt: Text ▸ Lines ▸ Move Up/Down
 *   (Control+Cmd+Arrow upstream) is Alt+Arrow so Find ▸ Select Previous/Next
 *   Outline Item (Option+Cmd+Arrow upstream) can stay Alt+Ctrl+Arrow. Alt+Arrow
 *   is also the platform-native "move line" chord on Windows.
 *
 * Deliberate substitutions (no faithful Windows equivalent):
 * - Full screen is F11 (upstream Control+Cmd+F); Complete is Ctrl+Space
 *   (upstream Option+Escape, which Windows reserves for window switching).
 * - Edit ▸ Delete keeps no accelerator (upstream Cmd+Backspace): Ctrl+Backspace
 *   is "delete previous word" everywhere on Windows.
 * - Edit ▸ Insert Backslash keeps no accelerator: upstream binds Cmd+¥, a JIS
 *   key Windows keyboards do not have.
 *
 * Omitted upstream items with no Windows counterpart: Services / Hide CotEditor
 * / Hide Others / Show All, Insert from iPhone or iPad, the native Spelling and
 * Grammar submenu, the native Substitutions toggles (Show Substitutions, Smart
 * Copy/Paste, Smart Quotes, Smart Dashes, Text Replacement), and Help ▸
 * CotEditor Scripting Guide (AppleScript). 'Show in Finder' becomes 'Show in
 * Explorer'. Edit ▸ Speech is kept (Web Speech synthesis stands in for
 * NSSpeechSynthesizer).
 *
 * The one Windows-only addition: File ▸ Open Folder… — upstream's single Open…
 * sets `canChooseDirectories = true`, and a native Windows dialog can pick
 * files or directories but not both, so the one command is split in two.
 * Nothing else is added: Folder Find is reached through View ▸ Sidebar ▸ Folder
 * Find alone (upstream has no Find ▸ Find in Folder), and the Script menu ends
 * at Open Scripts Folder because a watcher keeps the list fresh, exactly like
 * upstream's ScriptManager.
 */

const item = (command: string): MenuItemNode => ({ type: 'item', command })
const submenu = (title: string, items: MenuNode[]): MenuSubmenuNode => ({
  type: 'submenu',
  title,
  items,
})
const dynamic = (id: DynamicMenuId, inline = false): MenuDynamicNode => ({
  type: 'dynamic',
  id,
  inline,
})
const heading = (title: string): MenuHeadingNode => ({ type: 'heading', title })
const separator: MenuSeparatorNode = { type: 'separator' }

export const MENU_SPEC: TopLevelMenu[] = [
  {
    id: 'app',
    title: 'CotEditor',
    items: [
      item(Cmd.app.about),
      separator,
      item(Cmd.app.settings),
      separator,
      item(Cmd.app.quit),
    ],
  },
  {
    id: 'file',
    title: 'File',
    items: [
      item(Cmd.file.new),
      item(Cmd.file.newWindow),
      item(Cmd.file.newTab),
      separator,
      item(Cmd.file.open),
      item(Cmd.file.openFolder),
      dynamic('recentDocuments'),
      separator,
      item(Cmd.file.close),
      item(Cmd.file.save),
      item(Cmd.file.saveAs),
      item(Cmd.file.duplicate),
      item(Cmd.file.rename),
      item(Cmd.file.moveTo),
      // upstream ships both forms; which one is visible follows the autosave
      // setting (the commands' isVisible), not the menu structure. The two are
      // distinct ids (same behavior) so each can carry its own visibility.
      item(Cmd.file.revert),
      submenu('Revert To', [
        item(Cmd.file.revertToSaved),
        separator,
        item(Cmd.file.browseVersions),
      ]),
      separator,
      item(Cmd.file.showInExplorer),
      item(Cmd.file.copyPath),
      item(Cmd.file.share),
      separator,
      item(Cmd.file.exportSettings),
      item(Cmd.file.importSettings),
      separator,
      item(Cmd.file.pageSetup),
      item(Cmd.file.print),
    ],
  },
  {
    id: 'edit',
    title: 'Edit',
    items: [
      item(Cmd.edit.undo),
      item(Cmd.edit.redo),
      separator,
      item(Cmd.edit.cut),
      item(Cmd.edit.copy),
      item(Cmd.edit.copyWithStyle),
      item(Cmd.edit.paste),
      item(Cmd.edit.pasteExactly),
      item(Cmd.edit.delete),
      submenu('Select', [
        item(Cmd.edit.selectAll),
        item(Cmd.edit.selectLine),
        item(Cmd.edit.selectWord),
        item(Cmd.edit.selectEnclosingSymbols),
        separator,
        item(Cmd.edit.selectColumnUp),
        item(Cmd.edit.selectColumnDown),
        separator,
        item(Cmd.edit.splitSelectionByLines),
      ]),
      separator,
      item(Cmd.edit.complete),
      separator,
      item(Cmd.edit.insertBackslash),
      item(Cmd.edit.insertYenMark),
      item(Cmd.edit.insertUnicodeCodePoint),
      separator,
      submenu('Substitutions', [
        item(Cmd.edit.replaceQuotes),
        item(Cmd.edit.straightenQuotes),
        item(Cmd.edit.replaceDashes),
        item(Cmd.edit.replaceText),
      ]),
      submenu('Speech', [item(Cmd.edit.startSpeaking), item(Cmd.edit.stopSpeaking)]),
    ],
  },
  {
    id: 'format',
    title: 'Format',
    items: [
      dynamic('lineEndings'),
      dynamic('encodings'),
      dynamic('syntaxes'),
      item(Cmd.format.resetSyntaxAnalysis),
      separator,
      submenu('Font', [
        item(Cmd.format.showFonts),
        separator,
        heading('Font Type'),
        item(Cmd.format.fontStandard),
        item(Cmd.format.fontMonospaced),
        separator,
        item(Cmd.format.fontBigger),
        item(Cmd.format.fontSmaller),
        item(Cmd.format.fontReset),
        separator,
        item(Cmd.format.toggleAntialias),
        item(Cmd.format.toggleLigatures),
      ]),
      dynamic('themes'),
      separator,
      submenu('Tab Width', [
        item(Cmd.format.tabWidth2),
        item(Cmd.format.tabWidth4),
        item(Cmd.format.tabWidth8),
        item(Cmd.format.tabWidthCustom),
        separator,
        item(Cmd.format.toggleAutoTabExpand),
      ]),
      item(Cmd.format.showInvisibles),
      item(Cmd.format.showIndentGuides),
      item(Cmd.format.showPageGuide),
      separator,
      submenu('Writing Direction', [
        heading('Orientation'),
        item(Cmd.format.orientationHorizontal),
        item(Cmd.format.orientationVertical),
        separator,
        heading('Direction'),
        item(Cmd.format.directionLtr),
        item(Cmd.format.directionRtl),
      ]),
      item(Cmd.format.wrapLines),
      separator,
      item(Cmd.format.preventEditing),
    ],
  },
  {
    id: 'view',
    title: 'View',
    items: [
      item(Cmd.view.showTabBar),
      item(Cmd.view.toggleToolbar),
      item(Cmd.view.customizeToolbar),
      separator,
      item(Cmd.view.showQuickActions),
      separator,
      submenu('Sidebar', [
        item(Cmd.view.showFileBrowser),
        item(Cmd.view.showFolderFinder),
        separator,
        item(Cmd.view.toggleSidebar),
      ]),
      submenu('Inspector', [
        item(Cmd.view.showDocumentInspector),
        item(Cmd.view.showOutlineInspector),
        item(Cmd.view.showWarningsInspector),
        separator,
        item(Cmd.view.toggleInspector),
      ]),
      separator,
      item(Cmd.view.showNavigationBar),
      item(Cmd.view.showLineNumbers),
      item(Cmd.view.showStatusBar),
      separator,
      item(Cmd.view.focusNextEditor),
      item(Cmd.view.focusPreviousEditor),
      item(Cmd.view.splitEditor),
      item(Cmd.view.closeSplitEditor),
      item(Cmd.view.toggleSplitOrientation),
      separator,
      item(Cmd.view.toggleFullscreen),
    ],
  },
  {
    id: 'text',
    title: 'Text',
    items: [
      dynamic('snippets'),
      submenu('Comment', [
        item(Cmd.text.toggleComment),
        separator,
        item(Cmd.text.inlineComment),
        item(Cmd.text.blockComment),
        item(Cmd.text.uncomment),
      ]),
      submenu('Indentation', [
        item(Cmd.text.shiftRight),
        item(Cmd.text.shiftLeft),
        separator,
        item(Cmd.text.convertIndentationToSpaces),
        item(Cmd.text.convertIndentationToTabs),
      ]),
      submenu('Surround Selection With', [
        item(Cmd.text.surroundSingleQuotes),
        item(Cmd.text.surroundDoubleQuotes),
        item(Cmd.text.surroundParentheses),
        item(Cmd.text.surroundBraces),
        item(Cmd.text.surroundBrackets),
        separator,
        item(Cmd.text.surroundCustom),
      ]),
      item(Cmd.text.trimTrailingWhitespace),
      separator,
      submenu('Lines', [
        item(Cmd.text.moveLineUp),
        item(Cmd.text.moveLineDown),
        separator,
        item(Cmd.text.sortLines),
        item(Cmd.text.sortLinesByPattern),
        item(Cmd.text.reverseLines),
        item(Cmd.text.shuffleLines),
        item(Cmd.text.deleteDuplicateLines),
        separator,
        item(Cmd.text.duplicateLine),
        item(Cmd.text.deleteLine),
        item(Cmd.text.joinLines),
      ]),
      separator,
      submenu('Transformations', [
        item(Cmd.text.makeUpperCase),
        item(Cmd.text.makeLowerCase),
        item(Cmd.text.capitalize),
        item(Cmd.text.convertToFullWidth),
        item(Cmd.text.convertToHalfWidth),
        item(Cmd.text.convertAlphanumericToFullWidth),
        item(Cmd.text.convertAlphanumericToHalfWidth),
        separator,
        item(Cmd.text.urlEncode),
        item(Cmd.text.urlDecode),
      ]),
      dynamic('unicodeNormalization'),
      separator,
      item(Cmd.text.inspectCharacter),
      item(Cmd.text.advancedCharacterCount),
      item(Cmd.text.editColorCode),
    ],
  },
  {
    id: 'find',
    title: 'Find',
    items: [
      item(Cmd.find.find),
      item(Cmd.find.findNext),
      item(Cmd.find.findPrevious),
      item(Cmd.find.findAll),
      item(Cmd.find.selectAllMatches),
      separator,
      item(Cmd.find.useSelectionForFind),
      item(Cmd.find.useSelectionForReplace),
      item(Cmd.find.jumpToSelection),
      separator,
      item(Cmd.find.replace),
      item(Cmd.find.replaceAndFindNext),
      item(Cmd.find.replaceAll),
      dynamic('multipleReplace'),
      separator,
      item(Cmd.find.highlightAll),
      item(Cmd.find.removeHighlights),
      separator,
      item(Cmd.find.openOutlineMenu),
      item(Cmd.find.selectPreviousOutlineItem),
      item(Cmd.find.selectNextOutlineItem),
      separator,
      item(Cmd.find.gotoLine),
    ],
  },
  {
    id: 'scripts',
    // upstream titles the menu 'Script' (singular)
    title: 'Script',
    items: [
      dynamic('scripts', true),
      separator,
      item(Cmd.scripts.openFolder),
    ],
  },
  {
    id: 'window',
    title: 'Window',
    items: [
      item(Cmd.window.minimize),
      item(Cmd.window.zoom),
      item(Cmd.window.keepOnTop),
      separator,
      item(Cmd.window.bringAllToFront),
      separator,
      item(Cmd.window.console),
      separator,
      dynamic('windows', true),
    ],
  },
  {
    id: 'help',
    title: 'Help',
    items: [
      item(Cmd.help.help),
      separator,
      item(Cmd.help.whatsNew),
      item(Cmd.help.releaseNotes),
      separator,
      item(Cmd.help.createIssueReport),
      item(Cmd.help.reportIssue),
      item(Cmd.help.website),
    ],
  },
]

/** Default accelerator per command id (storyboard keyEquivalents, adapted per the header note). */
export const COMMAND_ACCELERATORS: Record<string, AcceleratorString> = {
  [Cmd.app.settings]: 'Ctrl+Comma',
  [Cmd.app.quit]: 'Ctrl+Q',

  [Cmd.file.new]: 'Ctrl+N',
  [Cmd.file.newWindow]: 'Ctrl+Shift+N',
  [Cmd.file.newTab]: 'Ctrl+T',
  [Cmd.file.open]: 'Ctrl+O',
  [Cmd.file.openFolder]: 'Alt+Ctrl+O',
  [Cmd.file.close]: 'Ctrl+W',
  [Cmd.file.save]: 'Ctrl+S',
  [Cmd.file.saveAs]: 'Ctrl+Shift+S',
  [Cmd.file.pageSetup]: 'Ctrl+Shift+P',
  [Cmd.file.print]: 'Ctrl+P',

  [Cmd.edit.undo]: 'Ctrl+Z',
  [Cmd.edit.redo]: 'Ctrl+Shift+Z',
  [Cmd.edit.cut]: 'Ctrl+X',
  [Cmd.edit.copy]: 'Ctrl+C',
  [Cmd.edit.copyWithStyle]: 'Ctrl+Shift+C',
  [Cmd.edit.paste]: 'Ctrl+V',
  [Cmd.edit.pasteExactly]: 'Alt+Ctrl+V',
  [Cmd.edit.selectAll]: 'Ctrl+A',
  [Cmd.edit.selectLine]: 'Ctrl+Shift+A',
  [Cmd.edit.selectWord]: 'Ctrl+D',
  [Cmd.edit.selectColumnUp]: 'Alt+Shift+ArrowUp',
  [Cmd.edit.selectColumnDown]: 'Alt+Shift+ArrowDown',
  [Cmd.edit.splitSelectionByLines]: 'Alt+Shift+L',
  [Cmd.edit.complete]: 'Ctrl+Space',
  [Cmd.edit.insertYenMark]: 'Ctrl+Y',

  [Cmd.format.resetSyntaxAnalysis]: 'Alt+Ctrl+R',
  [Cmd.format.fontBigger]: 'Ctrl+Plus',
  [Cmd.format.fontSmaller]: 'Ctrl+Minus',
  [Cmd.format.fontReset]: 'Ctrl+0',

  [Cmd.view.showTabBar]: 'Ctrl+Shift+T',
  [Cmd.view.toggleToolbar]: 'Alt+Ctrl+T',
  [Cmd.view.showQuickActions]: 'Ctrl+K',
  [Cmd.view.showFileBrowser]: 'Alt+Ctrl+1',
  [Cmd.view.showFolderFinder]: 'Alt+Ctrl+2',
  [Cmd.view.toggleSidebar]: 'Alt+Ctrl+S',
  [Cmd.view.toggleInspector]: 'Ctrl+I',
  [Cmd.view.focusNextEditor]: 'Alt+Backquote',
  [Cmd.view.focusPreviousEditor]: 'Alt+Shift+Backquote',
  [Cmd.view.toggleFullscreen]: 'F11',

  [Cmd.text.toggleComment]: 'Ctrl+Slash',
  [Cmd.text.shiftRight]: 'Ctrl+BracketRight',
  [Cmd.text.shiftLeft]: 'Ctrl+BracketLeft',
  // upstream: Cmd+' / Cmd+" / Cmd+( — the shifted forms of the same physical keys
  [Cmd.text.surroundSingleQuotes]: 'Ctrl+Quote',
  [Cmd.text.surroundDoubleQuotes]: 'Ctrl+Shift+Quote',
  [Cmd.text.surroundParentheses]: 'Ctrl+Shift+9',
  [Cmd.text.surroundCustom]: 'Ctrl+Shift+L',
  [Cmd.text.moveLineUp]: 'Alt+ArrowUp',
  [Cmd.text.moveLineDown]: 'Alt+ArrowDown',
  [Cmd.text.duplicateLine]: 'Ctrl+Shift+D',
  [Cmd.text.deleteLine]: 'Ctrl+Shift+Backspace',
  [Cmd.text.joinLines]: 'Ctrl+Shift+J',
  [Cmd.text.inspectCharacter]: 'Alt+Ctrl+I',
  [Cmd.text.editColorCode]: 'Alt+Ctrl+H',

  [Cmd.find.find]: 'Ctrl+F',
  [Cmd.find.findNext]: 'Ctrl+G',
  [Cmd.find.findPrevious]: 'Ctrl+Shift+G',
  [Cmd.find.findAll]: 'Ctrl+Shift+F',
  [Cmd.find.useSelectionForFind]: 'Ctrl+E',
  [Cmd.find.useSelectionForReplace]: 'Ctrl+Shift+E',
  [Cmd.find.jumpToSelection]: 'Ctrl+J',
  [Cmd.find.replaceAndFindNext]: 'Alt+Ctrl+G',
  [Cmd.find.highlightAll]: 'Ctrl+Shift+H',
  [Cmd.find.removeHighlights]: 'Alt+Ctrl+Shift+H',
  [Cmd.find.selectPreviousOutlineItem]: 'Alt+Ctrl+ArrowUp',
  [Cmd.find.selectNextOutlineItem]: 'Alt+Ctrl+ArrowDown',
  [Cmd.find.gotoLine]: 'Ctrl+L',

  [Cmd.window.minimize]: 'Ctrl+M',

  [Cmd.help.help]: 'Ctrl+Shift+Slash',
}
