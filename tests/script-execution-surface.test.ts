import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * What the scripting host is willing to launch.
 *
 * The Script menu spawns interpreters, which is an upstream feature and stays.
 * These assertions pin the shape of that capability so it cannot quietly widen
 * again: a GUI process that launches `powershell -ExecutionPolicy Bypass`, runs
 * a bare `.exe` out of a writable profile directory, or executes an arbitrary
 * path handed to it over IPC is describing malware behaviour, and endpoint
 * protection scores it accordingly.
 */

const scriptsRoot = mkdtempSync(join(tmpdir(), 'cot-scripts-'))

vi.mock('electron', () => ({
  app: { getPath: () => scriptsRoot },
}))
vi.mock('chokidar', () => ({ watch: () => ({ on: () => undefined, close: () => undefined }) }))

const spawn = vi.fn()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))

const { RUNNERS, SCRIPT_EXTENSIONS, scriptService } = await import(
  '../src/main/scripting/ScriptService'
)

describe('interpreter table', () => {
  it('runs PowerShell under RemoteSigned, never Bypass', () => {
    const ps1 = RUNNERS['.ps1']
    expect(ps1).toContain('RemoteSigned')
    expect(ps1).not.toContain('Bypass')
  })

  it('accepts only interpreted scripts, never a bare executable', () => {
    // upstream's ScriptDescriptor resolves by UTType and rejects a compiled
    // binary, so `.exe` must not be runnable here either
    expect(SCRIPT_EXTENSIONS.has('.exe')).toBe(false)
    expect([...SCRIPT_EXTENSIONS].every((ext) => ext in RUNNERS)).toBe(true)
  })
})

describe('run() containment', () => {
  it('refuses a path outside the Scripts folder without spawning anything', async () => {
    spawn.mockClear()
    const result = await scriptService.run('C:\\Windows\\System32\\calc.exe', '')

    expect(result.ok).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('refuses to climb out of the Scripts folder', async () => {
    spawn.mockClear()
    const escape = join(scriptsRoot, '..', 'elsewhere', 'evil.ps1')
    const result = await scriptService.run(escape, '')

    expect(result.ok).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('refuses an unknown extension inside the folder', async () => {
    spawn.mockClear()
    const result = await scriptService.run(join(scriptsRoot, 'payload.dll'), '')

    expect(result.ok).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })
})
