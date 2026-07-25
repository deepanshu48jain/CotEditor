import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import type { Rectangle } from 'electron'
import { join } from 'node:path'
import { Push, type Appearance, type PendingOpenEntry, type WindowState } from '@shared/ipc/channels'
import { sessionStore, type SessionBoundsKind } from './SessionStore'

const MIN_OPACITY = 0.2

/** default frame of a document window with nothing saved to restore from */
const DEFAULT_SIZE = { width: 700, height: 620 }

/** two windows whose origins are this close (px) count as stacked, and cascade */
const CASCADE_TOLERANCE = 8

/** the offset a cascaded window is nudged by (Swift: NSWindow.cascadeTopLeft) */
const CASCADE_STEP = 24

/** how many cascade steps to try before giving up and stacking anyway */
const CASCADE_LIMIT = 32

/** which saved-bounds slot a window restores from; auxiliary panels use none */
export type WindowKindClass = Exclude<SessionBoundsKind, 'settings'>

/**
 * The app-wide floating utility panels (macOS: `NSPanel`s owned by a singleton
 * `NSWindowController`). Each is created at most once, hidden rather than
 * destroyed when closed, and never counts as a document window — the panels
 * target the frontmost document window, so they must not target themselves.
 *
 * The id doubles as the `?panel=` query `panel.html` switches on.
 */
export type PanelKind = 'find' | 'multipleReplace'

interface PanelSpec {
  width: number
  height: number
  minWidth: number
  minHeight: number
}

const PANEL_SPECS: Record<PanelKind, PanelSpec> = {
  // Swift: FindPanelController
  find: { width: 480, height: 280, minWidth: 380, minHeight: 180 },
  // Swift: MultipleReplacePanelController (a titled, closable, resizable
  // utility NSPanel at .floating level hosting MultipleReplaceSplitView)
  multipleReplace: { width: 760, height: 460, minWidth: 560, minHeight: 320 },
}

interface WindowRecord {
  appearance: Appearance
  opacity: number
  kind: 'document' | 'auxiliary'
  /** the saved-bounds slot this window belongs to; null for windows we never persist */
  boundsKind: SessionBoundsKind | null
}

/** a window's persisted chrome, mirrored into its `WindowSession` entry */
export interface WindowChrome {
  bounds: Rectangle | null
  alwaysOnTop: boolean
  opacity: number
}

interface CreateWindowOptions {
  /** reveal without stealing focus/activation (`cot --background`, upstream `-g`) */
  background?: boolean
  /** which saved-bounds slot to restore from and cascade against */
  kindClass?: WindowKindClass
  /** an explicit frame, beating the saved one (window restore, detached tab) */
  bounds?: Rectangle
  /** the renderer must not open a scratch untitled document on boot */
  suppressUntitled?: boolean
}

/** Creates and tracks frameless document windows; owns per-window chrome state. */
class WindowManager {
  private readonly records = new Map<number, WindowRecord>()
  private readonly closeApproved = new Set<number>()
  /** windowId -> folder root the window should open on boot (folder windows) */
  private readonly pendingFolderRoots = new Map<number, string>()
  /** windowId -> what a freshly created window should open on boot */
  private readonly pendingOpen = new Map<number, PendingOpenEntry[]>()
  /**
   * windowId -> whether that pending-open window should apply Prevent Editing.
   * Derived from the entries when they are consumed, so the renderer can still
   * ask for the flag after it has taken the entries.
   */
  private readonly pendingOpenReadOnly = new Map<number, boolean>()
  /** windowId -> the window must boot without a scratch untitled document */
  private readonly pendingSuppressUntitled = new Map<number, boolean>()
  /** live per-window chrome, snapshotted into the session by documentHandlers */
  private readonly chrome = new Map<number, WindowChrome>()
  /** called whenever a window's persisted state changed (documentHandlers re-syncs) */
  private readonly sessionListeners = new Set<() => void>()
  private lastFocused: BrowserWindow | null = null
  private settingsWindow: BrowserWindow | null = null
  /** the live singleton utility panels, keyed by kind */
  private readonly panels = new Map<PanelKind, BrowserWindow>()
  private quitting = false

  /** the shared floating panel of `kind`, while it exists (upstream: one per app) */
  panelWindow(kind: PanelKind): BrowserWindow | null {
    const win = this.panels.get(kind)
    if (win && !win.isDestroyed()) return win
    return null
  }

