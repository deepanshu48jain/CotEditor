import { describe, expect, it } from 'vitest'
import { outlineFor } from './helpers/tsOutlineHarness'

/** Systems-language outlines (c, swift, bash, make) over the real WASMs. */

describe('c outline', () => {
  it('resolves function names through pointer declarators', async () => {
    const source = [
      'struct point { int x; };',
      'static char *render(int width,  int height) { return 0; }',
      '',
    ].join('\n')
    const items = await outlineFor('c', source)
    expect(items.map((item) => [item.title, item.kind])).toEqual([
      ['point', 'container'],
      ['x', 'value'],
      ['render(int width, int height)', 'function'],
    ])
  })
})

describe('swift outline', () => {
  // the swift grammar is by far the largest bundled WASM; its first load
  // dominates this file's runtime
  it('renders functions with argument labels and MARK dividers (predicate-filtered)', { timeout: 120_000 }, async () => {
    const source = [
      '// MARK: - Editor',
      'struct Editor {',
      '    // MARK: Private Methods',
      '    func insert(_ text: String, at index: Int) {}',
      '    func reload() {}',
      '}',
      '',
    ].join('\n')
    const items = await outlineFor('swift', source)
    expect(items.map((item) => [item.title, item.kind])).toEqual([
      ['', 'separator'],
      ['Editor', 'mark'],
      ['Editor', 'container'],
      ['Private Methods', 'mark'],
      ['insert(_:at:)', 'function'],
      ['reload()', 'function'],
    ])
  })
})

describe('bash outline', () => {
  it('appends () to function names and lists assignments', async () => {
    const items = await outlineFor('bash', 'main() {\n  :\n}\nCOLOR=red\n')
    expect(items.map((item) => [item.title, item.kind])).toEqual([
      ['main()', 'function'],
      ['COLOR', 'value'],
    ])
  })
})

describe('makefile outline', () => {
  it('lists targets', async () => {
    const items = await outlineFor('make', 'all: build\n\nbuild:\n\tgo build\n')
    expect(items.map((item) => item.title)).toEqual(['all', 'build'])
    expect(items.every((item) => item.kind === 'container')).toBe(true)
  })
})
