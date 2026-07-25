import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { Push } from '../src/shared/ipc/channels'
import type {
  FolderSearchDonePayload,
  FolderSearchRequest,
  FolderSearchResultsPayload,
} from '../src/shared/ipc/channels'
import type { FileScope } from '../src/shared/find/fileScope'

const userDataDir = mkdtempSync(join(tmpdir(), 'cot-search-userdata-'))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
  shell: {
    readShortcutLink: () => {
      throw new Error('not a shortcut')
    },
  },
  BrowserWindow: class {},
}))

const { runFolderSearch, findInvalidScopePattern, isHiddenName, MAX_FILE_BYTES, SMALL_FILE_BYTES } =
  await import('../src/main/find/folderSearch')

/** collects what a search pushed to its window */
function fakeWindow() {
  const results: FolderSearchResultsPayload[] = []
  let done: FolderSearchDonePayload | null = null
  const win = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (channel === Push.folderSearchResults) results.push(payload as FolderSearchResultsPayload)
        if (channel === Push.folderSearchDone) done = payload as FolderSearchDonePayload
      },
    },
  }
  return {
    win: win as unknown as BrowserWindow,
    results,
    get done(): FolderSearchDonePayload {
      if (done === null) throw new Error('the search never reported done')
      return done
    },
  }
}

let root: string

function request(over: Partial<FolderSearchRequest> = {}): FolderSearchRequest {
  return {
    root,
    pattern: 'needle',
    usesRegex: false,
    ignoresCase: false,
    includesHiddenFiles: false,
    includesOtherFileTypes: false,
    ...over,
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cot-search-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('isHiddenName', () => {
  it('treats dot-prefixed names as hidden', () => {
    expect(isHiddenName('.env')).toBe(true)
    expect(isHiddenName('env')).toBe(false)
  })
})

describe('findInvalidScopePattern', () => {
  const scope = (conditions: FileScope['conditions']): FileScope => ({
    name: 'Scope',
    matchAll: true,
    conditions,
  })

  it('reports the first unusable regex', () => {
    expect(findInvalidScopePattern(scope([]))).toBeNull()
    expect(
      findInvalidScopePattern(scope([{ subject: 'fileName', predicate: 'contains', value: '(' }])),
    ).toBeNull()
    expect(
      findInvalidScopePattern(
        scope([{ subject: 'fileName', predicate: 'matchesRegex', value: '\\d+' }]),
      ),
    ).toBeNull()
    expect(
      findInvalidScopePattern(
        scope([{ subject: 'fileName', predicate: 'matchesRegex', value: '[unclosed' }]),
      ),
    ).toBe('[unclosed')
  })
})

describe('runFolderSearch — matching', () => {
  it('reports matches with line and column', async () => {
    writeFileSync(join(root, 'a.txt'), 'first line\nhas a needle here\n')
    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1 })
    const file = target.results[0]?.files[0]
    expect(file?.path).toBe(join(root, 'a.txt'))
    expect(file?.matches[0]).toMatchObject({ line: 2, column: 7, lineText: 'has a needle here' })
  })

  it('reports a bad regex pattern once, without searching', async () => {
    writeFileSync(join(root, 'a.txt'), 'needle')
    const target = fakeWindow()
    await runFolderSearch(target.win, request({ pattern: '[unclosed', usesRegex: true }))

    expect(target.done.error).toBeTruthy()
    expect(target.done.fileCount).toBe(0)
  })
})

describe('runFolderSearch — large files', () => {
  // 100 bytes per line keeps the arithmetic below exact
  const LINE = `${'x'.repeat(99)}\n`
  const HIT = `needle${'x'.repeat(93)}\n`

  it('uses upstream’s 1 GB ceiling, not a buffer-sized one', () => {
    expect(MAX_FILE_BYTES).toBe(1024 * 1024 * 1024)
    expect(SMALL_FILE_BYTES).toBeLessThan(MAX_FILE_BYTES)
  })

  it('searches a file past the whole-read threshold, across window boundaries', async () => {
    // ~5 MiB: well over SMALL_FILE_BYTES, so it takes the streaming path and
    // crosses several search windows on the way
    const lineCount = Math.ceil((SMALL_FILE_BYTES + 1024 * 1024) / 100)
    // first line, a line either side of each window boundary, and the last
    const hits = [0, 10_484, 10_486, 20_970, lineCount - 1]
    const lines = new Array<string>(lineCount).fill(LINE)
    for (const index of hits) lines[index] = HIT
    writeFileSync(join(root, 'big.txt'), lines.join(''))

    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: hits.length, skippedCount: 0 })
    const matches = target.results.flatMap((r) => r.files).flatMap((f) => f.matches)
    // every hit found exactly once, with document-absolute line/offset
    expect(matches.map((m) => m.line)).toEqual(hits.map((index) => index + 1))
    expect(matches.map((m) => m.from)).toEqual(hits.map((index) => index * 100))
    expect(matches.every((m) => m.column === 1)).toBe(true)
  })

  it('decodes multi-byte characters that straddle a read boundary', async () => {
    // an odd leading byte puts the 1 MiB read boundary in the middle of a
    // two-byte character; a per-chunk decode would corrupt it and shift offsets
    const head = `a${'é'.repeat(2_500_000)}\n`
    writeFileSync(join(root, 'wide.txt'), `${head}has a needle here\n`, 'utf8')

    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1 })
    const match = target.results.flatMap((r) => r.files).flatMap((f) => f.matches)[0]
    expect(match).toMatchObject({ line: 2, column: 7, lineText: 'has a needle here' })
    expect(match?.from).toBe(head.length + 6)
  })

  it('still refuses a file over the ceiling, on stat alone', async () => {
    writeFileSync(join(root, 'small.txt'), 'a needle')
    // truncate sets the size without writing a gigabyte of zeros; the walk
    // refuses it on stat, so nothing ever reads those bytes
    writeFileSync(join(root, 'huge.txt'), 'needle')
    truncateSync(join(root, 'huge.txt'), MAX_FILE_BYTES + 1)

    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1, skippedCount: 1 })
    expect(target.results.flatMap((r) => r.files).map((f) => f.path)).toEqual([
      join(root, 'small.txt'),
    ])
  })
})

