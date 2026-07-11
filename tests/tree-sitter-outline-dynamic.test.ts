import { describe, expect, it } from 'vitest'
import { outlineFor, parseWith, queryFor } from './helpers/tsOutlineHarness'

/** Lua/Scala outlines (adapted queries) and the documented Ruby fallback. */

describe('lua outline', () => {
  it('lists named, assigned, and table-field functions with parameters', async () => {
    const source = [
      'function open(path) end',
      'function M.save(doc, path) end',
      'function M:reload() end',
      'local shorten = function(text) end',
      'local t = { render = function(theme) end }',
      '',
    ].join('\n')
    const items = await outlineFor('lua', source)
    expect(items.map((item) => [item.title, item.indent])).toEqual([
      ['open(path)', 0],
      ['M.save(doc, path)', 0],
      ['M:reload()', 0],
      ['shorten(text)', 0],
      ['render(theme)', 0],
    ])
  })

  it('nests functions defined inside another function body', async () => {
    const items = await outlineFor('lua', 'function outer()\n  function inner(x) end\nend\n')
    expect(items.map((item) => [item.title, item.indent])).toEqual([
      ['outer()', 0],
      ['inner(x)', 1],
    ])
  })
})

describe('scala outline', () => {
  it('shows parameter names only, honoring implicit clauses', async () => {
    const source = [
      'class Store {',
      '  def load(path: String, deep: Boolean)(implicit ctx: Context): Unit = {}',
      '}',
      '',
    ].join('\n')
    const items = await outlineFor('scala', source)
    expect(items.map((item) => item.title)).toEqual(['Store', 'load(path, deep)(implicit ctx)'])
  })
})

// KEEP LAST in this file: the crashed parse leaves the shared wasm heap in a
// state that can silently corrupt later parses in this process.
describe('ruby outline', () => {
  // the bundled tree-sitter-ruby WASM's external scanner crashes under
  // web-tree-sitter 0.20.8 (parse, not query) — at runtime the worker's
  // ts-outline catch reports tsFailed, the controller recycles the worker,
  // and Ruby falls back to its regex outline rules, exactly like its
  // highlighting already does
  it('documents the ruby parse crash that triggers the regex fallback', async () => {
    await queryFor('ruby') // the query itself compiles
    await expect(parseWith('ruby', 'def save(path)\nend\n')).rejects.toThrow()
  })
})
