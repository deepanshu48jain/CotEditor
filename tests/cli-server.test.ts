import { describe, expect, it, vi } from 'vitest'

// buildOpenPushPayload is pure, but importing CliServer pulls in the Electron
// singletons it depends on; stub them so the module evaluates in a node test.
vi.mock('electron', () => ({ BrowserWindow: class {} }))
vi.mock('../src/main/windows/WindowManager', () => ({ windowManager: {} }))
vi.mock('../src/main/documents/DocumentStore', () => ({
  documentStore: {},
  DocumentAlreadyOpenError: class extends Error {},
}))
// the CLI delegates its opens to the shared pipeline; the real module drags in
// the whole main process, so stand it in
vi.mock('../src/main/ipc/documentHandlers', () => ({ openPathsPerPreference: vi.fn() }))

import { buildOpenPushPayload, isSameCliPath, type CliRequest } from '../src/main/cli/CliServer'

const result = { meta: { docId: 'd1' }, text: 'hello' }

describe('buildOpenPushPayload — CLI open hints → doc:open-in-window payload', () => {
  it('carries only meta + text for a bare open (no hints)', () => {
    const payload = buildOpenPushPayload(result, {}, null)
    expect(payload).toEqual({ meta: { docId: 'd1' }, text: 'hello' })
    // no stray hint keys
    expect(payload).not.toHaveProperty('goto')
    expect(payload).not.toHaveProperty('syntax')
    expect(payload).not.toHaveProperty('readOnly')
    expect(payload).not.toHaveProperty('restoreText')
  })

  it('maps -l (line, no column) to goto with column defaulting to 1', () => {
    const request: CliRequest = { line: 42 }
    const payload = buildOpenPushPayload(result, request, null)
    expect(payload.goto).toEqual({ line: 42, column: 1 })
  })

  it('maps -l/-c (line + column) to goto verbatim', () => {
    const request: CliRequest = { line: 10, column: 5 }
    const payload = buildOpenPushPayload(result, request, null)
    expect(payload.goto).toEqual({ line: 10, column: 5 })
  })

  it('does not emit goto when no line is given, even if a column is set', () => {
    const payload = buildOpenPushPayload(result, { column: 7 }, null)
    expect(payload).not.toHaveProperty('goto')
  })

  it('forwards -s/--syntax as the syntax hint', () => {
    const payload = buildOpenPushPayload(result, { syntax: 'Python' }, null)
    expect(payload.syntax).toBe('Python')
  })

  it('forwards --readonly as readOnly:true, omits it otherwise', () => {
    expect(buildOpenPushPayload(result, { readOnly: true }, null).readOnly).toBe(true)
    expect(buildOpenPushPayload(result, { readOnly: false }, null)).not.toHaveProperty('readOnly')
    expect(buildOpenPushPayload(result, {}, null)).not.toHaveProperty('readOnly')
  })

  it('carries piped stdin as restoreText, including empty content', () => {
    expect(buildOpenPushPayload(result, {}, 'piped text').restoreText).toBe('piped text')
    // empty stdin (echo -n | cot) is still an explicit buffer, not "no stdin"
    expect(buildOpenPushPayload(result, {}, '').restoreText).toBe('')
    // null means "not a stdin open": no restoreText key
    expect(buildOpenPushPayload(result, {}, null)).not.toHaveProperty('restoreText')
  })

  it('preserves the alreadyOpen flag from the open result', () => {
    const payload = buildOpenPushPayload({ ...result, alreadyOpen: true }, {}, null)
    expect(payload.alreadyOpen).toBe(true)
  })

  it('combines every hint at once', () => {
    const request: CliRequest = { line: 3, column: 4, syntax: 'Markdown', readOnly: true }
    const payload = buildOpenPushPayload(result, request, 'stdin body')
    expect(payload).toEqual({
      meta: { docId: 'd1' },
      text: 'hello',
      restoreText: 'stdin body',
      goto: { line: 3, column: 4 },
      syntax: 'Markdown',
      readOnly: true,
    })
  })
})

describe('isSameCliPath (already-open lookup)', () => {
  it('ignores case, as the Windows file system does', () => {
    expect(isSameCliPath('C:\\Proj\\A.txt', 'c:\\proj\\a.txt')).toBe(true)
  })

  it('treats forward and back slashes alike', () => {
    expect(isSameCliPath('C:/proj/a.txt', 'C:\\proj\\a.txt')).toBe(true)
  })

  it('ignores a trailing separator', () => {
    expect(isSameCliPath('C:\\proj\\', 'C:\\proj')).toBe(true)
  })

  it('keeps distinct files apart, including a parent directory', () => {
    expect(isSameCliPath('C:\\proj\\a.txt', 'C:\\proj\\b.txt')).toBe(false)
    // a directory must never count as "the requested file is already open"
    expect(isSameCliPath('C:\\proj', 'C:\\proj\\a.txt')).toBe(false)
  })
})
