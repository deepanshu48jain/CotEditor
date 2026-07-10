import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ChangeSet, type ChangeSpec } from '@codemirror/state'
import Parser from 'web-tree-sitter'
import {
  appliedLength,
  computeTreeEdits,
  type ChangedRange,
  type TreePoint,
} from '../src/shared/syntax/treeSitter/incremental'
import { classifyTree, type ClassifyCursor } from '../src/shared/syntax/treeSitter/classify'

const resourceDir = resolve(__dirname, '..', 'resources', 'tree-sitter')

let parser: Parser
const languages = new Map<string, Parser.Language>()

async function languageFor(module: string): Promise<Parser.Language> {
  let language = languages.get(module)
  if (!language) {
    const bytes = readFileSync(join(resourceDir, `tree-sitter-${module}.wasm`))
    language = await Parser.Language.load(new Uint8Array(bytes))
    languages.set(module, language)
  }
  return language
}

beforeAll(async () => {
  const core = readFileSync(join(resourceDir, 'tree-sitter.wasm'))
  await Parser.init({ wasmBinary: core.buffer })
  parser = new Parser()
})

/** brute-force row/column of an index (the reference for the fast path) */
function pointAt(text: string, index: number): TreePoint {
  let row = 0
  let lineStart = 0
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      row++
      lineStart = i + 1
    }
  }
  return { row, column: index - lineStart }
}

/** CM changes -> the ChangedRange tuples the controller ships to the worker */
function rangesOf(changes: ChangeSet): ChangedRange[] {
  const ranges: ChangedRange[] = []
  changes.desc.iterChangedRanges((fromA, toA, fromB, toB) => {
    ranges.push({ fromA, toA, fromB, toB })
  })
  return ranges
}

describe('computeTreeEdits', () => {
  const oldText = 'const a = 1\nconst b = 2\nconst c = 3\n'

  function check(specs: ChangeSpec) {
    const changes = ChangeSet.of(specs, oldText.length)
    // apply by hand: iterate ranges over the string
    let applied = ''
    let pos = 0
    changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      applied += oldText.slice(pos, fromA) + inserted.toString()
      pos = toA
    })
    applied += oldText.slice(pos)

    const ranges = rangesOf(changes)
    expect(appliedLength(oldText.length, ranges)).toBe(applied.length)
    const edits = computeTreeEdits(oldText, applied, ranges)
    expect(edits).toHaveLength(ranges.length)
    for (let i = 0; i < edits.length; i++) {
      const edit = edits[i]!
      const range = ranges[i]!
      expect(edit.startIndex).toBe(range.fromB)
      expect(edit.newEndIndex).toBe(range.toB)
      // start and new-end points are plain positions in the NEW text
      expect(edit.startPosition).toEqual(pointAt(applied, range.fromB))
      expect(edit.newEndPosition).toEqual(pointAt(applied, range.toB))
      // the old end walked the REPLACED old segment from the start point
      const seg = oldText.slice(range.fromA, range.toA)
      const nl = seg.split('\n').length - 1
      const expectRow = edit.startPosition.row + nl
      expect(edit.oldEndPosition.row).toBe(expectRow)
    }
    return { applied, edits }
  }

  it('single-line insertion', () => {
    const { edits } = check({ from: 6, insert: 'x' })
    expect(edits[0]!.oldEndPosition).toEqual(edits[0]!.startPosition)
  })

  it('multi-line replacement', () => {
    check({ from: 4, to: 20, insert: 'one\ntwo\nthree' })
  })

  it('deletion across lines', () => {
    check({ from: 10, to: 25 })
  })

  it('multiple ranges in one batch', () => {
    check([
      { from: 0, to: 5, insert: 'let' },
      { from: 12, insert: '// mid\n' },
      { from: 30, to: 35, insert: 'z' },
    ])
  })
})

