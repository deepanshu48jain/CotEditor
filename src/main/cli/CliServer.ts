import { BrowserWindow } from 'electron'
import { createServer, type Server, type Socket } from 'node:net'
import { userInfo } from 'node:os'
import { Push } from '@shared/ipc/channels'
import { documentStore } from '../documents/DocumentStore'
import { openPathsPerPreference } from '../ipc/documentHandlers'
import { windowManager } from '../windows/WindowManager'

/**
 * Backend of the `cot` command-line tool (Swift: the `cot` Python script +
 * URL-scheme handling, adapted to a Windows named pipe). The CLI connects to
 * `\\.\pipe\coteditor-cli-<user>`, sends one JSON request line, and reads a
 * JSON reply. `--wait` requests keep the socket open until every requested
 * document closes — the git-editor workflow.
 */

export interface CliRequest {
  files?: string[]
  new?: boolean
  /** create an untitled document with this piped stdin content */
  stdinText?: string
  line?: number
  column?: number
  syntax?: string
  wait?: boolean
  /** open without activating/focusing the window (upstream `--background`, `-g`) */
  background?: boolean
  /** open the document(s) with editing prevented (`-r`/`--readonly`) */
  readOnly?: boolean
}

interface CliReply {
  ok: boolean
  error?: string
  opened?: number
}

/** cursor placement forwarded with an open push */
export interface CliGoto {
  line: number
  column: number
}

/**
 * Build the `doc:open-in-window` payload for a CLI open, folding the request's
 * open-time hints (piped stdin text, goto line/column, syntax, readOnly) into
 * the opened document result. Pure so the request→payload mapping is unit-tested
 * without an Electron window.
 */
export function buildOpenPushPayload(
  result: { meta: unknown; text: string; alreadyOpen?: boolean },
  request: CliRequest,
  initialText: string | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...result }
  // piped stdin content rides along as restoreText; the renderer uses it as the buffer
  if (initialText !== null) payload.restoreText = initialText
  if (request.line !== undefined) {
    const goto: CliGoto = { line: request.line, column: request.column ?? 1 }
    payload.goto = goto
  }
  if (request.syntax !== undefined) payload.syntax = request.syntax
  if (request.readOnly) payload.readOnly = true
  return payload
}

/** Windows path comparison for the CLI: case-insensitive, separator-agnostic. */
export function isSameCliPath(a: string, b: string): boolean {
  const normalize = (path: string): string =>
    path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return normalize(a) === normalize(b)
}

/** how long a `--wait` open waits for a fresh window's renderer to open its files */
const WAIT_BIND_TIMEOUT_MS = 5000
const WAIT_BIND_POLL_MS = 50

export function cliPipePath(): string {
  const user = userInfo().username.replace(/[^\w.-]/g, '_')
  return `\\\\.\\pipe\\coteditor-cli-${user}`
}

class CliServer {
  private server: Server | null = null
  /** docId -> sockets waiting for that document to close (--wait) */
  private readonly waiters = new Map<string, Set<Socket>>()
  /** socket -> outstanding docIds (reply "done" when the last one closes) */
  private readonly pendingDocs = new Map<Socket, Set<string>>()

