import { app, BrowserWindow, dialog } from 'electron'
import type { BrowserWindow as ElectronWindow, PageRanges } from 'electron'
import { execFile } from 'node:child_process'
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  PrinterInfo,
  PrintLayout,
  PrintRenderResult,
  PrintSavePdfRequest,
  PrintSendRequest,
} from '@shared/ipc/channels'
import { pdfPageCount } from './pdfPageCount'

/**
 * The engine behind CotEditor's print panel (Swift: `NSPrintOperation` driving
 * a `PrintTextView`, presented in `PrintPanelAccessoryController`'s sheet).
 *
 * The renderer builds one static print document per option change and hands it
 * here three ways: rendered to a PDF for the panel's paginated preview, sent to
 * a printer, or saved. Everything runs in a hidden, sandboxed BrowserWindow —
 * `printToPDF` and a silent `print()` both work without ever showing a window,
 * which is what lets the panel own the preview instead of deferring to the
 * Windows print dialog (Chromium's print preview is compiled out of Electron,
 * so that dialog offers none).
 *
 * Two Windows facts still shape the code. `webContents.print()` fails outright
 * with "Invalid printer settings" on a machine with no usable default printer,
 * so a failed silent print retries once non-silently and lets the OS dialog
 * sort it out. And Electron 43's `PrinterInfo` carries no default flag on
 * Windows (its `options` bag comes back empty), so the default is read from the
 * same registry value `GetDefaultPrinter` uses.
 */

/** paper names `printToPDF` accepts (Electron 43 `PrintToPDFOptions.pageSize`) */
const PDF_PAGE_SIZES = [
  'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'Legal', 'Letter', 'Tabloid', 'Ledger',
] as const
type PdfPageSize = (typeof PDF_PAGE_SIZES)[number]

/** paper names `webContents.print()` accepts — the same list without Ledger */
const PRINT_PAGE_SIZES = [
  'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'Legal', 'Letter', 'Tabloid',
] as const
type PrintPageSize = (typeof PRINT_PAGE_SIZES)[number]

/** CSS pixels per inch, for the margins `webContents.print()` documents in pixels */
const PX_PER_INCH = 96

// PrintSendRequest / PrintSavePdfRequest are declared beside the channels they
// travel on, so both sides of the IPC boundary type the same payload.

// ---------------------------------------------------------------- windows

/**
 * Run `task` against a hidden window holding the print document.
 *
 * The preview re-renders on every option change, so renders reuse one window
 * (`keep`) rather than paying for a process launch per keystroke; the one-shot
 * operations get their own window and destroy it.
 */
let previewWindow: ElectronWindow | null = null
let queue: Promise<unknown> = Promise.resolve()

function makePrintWindow(): ElectronWindow {
  return new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    // the print document is inert HTML from our own renderer: no preload, no
    // node, no way back into the app
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
}

