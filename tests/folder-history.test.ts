import { beforeEach, describe, expect, it } from 'vitest'
import {
  canGoBack,
  canGoForward,
  useFolderHistory,
} from '../src/renderer/app/stores/folderHistoryStore'

const state = () => useFolderHistory.getState()
const recordAll = (...paths: string[]) => paths.forEach((p) => state().record(p))

beforeEach(() => state().reset())

describe('folder document history', () => {
  it('records visits and reports navigability', () => {
    expect(canGoBack(state())).toBe(false)
    recordAll('a', 'b', 'c')
    expect(state().entries).toEqual(['a', 'b', 'c'])
    expect(canGoBack(state())).toBe(true)
    expect(canGoForward(state())).toBe(false)
  })

  it('ignores re-recording the current entry', () => {
    recordAll('a', 'a')
    expect(state().entries).toEqual(['a'])
  })

  it('steps back and forward through the stack', () => {
    recordAll('a', 'b', 'c')
    expect(state().back()).toBe('b')
    expect(state().back()).toBe('a')
    expect(state().back()).toBeNull()
    expect(state().forward()).toBe('b')
  })

  it('treats a landing re-record as a no-op so navigation stays stable', () => {
    recordAll('a', 'b', 'c')
    expect(state().back()).toBe('b') // index -> 1
    state().record('b') // the activation of the landing document
    expect(state().index).toBe(1)
    expect(state().entries).toEqual(['a', 'b', 'c'])
    expect(state().forward()).toBe('c')
  })

  it('drops the forward tail when a new visit is recorded after going back', () => {
    recordAll('a', 'b', 'c')
    state().back() // at 'b'
    state().record('d')
    expect(state().entries).toEqual(['a', 'b', 'd'])
    expect(canGoForward(state())).toBe(false)
  })

  it('caps the history length', () => {
    recordAll(...Array.from({ length: 60 }, (_, i) => `p${i}`))
    expect(state().entries.length).toBe(50)
    expect(state().entries[0]).toBe('p10')
    expect(state().index).toBe(49)
  })
})
