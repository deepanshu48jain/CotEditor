import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The main-process open pipeline: which untitled placeholder an open may take
 * over (upstream `DocumentController.transientDocument`), where an open lands
 * (`windowTabbing`), what Rename accepts, and the promise that an external
 * change never silently overwrites an edited buffer.
 */

let userDataDir = mkdtempSync(join(tmpdir(), 'cot-docstore-'))
let workDir = mkdtempSync(join(tmpdir(), 'cot-docwork-'))

/** every push main sent to a window, in order */
const sent: Array<{ windowId: number; channel: string; payload: unknown }> = []

/** the file-change callback DocumentStore registered on the watcher */
let onFileChange: ((docId: string, kind: 'changed' | 'deleted') => void) | null = null

/** the directory the next showOpenDialog resolves to, or null to cancel */
let pickedDirectory: string | null = null

vi.mock('electron', () => {
  const fakeWindow = (id: number) => ({
    id,
    isDestroyed: () => false,
    isMinimized: () => false,
    isFullScreen: () => false,
    restore: () => {},
    focus: () => {},
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => sent.push({ windowId: id, channel, payload }),
    },
  })
  return {
    app: {
      isPackaged: false,
      getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
      on: () => {},
      addRecentDocument: () => {},
      clearRecentDocuments: () => {},
    },
    BrowserWindow: {
      fromId: (id: number) => fakeWindow(id),
      getAllWindows: () => [],
      fromWebContents: () => null,
    },
    dialog: {
      showMessageBox: async () => ({ response: 0, checkboxChecked: false }),
      showOpenDialog: async () => ({
        canceled: pickedDirectory === null,
        filePaths: pickedDirectory === null ? [] : [pickedDirectory],
      }),
      showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
    },
    ipcMain: { handle: () => {} },
    clipboard: { writeText: () => {} },
    shell: { showItemInFolder: () => {} },
    nativeTheme: { on: () => {}, shouldUseDarkColors: false },
    screen: { getAllDisplays: () => [], getDisplayMatching: () => ({ workArea: {} }) },
  }
})

vi.mock('../src/main/documents/FileWatcher', () => ({
  fileWatcher: {
    onChange: (cb: (docId: string, kind: 'changed' | 'deleted') => void) => {
      onFileChange = cb
    },
    watch: () => {},
    unwatch: () => {},
    markSaved: () => {},
  },
}))

const {
  documentStore,
  fileNameRejection,
  nextDuplicateName,
} = await import('../src/main/documents/DocumentStore')
const {
  closeAlertContent,
  closeConfirmationForResponse,
  lossySaveAlertContent,
  openAlertContent,
  openPathsPerPreference,
  resolveOpenMode,
} = await import('../src/main/ipc/documentHandlers')
const { windowManager } = await import('../src/main/windows/WindowManager')
const { settingsService } = await import('../src/main/userdata/SettingsService')

const WINDOW = 11

/** write a file in the scratch directory and open it as a document */
async function openFile(name: string, text = 'hello\n'): Promise<string> {
  const path = join(workDir, name)
  writeFileSync(path, text, 'utf8')
  const result = await documentStore.openPath(WINDOW, path)
  return result.meta.docId
}

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'cot-docstore-'))
  workDir = mkdtempSync(join(tmpdir(), 'cot-docwork-'))
  sent.length = 0
  pickedDirectory = null
})

afterEach(() => {
  // every test's documents live in one window; dropping it resets the store
  documentStore.closeWindow(WINDOW)
  documentStore.closeWindow(WINDOW + 1)
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(workDir, { recursive: true, force: true })
})

