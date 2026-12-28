import { describe, expect, it } from 'vitest'
import {
  CSS_COLOR_KEYWORDS,
  colorKeyword,
  COLOR_FORMAT_LABELS,
  CSS_COLOR_FORMATS,
  HEX_COLOR_FORMATS,
  formatColorCode,
  parseColorCode,
  rgbToHsl,
} from '../src/shared/text/colorCode'

describe('parseColorCode', () => {
  it('parses 6-digit hex', () => {
    expect(parseColorCode('#1a2b3c')).toEqual({ r: 26, g: 43, b: 60, a: 1, format: 'hex' })
  })

  it('parses 3-digit hex by doubling digits', () => {
    expect(parseColorCode('#f0a')).toEqual({ r: 255, g: 0, b: 170, a: 1, format: 'shortHex' })
  })

  it('parses hex with alpha (8 and 4 digits)', () => {
    expect(parseColorCode('#11223380')).toMatchObject({ r: 17, g: 34, b: 51, format: 'hexWithAlpha' })
    expect(parseColorCode('#11223380')?.a).toBeCloseTo(0.5, 1)
    expect(parseColorCode('#123f')).toMatchObject({ r: 17, g: 34, b: 51, a: 1 })
  })

  it('parses legacy comma rgb()/rgba()', () => {
    expect(parseColorCode('rgb(255, 128, 0)')).toEqual({ r: 255, g: 128, b: 0, a: 1, format: 'rgb' })
    expect(parseColorCode('rgba(1, 2, 3, 0.25)')).toEqual({ r: 1, g: 2, b: 3, a: 0.25, format: 'rgba' })
  })

  it('parses modern space syntax with slash alpha', () => {
    expect(parseColorCode('rgb(255 128 0 / 50%)')).toMatchObject({ r: 255, g: 128, b: 0, a: 0.5 })
  })

  it('parses percentages in rgb()', () => {
    expect(parseColorCode('rgb(100%, 0%, 50%)')).toMatchObject({ r: 255, g: 0, b: 128 })
  })

  it('parses hsl()/hsla()', () => {
    expect(parseColorCode('hsl(0, 100%, 50%)')).toMatchObject({ r: 255, g: 0, b: 0, format: 'hsl' })
    expect(parseColorCode('hsl(120, 100%, 50%)')).toMatchObject({ r: 0, g: 255, b: 0 })
    expect(parseColorCode('hsla(240, 100%, 50%, 0.5)')).toMatchObject({ r: 0, g: 0, b: 255, a: 0.5, format: 'hsla' })
    expect(parseColorCode('hsl(60deg, 100%, 50%)')).toMatchObject({ r: 255, g: 255, b: 0 })
  })

  it('parses hwb() with optional slash alpha (CSS Color 4)', () => {
    expect(parseColorCode('hwb(0 0% 0%)')).toMatchObject({ r: 255, g: 0, b: 0, a: 1, format: 'hwb' })
    expect(parseColorCode('hwb(120 0% 0%)')).toMatchObject({ r: 0, g: 255, b: 0 })
    expect(parseColorCode('hwb(0 50% 0%)')).toMatchObject({ r: 255, g: 128, b: 128 })
    expect(parseColorCode('hwb(0 100% 0%)')).toMatchObject({ r: 255, g: 255, b: 255 })
    expect(parseColorCode('hwb(0 0% 100%)')).toMatchObject({ r: 0, g: 0, b: 0 })
    expect(parseColorCode('hwb(0 0% 0% / 50%)')).toMatchObject({ r: 255, g: 0, b: 0, a: 0.5 })
  })

  it('tags hwb() with alpha as the with-alpha type (WFColorCode: cssHWBWithAlpha)', () => {
    // WFColorCode reads cssHWB and cssHWBWithAlpha as distinct types, exactly
    // as it splits rgb()/rgba() and hsl()/hsla(): the alpha component decides.
    expect(parseColorCode('hwb(0 0% 0% / 50%)')).toMatchObject({ format: 'hwbWithAlpha' })
    expect(parseColorCode('hwb(210 20% 20% / 1)')).toMatchObject({ format: 'hwbWithAlpha' })
    // …and without one it is still the plain type
    expect(parseColorCode('hwb(210 20% 20%)')).toMatchObject({ format: 'hwb' })
  })

  it.each([
    'hwb(0 0% 0% /)',
    'hwb(0 0% 0% / 0.5 / 1)',
    'hwb(0 0% 0% 0.5)',
    'hwb(0, 0%, 0%)',
    'hwb(0, 0%, 0% / 0.5)',
    'rgb(255 0 0 /)',
    'rgba(255, , 0, 0, .5)',
    'rgb(255, 0, 0 / 50%)',
    'rgb(255 0 0 0.5)',
    'hsl(0 100% 50% / 0.5 / 1)',
  ])('rejects malformed functional color syntax: %s', (code) => {
    expect(parseColorCode(code)).toBeNull()
  })

  it('accepts an explicit alpha without whitespace around the slash', () => {
    expect(parseColorCode('hwb(120 0% 0%/0.25)')).toEqual({
      r: 0, g: 255, b: 0, a: 0.25, format: 'hwbWithAlpha',
    })
    expect(parseColorCode('rgb(255 0 0/0.5)')).toMatchObject({ a: 0.5, format: 'rgba' })
  })

  it('parses CSS color keywords, case-insensitively', () => {
    expect(parseColorCode('red')).toEqual({ r: 255, g: 0, b: 0, a: 1, format: 'keyword' })
    expect(parseColorCode('RebeccaPurple')).toMatchObject({ r: 0x66, g: 0x33, b: 0x99 })
    expect(parseColorCode('  DarkSlateGrey  ')).toMatchObject({ r: 0x2f, g: 0x4f, b: 0x4f })
    expect(parseColorCode('lightgoldenrodyellow')).toMatchObject({ r: 0xfa, g: 0xfa, b: 0xd2 })
  })

  it('rejects non-colors', () => {
    expect(parseColorCode('')).toBeNull()
    expect(parseColorCode('hello')).toBeNull()
    expect(parseColorCode('#12345')).toBeNull()
    expect(parseColorCode('rgb(1,2)')).toBeNull()
    expect(parseColorCode('rgb(a,b,c)')).toBeNull()
    // formats WFColorCode has no type for stay unparsed, exactly like upstream
    expect(parseColorCode('oklch(0.628 0.2577 29.23)')).toBeNull()
    expect(parseColorCode('lab(50% 40 59.5)')).toBeNull()
    expect(parseColorCode('color(display-p3 1 0 0)')).toBeNull()
  })
})

