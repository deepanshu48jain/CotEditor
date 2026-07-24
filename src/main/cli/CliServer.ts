import { BrowserWindow } from 'electron'
import { createServer, type Server, type Socket } from 'node:net'
import { userInfo } from 'node:os'
import { Push } from '@shared/ipc/channels'
import { DocumentAlreadyOpenError, documentStore } from '../documents/DocumentStore'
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

    const win =
      windowManager.lastFocusedDocumentWindow ??
      windowManager.createDocumentWindow({ background: request.background })
    // `--background` (`-g`) opens without activating the window, like upstream.
    if (!request.background) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }

    const openedDocIds: string[] = []
    try {
      if (request.stdinText !== undefined || request.new) {
        const meta = documentStore.newUntitled(win.id)
        openedDocIds.push(meta.docId)
        this.pushOpen(win, { meta, text: '' }, request, request.stdinText ?? null)
      }
      for (const path of request.files ?? []) {
        try {
          const result = await documentStore.openPath(win.id, path, { force: true })
          openedDocIds.push(result.meta.docId)
          // push even when already open in this window: addOrActivateDocument
          // ignores the duplicate text but still applies the goto/syntax hints
          this.pushOpen(win, result, request, null)
        } catch (error) {
          if (!(error instanceof DocumentAlreadyOpenError)) throw error
          documentStore.focus(error.docId)
          openedDocIds.push(error.docId)
        }
      }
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
