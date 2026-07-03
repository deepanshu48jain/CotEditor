import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const resDir = join(__dirname, '..', 'resources')

describe('bundled CotEditor resources', () => {
  it('ships 70 syntax packages', () => {
    const names = readdirSync(join(resDir, 'syntaxes')).filter((n) => n.endsWith('.cotsyntax'))
    expect(names).toHaveLength(70)
  })

  it('every syntax package has a valid Info.json with a kind', () => {
    const dirs = readdirSync(join(resDir, 'syntaxes')).filter((n) => n.endsWith('.cotsyntax'))
    for (const dir of dirs) {
      const info = JSON.parse(readFileSync(join(resDir, 'syntaxes', dir, 'Info.json'), 'utf8'))
      expect(['general', 'code']).toContain(info.kind)
    }
  })

  it('ships 13 themes with the 10 syntax-type color keys', () => {
    const files = readdirSync(join(resDir, 'themes')).filter((n) => n.endsWith('.cottheme'))
    expect(files).toHaveLength(13)
    const anura = JSON.parse(readFileSync(join(resDir, 'themes', 'Anura.cottheme'), 'utf8'))
    for (const key of [
      'keywords',
      'commands',
      'types',
      'attributes',
      'variables',
      'values',
      'numbers',
      'strings',
      'characters',
      'comments',
      'text',
      'background',
    ]) {
      expect(anura[key]?.color).toMatch(/^#[0-9a-fA-F]{6,8}$/)
    }
  })

  it('ships SyntaxMap.json mapping extensions to syntaxes', () => {
    expect(existsSync(join(resDir, 'SyntaxMap.json'))).toBe(true)
    const map = JSON.parse(readFileSync(join(resDir, 'SyntaxMap.json'), 'utf8'))
    expect(map['Swift'].extensions).toContain('swift')
  })
})