  start(): void {
    if (this.server) return
    const server = createServer((socket) => {
      let buffer = ''
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        const newline = buffer.indexOf('\n')
        if (newline < 0) return
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        void this.handleRequest(socket, line)
      })
      socket.on('error', () => this.dropSocket(socket))
      socket.on('close', () => this.dropSocket(socket))
    })
    server.on('error', () => {}) // pipe already taken (second instance): fine
    server.listen(cliPipePath())
    this.server = server
  }

  /** A document closed: settle any `--wait` clients watching it. */
  notifyDocClosed(docId: string): void {
    const sockets = this.waiters.get(docId)
    if (!sockets) return
    this.waiters.delete(docId)
    for (const socket of sockets) {
      const pending = this.pendingDocs.get(socket)
      pending?.delete(docId)
      if (!pending || pending.size === 0) {
        this.reply(socket, { ok: true })
        socket.end()
        this.pendingDocs.delete(socket)
      }
    }
  }

  private async handleRequest(socket: Socket, line: string): Promise<void> {
    let request: CliRequest
    try {
      request = JSON.parse(line) as CliRequest
    } catch {
      this.reply(socket, { ok: false, error: 'malformed request' })
      socket.end()
      return
    }

    let openedDocIds: string[] = []
    try {
      openedDocIds = await this.openRequested(request)
    } catch (error) {
      this.reply(socket, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
      socket.end()
      return
    }

    if (request.wait && openedDocIds.length > 0) {
      this.pendingDocs.set(socket, new Set(openedDocIds))
      for (const docId of openedDocIds) {
        let set = this.waiters.get(docId)
        if (!set) {
          set = new Set()
          this.waiters.set(docId, set)
        }
        set.add(socket)
      }
      // ack now; the final reply comes when the documents close
      this.reply(socket, { ok: true, opened: openedDocIds.length })
    } else {
      this.reply(socket, { ok: true, opened: openedDocIds.length })
      socket.end()
    }
  }

  /**
   * Open everything one `cot` request asks for and return the documents it
   * touched (for `--wait`).
   *
   * File opens go through the shared open pipeline, so the CLI honours the
   * window-tabbing preference, claims an untouched untitled placeholder and
   * queues behind any other open in flight, exactly like the open panel and a
   * second instance. A file that is already open anywhere is focused instead
   * (upstream never opens a second editor for one file); its window still gets
   * the open push, so `--goto`/`--syntax`/`--readonly` reach it even when it
   * lives in another window.
   */
  private async openRequested(request: CliRequest): Promise<string[]> {
    const openedDocIds: string[] = []

    // an untitled document (`--new`, piped stdin) has no path to route: it goes
    // straight into the frontmost window, as before
    if (request.stdinText !== undefined || request.new) {
      const win = this.untitledWindow(request)
      const meta = documentStore.newUntitled(win.id)
      openedDocIds.push(meta.docId)
      this.pushOpen(win, { meta, text: '' }, request, request.stdinText ?? null)
    }

    const paths = request.files ?? []
    const toOpen: string[] = []
    for (const path of paths) {
      const open = this.findOpenDocument(path)
      if (!open) {
        toOpen.push(path)
        continue
      }
      // `--background` (`-g`) leaves the window where it is; the push below
      // still selects the tab inside it
      if (!request.background) documentStore.focus(open.docId)
      const meta = documentStore.metaFor(open.docId)
      // re-push so the hints apply to the document already on screen
      if (meta) this.pushOpen(open.win, { meta, text: '', alreadyOpen: true }, request, null)
      openedDocIds.push(open.docId)
    }
    if (toOpen.length === 0) return openedDocIds

    const results = await openPathsPerPreference(
      windowManager.lastFocusedDocumentWindow,
      toOpen,
      {
        ...(request.readOnly ? { readOnly: true } : {}),
        ...(request.background ? { background: true } : {}),
        ...(request.line !== undefined
          ? { goto: { line: request.line, column: request.column ?? 1 } }
          : {}),
        ...(request.syntax !== undefined ? { syntax: request.syntax } : {}),
        // piped stdin belongs to the untitled document above, never to a file
      },
    )
    for (const result of results) openedDocIds.push(result.meta.docId)

    // A batch bound for a window of its own is opened by that window's renderer,
    // so nothing came back here: `--wait` has to bind those documents itself.
    if (request.wait && results.length < toOpen.length) {
      const known = new Set(openedDocIds)
      for (const docId of await this.awaitOpenedDocIds(toOpen)) {
        if (!known.has(docId)) openedDocIds.push(docId)
      }
    }
    return openedDocIds
  }

  /** the window an untitled CLI document lands in, activated unless `--background` */
  private untitledWindow(request: CliRequest): BrowserWindow {
    const win =
      windowManager.lastFocusedDocumentWindow ??
      windowManager.createDocumentWindow({ background: request.background })
    // `--background` (`-g`) opens without activating the window, like upstream.
    if (!request.background) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
    return win
  }

  /** the live document for `path` in any document window, with its window */
  private findOpenDocument(path: string): { docId: string; win: BrowserWindow } | null {
    for (const win of windowManager.getDocumentWindows()) {
      for (const docId of documentStore.documentIdsAtPath(win.id, path)) {
        // documentIdsAtPath also reports a directory's children: only the file
        // that was actually asked for counts as "already open"
        const filePath = documentStore.metaFor(docId)?.path
        if (filePath && isSameCliPath(filePath, path)) return { docId, win }
      }
    }
    return null
  }

  /** Poll until the freshly created window's renderer has opened `paths` (bounded). */
  private async awaitOpenedDocIds(paths: string[]): Promise<string[]> {
    const found = new Map<string, string>()
    const deadline = Date.now() + WAIT_BIND_TIMEOUT_MS
    while (found.size < paths.length && Date.now() < deadline) {
      for (const path of paths) {
        if (found.has(path)) continue
        const open = this.findOpenDocument(path)
        if (open) found.set(path, open.docId)
      }
      if (found.size === paths.length) break
      await new Promise((resolve) => setTimeout(resolve, WAIT_BIND_POLL_MS))
    }
    return [...found.values()]
  }

  private pushOpen(
    win: BrowserWindow,
    result: { meta: unknown; text: string; alreadyOpen?: boolean },
    request: CliRequest,
    initialText: string | null,
  ): void {
    if (win.isDestroyed()) return
    win.webContents.send(Push.docOpenInWindow, buildOpenPushPayload(result, request, initialText))
  }

  private reply(socket: Socket, reply: CliReply): void {
    if (!socket.destroyed) socket.write(`${JSON.stringify(reply)}\n`)
  }

  private dropSocket(socket: Socket): void {
    const pending = this.pendingDocs.get(socket)
    if (pending) {
      for (const docId of pending) this.waiters.get(docId)?.delete(socket)
      this.pendingDocs.delete(socket)
    }
  }
}

export const cliServer = new CliServer()