describe('transientDocument — which placeholder an open may take over', () => {
  it('claims the sole untouched transient untitled document', () => {
    const meta = documentStore.newUntitled(WINDOW, { transient: true })
    expect(documentStore.transientDocument()?.meta.docId).toBe(meta.docId)
  })

  it('never claims a plain untitled document', () => {
    documentStore.newUntitled(WINDOW)
    expect(documentStore.transientDocument()).toBeNull()
  })

  it('releases the claim once the placeholder is edited', () => {
    const meta = documentStore.newUntitled(WINDOW, { transient: true })
    documentStore.setDirty(meta.docId, true)
    expect(documentStore.transientDocument()).toBeNull()
  })

  it('does not re-claim a placeholder that was edited and then saved clean', () => {
    const meta = documentStore.newUntitled(WINDOW, { transient: true })
    documentStore.setDirty(meta.docId, true)
    documentStore.setDirty(meta.docId, false)
    expect(documentStore.transientDocument()).toBeNull()
  })

  it('releases the claim as soon as a second untitled document joins', () => {
    documentStore.newUntitled(WINDOW, { transient: true })
    documentStore.newUntitled(WINDOW)
    expect(documentStore.transientDocument()).toBeNull()
  })

  it('releases the claim when a file is opened beside it, even after that file closes', async () => {
    const transient = documentStore.newUntitled(WINDOW, { transient: true })
    const opened = await openFile('a.txt')
    expect(documentStore.transientDocument()).toBeNull()
    documentStore.close(opened)
    // back to a single document, but the claim is spent: it is a real tab now
    expect(documentStore.transientDocument()).toBeNull()
    expect(documentStore.getMeta(transient.docId)).not.toBeNull()
  })

  it('does not claim a placeholder living beside documents in another window', () => {
    documentStore.newUntitled(WINDOW, { transient: true })
    documentStore.newUntitled(WINDOW + 1)
    // the store holds two documents in total, so nothing is claimable
    expect(documentStore.transientDocument()).toBeNull()
  })
})

describe('resolveOpenMode — where an open lands', () => {
  it('honors a forced mode over everything else', () => {
    expect(
      resolveOpenMode({
        forced: 'window',
        senderBrowsesFolder: false,
        tabbingPreference: 1,
        frontmostFullscreen: true,
      }),
    ).toBe('window')
    expect(
      resolveOpenMode({
        forced: 'tab',
        senderBrowsesFolder: true,
        tabbingPreference: 0,
        frontmostFullscreen: false,
      }),
    ).toBe('tab')
  })

  it('always spawns a window when a folder window is the sender', () => {
    for (const pref of [0, 1, 2, -1]) {
      expect(
        resolveOpenMode({
          senderBrowsesFolder: true,
          tabbingPreference: pref,
          frontmostFullscreen: true,
        }),
        `pref ${pref}`,
      ).toBe('window')
    }
  })

  it('follows the tabbing preference otherwise', () => {
    const decide = (tabbingPreference: number, frontmostFullscreen: boolean) =>
      resolveOpenMode({ senderBrowsesFolder: false, tabbingPreference, frontmostFullscreen })
    expect(decide(0, true)).toBe('window')
    expect(decide(1, false)).toBe('tab')
    // -1/2 (inFullScreen) tab only while the frontmost window is full screen
    expect(decide(-1, false)).toBe('window')
    expect(decide(-1, true)).toBe('tab')
    expect(decide(2, true)).toBe('tab')
  })
})

