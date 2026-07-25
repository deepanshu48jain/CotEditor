/**
 * How many pages a rendered PDF has (Swift: `NSPrintOperation.pageRange`),
 * read straight out of the bytes so the print panel can show "Page 1 of N"
 * without a PDF library.
 *
 * Chromium's `printToPDF` output keeps its page tree as plain, uncompressed
 * dictionaries, so the count is readable as text:
 *
 *   `4 0 obj <</Type /Pages /Kids [5 0 R 8 0 R] /Count 2>> endobj`
 *
 * Nested page-tree nodes carry their own `/Count`, so the root's total is the
 * largest one. When no page tree is legible — a producer that stores its
 * objects in a compressed `/ObjStm`, say — the `/Type /Page` leaves are
 * counted instead, and failing that the answer is 1: a print panel that says
 * "1 page" is wrong far less loudly than one that says "0 pages".
 */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = decodeLatin1(bytes)

  let best = 0
  for (const match of text.matchAll(/\/Type\s*\/Pages\b/g)) {
    const at = match.index
    // /Count may sit either side of /Type inside the same dictionary
    const around = text.slice(Math.max(0, at - 512), at + 512)
    for (const count of around.matchAll(/\/Count\s+(\d+)/g)) {
      const value = Number(count[1])
      if (Number.isFinite(value) && value > best) best = value
    }
  }
  if (best > 0) return best

  const leaves = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)
  return Math.max(1, leaves?.length ?? 0)
}

/**
 * PDF syntax is byte-oriented, so the bytes are read as latin-1: every byte
 * maps to one character and the binary stream payloads can never merge into,
 * or hide, an ASCII keyword.
 */
function decodeLatin1(bytes: Uint8Array): string {
  let out = ''
  // chunked so a multi-megabyte PDF cannot blow the argument limit of apply()
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return out
}