describe('runFolderSearch — skip rules and counts', () => {
  it('skips hidden files and hidden directories by default', async () => {
    writeFileSync(join(root, 'visible.txt'), 'needle')
    writeFileSync(join(root, '.hidden.txt'), 'needle')
    mkdirSync(join(root, '.hiddendir'))
    writeFileSync(join(root, '.hiddendir', 'inner.txt'), 'needle')

    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1, skippedCount: 1 })
  })

  it('searches hidden files when asked to', async () => {
    writeFileSync(join(root, 'visible.txt'), 'needle')
    writeFileSync(join(root, '.hidden.txt'), 'needle')
    mkdirSync(join(root, '.hiddendir'))
    writeFileSync(join(root, '.hiddendir', 'inner.txt'), 'needle')

    const target = fakeWindow()
    await runFolderSearch(target.win, request({ includesHiddenFiles: true }))

    expect(target.done).toMatchObject({ fileCount: 3, matchCount: 3, skippedCount: 0 })
  })

  it('counts files skipped by extension, by scope, and for binary content', async () => {
    writeFileSync(join(root, 'keep.txt'), 'needle')
    writeFileSync(join(root, 'skip.png'), 'needle') // binary-ish extension
    writeFileSync(join(root, 'other.md'), 'needle') // outside the scope
    writeFileSync(join(root, 'blob.dat'), Buffer.from([0x6e, 0x00, 0x65])) // NUL = binary

    const scope: FileScope = {
      name: 'Text only',
      matchAll: true,
      conditions: [{ subject: 'extension', predicate: 'is', value: 'txt' }],
    }
    const target = fakeWindow()
    await runFolderSearch(target.win, request({ scope }))

    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1, skippedCount: 3 })
    expect(target.done.unreadableCount).toBe(0)
  })

  it('counts MATCHING files, not files scanned (upstream: “N matches in M files”)', async () => {
    writeFileSync(join(root, 'hit.txt'), 'needle')
    writeFileSync(join(root, 'miss-one.txt'), 'nothing of interest')
    writeFileSync(join(root, 'miss-two.txt'), 'nothing here either')

    const target = fakeWindow()
    await runFolderSearch(target.win, request())

    // three readable text files, one of them with a hit: "1 match in 1 file"
    expect(target.done).toMatchObject({
      fileCount: 1,
      matchCount: 1,
      skippedCount: 0,
      unreadableCount: 0,
    })
  })

  it('counts unreadable directories', async () => {
    writeFileSync(join(root, 'a.txt'), 'needle')
    const target = fakeWindow()
    // a path that vanishes between listing and stat is the same failure shape
    await runFolderSearch(target.win, request({ root: join(root, 'nope') }))
    expect(target.done).toMatchObject({ fileCount: 0, unreadableCount: 1 })
  })
})

describe('runFolderSearch — invalid scope', () => {
  it('signals invalidScope instead of quietly matching nothing', async () => {
    writeFileSync(join(root, 'a.txt'), 'needle')
    const scope: FileScope = {
      name: 'Broken',
      matchAll: true,
      conditions: [{ subject: 'fileName', predicate: 'matchesRegex', value: '[unclosed' }],
    }

    const target = fakeWindow()
    await runFolderSearch(target.win, request({ scope }))

    expect(target.done.invalidScope).toBe(true)
    expect(target.done).toMatchObject({ fileCount: 0, matchCount: 0 })
    expect(target.results).toHaveLength(0)
  })

  it('runs normally for a scope whose regex is valid', async () => {
    writeFileSync(join(root, 'a.txt'), 'needle')
    const scope: FileScope = {
      name: 'Fine',
      matchAll: true,
      conditions: [{ subject: 'fileName', predicate: 'matchesRegex', value: '^a\\.' }],
    }

    const target = fakeWindow()
    await runFolderSearch(target.win, request({ scope }))

    expect(target.done.invalidScope).toBeUndefined()
    expect(target.done).toMatchObject({ fileCount: 1, matchCount: 1 })
  })
})
