import { describe, expect, it } from 'vitest'
import { outlineFor } from './helpers/tsOutlineHarness'

/** Script-language outlines (javascript, typescript, python, go) over the real WASMs. */

describe('javascript outline', () => {
  it('lists classes bold, methods with parameters, and assigned callables by name', async () => {
    const source = [
      'class Editor {',
      '  render(theme,  size) {}',
      '}',
      'const shorten = (text) => text',
      'function open(path) {}',
      '',
    ].join('\n')
    const items = await outlineFor('javascript', source)
    expect(items.map((item) => [item.title, item.kind, item.indent])).toEqual([
      ['Editor', 'container', 0],
      ['render(theme, size)', 'function', 1],
      ['shorten', 'function', 0],
      ['open(path)', 'function', 0],
    ])
  })
})

describe('typescript outline', () => {
  it('normalizes signatures and lists interfaces and type aliases', async () => {
    const source = [
      'interface Options { deep: boolean }',
      'type Result = string',
      'function convert<T>(input: T,  deep: boolean): T { return input }',
      '',
    ].join('\n')
    const items = await outlineFor('typescript', source)
    expect(items.map((item) => [item.title, item.kind])).toEqual([
      ['Options', 'container'],
      ['deep', 'value'],
      ['Result', 'value'],
      ['convert<T>(input: T, deep: boolean)', 'function'],
    ])
  })
})

describe('python outline', () => {
  it('keeps class variables but not module-level assignments', async () => {
    const source = [
      'VERSION = 1',
      'class Document:',
      '    encoding = "utf-8"',
      '    def save(self, path):',
      '        pass',
      'def main():',
      '    pass',
      '',
    ].join('\n')
    const items = await outlineFor('python', source)
    expect(items.map((item) => [item.title, item.kind, item.indent])).toEqual([
      ['Document', 'container', 0],
      ['encoding', 'value', 1],
      ['save(self, path)', 'function', 1],
      ['main()', 'function', 0],
    ])
  })
})

describe('go outline', () => {
  it('prefixes methods with their receiver type', async () => {
    const source = [
      'type Store struct{}',
      'func (s *Store) Load(path string) error { return nil }',
      'func Open(name string) {}',
      '',
    ].join('\n')
    const items = await outlineFor('go', source)
    expect(items.map((item) => item.title)).toEqual([
      'Store',
      '(*Store).Load(path string)',
      'Open(name string)',
    ])
  })
})
