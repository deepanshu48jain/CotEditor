import { describe, expect, it } from 'vitest'
import { pdfPageCount } from '../src/main/print/pdfPageCount'

/**
 * A genuine `webContents.printToPDF()` artifact from Electron 43 on Windows:
 * three A4 pages, produced by Skia/PDF m150, complete with its Flate-compressed
 * content streams. Its page tree is
 *
 *   `9 0 obj <</Type /Pages\n/Count 3\n/Kids [2 0 R 5 0 R 7 0 R]>>`
 *
 * which is the exact shape the panel's page counter has to read.
 */
const CHROMIUM_PDF_BASE64 =
  'JVBERi0xLjQKJdPr6eEKMSAwIG9iago8PC9UaXRsZSAoZGF0YTp0ZXh0L2h0bWw7Y2hhcnNldD11dGYtOCw8aHRtbD48Ym9k' +
  'eSBzdHlsZSUzRCJtYXJnaW4lM0EwIj48ZGl2IHN0eWxlJTNEImJhY2tncm91bmQlM0ElMjMwMDAlM0JoZWlnaHQlM0ExaW4l' +
  'M0JwYWdlLWJyZWFrLWFmdGVyJTNBYWx3YXlzIj48JTJGZGl2PjxkaXYgc3R5bGUlM0QiYmFja2dyb3VuZCUzQSUyMzAwMCUz' +
  'QmhlaWdodCUzQTFpbiUzQnBhZ2UtYnJlYWstYWZ0ZXIlM0FhbHdheXMiPjwlMkZkaXY+PGRpdiBzdHlsZSUzRCJiYWNrZ3Jv' +
  'dW5kJTNBJTIzMDAwJTNCaGVpZ2h0JTNBMWluJTNCcGFnZS1icmVhay1hZnRlciUzQWFsd2F5cyI+PCUyRmRpdj48JTJGYm9k' +
  'eT48JTJGaHRtbD4pCi9DcmVhdG9yIChDaHJvbWl1bSkKL1Byb2R1Y2VyIChTa2lhL1BERiBtMTUwKQovQ3JlYXRpb25EYXRl' +
  'IChEOjIwMjYwNzI1MDYxMDQyKzAwJzAwJykKL01vZERhdGUgKEQ6MjAyNjA3MjUwNjEwNDIrMDAnMDAnKT4+CmVuZG9iagoz' +
  'IDAgb2JqCjw8L2NhIDEKL0JNIC9Ob3JtYWw+PgplbmRvYmoKNCAwIG9iago8PC9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9MZW5n' +
  'dGggMTE0Pj4gc3RyZWFtCnicXYxBCsJQEEP3OUXWguPM/P525gRd140HKNpVhdb7g/iLIGaTF0IiXrKJSuVZfmJ0LhGcV2ww' +
  'q9J75dfdq4p2ESw+pFimc7/jduITG4qY13Z40P96XqGtvo48YF9wGQuXVysGN2b/OXxgwoQ3qLYhBgplbmRzdHJlYW0KZW5k' +
  'b2JqCjYgMCBvYmoKPDwvRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3RoIDEyMD4+IHN0cmVhbQp4nE2MMQ6DMBRDd5/CcyV+' +
  '//8hITkBM116AARMVILeX6qaCAkvfpZsi4dSRaWyk1vMvUvOnHccMIuSPPJy96iifc4MPhSxUpzngveDHxwIYh7rYaNr1QVL' +
  'jeYdWguvkQ3ODc8xcPtCaRqVgxtL+r+umDDhB0+cIgEKZW5kc3RyZWFtCmVuZG9iago4IDAgb2JqCjw8L0ZpbHRlciAvRmxh' +
  'dGVEZWNvZGUKL0xlbmd0aCAxMjI+PiBzdHJlYW0KeJxNjLEKw0AMQ3d/heZCXNt3vvN9QeZ0yQeENlMLSf8fSi4EqkUSSI8t' +
  'tS4IBAP/1cjGEVjetJGqczHH5WYuLDkCyWpjbc2wP2m+4UMbJVbzDjzT9RpKzoWj+gGVPniMOMO+0n1MWL8kMBVBNUUrB/VF' +
  'E030A1IMIgoKZW5kc3RyZWFtCmVuZG9iagoyIDAgb2JqCjw8L1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PC9Qcm9jU2V0IFsv' +
  'UERGIC9UZXh0IC9JbWFnZUIgL0ltYWdlQyAvSW1hZ2VJXQovRXh0R1N0YXRlIDw8L0czIDMgMCBSPj4+PgovTWVkaWFCb3gg' +
  'WzAgMCA1OTUuOTE5OTggODQyLjg4XQovQ29udGVudHMgNCAwIFIKL1RhYnMgL1MKL1BhcmVudCA5IDAgUj4+CmVuZG9iago1' +
  'IDAgb2JqCjw8L1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PC9Qcm9jU2V0IFsvUERGIC9UZXh0IC9JbWFnZUIgL0ltYWdlQyAv' +
  'SW1hZ2VJXQovRXh0R1N0YXRlIDw8L0czIDMgMCBSPj4+PgovTWVkaWFCb3ggWzAgMCA1OTUuOTE5OTggODQyLjg4XQovQ29u' +
  'dGVudHMgNiAwIFIKL1RhYnMgL1MKL1BhcmVudCA5IDAgUj4+CmVuZG9iago3IDAgb2JqCjw8L1R5cGUgL1BhZ2UKL1Jlc291' +
  'cmNlcyA8PC9Qcm9jU2V0IFsvUERGIC9UZXh0IC9JbWFnZUIgL0ltYWdlQyAvSW1hZ2VJXQovRXh0R1N0YXRlIDw8L0czIDMg' +
  'MCBSPj4+PgovTWVkaWFCb3ggWzAgMCA1OTUuOTE5OTggODQyLjg4XQovQ29udGVudHMgOCAwIFIKL1RhYnMgL1MKL1BhcmVu' +
  'dCA5IDAgUj4+CmVuZG9iago5IDAgb2JqCjw8L1R5cGUgL1BhZ2VzCi9Db3VudCAzCi9LaWRzIFsyIDAgUiA1IDAgUiA3IDAg' +
  'Ul0+PgplbmRvYmoKMTAgMCBvYmoKPDwvVHlwZSAvQ2F0YWxvZwovUGFnZXMgOSAwIFIKL1ZpZXdlclByZWZlcmVuY2VzIDw8' +
  'L1R5cGUgL1ZpZXdlclByZWZlcmVuY2VzCi9EaXNwbGF5RG9jVGl0bGUgdHJ1ZT4+Pj4KZW5kb2JqCnhyZWYKMCAxMQowMDAw' +
  'MDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMTEwNiAwMDAwMCBuIAowMDAwMDAwNTAzIDAwMDAw' +
  'IG4gCjAwMDAwMDA1NDAgMDAwMDAgbiAKMDAwMDAwMTI5NSAwMDAwMCBuIAowMDAwMDAwNzI0IDAwMDAwIG4gCjAwMDAwMDE0' +
  'ODQgMDAwMDAgbiAKMDAwMDAwMDkxNCAwMDAwMCBuIAowMDAwMDAxNjczIDAwMDAwIG4gCjAwMDAwMDE3NDAgMDAwMDAgbiAK' +
  'dHJhaWxlcgo8PC9TaXplIDExCi9Sb290IDEwIDAgUgovSW5mbyAxIDAgUj4+CnN0YXJ0eHJlZgoxODU4CiUlRU9GCg=='

