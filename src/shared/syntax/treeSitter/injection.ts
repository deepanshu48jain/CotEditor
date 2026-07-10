/**
 * Language-injection support for split tree-sitter grammars (currently
 * Markdown, whose block and inline syntaxes are separate grammars): the host
 * grammar's tree yields `hostTypes` nodes whose text is re-parsed with the
 * injected grammar, and the resulting spans are merged with the block spans.
 * Pure logic — the highlight worker feeds it real web-tree-sitter nodes and
 * the tests feed it fixtures.
 */

import type { MergedHighlight } from '@shared/syntax/highlightParser'
import type { TreeSitterInjection } from './languages'

/** the minimal node surface host collection needs (mirrors web-tree-sitter's SyntaxNode) */
export interface InjectionNode {
  type: string
  startIndex: number
  endIndex: number
  parent: InjectionNode | null
  children: InjectionNode[]
  /** method on web-tree-sitter 0.20.x, property on newer bindings */
  isNamed: boolean | (() => boolean)
  descendantsOfType(type: string): InjectionNode[]
}

function nodeIsNamed(node: InjectionNode): boolean {
  return typeof node.isNamed === 'function' ? node.isNamed() : node.isNamed
}

export interface InjectionHost {
  start: number
  end: number
  /** the host's text with child-node ranges (block continuations…) blanked out */
  text: string
}

/** don't re-parse absurd host counts (a 2 MB doc of one-line paragraphs) */
const MAX_HOSTS = 10_000

/**
 * Collect the host nodes to re-parse, in document order. A host's NAMED
 * children in the block grammar are structural content that is NOT inline
 * text (e.g. `block_continuation` — the `> ` prefixes of a wrapped block
 * quote line), so their ranges are blanked with spaces, keeping offsets
 * stable. Anonymous token children (`*`, `.`, …) ARE the inline text and
 * stay.
 */
export function collectInjectionHosts(
  root: InjectionNode,
  injection: TreeSitterInjection,
  documentText: string,
  from: number,
  to: number,
): InjectionHost[] {
  const hosts: InjectionHost[] = []
  for (const hostType of injection.hostTypes) {
    for (const node of root.descendantsOfType(hostType)) {
      if (node.endIndex <= from || node.startIndex >= to) continue
      const parentType = node.parent?.type ?? ''
      if (injection.excludeParents.includes(parentType)) continue
      let text = documentText.slice(node.startIndex, node.endIndex)
      for (const child of node.children) {
        if (!nodeIsNamed(child)) continue
        const s = child.startIndex - node.startIndex
        const e = child.endIndex - node.startIndex
        text = text.slice(0, s) + ' '.repeat(e - s) + text.slice(e)
      }
      hosts.push({ start: node.startIndex, end: node.endIndex, text })
      if (hosts.length >= MAX_HOSTS) return hosts
    }
  }
  hosts.sort((a, b) => a.start - b.start)
  return hosts
}

/**
 * Merge two sorted span lists into one sorted, non-overlapping list. On
 * overlap the earlier-starting span wins (ties prefer `base` — the host
 * grammar's structural coloring).
 */
export function mergeInjectionSpans(
  base: MergedHighlight[],
  injected: MergedHighlight[],
): MergedHighlight[] {
  const merged: MergedHighlight[] = []
  let i = 0
  let j = 0
  while (i < base.length || j < injected.length) {
    const a = base[i]
    const b = injected[j]
    const next = a !== undefined && (b === undefined || a.from <= b.from) ? (i++, a) : (j++, b!)
    const last = merged[merged.length - 1]
    if (last !== undefined && next.from < last.to) continue // overlap: first wins
    merged.push(next)
  }
  return merged
}
