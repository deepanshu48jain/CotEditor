import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WindowChrome } from './WindowChrome'
import { MenuBar } from './MenuBar'
import { Toolbar, ToolbarIconButton, ToolbarPopupButton } from './Toolbar'
import { StatusBar } from './StatusBar'
import { TabBar } from './TabBar'
import { Inspector } from './Inspector/Inspector'
import { FileBrowser, FilePreview } from './FileBrowser/FileBrowser'
import { QuickActions } from './QuickActions'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { MenuHost, useMenuHost } from '@renderer/ui/Menu/MenuHost'
import { MENU_SPEC } from '@renderer/commands/menuSpec'
import { dynamicMenuEntries, resolveMenus } from '@renderer/commands/resolveMenu'
import { installKeymap } from '@renderer/commands/keymap'
import { executeCommand, registeredCommandIds } from '@renderer/commands/registry'
import { Cmd } from '@renderer/commands/commandIds'
import { initSettingsStore, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { useInspectorStore } from '@renderer/app/stores/inspectorStore'
import { registerPhase1Commands } from '@renderer/app/phase1Commands'
import {
  closeDocument,
  folderHistoryBack,
  folderHistoryForward,
  newTabDocument,
  newTransientUntitledDocument,
  registerDocumentCommands,
  restorePendingOpenFiles,
} from '@renderer/app/documentCommands'
import { canGoBack, canGoForward, useFolderHistory } from '@renderer/app/stores/folderHistoryStore'
import { registerSyntaxThemeCommands } from '@renderer/app/syntaxThemeCommands'
import { registerInspectorCommands } from '@renderer/app/inspectorCommands'
import { registerExternalChangeHandler } from '@renderer/app/externalChangeHandler'
import { registerEncodingCommands } from '@renderer/app/encodingCommands'
import { registerFindCommands } from '@renderer/app/findCommands'
import { registerMultipleReplaceCommands } from '@renderer/app/multipleReplaceCommands'
import { registerFileBrowserCommands, restoreFolderSession } from '@renderer/app/fileBrowserCommands'
import { registerSnippetCommands } from '@renderer/app/snippetCommands'
import { registerPrintCommands } from '@renderer/app/printCommands'
import { registerAutosavePusher, restoreSessionDocuments } from '@renderer/app/autosave'
import { registerScriptCommands } from '@renderer/app/scriptCommands'
import { registerTextMenuCommands } from '@renderer/app/textMenuCommands'
import { ScriptConsole } from '@renderer/panels/ScriptConsole'
import { AboutHost, maybeShowWhatsNew } from '@renderer/panels/AboutPanel'
import { CharacterCountHost } from '@renderer/panels/CharacterCountPanel'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { EncodingChangeDialog } from '@renderer/panels/EncodingChangeDialog'
import { CharacterInspectorHost } from '@renderer/panels/CharacterInspectorPopover'
import { ColorCodePanelHost } from '@renderer/panels/ColorCodePanel'
import { OpenOptionsHost } from '@renderer/panels/OpenOptionsDialog'
import { SortByPatternHost } from '@renderer/panels/SortByPatternDialog'
import { CustomSurroundHost } from '@renderer/panels/CustomSurroundDialog'
import { RenameDialogHost } from '@renderer/panels/RenameDialog'
import { PrintPanelHost } from '@renderer/panels/PrintPanel'
import { VersionBrowserHost } from '@renderer/panels/VersionBrowserPanel'
import { UnicodeInputPanelHost } from '@renderer/panels/UnicodeInputPanel'
import { FindPanelHost } from '@renderer/find/FindPanelHost'
import { MultipleReplaceHost } from '@renderer/find/MultipleReplacePanel'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import type { EditorSelectionSnapshot } from '@renderer/editor/EditorPane'
import { SplitContainer, type SplitContainerHandle } from '@renderer/editor/SplitContainer'
import { detectIndentStyle, type DetectedIndentStyle } from '@renderer/editor/cm/smartIndent'
import { resolveIndentOptions } from '@renderer/editor/cm/modeOptions'
import { registerEditorCommands } from '@renderer/app/editorCommands'
import { registerFormatViewCommands } from '@renderer/app/formatViewCommands'
import { useSyntaxHighlighting } from '@renderer/editor/useSyntaxHighlighting'
import { useEditorCounts } from '@renderer/editor/useEditorCounts'
import type { DocumentSession } from '@renderer/editor/DocumentSession'
import type { Settings } from '@shared/settings/types'

/**
 * Per-document indent-style detection (CotEditor's `detectsIndentStyle`): the
 * first time a document is shown, if the setting is on, its indentation style is
 * detected from the content and used to override `autoExpandTab` / `tabWidth`
 * for that document only. The decision is cached per docId so it runs once (on
 * open), never re-triggering as the user edits or toggles the setting.
 */
const indentOverrides = new Map<string, DetectedIndentStyle | null>()

function indentOverrideFor(
  docId: string,
  session: DocumentSession,
  detects: boolean,
): DetectedIndentStyle | null {
  const cached = indentOverrides.get(docId)
  if (cached !== undefined) return cached
  const detected = detects ? detectIndentStyle(session.getText()) : null
  indentOverrides.set(docId, detected)
  return detected
}

function DocumentArea() {
  const { openMenu } = useMenuHost()
  const activeDocId = useDocStore((s) => s.activeDocId)
  const metas = useDocStore((s) => s.metas)
  const previewPath = useFileBrowserStore((s) => s.previewPath)
  const [selection, setSelection] = useState<EditorSelectionSnapshot | null>(null)
  const splitRef = useRef<SplitContainerHandle>(null)

  const session = activeDocId ? getSession(activeDocId) : null
  const meta = activeDocId ? (metas[activeDocId] ?? null) : null
  const inspectorVisible = useInspectorStore((s) => s.visible)
  const inspectorTab = useInspectorStore((s) => s.tab)
  const setInspectorTab = useInspectorStore((s) => s.setTab)

  // the Document inspector shows every count regardless of status-bar settings
  const counts = useEditorCounts(
    session,
    selection,
    inspectorVisible && inspectorTab === 'document',
  )
  const { highlightExtension, outline, isExtractingOutline, getSyntax, syntax } =
    useSyntaxHighlighting(session, meta)

  // primary-selection text for the inspector's Character section (capped:
  // details only render for single graphemes, so long selections are irrelevant)
  const mainRange = selection?.ranges[0]
  const selectedText =
    session && mainRange && mainRange.to > mainRange.from && mainRange.to - mainRange.from <= 64
      ? session.doc.sliceString(mainRange.from, mainRange.to)
      : ''

  // per-document detected indent style overlaid on the live global settings
  const overrideRef = useRef<DetectedIndentStyle | null>(null)
  overrideRef.current =
    session && meta
      ? indentOverrideFor(
          meta.docId,
          session,
          useSettingsStore.getState().settings.detectsIndentStyle,
        )
      : null
  const getSettings = useCallback((): Settings => {
    const settings = useSettingsStore.getState().settings
    const override = overrideRef.current
    if (override) {
      return { ...settings, autoExpandTab: override.useSpaces, tabWidth: override.width }
    }
    // no per-document detected style: fall back to the active Mode's indentation
    // (CotEditor 7.1 per-Mode indentation), which itself defers to the globals
    const indent = resolveIndentOptions(settings, getSyntax())
    return { ...settings, autoExpandTab: indent.useSpaces, tabWidth: indent.width }
  }, [getSyntax])

  // selection resets when switching documents
  useEffect(() => setSelection(null), [activeDocId])

  // outline navigation (Find > Select Next/Previous Outline Item): move the
  // caret to the outline symbol before/after the current selection head
  useEffect(() => {
    const onNav = (event: Event) => {
      const direction = (event as CustomEvent<number>).detail
      const head = selection?.mainHead ?? 0
      const symbols = outline.filter((item) => item.kind !== 'separator')
      if (symbols.length === 0) return
      const target =
        direction > 0
          ? symbols.find((item) => item.range[0] > head)
          : [...symbols].reverse().find((item) => item.range[1] < head)
      if (target) splitRef.current?.selectRangeInFocused(target.range[0], target.range[1])
    }
    window.addEventListener('cot:outline-nav', onNav)
    return () => window.removeEventListener('cot:outline-nav', onNav)
  }, [outline, selection])

  const onFocusedSelectionChange = useCallback(
    (sel: EditorSelectionSnapshot | null) => setSelection(sel),
    [],
  )
  const jumpTo = (range: [number, number]) =>
    splitRef.current?.selectRangeInFocused(range[0], range[1])

  // an image selected in the file browser previews in place of the editor
  if (previewPath) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
        <FilePreview path={previewPath} />
      </div>
    )
  }

  if (!session || !meta) return <div style={{ flex: 1 }} />

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <SplitContainer
          ref={splitRef}
          key={meta.docId}
          session={session}
          docId={meta.docId}
          outline={outline}
          isExtractingOutline={isExtractingOutline}
          highlightExtension={highlightExtension}
          getSyntax={getSyntax}
          syntax={syntax}
          getSettings={getSettings}
          onFocusedSelectionChange={onFocusedSelectionChange}
        />
        <StatusBarSlot
          counts={counts}
          meta={meta}
          onLineEndingClick={(anchor) =>
            openMenu({
              entries: dynamicMenuEntries('lineEndings'),
              anchorRect: { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height },
              placement: 'below',
            })
          }
          onEncodingClick={(anchor) =>
            openMenu({
              entries: dynamicMenuEntries('encodings'),
              anchorRect: { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height },
              placement: 'below',
            })
          }
        />
      </div>
      {inspectorVisible ? (
        <Inspector
          items={outline}
          meta={meta}
          docId={meta.docId}
          counts={counts}
          selectedText={selectedText}
          activeTab={inspectorTab}
          onSelectTab={setInspectorTab}
          onSelectItem={jumpTo}
        />
      ) : null}
    </div>
  )
}