  /**
   * Create (or reveal) one of the shared floating utility panels — the find
   * panel (Swift: `FindPanelController`) and the Multiple Replace panel (Swift:
   * `MultipleReplacePanelController`), both `NSPanel`s floating above every
   * document window upstream.
   *
   * One per app: closing only hides it, so the panel keeps its contents, its
   * size and its position across invocations, exactly like the utility panels
   * upstream. It is auxiliary, so it never becomes the "frontmost document
   * window" the panel itself targets.
   */
  createPanelWindow(kind: PanelKind): BrowserWindow {
    const existing = this.panelWindow(kind)
    if (existing) {
      if (!existing.isVisible()) existing.show()
      existing.focus()
      return existing
    }

    const win = new BrowserWindow({
      ...PANEL_SPECS[kind],
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    win.setMenu(null)

    const id = win.id
    this.records.set(id, { appearance: 'system', opacity: 1, kind: 'auxiliary', boundsKind: null })
    this.panels.set(kind, win)

    win.once('ready-to-show', () => win.show())
    const push = () => this.pushState(win)
    win.on('blur', push)
    win.on('focus', push)
    // hide, never destroy: the panel keeps its contents and frame between uses
    win.on('close', (event) => {
      if (this.quitting || this.closeApproved.has(id)) return
      event.preventDefault()
      win.hide()
    })
    win.on('closed', () => {
      this.records.delete(id)
      this.closeApproved.delete(id)
      if (this.panels.get(kind) === win) this.panels.delete(kind)
    })

    this.loadRenderer(win, 'panel.html', { panel: kind })
    return win
  }

  /** the shared floating find panel, while it exists */
  get findPanelWindow(): BrowserWindow | null {
    return this.panelWindow('find')
  }

  createFindPanelWindow(): BrowserWindow {
    return this.createPanelWindow('find')
  }

  /**
   * Tear every utility panel down for real (app quit, or the last document
   * window closing). A merely hidden panel window would keep Electron's
   * `window-all-closed` from ever firing.
   */
  destroyPanels(): void {
    for (const kind of [...this.panels.keys()]) {
      const win = this.panelWindow(kind)
      if (!win) continue
      this.closeApproved.add(win.id)
      win.destroy()
    }
  }

  /** close for real after the renderer resolved its dirty documents */
  destroyWindow(win: BrowserWindow): void {
    this.closeApproved.add(win.id)
    win.close()
  }

  /** set at before-quit so window-close handlers can tell a quit from a user close */
  get isQuitting(): boolean {
    return this.quitting
  }

  markQuitting(): void {
    this.quitting = true
  }

  /** the user cancelled a save prompt, so the quit is off again */
  clearQuitting(): void {
    this.quitting = false
  }

  /**
   * Open a folder as its own window (upstream `DirectoryDocument`): a normal
   * document window that boots straight into `root`. The renderer pulls the
   * pending root via `folder:session-root` after its listeners are ready.
   */
  createFolderWindow(root: string, options: CreateWindowOptions = {}): BrowserWindow {
    const win = this.createDocumentWindow({ ...options, kindClass: 'folder' })
    this.pendingFolderRoots.set(win.id, root)
    return win
  }

  /** the folder root this window was created for, consumed once on boot */
  takePendingFolderRoot(windowId: number): string | null {
    const root = this.pendingFolderRoots.get(windowId) ?? null
    this.pendingFolderRoots.delete(windowId)
    return root
  }

  /**
   * Open files in a fresh document window (upstream: File > Open always spawns a
   * standalone window; also the "new window" tabbing mode and a torn-off tab).
   * Entries may be bare paths or carry per-document state — unsaved text for a
   * detached tab, Prevent Editing for a read-only open. The renderer pulls them
   * via `win:pending-open-paths` once its listeners are ready.
   */
  createDocumentWindowWithFiles(
    files: Array<string | PendingOpenEntry>,
    options: CreateWindowOptions & { readOnly?: boolean } = {},
  ): BrowserWindow {
    const entries: PendingOpenEntry[] = files.map((file) =>
      typeof file === 'string'
        ? { path: file, ...(options.readOnly ? { readOnly: true } : {}) }
        : { ...file, ...(options.readOnly ? { readOnly: true } : {}) },
    )
    const win = this.createDocumentWindow(options)
    this.pendingOpen.set(win.id, entries)
    return win
  }

  /** what this window was created to open, consumed once on boot */
  takePendingOpen(windowId: number): PendingOpenEntry[] {
    const entries = this.pendingOpen.get(windowId) ?? []
    this.pendingOpen.delete(windowId)
    // keep the derived Prevent Editing answer available for the follow-up call
    if (entries.some((entry) => entry.readOnly)) this.pendingOpenReadOnly.set(windowId, true)
    return entries
  }

  /** whether the pending-open window should apply Prevent Editing, consumed once on boot */
  takePendingOpenReadOnly(windowId: number): boolean {
    const readOnly =
      this.pendingOpenReadOnly.get(windowId) ??
      (this.pendingOpen.get(windowId)?.some((entry) => entry.readOnly) || false)
    this.pendingOpenReadOnly.delete(windowId)
    return readOnly
  }

  /**
   * Whether this window must boot without a scratch untitled document
   * (`noDocumentOnLaunchOption: none`), consumed once on boot.
   */
  takePendingSuppressUntitled(windowId: number): boolean {
    const suppress = this.pendingSuppressUntitled.get(windowId) ?? false
    this.pendingSuppressUntitled.delete(windowId)
    return suppress
  }

  /**
   * A window's persisted chrome (frame, always-on-top, opacity), for the
   * per-window session entry. Null bounds means it was never recorded.
   */
  chromeFor(windowId: number): WindowChrome {
    const chrome = this.chrome.get(windowId)
    return chrome ? { ...chrome } : { bounds: null, alwaysOnTop: false, opacity: 1 }
  }

  /** Observe changes that belong in the session file (bounds, always-on-top, opacity). */
  onSessionRelevantChange(listener: () => void): () => void {
    this.sessionListeners.add(listener)
    return () => this.sessionListeners.delete(listener)
  }

  private notifySessionChange(): void {
    for (const listener of this.sessionListeners) {
      try {
        listener()
      } catch (error) {
        console.error('[windows] session listener failed:', error)
      }
    }
  }

  constructor() {
    nativeTheme.on('updated', () => {
      for (const [id, record] of this.records) {
        if (record.appearance !== 'system') continue
        const win = BrowserWindow.fromId(id)
        if (win) this.pushState(win)
      }
    })
  }

  /**
   * The frontmost document window (Swift: `NSApp.mainWindow` filtered to
   * document windows). Auxiliary windows — the settings window, the find panel —
   * are never it: the find panel targets this window, so it must not target
   * itself.
   */
  get lastFocusedDocumentWindow(): BrowserWindow | null {
    const win = this.lastFocused
    if (!win || win.isDestroyed() || !this.isDocumentWindow(win)) return null
    return win
  }

  getDocumentWindows(): BrowserWindow[] {
    const wins: BrowserWindow[] = []
    for (const [id, record] of this.records) {
      if (record.kind !== 'document') continue
      const win = BrowserWindow.fromId(id)
      if (win && !win.isDestroyed()) wins.push(win)
    }
    return wins
  }

  isDocumentWindow(win: BrowserWindow): boolean {
    return this.records.get(win.id)?.kind === 'document'
  }

  /** whether a saved frame still overlaps a live display */
  private isOnScreen(bounds: Rectangle): boolean {
    return screen.getAllDisplays().some((display) => {
      const area = display.workArea
      return (
        bounds.x < area.x + area.width &&
        bounds.x + bounds.width > area.x &&
        bounds.y < area.y + area.height &&
        bounds.y + bounds.height > area.y
      )
    })
  }

  /**
   * Pull a saved frame back onto a live display: a window remembered on a
   * monitor that is no longer attached lands on the nearest one instead of
   * offscreen, shrunk if that display is smaller.
   */
  private clampToWorkArea(bounds: Rectangle): Rectangle {
    const area = screen.getDisplayMatching(bounds).workArea
    const width = Math.min(bounds.width, area.width)
    const height = Math.min(bounds.height, area.height)
    return {
      width,
      height,
      x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
      y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    }
  }

  /** live windows restoring from (and cascading against) the same saved slot */
  private windowsOfClass(kindClass: WindowKindClass): BrowserWindow[] {
    const wins: BrowserWindow[] = []
    for (const [id, record] of this.records) {
      if (record.boundsKind !== kindClass) continue
      const win = BrowserWindow.fromId(id)
      if (win && !win.isDestroyed()) wins.push(win)
    }
    return wins
  }

  /**
   * Offset a new window's origin off any window of the same class already
   * sitting there (Swift: `NSWindow.cascadeTopLeft(from:)`), so a second window
   * restored from the same saved frame does not hide the first. The cascade
   * stops at the edge of the display's work area rather than walking offscreen.
   */
  private cascadeOrigin(
    origin: { x: number; y: number },
    size: { width: number; height: number },
    kindClass: WindowKindClass,
  ): { x: number; y: number } {
    const area = screen.getDisplayMatching({ ...origin, ...size }).workArea
    const peers = this.windowsOfClass(kindClass)
    let { x, y } = origin
    const occupied = (): boolean =>
      peers.some((win) => {
        const bounds = win.getBounds()
        return (
          Math.abs(bounds.x - x) <= CASCADE_TOLERANCE && Math.abs(bounds.y - y) <= CASCADE_TOLERANCE
        )
      })

    for (let step = 0; step < CASCADE_LIMIT && occupied(); step += 1) {
      const nextX = Math.min(x + CASCADE_STEP, area.x + area.width - size.width)
      const nextY = Math.min(y + CASCADE_STEP, area.y + area.height - size.height)
      // clamped against the work area with nowhere left to go: stack and stop
      if (nextX === x && nextY === y) break
      x = nextX
      y = nextY
    }
    return { x, y }
  }

  /**
   * The frame a new window opens at: an explicit one, else the saved frame for
   * its class, else the built-in default — cascaded off any window of the same
   * class already occupying that spot.
   */
  private resolveBounds(
    kindClass: WindowKindClass,
    explicit?: Rectangle,
  ): { x?: number; y?: number; width: number; height: number } {
    const candidate = explicit ?? sessionStore.boundsFor(kindClass)
    if (candidate === null || !this.isOnScreen(candidate)) return { ...DEFAULT_SIZE }
    const size = { width: candidate.width, height: candidate.height }
    return { ...this.cascadeOrigin(candidate, size, kindClass), ...size }
  }

  createDocumentWindow(options: CreateWindowOptions = {}): BrowserWindow {
    const kindClass = options.kindClass ?? 'document'
    const frame = this.resolveBounds(kindClass, options.bounds)

    const win = new BrowserWindow({
      ...frame,
      minWidth: 360,
      minHeight: 280,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        // the folder preview pane and the print panel both frame PDFs. Chromium
        // renders those with or without this flag — a blank frame means the
        // document's scheme cannot reach the PDF's, not that plugins are off —
        // but the viewer is a plugin surface, so keep it enabled explicitly
        // rather than relying on it staying on by default.
        plugins: true,
      },
    })

    const id = win.id
    this.records.set(id, {
      appearance: 'system',
      opacity: 1,
      kind: 'document',
      boundsKind: kindClass,
    })
    this.chrome.set(id, { bounds: null, alwaysOnTop: false, opacity: 1 })
    if (options.suppressUntitled) this.pendingSuppressUntitled.set(id, true)
    this.lastFocused = win

    // `cot --background`: reveal without stealing focus/activation (upstream `-g`)
    win.once('ready-to-show', () => (options.background ? win.showInactive() : win.show()))

    const push = () => this.pushState(win)
    const rememberBounds = () => {
      if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return
      const bounds = win.getBounds()
      // the per-class slot seeds the NEXT window of this kind …
      sessionStore.setBoundsFor(kindClass, bounds)
      // … while this window's own session entry restores it individually
      const chrome = this.chrome.get(id)
      if (chrome) chrome.bounds = bounds
      this.notifySessionChange()
    }
    win.on('resize', rememberBounds)
    win.on('move', rememberBounds)
    win.on('maximize', push)
    win.on('unmaximize', push)
    win.on('blur', push)
    win.on('enter-full-screen', push)
    win.on('leave-full-screen', push)
    win.on('focus', () => {
      this.lastFocused = win
      push()
    })
    win.on('closed', () => {
      this.records.delete(id)
      this.chrome.delete(id)
      this.closeApproved.delete(id)
      this.pendingFolderRoots.delete(id)
      this.pendingOpen.delete(id)
      this.pendingOpenReadOnly.delete(id)
      this.pendingSuppressUntitled.delete(id)
      if (this.lastFocused === win) this.lastFocused = null
      // The panels have nothing left to act on — and a hidden panel window
      // would keep `window-all-closed` from ever firing.
      if (this.getDocumentWindows().length === 0) this.destroyPanels()
    })

    // Dirty documents live in the renderer, so every close request round-trips
    // through it: intercept, let the renderer run save prompts, then winDestroy.
    win.on('close', (event) => {
      if (this.closeApproved.has(id)) return
      event.preventDefault()
      if (!win.webContents.isDestroyed()) {
        win.webContents.send(Push.winCloseRequested)
      }
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http:') || url.startsWith('https:')) void shell.openExternal(url)
      return { action: 'deny' }
    })

    this.loadRenderer(win, 'index.html')

    return win
  }

  /**
   * Point a window at one of the renderer entries, the same way in dev
   * (the vite server) and packaged (the built HTML files).
   */
  private loadRenderer(
    win: BrowserWindow,
    entry: string,
    query?: Record<string, string>,
  ): void {
    const search = query ? `?${new URLSearchParams(query).toString()}` : ''
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL
      void win.loadURL(entry === 'index.html' ? `${base}${search}` : `${base}/${entry}${search}`)
    } else {
      void win.loadFile(join(__dirname, '../renderer', entry), query ? { query } : undefined)
    }
  }

