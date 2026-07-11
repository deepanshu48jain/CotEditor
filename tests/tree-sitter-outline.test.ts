import { describe, expect, it } from 'vitest'
import { initHarness, queryFor } from './helpers/tsOutlineHarness'
import { TREE_SITTER_OUTLINE_MODULES } from '../src/shared/syntax/treeSitter/languages'
import {
  normalizeLevels,
  type RawOutlineEntry,
} from '../src/shared/syntax/treeSitter/outlineCore'

/**
 * Query compilation and pure level-normalization logic. Per-language behavior
 * lives in tree-sitter-outline-{markup,scripts,systems,dynamic}.test.ts —
 * separate files on purpose; see tests/helpers/tsOutlineHarness.ts.
 */

describe('bundled outline queries', () => {
  it('every module with a bundled query compiles against its shipped grammar', async () => {
    await initHarness()
    const failures: string[] = []
    for (const module of TREE_SITTER_OUTLINE_MODULES) {
      try {
        await queryFor(module)
      } catch (error) {
        failures.push(`${module}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    expect(failures).toEqual([])
    // generous: 21 sequential WASM loads compete with parallel test files for CPU
  }, 300_000)
})

function entry(kind: RawOutlineEntry['kind'], depth: number): RawOutlineEntry {
  return { title: 't', range: [0, 1], kind, depth }
}

describe('normalizeLevels', () => {
  it('compacts skipped raw depths into a stepwise hierarchy', () => {
    const entries = [entry('container', 3), entry('function', 7), entry('function', 3)]
    normalizeLevels(entries, {
      sectionMarkerKinds: new Set(['separator']),
      adjustSectionMarkerDepth: false,
      flattenLevels: false,
    })
    expect(entries.map((e) => e.depth)).toEqual([0, 1, 0])
  })

  it('places titles one level below headings', () => {
    const entries = [entry('heading', 2), entry('title', 9)]
    normalizeLevels(entries, {
      sectionMarkerKinds: new Set(['separator']),
      adjustSectionMarkerDepth: false,
      flattenLevels: false,
    })
    expect(entries.map((e) => e.depth)).toEqual([0, 1])
  })

  it('lets section markers adopt the following item depth without touching nesting', () => {
    // Swift policy: a MARK divider between nested members keeps their depth
    const entries = [
      entry('container', 3),
      entry('function', 5),
      entry('separator', 2),
      entry('function', 5),
    ]
    normalizeLevels(entries, {
      sectionMarkerKinds: new Set(['separator', 'mark']),
      adjustSectionMarkerDepth: true,
      flattenLevels: false,
    })
    expect(entries.map((e) => e.depth)).toEqual([0, 1, 1, 1])
  })

  it('flattens every level when the policy says so (SQL)', () => {
    const entries = [entry('function', 4), entry('function', 9)]
    normalizeLevels(entries, {
      sectionMarkerKinds: new Set(['separator']),
      adjustSectionMarkerDepth: false,
      flattenLevels: true,
    })
    expect(entries.map((e) => e.depth)).toEqual([0, 0])
  })
})