interface StatusBarSlotProps {
  counts: ReturnType<typeof useEditorCounts>
  meta: NonNullable<ReturnType<typeof useDocStore.getState>['metas'][string]>
  onLineEndingClick: (anchor: DOMRect) => void
  onEncodingClick: (anchor: DOMRect) => void
}

function StatusBarSlot({ counts, meta, onLineEndingClick, onEncodingClick }: StatusBarSlotProps) {
  const showStatusBar = useSettingsStore((s) => s.settings.showStatusBar)
  if (!showStatusBar) return null
  return (
    <StatusBar
      counts={counts}
      meta={{ encoding: meta.encoding, lineEnding: meta.lineEnding, fileSize: meta.fileSize }}
      onLineEndingClick={onLineEndingClick}
      onEncodingClick={onEncodingClick}
    />
  )
}

/** draft names (7.1): untitled tabs take their title from the first content line */
function draftTitle(docId: string, meta: { path: string | null; displayName: string }): string {
  if (meta.path !== null) return meta.displayName
  const session = getSession(docId)
  if (!session) return meta.displayName
  const firstLine = session.doc.lineAt(0).text.trim()
  if (firstLine.length === 0) return meta.displayName
  return firstLine.length > 40 ? `${firstLine.slice(0, 40)}…` : firstLine
}