  createSettingsWindow(pane?: string): BrowserWindow {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.focus()
      if (pane) this.settingsWindow.webContents.send(Push.settingsShowPane, { pane })
      return this.settingsWindow
    }

    // 7.1 made the settings dialog resizable and remembers its size
    const saved = sessionStore.boundsFor('settings')
    const frame = saved !== null ? this.clampToWorkArea(saved) : { width: 820, height: 600 }
    const win = new BrowserWindow({
      ...frame,
      minWidth: 680,
      minHeight: 460,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })

    const id = win.id
    this.records.set(id, {
      appearance: 'system',
      opacity: 1,
      kind: 'auxiliary',
      boundsKind: 'settings',
    })
    this.settingsWindow = win

    win.once('ready-to-show', () => win.show())
    const push = () => this.pushState(win)
    const rememberBounds = () => {
      if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return
      sessionStore.setBoundsFor('settings', win.getBounds())
    }
    win.on('resize', rememberBounds)
    win.on('move', rememberBounds)
    win.on('maximize', push)
    win.on('unmaximize', push)
    win.on('blur', push)
    win.on('enter-full-screen', push)
    win.on('leave-full-screen', push)
    win.on('focus', push)
    // the final frame, before the window is gone and can no longer report it
    win.on('close', rememberBounds)
    win.on('closed', () => {
      this.records.delete(id)
      if (this.settingsWindow === win) this.settingsWindow = null
    })

