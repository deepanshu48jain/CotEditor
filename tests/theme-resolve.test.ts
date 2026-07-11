import { describe, expect, it } from 'vitest'
import {
  equivalentThemeName,
  isDarkThemeName,
  resolveThemeName,
} from '../src/shared/theme/resolve'

/** the bundled library: three light/dark pairs and standalone lights */
const INSTALLED = [
  'Anura',
  'Anura (Dark)',
  'Classic',
  'Dendrobates',
  'Dendrobates (Dark)',
  'Kawazu',
  'Lakritz',
  'Mono',
  'Note',
  'Printen',
  'Pulse',
  'Resinifictrix',
  'Resinifictrix (Dark)',
]

describe('isDarkThemeName', () => {
  it('recognizes the (Dark) suffix', () => {
    expect(isDarkThemeName('Anura (Dark)')).toBe(true)
    expect(isDarkThemeName('Anura')).toBe(false)
  })
})

describe('equivalentThemeName', () => {
  it('finds the dark variant of a light theme', () => {
    expect(equivalentThemeName('Anura', true, INSTALLED)).toBe('Anura (Dark)')
  })

  it('finds the light variant of a dark theme (bare base name)', () => {
    expect(equivalentThemeName('Anura (Dark)', false, INSTALLED)).toBe('Anura')
  })

  it('returns the theme itself when it already matches the appearance', () => {
    expect(equivalentThemeName('Anura (Dark)', true, INSTALLED)).toBe('Anura (Dark)')
  })

  it('returns null when no variant exists', () => {
    expect(equivalentThemeName('Classic', true, INSTALLED)).toBeNull()
  })
})

describe('resolveThemeName', () => {
  const resolve = (setting: string, dark: boolean, pins = false) =>
    resolveThemeName(setting, dark, pins, INSTALLED, 'Anura')

  it('swaps to the dark variant when the appearance darkens', () => {
    expect(resolve('Anura', true)).toBe('Anura (Dark)')
    expect(resolve('Dendrobates', true)).toBe('Dendrobates (Dark)')
  })

  it('swaps back to the light variant in a light appearance', () => {
    expect(resolve('Anura (Dark)', false)).toBe('Anura')
  })

  it('keeps a theme without variants regardless of appearance', () => {
    expect(resolve('Classic', true)).toBe('Classic')
    expect(resolve('Classic', false)).toBe('Classic')
  })

  it('pins the exact setting when pinsThemeAppearance is on', () => {
    expect(resolve('Anura', true, true)).toBe('Anura')
    expect(resolve('Anura (Dark)', false, true)).toBe('Anura (Dark)')
  })

  it('falls back to the default theme variant for an unknown setting', () => {
    expect(resolve('Vanished Theme', true)).toBe('Anura (Dark)')
    expect(resolve('Vanished Theme', false)).toBe('Anura')
  })
})