describe('incremental parse equivalence', () => {
  /** applies specs, edits the old tree, re-parses incrementally, and compares with a fresh parse */
  async function step(
    module: string,
    oldText: string,
    oldTree: Parser.Tree,
    specs: ChangeSpec,
  ): Promise<{ text: string; tree: Parser.Tree }> {
    const changes = ChangeSet.of(specs, oldText.length)
    let newText = ''
    let pos = 0
    changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      newText += oldText.slice(pos, fromA) + inserted.toString()
      pos = toA
    })
    newText += oldText.slice(pos)

    parser.setLanguage(await languageFor(module))
    for (const edit of computeTreeEdits(oldText, newText, rangesOf(changes))) {
      oldTree.edit(edit)
    }
    const incremental = parser.parse(newText, oldTree)!
    oldTree.delete()

    const fresh = parser.parse(newText)!
    try {
      expect(incremental.rootNode.toString()).toBe(fresh.rootNode.toString())
      const spansA = classifyTree(
        incremental.walk() as unknown as ClassifyCursor,
        0,
        newText.length,
        module,
      )
      const spansB = classifyTree(
        fresh.walk() as unknown as ClassifyCursor,
        0,
        newText.length,
        module,
      )
      expect(spansA).toEqual(spansB)
    } finally {
      fresh.delete()
    }
    return { text: newText, tree: incremental }
  }

  it('JavaScript: directed edit sequence matches full parses', async () => {
    let text = 'function greet(name) {\n  return "hi " + name // welcome\n}\nconst n = 42\n'
    parser.setLanguage(await languageFor('javascript'))
    let tree = parser.parse(text)!

    const steps: ChangeSpec[] = [
      { from: text.indexOf('42'), to: text.indexOf('42') + 2, insert: '43 + 0.5' },
      { from: 0, insert: '// header\nlet start = true\n' },
      [
        { from: 9, to: 9, insert: ' /* x */' },
        { from: 30, insert: 'if (a) { b() }\n' },
      ],
      { from: 20, to: 60 }, // delete a chunk spanning lines
      { from: 5, insert: '`template ${1 + 2} done`\n' },
    ]
    for (const specs of steps) {
      const next = await step('javascript', text, tree, specs)
      text = next.text
      tree = next.tree
    }
    tree.delete()
  })

  it('Markdown: directed edit sequence matches full parses', async () => {
    let text = '# Title\n\nSome *emphasis* here.\n\n```js\ncode()\n```\n\n> quote line\n'
    parser.setLanguage(await languageFor('markdown'))
    let tree = parser.parse(text)!

    const steps: ChangeSpec[] = [
      { from: text.indexOf('here'), insert: '**bold** ' },
      { from: 0, insert: '## Above\n\n' },
      { from: 10, to: 18 }, // clip into the original heading area
      { from: 5, insert: '\n\n- item one\n- item two\n' },
    ]
    for (const specs of steps) {
      const next = await step('markdown', text, tree, specs)
      text = next.text
      tree = next.tree
    }
    tree.delete()
  })

  it('randomized edits match full parses (seeded)', async () => {
    // simple LCG so failures reproduce
    let state = 42
    const rand = (n: number) => {
      state = (state * 1664525 + 1013904223) >>> 0
      return state % n
    }
    const snippets = ['foo', 'if (x) {', '}\n', '"str"\n', '// c\n', 'let q = 7;\n', '\n\n', '(', ')']

    let text = 'const base = 1\nfunction f(a, b) { return a + b }\n// tail comment\n'.repeat(20)
    parser.setLanguage(await languageFor('javascript'))
    let tree = parser.parse(text)!

    for (let i = 0; i < 40; i++) {
      const kind = rand(3)
      const from = rand(text.length)
      const spec: ChangeSpec =
        kind === 0
          ? { from, insert: snippets[rand(snippets.length)]! }
          : kind === 1
            ? { from, to: Math.min(text.length, from + 1 + rand(20)) }
            : { from, to: Math.min(text.length, from + rand(10)), insert: snippets[rand(snippets.length)]! }
      const next = await step('javascript', text, tree, spec)
      text = next.text
      tree = next.tree
    }
    tree.delete()
  })
})