export function AppShell() {
  const { openMenu } = useMenuHost()
  const showTabBar = useUiStore((s) => s.showTabBar)
  const showToolbar = useUiStore((s) => s.showToolbar)
  const inspectorVisible = useInspectorStore((s) => s.visible)
  // folder-document history (CotEditor 7.1): back/forward shown only for folder documents
  const folderRoot = useFileBrowserStore((s) => s.root)
  const folderName = useFileBrowserStore((s) => s.rootName)
  const sidebarVisible = useFileBrowserStore((s) => s.visible)
  const historyCanGoBack = useFolderHistory(canGoBack)
  const historyCanGoForward = useFolderHistory(canGoForward)
  const docIds = useDocStore((s) => s.docIds)
  const metas = useDocStore((s) => s.metas)
  const contentDirty = useDocStore((s) => s.contentDirty)
  const metaDirty = useDocStore((s) => s.metaDirty)
  const activeDocId = useDocStore((s) => s.activeDocId)
  const setActive = useDocStore((s) => s.setActive)
  const [quickActionsOpen, setQuickActionsOpen] = useState(false)

  useEffect(() => {
    initSettingsStore()
    useSyntaxThemeStore.getState().init()
    const disposers = [
      registerPhase1Commands(),
      registerDocumentCommands(),
      registerSyntaxThemeCommands(),
      registerInspectorCommands(),
      registerExternalChangeHandler(),
      registerEncodingCommands(),
      registerEditorCommands(),
      registerFormatViewCommands(),
      registerFindCommands(),
      registerMultipleReplaceCommands(),
      registerFileBrowserCommands(),
      registerSnippetCommands(),
      registerPrintCommands(),
      registerAutosavePusher(),
      registerScriptCommands(),
      registerTextMenuCommands(),
    ]
    const disposeKeymap = installKeymap()
    // restore the previous session (files + autosaved buffers + the browsed
    // folder), or open the files this window was created for (File > Open from a
    // folder window); fall back to a fresh untitled document when nothing does.
    void restoreSessionDocuments().then(async (restored) => {
      // "Do Nothing" on launch (and any other window main wants left empty):
      // consumed once, so read it whether or not anything else restored.
      const suppressUntitled = (await cotInvoke(Invoke.winPendingSuppressUntitled)) as boolean
      const openedPending = await restorePendingOpenFiles()
      // A folder window opens to an empty editor (macOS DirectoryDocument shows
      // no document until one is picked), so it must not get an untitled scratch.
      const openedFolder = await restoreFolderSession()
      if (
        !restored &&
        !openedPending &&
        !openedFolder &&
        !suppressUntitled &&
        useDocStore.getState().docIds.length === 0
      ) {
        // only the boot fallback is transient: a real open replaces it silently
        void newTransientUntitledDocument()
      }
      maybeShowWhatsNew()
    })
    const openQuickActions = () => setQuickActionsOpen(true)
    window.addEventListener('cot:show-quick-actions', openQuickActions)
    return () => {
      window.removeEventListener('cot:show-quick-actions', openQuickActions)
      disposers.forEach((dispose) => dispose())
      disposeKeymap()
    }
  }, [])

  const menus = useMemo(() => resolveMenus(MENU_SPEC), [])

  // test hook: the e2e menu walk asserts every menu command has a handler
  useEffect(() => {
    ;(window as unknown as { __cotRegisteredCommands?: () => string[] }).__cotRegisteredCommands =
      registeredCommandIds
  }, [])

  const activeMeta = activeDocId ? metas[activeDocId] : undefined
  const isDirty = (id: string) => (contentDirty[id] ?? false) || (metaDirty[id] ?? false)

  // A folder (DirectoryDocument) window always titles on the folder name, with the
  // current child file shown as the subtitle — upstream keeps the DirectoryDocument
  // as the window's document, so it drives the main title and the child only ever
  // populates the subtitle. A plain document window shows only the bare filename:
  // upstream's title bar has no path subtitle.
  const barTitle = folderRoot !== null ? folderName : (activeMeta?.displayName ?? 'Untitled')
  const barSubtitle = folderRoot !== null ? activeMeta?.displayName : undefined

  useEffect(() => {
    document.title =
      folderRoot !== null ? folderName : activeMeta ? activeMeta.displayName : 'CotEditor'
  }, [activeMeta, folderRoot, folderName])

  const tabs = docIds.map((id) => {
    const meta = metas[id]
    return {
      id,
      title: meta ? draftTitle(id, meta) : '',
      edited: isDirty(id),
      active: id === activeDocId,
    }
  })

  return (
    <>
      <MenuHost />
      <QuickActions open={quickActionsOpen} onClose={() => setQuickActionsOpen(false)} />
      <EncodingChangeDialog />
      <AboutHost />
      <CharacterInspectorHost />
      <CharacterCountHost />
      <ColorCodePanelHost />
      <OpenOptionsHost />
      <SortByPatternHost />
      <CustomSurroundHost />
      <RenameDialogHost />
      <PrintPanelHost />
      <VersionBrowserHost />
      <UnicodeInputPanelHost />
      <FindPanelHost />
      <MultipleReplaceHost />
      <WindowChrome
        menuBar={<MenuBar menus={menus} />}
        toolbar={
          showToolbar ? (
            <Toolbar
              title={barTitle}
              subtitle={barSubtitle}
              leading={
                folderRoot !== null ? (
                  <>
                    {/* upstream's folder window carries the standard macOS
                        sidebar toggle in its title bar; it drives the same
                        View ▸ Sidebar command as the menu item. */}
                    <ToolbarIconButton
                      title={sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar'}
                      active={sidebarVisible}
                      onClick={() => void executeCommand(Cmd.view.toggleSidebar)}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                        <rect
                          x="1.4"
                          y="3.2"
                          width="13.2"
                          height="9.6"
                          rx="2"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          fill="none"
                        />
                        <path d="M6.1 3.2v9.6" stroke="currentColor" strokeWidth="1.2" />
                        <path
                          d="M2.6 3.2h2.3v9.6H2.6z"
                          fill="currentColor"
                          opacity="0.35"
                          stroke="none"
                        />
                      </svg>
                    </ToolbarIconButton>
                    <ToolbarIconButton
                      title="Back"
                      disabled={!historyCanGoBack}
                      onClick={() => folderHistoryBack()}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M10 3L5 8l5 5"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          fill="none"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </ToolbarIconButton>
                    <ToolbarIconButton
                      title="Forward"
                      disabled={!historyCanGoForward}
                      onClick={() => folderHistoryForward()}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M6 3l5 5-5 5"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          fill="none"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </ToolbarIconButton>
                  </>
                ) : undefined
              }
              trailing={
                <>
                  <ToolbarPopupButton
                    label={activeMeta?.syntaxName ?? 'Plain Text'}
                    title="Syntax"
                    disabled={!activeMeta}
                    onOpen={(anchor) =>
                      openMenu({
                        entries: dynamicMenuEntries('syntaxes'),
                        anchorRect: {
                          x: anchor.x,
                          y: anchor.y,
                          width: anchor.width,
                          height: anchor.height,
                        },
                        placement: 'below',
                      })
                    }
                  />
                  <ToolbarIconButton
                    title={inspectorVisible ? 'Hide Inspector' : 'Show Inspector'}
                    active={inspectorVisible}
                    onClick={() => useInspectorStore.getState().toggle()}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                      <circle
                        cx="8"
                        cy="8"
                        r="6.4"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        fill="none"
                      />
                      <path
                        d="M8 7.2v3.6"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                      <circle cx="8" cy="5" r="0.9" fill="currentColor" />
                    </svg>
                  </ToolbarIconButton>
                </>
              }
            />
          ) : null
        }
      >
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
          <FileBrowser />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            {/* A folder window shows one child at a time and is navigated from the
                sidebar, matching macOS DirectoryDocument — so it has no tab bar. */}
            {folderRoot === null && (showTabBar || docIds.length > 1) ? (
              <TabBar
                tabs={tabs}
                onSelect={(id) => {
                  useFileBrowserStore.getState().setPreview(null)
                  setActive(id)
                }}
                onClose={(id) => void closeDocument(id)}
                onNewTab={() => newTabDocument()}
              />
            ) : null}
            <DocumentArea />
            <ScriptConsole />
          </div>
        </div>
      </WindowChrome>
    </>
  )
}
