import { readdirSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Dirent } from 'node:fs'
import type { CliToolStatus } from '@shared/ipc/channels'

/**
 * Install probe for the `cot` command-line tool, shown in Settings ▸ General
 * (Swift: `CommandLineToolManager`, which stats the `/usr/local/bin/cot`
 * symlink and reports where it points).
 *
 * There are no symlinks to inspect on Windows: `cot` is installed by putting
 * the bundled launcher directory (`resources/cli`, holding `cot.cmd`) on the
 * user's PATH. So the probe resolves `cot` the way `cmd.exe` would — walk PATH
 * in order, try each PATHEXT suffix in order — and reports the first hit. That
 * is exactly the file a shell would run, which is what the pane claims when it
 * says "installed at …". The path is reported with the directory entry's real
 * on-disk casing, not the casing of the PATHEXT suffix that matched it.
 */

/** the executable suffixes a bare `cot` may resolve to, most likely first */
const FALLBACK_PATHEXT = ['.COM', '.EXE', '.BAT', '.CMD']

/** PATHEXT as a list, always including the bare (extension-less) name last */
function executableSuffixes(env: NodeJS.ProcessEnv): string[] {
  const raw = env.PATHEXT ?? ''
  const configured = raw
    .split(delimiter)
    .map((item) => item.trim())
    .filter((item) => item.startsWith('.'))
  const suffixes = configured.length > 0 ? configured : FALLBACK_PATHEXT
  return [...suffixes, '']
}

/** PATH as a list of directories, with the surrounding quotes cmd.exe tolerates removed */
function searchDirectories(env: NodeJS.ProcessEnv): string[] {
  // Windows environment variables are case-insensitive, but process.env keys
  // are not normalised on every platform the unit tests run under
  const raw = env.PATH ?? env.Path ?? env.path ?? ''
  return raw
    .split(delimiter)
    .map((item) => item.trim().replace(/^"(.*)"$/, '$1'))
    .filter((item) => item.length > 0)
}

function listDirectory(path: string): Dirent[] {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    return [] // unreadable or gone: just not where `cot` lives
  }
}

/** a launchable file — a real file, or a link standing in for one */
function isLaunchable(entry: Dirent): boolean {
  return entry.isFile() || entry.isSymbolicLink()
}

/**
 * Resolve the `cot` launcher the way the shell would, or report it missing.
 * `env` is injectable so the resolution is unit-testable without touching PATH.
 */
export function probeCliTool(env: NodeJS.ProcessEnv = process.env): CliToolStatus {
  const suffixes = executableSuffixes(env)
  for (const directory of searchDirectories(env)) {
    // a relative PATH entry is resolved against the process's cwd by the shell;
    // it can never name a stable install location, so skip it
    if (!isAbsolute(directory)) continue
    const entries = listDirectory(directory).filter(isLaunchable)
    if (entries.length === 0) continue
    for (const suffix of suffixes) {
      const wanted = `cot${suffix}`.toLowerCase()
      const hit = entries.find((entry) => entry.name.toLowerCase() === wanted)
      if (hit !== undefined) return { installed: true, path: join(directory, hit.name) }
    }
  }
  return { installed: false, path: null }
}
