import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

function launchApp() {
  return electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-e2e-')) },
  })
}

type Cot = { invoke: (c: string, p?: unknown) => Promise<unknown> }

test('detects Shift-JIS and round-trips bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-enc-'))
  const file = join(dir, 'sjis.txt')
  // 日本語のテスト encoded as Shift_JIS
  const iconv = await import('iconv-lite')
  const original = iconv.default.encode('日本語のテスト\nsecond line\n', 'shiftjis')
  writeFileSync(file, original)

  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const opened = (await window.evaluate(async (path) => {
    const cot = (globalThis as unknown as { cot: Cot }).cot
    return (await cot.invoke('doc:open-path', { path })) as {
      meta: { docId: string; encoding: string }
      text: string
    }
  }, file)) as { meta: { docId: string; encoding: string }; text: string }

  expect(opened.meta.encoding).toBe('shift_jis')
  expect(opened.text).toBe('日本語のテスト\nsecond line\n')

  // save back unchanged; bytes must be identical
  const saved = (await window.evaluate(async (payload) => {
    const cot = (globalThis as unknown as { cot: Cot }).cot
    return (await cot.invoke('doc:save', payload)) as { ok: boolean }
  }, { docId: opened.meta.docId, text: opened.text })) as { ok: boolean }

  expect(saved.ok).toBe(true)
  expect(Buffer.compare(readFileSync(file), Buffer.from(original))).toBe(0)
  await app.close()
})

test('honors an encoding declaration comment', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cot-enc-'))
  const file = join(dir, 'coding.py')
  const iconv = await import('iconv-lite')
  const body = '# -*- coding: euc-jp -*-\nx = "日本語"\n'
  writeFileSync(file, iconv.default.encode(body, 'eucjp'))

  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const opened = (await window.evaluate(async (path) => {
    const cot = (globalThis as unknown as { cot: Cot }).cot
    return (await cot.invoke('doc:open-path', { path })) as { meta: { encoding: string }; text: string }
  }, file)) as { meta: { encoding: string }; text: string }

  expect(opened.meta.encoding).toBe('euc-jp')
  expect(opened.text).toContain('日本語')
  await app.close()
})

test('lossy check flags characters incompatible with the target encoding', async () => {
  const app = await launchApp()
  const window = await app.firstWindow()
  await window.locator('.cm-content').waitFor()

  const incompatibles = (await window.evaluate(async () => {
    const cot = (globalThis as unknown as { cot: Cot }).cot
    // '€' (U+20AC) and '日' cannot encode in ISO-8859-1
    return (await cot.invoke('encoding:lossy-check', {
      text: 'abc €日 xyz',
      encoding: 'iso-8859-1',
    })) as unknown[]
  })) as unknown[]

  expect(incompatibles.length).toBeGreaterThanOrEqual(2)
  await app.close()
})
