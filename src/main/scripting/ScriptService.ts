import { app } from 'electron'
import { watch, type FSWatcher } from 'chokidar'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import {
  parseScriptIO,
  parseScriptName,
  type ScriptIO,
  type ScriptMenuItem,
  type ScriptRunResult,
} from '@shared/scripting/model'

/**
 * The Windows scripting host (Swift: ScriptManager, adapted — AppleScript is
 * out; any interpreter reachable on PATH works). Scripts live in
 * `<userData>/Scripts/`; subfolders become submenus. The runner picks an
 * interpreter from the file extension, falling back to a shebang line, feeds
 * the document input on stdin, and reports stdout/stderr for the console.
 */

const SCRIPT_TIMEOUT_MS = 60_000
/** how long the folder watcher waits for a burst of writes to settle */
const SCRIPT_WATCH_DEBOUNCE_MS = 300
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024

/** extension -> command + leading args (the script path is appended) */
const RUNNERS: Record<string, [string, ...string[]]> = {
  '.ps1': ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'],
  '.py': ['python'],
  '.js': ['node'],
  '.mjs': ['node'],
  '.rb': ['ruby'],
  '.pl': ['perl'],
  '.php': ['php'],
  '.sh': ['bash'],
  '.bat': ['cmd', '/c'],
  '.cmd': ['cmd', '/c'],
}

const SCRIPT_EXTENSIONS = new Set([...Object.keys(RUNNERS), '.exe'])

class ScriptService {
  get scriptsDir(): string {
    return join(app.getPath('userData'), 'Scripts')
  }

  /** Make sure the folder exists (Open Scripts Folder should land somewhere). */
  ensureDir(): string {
    mkdirSync(this.scriptsDir, { recursive: true })
    return this.scriptsDir
  }

  /**
   * Watch the Scripts folder and call `listener` (coalesced) whenever anything
   * in it changes, so the menu rebuilds itself. Upstream's ScriptManager does
   * the same with an NSFilePresenter on the scripts directory — which is why it
   * has no "Reload Scripts" command, and neither do we.
   *
   * Returns a disposer. Calling it twice is safe.
   */
  watchDir(listener: () => void): () => void {
    this.ensureDir()
    let timer: NodeJS.Timeout | null = null
    const notify = () => {
      if (timer) clearTimeout(timer)
      // an editor saving a script fires several events; wait for the flurry
      timer = setTimeout(() => {
        timer = null
        listener()
      }, SCRIPT_WATCH_DEBOUNCE_MS)
    }
    let watcher: FSWatcher | null = watch(this.scriptsDir, {
      ignoreInitial: true,
      persistent: true,
      // subfolders become submenus, so the whole tree matters
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
    })
    watcher.on('all', notify)
    watcher.on('error', () => {}) // a vanished folder must not crash the app
    return () => {
      if (timer) clearTimeout(timer)
      timer = null
      const current = watcher
      watcher = null
      void current?.close()
    }
  }

  /** The menu tree: scripts and nested folders, ordered by prefix then name. */
  list(): ScriptMenuItem[] {
    return this.listDir(this.scriptsDir)
  }

  private listDir(dir: string): ScriptMenuItem[] {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return []
    }
    const items: Array<ScriptMenuItem & { order: number | null }> = []
    for (const name of names) {
      if (name.startsWith('.')) continue
      const path = join(dir, name)
      let isDir = false
      try {
        isDir = statSync(path).isDirectory()
      } catch {
        continue
      }
      if (isDir) {
        const children = this.listDir(path)
        if (children.length > 0) {
          items.push({ kind: 'folder', path, title: name, shortcut: null, children, order: null })
        }
        continue
      }
      if (!SCRIPT_EXTENSIONS.has(extname(name).toLowerCase())) continue
      const parsed = parseScriptName(name)
      items.push({
        kind: 'script',
        path,
        title: parsed.title,
        shortcut: parsed.shortcut,
        order: parsed.order,
      })
    }
    items.sort((a, b) => {
      if (a.order !== null && b.order !== null) return a.order - b.order
      if (a.order !== null) return -1
      if (b.order !== null) return 1
      return a.title.localeCompare(b.title)
    })
    return items.map(({ order: _order, ...item }) => item)
  }

  /** The script's I/O directives (what input to send, what to do with output). */
  describe(path: string): ScriptIO {
    try {
      return parseScriptIO(readFileSync(path, 'utf8'))
    } catch {
      return { input: 'none', output: 'discard' }
    }
  }

  /** interpreter command for a script file (extension, then shebang) */
  private runnerFor(path: string): [string, ...string[]] | null {
    const ext = extname(path).toLowerCase()
    if (ext === '.exe') return [path] as [string]
    const mapped = RUNNERS[ext]
    if (mapped) return [...mapped] as [string, ...string[]]
    try {
      const firstLine = readFileSync(path, 'utf8').split('\n', 1)[0] ?? ''
      const shebang = /^#!\s*(?:\/usr\/bin\/env\s+)?(?:.*[\\/])?([\w.]+)/.exec(firstLine)
      if (shebang?.[1]) return [shebang[1]]
    } catch {
      // unreadable: no runner
    }
    return null
  }

  /** Run a script, feeding `input` on stdin; resolves with captured output. */
  run(path: string, input: string): Promise<ScriptRunResult> {
    const runner = this.runnerFor(path)
    if (runner === null) {
      return Promise.resolve({
        ok: false,
        stdout: '',
        stderr: '',
        exitCode: null,
        error: 'No interpreter is known for this script type.',
      })
    }
    const [command, ...leadingArgs] = runner
    const args = command === path ? [] : [...leadingArgs, path]

    return new Promise((resolve) => {
      let child
      try {
        child = spawn(command, args, {
          cwd: this.scriptsDir,
          windowsHide: true,
          env: process.env,
        })
      } catch (error) {
        resolve({
          ok: false,
          stdout: '',
          stderr: '',
          exitCode: null,
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }

      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result: ScriptRunResult) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }
      const timer = setTimeout(() => {
        child.kill()
        finish({
          ok: false,
          stdout,
          stderr,
          exitCode: null,
          error: `Script timed out after ${SCRIPT_TIMEOUT_MS / 1000}s.`,
        })
      }, SCRIPT_TIMEOUT_MS)

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString('utf8')
      })
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => {
        finish({
          ok: false,
          stdout,
          stderr,
          exitCode: null,
          error:
            (error as NodeJS.ErrnoException).code === 'ENOENT'
              ? `The interpreter “${command}” was not found on PATH.`
              : error.message,
        })
      })
      child.on('close', (code) => {
        finish({ ok: code === 0, stdout, stderr, exitCode: code })
      })

      child.stdin.on('error', () => {}) // script may never read stdin
      child.stdin.write(input, () => child.stdin.end())
    })
  }
}

export const scriptService = new ScriptService()