function documentUrl(html: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

async function withPrintWindow<T>(
  html: string,
  keep: boolean,
  task: (win: ElectronWindow) => Promise<T>,
): Promise<T> {
  // serialized: a second render must not race the first through the shared window
  const run = async (): Promise<T> => {
    let win: ElectronWindow
    if (keep) {
      if (!previewWindow || previewWindow.isDestroyed()) {
        previewWindow = makePrintWindow()
        previewWindow.once('closed', () => {
          previewWindow = null
        })
      }
      win = previewWindow
    } else {
      win = makePrintWindow()
    }

    try {
      await win.loadURL(documentUrl(html))
      return await task(win)
    } finally {
      if (!keep && !win.isDestroyed()) win.destroy()
    }
  }
  const next = queue.then(run, run)
  queue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

// ---------------------------------------------------------------- layout

function pdfPageSize(name: string): PdfPageSize {
  return (PDF_PAGE_SIZES as readonly string[]).includes(name) ? (name as PdfPageSize) : 'Letter'
}

function printPageSize(name: string): PrintPageSize {
  // Ledger and Tabloid are the same 11×17 sheet; print() only names the latter
  if (name === 'Ledger') return 'Tabloid'
  return (PRINT_PAGE_SIZES as readonly string[]).includes(name) ? (name as PrintPageSize) : 'Letter'
}

/** the macOS panel's Scale field is a percentage; Chromium wants a factor */
function scaleFactorOf(layout: PrintLayout): number {
  const percent = Number.isFinite(layout.scaleFactor) ? layout.scaleFactor : 100
  return Math.min(200, Math.max(10, Math.round(percent)))
}

// ---------------------------------------------------------------- temp files

/** one directory per app run, so a crashed run's previews are still identifiable */
const sessionDir = join(app.getPath('temp'), `cot-print-${process.pid}`)
let sessionDirReady = false
let previewSeq = 0

/** preview PDFs written for a window, oldest first */
const previewFiles = new Map<number, string[]>()
const sweepHooked = new Set<number>()

function ensureSessionDir(): string {
  if (!sessionDirReady) {
    mkdirSync(sessionDir, { recursive: true })
    sessionDirReady = true
  }
  return sessionDir
}

function forget(file: string): void {
  try {
    unlinkSync(file)
  } catch {
    // still framed by the panel, or already gone: the session sweep gets it
  }
}

/**
 * Keep the newest preview and drop the rest. The panel's iframe holds the file
 * it is displaying open, and Windows refuses to unlink an open file, so the
 * *previous* one is only dropped once the panel has moved on to a newer one.
 */
function recordPreview(windowId: number, file: string): void {
  const files = previewFiles.get(windowId) ?? []
  files.push(file)
  while (files.length > 2) {
    const stale = files.shift()
    if (stale) forget(stale)
  }
  previewFiles.set(windowId, files)

  if (sweepHooked.has(windowId)) return
  const owner = BrowserWindow.fromId(windowId)
  if (!owner) return
  sweepHooked.add(windowId)
  owner.once('closed', () => {
    sweepHooked.delete(windowId)
    for (const path of previewFiles.get(windowId) ?? []) forget(path)
    previewFiles.delete(windowId)
  })
}

/**
 * Drop the kept-warm render window once the app has no real windows left.
 *
 * Electron only fires `window-all-closed` when *every* window is gone, so a
 * hidden preview window outliving the last document window would keep the app
 * running invisibly — the same trap the utility panels avoid by being
 * destroyed rather than hidden at quit.
 */
export function releaseIdlePrintWindow(): void {
  const win = previewWindow
  if (!win || win.isDestroyed()) return
  const others = BrowserWindow.getAllWindows().filter(
    (other) => other !== win && !other.isDestroyed(),
  )
  if (others.length > 0) return
  previewWindow = null
  win.destroy()
}

/** last resort on quit: nothing of ours survives in the user's temp directory */
export function sweepPrintTempFiles(): void {
  if (previewWindow && !previewWindow.isDestroyed()) previewWindow.destroy()
  previewWindow = null
  previewFiles.clear()
  sweepHooked.clear()
  if (!sessionDirReady) return
  try {
    rmSync(sessionDir, { recursive: true, force: true })
  } catch {
    // a file the panel still has open; the OS clears temp eventually
  }
  sessionDirReady = false
}

// ---------------------------------------------------------------- printers

/**
 * Windows records the default printer as `"<printer>,<driver>,<port>"` under
 * HKCU — the value `GetDefaultPrinter` reads. Electron 43 does not surface it:
 * `getPrintersAsync()` returns an empty `options` bag on this platform.
 */
function defaultPrinterName(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows', '/v', 'Device'],
      { timeout: 3000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null)
        const match = /\bDevice\s+REG_SZ\s+(.+)/.exec(stdout)
        const value = match?.[1]?.trim()
        if (!value) return resolve(null)
        const name = value.split(',')[0]?.trim()
        resolve(name ? name : null)
      },
    )
  })
}

export async function listPrinters(): Promise<PrinterInfo[]> {
  // any live webContents can enumerate; a machine mid-teardown may have none
  const host = BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())
  if (!host) return []

  let printers: Awaited<ReturnType<typeof host.webContents.getPrintersAsync>>
  try {
    printers = await host.webContents.getPrintersAsync()
  } catch {
    return []
  }
  if (printers.length === 0) return []

  const fallback = await defaultPrinterName()
  const defaultName = fallback?.toLowerCase() ?? null
  const mapped: PrinterInfo[] = printers.map((printer) => ({
    name: printer.name,
    displayName: printer.displayName || printer.name,
    isDefault: defaultName !== null && printer.name.toLowerCase() === defaultName,
    ...(printer.description ? { status: printer.description } : {}),
  }))
  // an unreadable registry must not leave the panel with nothing selected
  if (!mapped.some((printer) => printer.isDefault) && mapped[0]) mapped[0].isDefault = true
  return mapped
}

// ---------------------------------------------------------------- operations

/**
 * Paginate the print document (Swift: the print panel's preview pane).
 *
 * `printToPDF` margins are in **inches** and its `scale` is a factor, both
 * verified against Electron 43 on Windows: a 4-unit margin on Letter narrows
 * the text column to half an inch, and `scale: 0.5` halves the page count.
 */
export async function renderToPdf(html: string, layout: PrintLayout): Promise<Uint8Array | null> {
  try {
    return await withPrintWindow(html, true, (win) =>
      win.webContents.printToPDF({
        pageSize: pdfPageSize(layout.pageSize),
        landscape: Boolean(layout.landscape),
        printBackground: Boolean(layout.printBackground),
        scale: scaleFactorOf(layout) / 100,
        ...(layout.margins
          ? {
              margins: {
                marginType: 'custom' as const,
                top: layout.margins.top,
                bottom: layout.margins.bottom,
                left: layout.margins.left,
                right: layout.margins.right,
              },
            }
          : {}),
      }),
    )
  } catch {
    return null
  }
}

