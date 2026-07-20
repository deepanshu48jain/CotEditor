import { describe, expect, it } from 'vitest'
import { formatColorCode, parseColorCode, rgbToHsl } from '../src/shared/text/colorCode'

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

  it('rejects non-colors', () => {
    expect(parseColorCode('')).toBeNull()
    expect(parseColorCode('hello')).toBeNull()
    expect(parseColorCode('#12345')).toBeNull()
    expect(parseColorCode('rgb(1,2)')).toBeNull()
    expect(parseColorCode('rgb(a,b,c)')).toBeNull()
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