describe('openPathsPerPreference — the transient claim vs a forced new window', () => {
  /** the fake sender window the pipeline sees */
  const sender = {
    id: WINDOW,
    isDestroyed: () => false,
    isMinimized: () => false,
    isFullScreen: () => false,
    restore: () => {},
    focus: () => {},
    webContents: { isDestroyed: () => false, send: () => {} },
  } as unknown as Parameters<typeof openPathsPerPreference>[0]

  it('takes over the untitled placeholder on an ordinary open', async () => {
    const placeholder = documentStore.newUntitled(WINDOW, { transient: true })
    const path = join(workDir, 'plain.txt')
    writeFileSync(path, 'hello', 'utf8')
    const spawn = vi
      .spyOn(windowManager, 'createDocumentWindowWithFiles')
      .mockReturnValue(null as never)

    const results = await openPathsPerPreference(sender, [path])

    expect(results.map((r) => r.meta.path)).toEqual([path])
    expect(spawn).not.toHaveBeenCalled()
    // the placeholder was released in favour of the real document
    expect(documentStore.getMeta(placeholder.docId)).toBeNull()
    spawn.mockRestore()
  })

  it('leaves the placeholder alone when the route forced a new window', async () => {
    // File > Open from a folder window: upstream always produces a standalone
    // document window and never routes into the DirectoryDocument
    const placeholder = documentStore.newUntitled(WINDOW, { transient: true })
    const path = join(workDir, 'forced.txt')
    writeFileSync(path, 'hello', 'utf8')
    const spawn = vi
      .spyOn(windowManager, 'createDocumentWindowWithFiles')
      .mockReturnValue(null as never)

    const results = await openPathsPerPreference(sender, [path], { mode: 'window' })

    expect(results).toEqual([])
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn.mock.calls[0]?.[0]).toEqual([{ path }])
    // untouched: the new window opens the file, this one keeps its placeholder
    expect(documentStore.getMeta(placeholder.docId)).not.toBeNull()
    spawn.mockRestore()
  })
})

describe('alert wording — verbatim from upstream', () => {
  it('spells the unsaved-changes prompt the way AppKit/CotEditor does', () => {
    const alert = closeAlertContent('draft.txt', null)
    expect(alert.message).toBe('Do you want to save the changes made to the document “draft.txt”?')
    expect(alert.detail).toBe('Your changes will be lost if you don’t save them.')
    expect(alert.buttons).toEqual(['Save', 'Don’t Save', 'Cancel'])
    expect(alert.defaultId).toBe(0)
    expect(alert.cancelId).toBe(2)
  })

  it('switches to the lossy-encoding variant when saving would drop characters', () => {
    const alert = closeAlertContent('draft.txt', 'Japanese (Shift JIS)')
    // DocumentClosingAlert.message + "\n" + LossyEncodingError.description
    expect(alert.message).toBe(
      'Do you want to save the changes made to the document “draft.txt”?\n' +
        'The document contains characters incompatible with “Japanese (Shift JIS).”',
    )
    expect(alert.detail).toBe(
      'Your changes will be lost if you don’t save them. ' +
        'Incompatible characters are either substituted or removed in saving.',
    )
    // the affirmative button changes, the ORDER does not
    expect(alert.buttons).toEqual(['Save Available Text', 'Don’t Save', 'Cancel'])
    expect(alert.cancelId).toBe(2)
  })

  it('maps every close-prompt button index the same way in both variants', () => {
    expect(closeConfirmationForResponse(0)).toBe('save')
    expect(closeConfirmationForResponse(1)).toBe('discard')
    expect(closeConfirmationForResponse(2)).toBe('cancel')
    // Escape resolves to cancelId (2); anything unexpected must not discard
    expect(closeConfirmationForResponse(-1)).toBe('cancel')
    for (const [index, label] of closeAlertContent('x', null).buttons.entries()) {
      const outcome = closeConfirmationForResponse(index)
      if (label === 'Cancel') expect(outcome).toBe('cancel')
      if (label.startsWith('Save')) expect(outcome).toBe('save')
      if (label.startsWith('Don')) expect(outcome).toBe('discard')
    }
  })

  it('spells the too-large and not-text-data open alerts, with Open first', () => {
    const large = openAlertContent('dump.log', { code: 'tooLarge', size: 1_200_000_000 })
    expect(large.message).toBe('The file “dump.log” has a size of 1.2 GB.')
    expect(large.detail).toBe(
      'Opening such a large file can make the application slow or unresponsive.\n\n' +
        'Do you really want to open the file?',
    )
    expect(large.buttons).toEqual(['Open', 'Cancel'])
    expect(large.defaultId).toBe(0)
    expect(large.cancelId).toBe(1)

    const binary = openAlertContent('logo.png', { code: 'binary', typeDescription: 'an image' })
    expect(binary.message).toBe('The file “logo.png” doesn’t appear to be text data.')
    expect(binary.detail).toBe(
      'The file appears to be an image.\n\nDo you really want to open the file?',
    )
  })

  it('falls back to "an unknown type" when nothing identifies the file', () => {
    const binary = openAlertContent('mystery', { code: 'binary' })
    expect(binary.detail).toBe(
      'The file appears to be an unknown type.\n\nDo you really want to open the file?',
    )
  })

  it('spells the save-time lossy alert (DocumentSavingError.lossyEncoding)', () => {
    const alert = lossySaveAlertContent('Japanese (Shift JIS)')
    expect(alert.message).toBe(
      'The document contains characters incompatible with “Japanese (Shift JIS).”',
    )
    expect(alert.detail).toBe(
      'Incompatible characters are either substituted or removed in saving. ' +
        'Do you want to save anyway?',
    )
    // upstream's recoveryOptions order: save first, review second, cancel last
    expect(alert.buttons).toEqual([
      'Save Available Text',
      'Review Incompatible Characters',
      'Cancel',
    ])
    expect(alert.defaultId).toBe(0)
    expect(alert.cancelId).toBe(2)
  })
})