const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'))

describe('pdfPageCount', () => {
  it('reads the page tree of a real printToPDF document', () => {
    const pdf = new Uint8Array(Buffer.from(CHROMIUM_PDF_BASE64, 'base64'))
    expect(pdf.length).toBe(2155)
    expect(pdfPageCount(pdf)).toBe(3)
  })

  it('reads /Count when it precedes /Type in the same dictionary', () => {
    expect(pdfPageCount(bytes('9 0 obj <</Count 7 /Type /Pages /Kids [1 0 R]>> endobj'))).toBe(7)
  })

  it('takes the root total of a nested page tree, not a branch', () => {
    const pdf =
      '4 0 obj <</Type /Pages /Kids [5 0 R 9 0 R] /Count 12>> endobj\n' +
      '5 0 obj <</Type /Pages /Parent 4 0 R /Kids [6 0 R] /Count 5>> endobj\n' +
      '9 0 obj <</Type /Pages /Parent 4 0 R /Kids [10 0 R] /Count 7>> endobj\n'
    expect(pdfPageCount(bytes(pdf))).toBe(12)
  })

  it('falls back to counting page leaves when no page tree is legible', () => {
    const pdf =
      '1 0 obj <</Type /Page /Contents 2 0 R>> endobj\n' +
      '3 0 obj <</Type /Page /Contents 4 0 R>> endobj\n' +
      '5 0 obj <</Type /Pagination /Note (not a page)>> endobj\n'
    expect(pdfPageCount(bytes(pdf))).toBe(2)
  })

  it('reports at least one page for bytes it cannot read', () => {
    expect(pdfPageCount(bytes('%PDF-1.7\n<</Type /ObjStm /N 8>> stream ...'))).toBe(1)
    expect(pdfPageCount(new Uint8Array())).toBe(1)
  })

  it('is not confused by high bytes in a binary stream', () => {
    const stream = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i))
    const pdf = `2 0 obj stream ${stream} endstream endobj\n4 0 obj <</Type /Pages /Count 2>>`
    expect(pdfPageCount(bytes(pdf))).toBe(2)
  })

  it('handles a document far larger than one decode chunk', () => {
    const filler = '% padding\n'.repeat(20000)
    expect(pdfPageCount(bytes(`${filler}9 0 obj <</Type /Pages /Count 41>>\n${filler}`))).toBe(41)
  })
})