    if (pane) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send(Push.settingsShowPane, { pane })
      })
    }

    this.loadRenderer(win, 'settings.html')

    return win
  }

  getState(win: BrowserWindow): WindowState {
    const record = this.records.get(win.id)
    const appearance: Appearance = record?.appearance ?? 'system'
    return {
      maximized: win.isMaximized(),
      focused: win.isFocused(),
      fullscreen: win.isFullScreen(),
      effectiveDark:
        appearance === 'system' ? nativeTheme.shouldUseDarkColors : appearance === 'dark',
      appearance,
      alwaysOnTop: win.isAlwaysOnTop(),
      opacity: record?.opacity ?? 1,
    }
  }

  setAppearance(win: BrowserWindow, appearance: Appearance): void {
    const record = this.records.get(win.id)
    if (!record) return
    record.appearance = appearance
    this.pushState(win)
  }

  setAlwaysOnTop(win: BrowserWindow, flag: boolean): void {
    win.setAlwaysOnTop(flag)
    const chrome = this.chrome.get(win.id)
    if (chrome) {
      chrome.alwaysOnTop = flag
      this.notifySessionChange()
    }
    this.pushState(win)
  }

  setOpacity(win: BrowserWindow, opacity: number): void {
    const clamped = Math.min(1, Math.max(MIN_OPACITY, opacity))
    win.setOpacity(clamped)
    const record = this.records.get(win.id)
    if (record) record.opacity = clamped
    const chrome = this.chrome.get(win.id)
    if (chrome) {
      chrome.opacity = clamped
      this.notifySessionChange()
    }
    this.pushState(win)
  }

  pushState(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    win.webContents.send(Push.winStateChanged, this.getState(win))
  }
}

export const windowManager = new WindowManager()
