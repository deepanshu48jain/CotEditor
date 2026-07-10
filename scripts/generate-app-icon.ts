/**
 * Generates the app's original icon (build/icon.ico) programmatically — the
 * upstream CotEditor artwork is CC BY-NC-ND and must not ship in this port.
 *
 * Design: a rounded teal-green square with a white open ring (a nod to the
 * "C") and an insertion-caret bar. Rendered into a 256x256 RGBA buffer and
 * written as a single-image BMP-format .ico.
 *
 * Usage: tsx scripts/generate-app-icon.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SIZE = 256
const pixels = new Uint8Array(SIZE * SIZE * 4) // RGBA

const put = (x: number, y: number, r: number, g: number, b: number, a: number) => {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return
  const i = (y * SIZE + x) * 4
  const alpha = a / 255
  // source-over composite
  const pr = pixels[i]!
  const pg = pixels[i + 1]!
  const pb = pixels[i + 2]!
  const pa = pixels[i + 3]! / 255
  const outA = alpha + pa * (1 - alpha)
  if (outA === 0) return
  pixels[i] = Math.round((r * alpha + pr * pa * (1 - alpha)) / outA)
  pixels[i + 1] = Math.round((g * alpha + pg * pa * (1 - alpha)) / outA)
  pixels[i + 2] = Math.round((b * alpha + pb * pa * (1 - alpha)) / outA)
  pixels[i + 3] = Math.round(outA * 255)
}

/** signed distance to a rounded rectangle centered at (cx, cy) */
const roundedRectDist = (
  x: number,
  y: number,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  radius: number,
) => {
  const dx = Math.abs(x - cx) - (hw - radius)
  const dy = Math.abs(y - cy) - (hh - radius)
  const outer = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  return outer + Math.min(Math.max(dx, dy), 0) - radius
}

const smooth = (d: number) => Math.max(0, Math.min(1, 0.5 - d)) // 1px antialias

// ---- paint --------------------------------------------------------------------

const center = SIZE / 2
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    // background: rounded square, CotEditor-esque green-teal gradient
    const bg = smooth(roundedRectDist(x, y, center, center, 112, 112, 48))
    if (bg > 0) {
      const t = y / SIZE
      const r = Math.round(56 + 24 * t)
      const g = Math.round(150 - 26 * t)
      const b = Math.round(120 - 26 * t)
      put(x, y, r, g, b, Math.round(255 * bg))
    }

    // white ring with a right-side gap (the "C")
    const dx = x - center
    const dy = y - center
    const radius = Math.hypot(dx, dy)
    const ringDist = Math.abs(radius - 62) - 15
    if (ringDist < 1) {
      const angle = Math.atan2(dy, dx) // gap around angle 0 (±0.62 rad)
      if (Math.abs(angle) > 0.62) {
        put(x, y, 255, 255, 255, Math.round(240 * smooth(ringDist)))
      }
    }

    // insertion caret in the ring gap
    const caret = smooth(roundedRectDist(x, y, center + 66, center, 7, 34, 6))
    if (caret > 0) put(x, y, 255, 255, 255, Math.round(240 * caret))
  }
}

// ---- encode as a single-image .ico (BMP, 32bpp) --------------------------------

// ICO stores BMP rows bottom-up, BGRA, with a doubled-height header and an
// AND mask (all zero for 32bpp alpha icons)
const rowSize = SIZE * 4
const xorSize = rowSize * SIZE
const andRow = Math.ceil(SIZE / 32) * 4
const andSize = andRow * SIZE
const bmpHeader = Buffer.alloc(40)
bmpHeader.writeUInt32LE(40, 0) // header size
bmpHeader.writeInt32LE(SIZE, 4)
bmpHeader.writeInt32LE(SIZE * 2, 8) // doubled height (XOR + AND)
bmpHeader.writeUInt16LE(1, 12) // planes
bmpHeader.writeUInt16LE(32, 14) // bpp
bmpHeader.writeUInt32LE(xorSize + andSize, 20)

const xor = Buffer.alloc(xorSize)
for (let y = 0; y < SIZE; y++) {
  const srcRow = (SIZE - 1 - y) * rowSize // flip vertically
  for (let x = 0; x < SIZE; x++) {
    const s = srcRow + x * 4
    const d = y * rowSize + x * 4
    xor[d] = pixels[s + 2]! // B
    xor[d + 1] = pixels[s + 1]! // G
    xor[d + 2] = pixels[s]! // R
    xor[d + 3] = pixels[s + 3]! // A
  }
}
const and = Buffer.alloc(andSize)

const image = Buffer.concat([bmpHeader, xor, and])
const dir = Buffer.alloc(6)
dir.writeUInt16LE(0, 0) // reserved
dir.writeUInt16LE(1, 2) // icon type
dir.writeUInt16LE(1, 4) // one image
const entry = Buffer.alloc(16)
entry.writeUInt8(0, 0) // width 256 -> 0
entry.writeUInt8(0, 1) // height 256 -> 0
entry.writeUInt16LE(1, 4) // planes
entry.writeUInt16LE(32, 6) // bpp
entry.writeUInt32LE(image.byteLength, 8)
entry.writeUInt32LE(6 + 16, 12) // offset

const outDir = resolve(__dirname, '..', 'build')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'icon.ico'), Buffer.concat([dir, entry, image]))
console.log(`Wrote ${join(outDir, 'icon.ico')} (${6 + 16 + image.byteLength} bytes)`)