/**
 * Render the preview and hand the panel a URL its iframe can actually load.
 *
 * Packaged, the renderer itself lives on `file:` and frames the temp PDF
 * directly. In dev it is served over http from Vite, and Chromium refuses a
 * `file:` subframe from an http document ("Not allowed to load local
 * resource"), so the same bytes travel as a `data:` URL instead — Chromium's
 * built-in PDF viewer renders both. The temp file is written either way: it is
 * the artifact the panel's Save-as-PDF and any external opener want.
 */
export async function renderPreview(
  windowId: number,
  html: string,
  layout: PrintLayout,
): Promise<PrintRenderResult | null> {
  const pdf = await renderToPdf(html, layout)
  if (!pdf) return null

  const pageCount = pdfPageCount(pdf)
  let fileUrl: string
  try {
    const file = join(ensureSessionDir(), `preview-${windowId}-${(previewSeq += 1)}.pdf`)
    writeFileSync(file, pdf)
    recordPreview(windowId, file)
    fileUrl = rendererIsRemote()
      ? `data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}`
      : pathToFileURL(file).href
  } catch {
    return null
  }
  return { fileUrl, pageCount }
}

/** true while the renderer is served by the dev server, i.e. not on `file:` */
function rendererIsRemote(): boolean {
  return !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)
}

/** '1-5, 8' → Electron's 0-based inclusive ranges */
function parsePageRanges(spec: PrintSendRequest['pageRanges']): PageRanges[] {
  if (!spec) return []
  if (Array.isArray(spec)) {
    return spec.filter((range) => Number.isFinite(range.from) && Number.isFinite(range.to))
  }
  const ranges: PageRanges[] = []
  for (const part of spec.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part)
    if (!match?.[1]) continue
    const from = Number(match[1]) - 1
    const to = match[2] ? Number(match[2]) - 1 : from
    if (from >= 0 && to >= from) ranges.push({ from, to })
  }
  return ranges
}

/**
 * Send the document to a printer (Swift: `NSPrintOperation.run()`).
 *
 * The silent path is the one the panel means: it already collected printer,
 * copies, paper and scale, so nothing more should be asked. When Windows
 * refuses it — no default printer configured, a driver that rejects the
 * settings — the OS dialog is offered once as a last resort rather than
 * failing the user's Print command outright.
 */
export async function sendToPrinter(request: PrintSendRequest): Promise<boolean> {
  const { layout } = request
  const copies = Math.max(1, Math.round(Number(request.copies) || 1))
  const pageRanges = parsePageRanges(request.pageRanges)
  const margins = request.layout.margins

  try {
    return await withPrintWindow(request.html, false, async (win) => {
      const base = {
        printBackground: Boolean(layout.printBackground),
        landscape: Boolean(layout.landscape),
        pageSize: printPageSize(layout.pageSize),
        scaleFactor: scaleFactorOf(layout),
        copies,
        ...(request.deviceName ? { deviceName: request.deviceName } : {}),
        ...(pageRanges.length > 0 ? { pageRanges } : {}),
        // print() documents its margins in pixels, unlike printToPDF's inches
        ...(margins
          ? {
              margins: {
                marginType: 'custom' as const,
                top: Math.round(margins.top * PX_PER_INCH),
                bottom: Math.round(margins.bottom * PX_PER_INCH),
                left: Math.round(margins.left * PX_PER_INCH),
                right: Math.round(margins.right * PX_PER_INCH),
              },
            }
          : {}),
      }

      if (await runPrint(win, { ...base, silent: true })) return true
      // last resort: let Windows ask for a printer the silent path could not find
      if (!win.isDestroyed()) win.show()
      return await runPrint(win, { ...base, silent: false })
    })
  } catch {
    return false
  }
}

/** one `webContents.print()` attempt, resolving false instead of throwing */
function runPrint(
  win: ElectronWindow,
  options: Parameters<ElectronWindow['webContents']['print']>[0],
): Promise<boolean> {
  return new Promise((resolve) => {
    if (win.isDestroyed()) return resolve(false)
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    try {
      // print() throws synchronously on "Invalid printer settings"
      win.webContents.print(options, (success) => done(success))
    } catch {
      done(false)
    }
    win.once('closed', () => done(false))
  })
}

/** Save the document as a PDF (Swift: the print panel's PDF ▾ > Save as PDF) */
export async function savePdf(
  owner: ElectronWindow | null,
  request: PrintSavePdfRequest,
): Promise<boolean> {
  const pdf = await renderToPdf(request.html, request.layout)
  if (!pdf) return false

  const defaultPath = (request.suggestedName ?? 'Untitled').replace(/\.pdf$/i, '') + '.pdf'
  const options = {
    defaultPath,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  }
  try {
    const result =
      owner && !owner.isDestroyed()
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return false
    writeFileSync(result.filePath, pdf)
    return true
  } catch {
    return false
  }
}
