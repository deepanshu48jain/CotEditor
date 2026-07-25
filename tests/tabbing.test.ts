import { describe, expect, it } from 'vitest'
import { resolveTabbing } from '@shared/documents/tabbing'

describe('resolveTabbing', () => {
  it('opens a window for the manual preference (0)', () => {
    expect(resolveTabbing(0, false)).toBe('window')
    expect(resolveTabbing(0, true)).toBe('window')
  })

  it('opens a tab for the always preference (1)', () => {
    expect(resolveTabbing(1, false)).toBe('tab')
    expect(resolveTabbing(1, true)).toBe('tab')
  })

  it('follows the frontmost window for inFullScreen (2)', () => {
    expect(resolveTabbing(2, false)).toBe('window')
    expect(resolveTabbing(2, true)).toBe('tab')
  })

  it('treats the "respect the system" default (-1) as inFullScreen', () => {
    expect(resolveTabbing(-1, false)).toBe('window')
    expect(resolveTabbing(-1, true)).toBe('tab')
  })

  it('falls back to inFullScreen semantics for unknown values', () => {
    for (const pref of [3, 42, -7, Number.NaN]) {
      expect(resolveTabbing(pref, false), `pref ${pref}`).toBe('window')
      expect(resolveTabbing(pref, true), `pref ${pref}`).toBe('tab')
    }
  })

  it('lets an override beat every preference', () => {
    for (const pref of [-1, 0, 1, 2, 99]) {
      for (const fullscreen of [false, true]) {
        expect(resolveTabbing(pref, fullscreen, 'manual'), `pref ${pref}`).toBe('window')
        expect(resolveTabbing(pref, fullscreen, 'always'), `pref ${pref}`).toBe('tab')
      }
    }
  })

  it('ignores an undefined override', () => {
    expect(resolveTabbing(1, false, undefined)).toBe('tab')
    expect(resolveTabbing(0, true, undefined)).toBe('window')
  })
})
