import { beforeEach, describe, expect, it } from 'vitest'
import { useDocStore } from '../src/renderer/app/stores/docStore'
import type { DocumentMeta } from '../src/shared/documents/types'

/**
 * Active-tab authority: an explicit open (argv/CLI/dialog) always activates;
 * a session restore adds in the background and must never steal the active
 * tab once any document is active, regardless of arrival order.
 */

const meta = (docId: string): DocumentMeta => ({
  docId,
  path: `C:\\proj\\${docId}.txt`,
  displayName: `${docId}.txt`,
  encoding: 'utf-8',
  hasBOM: false,
  lineEnding: 'lf',
  dirty: false,
  readOnly: false,
  fileSize: null,
  createdAt: null,
  modifiedAt: null,
  syntaxName: null,
})

beforeEach(() => {
  useDocStore.setState({
    docIds: [],
    metas: {},
    metaDirty: {},
    contentDirty: {},
    activeDocId: null,
  })
})

describe('docStore active-tab authority', () => {
  it('a default add activates the document', () => {
    useDocStore.getState().addDocument(meta('a'), 'text a')
    expect(useDocStore.getState().activeDocId).toBe('a')
  })

  it('activate: false leaves the active tab untouched', () => {
    useDocStore.getState().addDocument(meta('b'), 'text b', { activate: false })
    const s = useDocStore.getState()
    expect(s.docIds).toEqual(['b'])
    expect(s.activeDocId).toBeNull()
  })

  it('a background add does not steal the active tab from an open document', () => {
    useDocStore.getState().addDocument(meta('a'), 'explicit')
    useDocStore.getState().addDocument(meta('b'), 'restored', { activate: false })
    const s = useDocStore.getState()
    expect(s.docIds).toEqual(['a', 'b'])
    expect(s.activeDocId).toBe('a')
  })

  it('setActive selects a background-added document', () => {
    useDocStore.getState().addDocument(meta('b'), 'restored', { activate: false })
    useDocStore.getState().setActive('b')
    expect(useDocStore.getState().activeDocId).toBe('b')
  })

  it('restore before the explicit open: the explicit document wins', () => {
    // restore lands first and selects its remembered tab (activeDocId was null)
    useDocStore.getState().addDocument(meta('b'), 'restored', { activate: false })
    if (useDocStore.getState().activeDocId === null) useDocStore.getState().setActive('b')
    // then the explicit push arrives
    useDocStore.getState().addDocument(meta('a'), 'explicit')
    expect(useDocStore.getState().activeDocId).toBe('a')
  })

  it('explicit open before the restore: the explicit document stays active', () => {
    useDocStore.getState().addDocument(meta('a'), 'explicit')
    useDocStore.getState().addDocument(meta('b'), 'restored', { activate: false })
    // the restore's activation guard: only select when nothing is active yet
    if (useDocStore.getState().activeDocId === null) useDocStore.getState().setActive('b')
    expect(useDocStore.getState().activeDocId).toBe('a')
  })
})