describe('fileNameRejection — Rename validation', () => {
  it('accepts an ordinary name', () => {
    expect(fileNameRejection('notes.txt')).toBeNull()
    expect(fileNameRejection('.gitignore')).toBeNull()
    expect(fileNameRejection('a'.repeat(255))).toBeNull()
  })

  it('rejects an empty name', () => {
    expect(fileNameRejection('')).not.toBeNull()
  })

  it('rejects a name longer than 255 characters', () => {
    expect(fileNameRejection('a'.repeat(256))).not.toBeNull()
  })

  it('rejects every character Windows forbids, and newlines', () => {
    for (const char of ['\\', '/', ':', '*', '?', '"', '<', '>', '|', '\n', '\r']) {
      expect(fileNameRejection(`na${char}me.txt`), `char ${JSON.stringify(char)}`).not.toBeNull()
    }
  })

  it('rejects the directory entries . and ..', () => {
    expect(fileNameRejection('.')).not.toBeNull()
    expect(fileNameRejection('..')).not.toBeNull()
  })
})

describe('nextDuplicateName', () => {
  it('appends “ copy”, then numbers the copies', () => {
    expect(nextDuplicateName('a.txt', [])).toBe('a.txt copy')
    expect(nextDuplicateName('a.txt', ['a.txt copy'])).toBe('a.txt copy 2')
    expect(nextDuplicateName('a.txt', ['a.txt copy', 'a.txt copy 2'])).toBe('a.txt copy 3')
    // a gap in the sequence is filled rather than skipped
    expect(nextDuplicateName('a.txt', ['a.txt copy', 'a.txt copy 3'])).toBe('a.txt copy 2')
  })
})

describe('rename', () => {
  it('refuses an unsaved document', async () => {
    const meta = documentStore.newUntitled(WINDOW)
    expect(await documentStore.rename(meta.docId, 'x.txt')).toMatchObject({ ok: false })
  })

  it('refuses an invalid name without touching the file', async () => {
    const docId = await openFile('a.txt')
    const result = await documentStore.rename(docId, 'bad/name.txt')
    expect(result).toMatchObject({ ok: false })
    expect(documentStore.getMeta(docId)?.displayName).toBe('a.txt')
  })

  it('refuses a name already taken by a sibling', async () => {
    writeFileSync(join(workDir, 'taken.txt'), '', 'utf8')
    const docId = await openFile('a.txt')
    expect(await documentStore.rename(docId, 'taken.txt')).toMatchObject({ ok: false })
  })

  it('renames the file and follows it with the open document', async () => {
    const docId = await openFile('a.txt')
    const result = await documentStore.rename(docId, 'b.txt')
    expect(result).toEqual({ ok: true, path: join(workDir, 'b.txt') })
    expect(documentStore.getMeta(docId)?.path).toBe(join(workDir, 'b.txt'))
    expect(documentStore.getMeta(docId)?.displayName).toBe('b.txt')
  })

  it('treats renaming to the current name as a no-op success', async () => {
    const docId = await openFile('a.txt')
    expect(await documentStore.rename(docId, 'a.txt')).toEqual({
      ok: true,
      path: join(workDir, 'a.txt'),
    })
  })
})