describe('CSS color keywords', () => {
  it('carries upstream’s whole stylesheet table', () => {
    // WFColorCode's KeywordColor.stylesheetColors: 148 keywords, 139 values
    expect(CSS_COLOR_KEYWORDS).toHaveLength(148)
    expect(new Set(CSS_COLOR_KEYWORDS.map(([name]) => name)).size).toBe(148)
    expect(new Set(CSS_COLOR_KEYWORDS.map(([, value]) => value)).size).toBe(139)
    expect(CSS_COLOR_KEYWORDS.every(([name]) => /^[a-z]+$/.test(name))).toBe(true)
  })

  it('names a color by the first spelling upstream declares', () => {
    // both spellings parse, but the earlier (CSS1/CSS3) one is the round-trip
    expect(colorKeyword(0x80, 0x80, 0x80)).toBe('gray')
    expect(colorKeyword(0x00, 0xff, 0xff)).toBe('aqua')
    expect(colorKeyword(0xff, 0x00, 0xff)).toBe('fuchsia')
    expect(colorKeyword(0x2f, 0x4f, 0x4f)).toBe('darkslategray')
    expect(colorKeyword(0x01, 0x02, 0x03)).toBeNull()
  })

  it('round-trips every keyword through its declared value', () => {
    for (const [name, value] of CSS_COLOR_KEYWORDS) {
      const parsed = parseColorCode(name)!
      expect(parsed, name).not.toBeNull()
      expect((parsed.r << 16) | (parsed.g << 8) | parsed.b, name).toBe(value)
    }
  })
})

