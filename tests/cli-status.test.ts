import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, describe, expect, it } from 'vitest'

import { probeCliTool } from '../src/main/cli/cliStatus'

/**
 * The install probe behind Settings ▸ General ▸ "Command-line tool". It has to
 * resolve `cot` exactly the way a shell would, because the pane claims the
 * result is where the tool is "installed at".
 */

const root = mkdtempSync(join(tmpdir(), 'cot-cli-status-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function dirWith(name: string, files: string[]): string {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  for (const file of files) writeFileSync(join(dir, file), '')
  return dir
}

const PATHEXT = '.COM;.EXE;.BAT;.CMD'

describe('probeCliTool — is the `cot` launcher reachable?', () => {
  it('reports not installed when nothing on PATH is named cot', () => {
    const dir = dirWith('empty', ['other.cmd'])
    expect(probeCliTool({ PATH: dir, PATHEXT })).toEqual({ installed: false, path: null })
  })

  it('reports the resolved launcher when the bundled cot.cmd is on PATH', () => {
    const dir = dirWith('installed', ['cot.cmd'])
    expect(probeCliTool({ PATH: dir, PATHEXT })).toEqual({
      installed: true,
      path: join(dir, 'cot.cmd'),
    })
  })

  it('reports nothing when PATH is unset', () => {
    expect(probeCliTool({ PATHEXT })).toEqual({ installed: false, path: null })
  })

  it('takes the first PATH entry that has it, like the shell', () => {
    const first = dirWith('first', ['cot.cmd'])
    const second = dirWith('second', ['cot.cmd'])
    expect(probeCliTool({ PATH: [first, second].join(delimiter), PATHEXT }).path).toBe(
      join(first, 'cot.cmd'),
    )
  })

  it('prefers the extension PATHEXT lists first', () => {
    const dir = dirWith('both', ['cot.cmd', 'cot.exe'])
    expect(probeCliTool({ PATH: dir, PATHEXT }).path).toBe(join(dir, 'cot.exe'))
  })

  it('finds an extension-less launcher too (a POSIX-style shim)', () => {
    const dir = dirWith('bare', ['cot'])
    expect(probeCliTool({ PATH: dir, PATHEXT }).path).toBe(join(dir, 'cot'))
  })

  it('tolerates quoted PATH entries, as cmd.exe does', () => {
    const dir = dirWith('quoted', ['cot.cmd'])
    expect(probeCliTool({ PATH: `"${dir}"`, PATHEXT }).path).toBe(join(dir, 'cot.cmd'))
  })

  it('skips relative PATH entries: they name no stable install location', () => {
    expect(probeCliTool({ PATH: `.${delimiter}..`, PATHEXT })).toEqual({
      installed: false,
      path: null,
    })
  })

  it('ignores a directory named cot.cmd rather than calling it installed', () => {
    const dir = join(root, 'dirnamed')
    mkdirSync(join(dir, 'cot.cmd'), { recursive: true })
    expect(probeCliTool({ PATH: dir, PATHEXT })).toEqual({ installed: false, path: null })
  })
})
