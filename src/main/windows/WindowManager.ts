import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import { join } from 'node:path'
import { Push, type Appearance, type WindowState } from '@shared/ipc/channels'
import { sessionStore } from './SessionStore'

const MIN_OPACITY = 0.2

interface WindowRecord {
  appearance: Appearance
  opacity: number
  kind: 'document' | 'auxiliary'
}

/** Creates and tracks frameless document windows; owns per-window chrome state. */
class WindowManager {
  private readonly records = new Map<number, WindowRecord>()
  private readonly closeApproved = new Set<number>()
  /** windowId -> folder root the window should open on boot (folder windows) */
  private readonly pendingFolderRoots = new Map<number, string>()
  /** windowId -> files a freshly created window should open on boot */
  private readonly pendingOpenPaths = new Map<number, string[]>()
  /** windowId -> whether that pending-open window should apply Prevent Editing */
  private readonly pendingOpenReadOnly = new Map<number, boolean>()
  private lastFocused: BrowserWindow | null = null
  private settingsWindow: BrowserWindow | null = null
  private quitting = false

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

  /**
   * Open a folder as its own window (upstream `DirectoryDocument`): a normal
   * document window that boots straight into `root`. The renderer pulls the
   * pending root via `folder:session-root` after its listeners are ready.
   */
  createFolderWindow(root: string): BrowserWindow {
    const win = this.createDocumentWindow()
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
   * standalone window). Used from a folder window so unrelated files never join
   * the folder window's tabs. The renderer pulls the paths via
   * `win:pending-open-paths` (and the readOnly flag via
   * `win:pending-open-read-only`) once its listeners are ready.
   */
  createDocumentWindowWithFiles(
    paths: string[],
    options: { readOnly?: boolean; background?: boolean } = {},
  ): BrowserWindow {
    const win = this.createDocumentWindow({ background: options.background })
    this.pendingOpenPaths.set(win.id, paths)
    if (options.readOnly) this.pendingOpenReadOnly.set(win.id, true)
    return win
  }

  /** the files this window was created to open, consumed once on boot */
  takePendingOpenPaths(windowId: number): string[] {
    const paths = this.pendingOpenPaths.get(windowId) ?? []
    this.pendingOpenPaths.delete(windowId)
    return paths
  }

  /** whether the pending-open window should apply Prevent Editing, consumed once on boot */
  takePendingOpenReadOnly(windowId: number): boolean {
    const readOnly = this.pendingOpenReadOnly.get(windowId) ?? false
    this.pendingOpenReadOnly.delete(windowId)
    return readOnly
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

  get lastFocusedDocumentWindow(): BrowserWindow | null {
    if (this.lastFocused && !this.lastFocused.isDestroyed()) return this.lastFocused
    return null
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

  createDocumentWindow(options: { background?: boolean } = {}): BrowserWindow {
    // restore the last session's bounds when they still fit a display
    const saved = sessionStore.load().bounds
    const savedVisible =
      saved !== null &&
      screen.getAllDisplays().some((display) => {
        const area = display.workArea
        return (
          saved.x < area.x + area.width &&
          saved.x + saved.width > area.x &&
          saved.y < area.y + area.height &&
          saved.y + saved.height > area.y
        )
      })

    const win = new BrowserWindow({
      width: savedVisible ? saved.width : 700,
      height: savedVisible ? saved.height : 620,
      ...(savedVisible ? { x: saved.x, y: saved.y } : {}),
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
      },
    })

    const id = win.id
    this.records.set(id, { appearance: 'system', opacity: 1, kind: 'document' })
    this.lastFocused = win

    // `cot --background`: reveal without stealing focus/activation (upstream `-g`)
    win.once('ready-to-show', () => (options.background ? win.showInactive() : win.show()))

    const push = () => this.pushState(win)
    const rememberBounds = () => {
      if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) {
        sessionStore.setBounds(win.getBounds())
      }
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
      this.closeApproved.delete(id)
      this.pendingFolderRoots.delete(id)
      this.pendingOpenPaths.delete(id)
      this.pendingOpenReadOnly.delete(id)
      if (this.lastFocused === win) this.lastFocused = null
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

    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(process.env.ELECTRON_RENDERER_URL)
    } else {
      void win.loadFile(join(__dirname, '../renderer/index.html'))
    }

    return win
  }

  createSettingsWindow(pane?: string): BrowserWindow {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.focus()
      if (pane) this.settingsWindow.webContents.send(Push.settingsShowPane, { pane })
      return this.settingsWindow
    }

    const win = new BrowserWindow({
      width: 820,
      height: 600,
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
    this.records.set(id, { appearance: 'system', opacity: 1, kind: 'auxiliary' })
    this.settingsWindow = win

    win.once('ready-to-show', () => win.show())
    const push = () => this.pushState(win)
    win.on('maximize', push)
    win.on('unmaximize', push)
    win.on('blur', push)
    win.on('enter-full-screen', push)
    win.on('leave-full-screen', push)
    win.on('focus', push)
    win.on('closed', () => {
      this.records.delete(id)
      if (this.settingsWindow === win) this.settingsWindow = null
    })

    if (pane) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send(Push.settingsShowPane, { pane })
      })
    }

    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/settings.html`)
    } else {
      void win.loadFile(join(__dirname, '../renderer/settings.html'))
    }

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
    this.pushState(win)
  }

  setOpacity(win: BrowserWindow, opacity: number): void {
    const clamped = Math.min(1, Math.max(MIN_OPACITY, opacity))
    win.setOpacity(clamped)
    const record = this.records.get(win.id)
    if (record) record.opacity = clamped
    this.pushState(win)
  }

  pushState(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    win.webContents.send(Push.winStateChanged, this.getState(win))
  }
}

export const windowManager = new WindowManager()