describe('formatColorCode', () => {
  const orange = { r: 255, g: 128, b: 0, a: 1 }

  it('serializes to each format', () => {
    expect(formatColorCode(orange, 'hex')).toBe('#ff8000')
    expect(formatColorCode(orange, 'rgb')).toBe('rgb(255, 128, 0)')
    expect(formatColorCode({ ...orange, a: 0.5 }, 'rgba')).toBe('rgba(255, 128, 0, 0.5)')
    expect(formatColorCode({ ...orange, a: 0.5 }, 'hexWithAlpha')).toBe('#ff800080')
  })

  it('uses short hex only when representable', () => {
    expect(formatColorCode({ r: 255, g: 0, b: 170, a: 1 }, 'shortHex')).toBe('#f0a')
    expect(formatColorCode({ r: 254, g: 0, b: 170, a: 1 }, 'shortHex')).toBe('#fe00aa')
  })

  it('serializes hwb() and includes slash alpha only when translucent', () => {
    expect(formatColorCode({ r: 255, g: 0, b: 0, a: 1 }, 'hwb')).toBe('hwb(0 0% 0%)')
    expect(formatColorCode({ r: 255, g: 0, b: 0, a: 0.5 }, 'hwb')).toBe('hwb(0 0% 0% / 0.5)')
    expect(formatColorCode({ r: 128, g: 128, b: 128, a: 1 }, 'hwb')).toBe('hwb(0 50% 50%)')
  })

  it('round-trips through hwb within rounding error', () => {
    const source = parseColorCode('#3366cc')!
    const back = parseColorCode(formatColorCode(source, 'hwb'))!
    expect(Math.abs(back.r - source.r)).toBeLessThanOrEqual(3)
    expect(Math.abs(back.g - source.g)).toBeLessThanOrEqual(3)
    expect(Math.abs(back.b - source.b)).toBeLessThanOrEqual(3)
  })

  it('round-trips hwbWithAlpha through serialize → parse, format included', () => {
    const source = { r: 0x33, g: 0x66, b: 0xcc, a: 0.5 }
    const code = formatColorCode(source, 'hwbWithAlpha')
    const back = parseColorCode(code)!
    expect(back.format).toBe('hwbWithAlpha')
    expect(back.a).toBeCloseTo(source.a, 2)
    expect(Math.abs(back.r - source.r)).toBeLessThanOrEqual(3)
    expect(Math.abs(back.g - source.g)).toBeLessThanOrEqual(3)
    expect(Math.abs(back.b - source.b)).toBeLessThanOrEqual(3)
    // an opaque color still serializes (and re-reads) as the with-alpha type
    expect(parseColorCode(formatColorCode({ ...source, a: 1 }, 'hwbWithAlpha'))?.format).toBe(
      'hwbWithAlpha',
    )
  })

  it('round-trips the plain hwb type when the color is opaque', () => {
    const source = parseColorCode('#3366cc')!
    expect(parseColorCode(formatColorCode(source, 'hwb'))?.format).toBe('hwb')
  })

  it('serializes short hex with alpha only when representable', () => {
    expect(formatColorCode({ r: 255, g: 0, b: 170, a: 1 }, 'shortHexWithAlpha')).toBe('#f0af')
    expect(formatColorCode({ r: 254, g: 0, b: 170, a: 1 }, 'shortHexWithAlpha')).toBe('#fe00aaff')
  })

  it('serializes hwb with a forced alpha for the with-alpha type', () => {
    expect(formatColorCode({ r: 255, g: 0, b: 0, a: 1 }, 'hwbWithAlpha')).toBe('hwb(0 0% 0% / 1)')
    expect(formatColorCode({ r: 255, g: 0, b: 0, a: 0.5 }, 'hwbWithAlpha')).toBe('hwb(0 0% 0% / 0.5)')
  })

  it('serializes a keyword, falling back to hex when the color has none', () => {
    expect(formatColorCode({ r: 255, g: 0, b: 0, a: 1 }, 'keyword')).toBe('red')
    expect(formatColorCode({ r: 0x66, g: 0x33, b: 0x99, a: 1 }, 'keyword')).toBe('rebeccapurple')
    // upstream drops back to hexadecimal rather than emitting nothing
    expect(formatColorCode({ r: 1, g: 2, b: 3, a: 1 }, 'keyword')).toBe('#010203')
  })

  it('round-trips through hsl within rounding error', () => {
    const source = parseColorCode('#ff8000')!
    const hsl = formatColorCode(source, 'hsl')
    const back = parseColorCode(hsl)!
    expect(Math.abs(back.r - source.r)).toBeLessThanOrEqual(2)
    expect(Math.abs(back.g - source.g)).toBeLessThanOrEqual(2)
    expect(Math.abs(back.b - source.b)).toBeLessThanOrEqual(2)
  })
})

describe('rgbToHsl', () => {
  it('computes primary hues', () => {
    expect(rgbToHsl(255, 0, 0).h).toBe(0)
    expect(rgbToHsl(0, 255, 0).h).toBe(120)
    expect(rgbToHsl(0, 0, 255).h).toBe(240)
  })

  it('treats grays as zero saturation', () => {
    const gray = rgbToHsl(128, 128, 128)
    expect(gray.s).toBe(0)
  })
})

describe('color format list', () => {
  it('matches WFColorCode ColorCodeType exactly — 11 types, no more', () => {
    // ColorCodeType.swift: hex, hexWithAlpha, shortHex, shortHexWithAlpha,
    // cssRGB, cssRGBa, cssHSL, cssHSLa, cssHWB, cssHWBWithAlpha, cssKeyword
    expect([...HEX_COLOR_FORMATS, ...CSS_COLOR_FORMATS]).toEqual([
      'hex',
      'hexWithAlpha',
      'shortHex',
      'shortHexWithAlpha',
      'rgb',
      'rgba',
      'hsl',
      'hsla',
      'hwb',
      'hwbWithAlpha',
      'keyword',
    ])
    expect(Object.keys(COLOR_FORMAT_LABELS)).toHaveLength(11)
  })
})
