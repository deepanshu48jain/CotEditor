import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { collectFileAssociations } from '../src/shared/syntax/fileAssociations'

describe('collectFileAssociations', () => {
  it('dedupes extensions, first syntax wins, sorted output', () => {
    const result = collectFileAssociations([
      { name: 'JavaScript', infoJson: JSON.stringify({ fileMap: { extensions: ['js', 'mjs'] } }) },
      { name: 'JSX', infoJson: JSON.stringify({ fileMap: { extensions: ['js', 'jsx'] } }) },
    ])
    expect(result.map((a) => a.ext)).toEqual(['js', 'jsx', 'mjs'])
    expect(result.find((a) => a.ext === 'js')?.name).toBe('JavaScript File')
  })

  it('excludes executable extensions and invalid characters', () => {
    const result = collectFileAssociations([
      {
        name: 'Weird',
        infoJson: JSON.stringify({ fileMap: { extensions: ['exe', 'bat', 'a b', 'ok'] } }),
      },
    ])
    expect(result.map((a) => a.ext)).toEqual(['ok'])
  })

  it('tolerates malformed Info.json and missing fileMap', () => {
    const result = collectFileAssociations([
      { name: 'Broken', infoJson: '{not json' },
      { name: 'Empty', infoJson: '{}' },
      { name: 'Text', infoJson: JSON.stringify({ fileMap: { extensions: ['txt'] } }) },
    ])
    expect(result.map((a) => a.ext)).toEqual(['txt'])
  })

  it('derives a substantial list from the real bundled syntaxes', () => {
    const syntaxesDir = resolve(__dirname, '..', 'resources', 'syntaxes')
    const inputs = readdirSync(syntaxesDir)
      .filter((n) => n.endsWith('.cotsyntax'))
      .map((dirName) => ({
        name: dirName.slice(0, -'.cotsyntax'.length),
        infoJson: readFileSync(join(syntaxesDir, dirName, 'Info.json'), 'utf8'),
      }))
    const result = collectFileAssociations(inputs)
    const exts = result.map((a) => a.ext)
    expect(result.length).toBeGreaterThan(100)
    expect(exts).toContain('py')
    expect(exts).toContain('md')
    expect(exts).toContain('json')
    expect(exts).not.toContain('exe')
    // unique
    expect(new Set(exts).size).toBe(exts.length)
  })
})