describe('duplicate', () => {
  it('mints an untitled copy in the same window, inheriting the source format', async () => {
    const docId = await openFile('a.txt', 'body\r\n')
    documentStore.setLineEnding(docId, 'crlf')
    const source = documentStore.getMeta(docId)!
    const copy = documentStore.duplicate(docId)!
    expect(copy.path).toBeNull()
    expect(copy.displayName).toBe('a.txt copy')
    expect(copy.encoding).toBe(source.encoding)
    expect(copy.lineEnding).toBe('crlf')
    expect(copy.dirty).toBe(false)
    expect(documentStore.openFilePathsForWindow(WINDOW)).toEqual([join(workDir, 'a.txt')])
  })
})

describe('external change with the "revert" policy', () => {
  beforeEach(() => {
    settingsService.set('documentConflictOption', 'revert')
  })

  afterEach(() => {
    settingsService.set('documentConflictOption', 'notify')
  })

  it('reloads a clean buffer silently', async () => {
    const docId = await openFile('a.txt', 'first\n')
    writeFileSync(join(workDir, 'a.txt'), 'second\n', 'utf8')
    sent.length = 0
    onFileChange?.(docId, 'changed')
    await vi.waitFor(() => expect(sent.some((m) => m.channel === 'doc:external-update')).toBe(true))
    expect(sent.some((m) => m.channel === 'doc:external-conflict')).toBe(false)
    const update = sent.find((m) => m.channel === 'doc:external-update')!
    expect((update.payload as { text: string }).text).toBe('second\n')
  })

  it('never overwrites a dirty buffer: it asks Keep or Update instead', async () => {
    const docId = await openFile('a.txt', 'first\n')
    documentStore.setDirty(docId, true)
    writeFileSync(join(workDir, 'a.txt'), 'second\n', 'utf8')
    sent.length = 0
    onFileChange?.(docId, 'changed')
    await vi.waitFor(() =>
      expect(sent.some((m) => m.channel === 'doc:external-conflict')).toBe(true),
    )
    expect(sent.some((m) => m.channel === 'doc:external-update')).toBe(false)
    // the unsaved edits are still there
    expect(documentStore.getMeta(docId)?.dirty).toBe(true)
  })
})

describe('view state', () => {
  it('rides along with the window session entry', async () => {
    const docId = await openFile('a.txt')
    documentStore.setViewState({ docId, selection: { anchor: 3, head: 7 }, scrollTop: 120 })
    expect(documentStore.openFilesForWindow(WINDOW)).toEqual([
      { path: join(workDir, 'a.txt'), selection: { anchor: 3, head: 7 }, scrollTop: 120 },
    ])
  })

  it('omits what was never reported', async () => {
    await openFile('a.txt')
    expect(documentStore.openFilesForWindow(WINDOW)).toEqual([{ path: join(workDir, 'a.txt') }])
  })
})

describe('release — a document leaves a window without its file being touched', () => {
  it('drops the record and tells the window', async () => {
    const docId = await openFile('a.txt')
    sent.length = 0
    documentStore.release(docId)
    expect(documentStore.getMeta(docId)).toBeNull()
    expect(sent).toContainEqual({
      windowId: WINDOW,
      channel: 'doc:closed',
      payload: { docId },
    })
  })
})
