import { describe, expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'

// resourcesRoot() resolves against __dirname in the built main; point it at
// the real project resources/ for the test process instead
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '', on: () => {} },
}))
vi.mock('../src/main/resources', () => ({
  resourcesRoot: () => resolve(__dirname, '..', 'resources'),
}))

const { lookupScalar, inspectText, ucdVersion, lookupAge, surrogatePair } = await import(
  '../src/main/unicode/ucd'
)
const { isSingleCharacter } = await import('../src/shared/text/singleCharacter')

// sanity: the generated table must exist (npm run resources:ucd)
import { existsSync } from 'node:fs'
if (!existsSync(join(resolve(__dirname, '..', 'resources'), 'ucd.json'))) {
  throw new Error('resources/ucd.json missing — run: npm run resources:ucd')
}

describe('lookupScalar', () => {
  it('looks up a basic Latin letter', () => {
    const info = lookupScalar(0x41)
    expect(info.display).toBe('U+0041')
    expect(info.name).toBe('LATIN CAPITAL LETTER A')
    expect(info.block).toBe('Basic Latin')
    expect(info.category).toBe('Uppercase Letter')
    expect(info.categoryCode).toBe('Lu')
  })

  it('uses the readable alias for control characters', () => {
    const info = lookupScalar(0x0a)
    expect(info.name).toBe('LINE FEED (LF)')
    expect(info.categoryCode).toBe('Cc')
  })

  it('composes Hangul syllable names algorithmically', () => {
    expect(lookupScalar(0xd55c).name).toBe('HANGUL SYLLABLE HAN') // 한
    expect(lookupScalar(0xac00).name).toBe('HANGUL SYLLABLE GA') // 가
  })

  it('names CJK unified ideographs from their code point', () => {
    const info = lookupScalar(0x4e2d) // 中
    expect(info.name).toBe('CJK UNIFIED IDEOGRAPH-4E2D')
    expect(info.block).toBe('CJK Unified Ideographs')
  })

  it('handles supplementary-plane characters (emoji)', () => {
    const info = lookupScalar(0x1f600) // 😀
    expect(info.name).toBe('GRINNING FACE')
    expect(info.block).toBe('Emoticons')
    expect(info.category).toBe('Other Symbol')
  })

  it('reports private use and unassigned code points gracefully', () => {
    expect(lookupScalar(0xe000).categoryCode).toBe('Co')
    // a hole in the BMP that has never been assigned
    expect(lookupScalar(0x0378).categoryCode).toBe('Cn')
  })

  it('bundles the Unicode 17 table (upstream 7.x parity)', () => {
    expect(ucdVersion().startsWith('17.')).toBe(true)
  })
})

// the inspector's "Code Point: U+1F4AC (U+D83D U+DCAC)" and "Version: Unicode 6.0"
// rows (Swift: Unicode.Scalar.surrogateCodePoints / .properties.age)
describe('surrogatePair', () => {
  it('splits an astral scalar into its UTF-16 pair', () => {
    expect(surrogatePair(0x1f4ac)).toEqual(['D83D', 'DCAC'])
    expect(surrogatePair(0x10ffff)).toEqual(['DBFF', 'DFFF'])
    expect(surrogatePair(0x10000)).toEqual(['D800', 'DC00'])
  })

  it('answers null for a BMP scalar, which needs no pair', () => {
    expect(surrogatePair(0x41)).toBeNull()
    expect(surrogatePair(0xffff)).toBeNull()
  })
})

describe('lookupAge (UCD DerivedAge)', () => {
  it('reports the Unicode version that first assigned a scalar', () => {
    expect(lookupAge(0x41)).toBe('1.1') // LATIN CAPITAL LETTER A
    expect(lookupAge(0x1f4ac)).toBe('6.0') // SPEECH BALLOON
    expect(lookupAge(0x20bf)).toBe('10.0') // BITCOIN SIGN
  })

  it('answers null for a code point that has never been assigned', () => {
    expect(lookupAge(0x0378)).toBeNull()
  })

  it('is not the table-wide UCD version', () => {
    expect(lookupAge(0x41)).not.toBe(ucdVersion())
  })
})

describe('lookupScalar — inspector rows', () => {
  it('carries the age and surrogate pair of an astral scalar', () => {
    const info = lookupScalar(0x1f4ac) // 💬
    expect(info.name).toBe('SPEECH BALLOON')
    expect(info.display).toBe('U+1F4AC')
    expect(info.surrogates).toEqual(['D83D', 'DCAC'])
    expect(info.category).toBe('Other Symbol')
    expect(info.categoryCode).toBe('So')
    expect(info.age).toBe('6.0')
  })

  it('leaves the pair off a BMP scalar and still dates it', () => {
    const info = lookupScalar(0x41)
    expect(info.surrogates).toBeUndefined()
    expect(info.age).toBe('1.1')
  })

  it('omits the age of an unassigned code point', () => {
    expect(lookupScalar(0x0378).age).toBeUndefined()
  })
})

describe('inspectText', () => {
  it('decomposes a combining sequence into its scalars', () => {
    const infos = inspectText('é') // e + COMBINING ACUTE ACCENT
    expect(infos).toHaveLength(2)
    expect(infos[0]?.name).toBe('LATIN SMALL LETTER E')
    expect(infos[1]?.name).toBe('COMBINING ACUTE ACCENT')
  })

  it('iterates by code point, not UTF-16 unit', () => {
    const infos = inspectText('😀')
    expect(infos).toHaveLength(1)
    expect(infos[0]?.codePoint).toBe(0x1f600)
  })

  it('caps the number of inspected scalars', () => {
    expect(inspectText('a'.repeat(1000), 10)).toHaveLength(10)
  })
})

describe('isSingleCharacter', () => {
  it('accepts one plain character', () => {
    expect(isSingleCharacter('a')).toBe(true)
  })

  it('accepts one grapheme composed of several scalars', () => {
    expect(isSingleCharacter('é')).toBe(true) // é decomposed
    expect(isSingleCharacter('👍🏽')).toBe(true) // emoji + skin-tone modifier
  })

  it('rejects empty and multi-character strings', () => {
    expect(isSingleCharacter('')).toBe(false)
    expect(isSingleCharacter('ab')).toBe(false)
    expect(isSingleCharacter('😀😀')).toBe(false)
  })
})
