import type { OutlineKind } from '../model'

/**
 * Core model for tree-sitter outline extraction (Swift: OutlinePolicy.swift,
 * TreeSitterOutlineFormatting.swift, OutlineItem.swift). The outline for a
 * tree-sitter language comes from an `outline.scm` query bundled per grammar
 * (resources/tree-sitter/queries/<module>.scm); captures named
 * `outline.<kind>[.<level>]` become jump-bar items. This module holds the
 * capture selection, raw-depth computation and the level-normalization pass;
 * the per-language title formatting lives in `outlineFormatters.ts` and the
 * pipeline entry in `outline.ts`.
 */

/** minimal tree-sitter node surface (structurally matches web-tree-sitter's SyntaxNode) */
export interface OutlineNode {
  type: string
  startIndex: number
  endIndex: number
  parent: OutlineNode | null
  childCount: number
  child(index: number): OutlineNode | null
  namedChildCount: number
  namedChild(index: number): OutlineNode | null
  childForFieldName(fieldName: string): OutlineNode | null
}

export interface OutlineQueryCapture {
  name: string
  node: OutlineNode
}

/** one query match (web-tree-sitter: `{pattern, captures}`) */
export interface OutlineQueryMatch {
  pattern: number
  captures: OutlineQueryCapture[]
}

/** a UTF-16 [from, to) range, matching `OutlineItem.range` */
export type OutlineRange = [number, number]

const OUTLINE_KINDS: ReadonlySet<string> = new Set([
  'container',
  'value',
  'function',
  'title',
  'heading',
  'mark',
  'separator',
])

/** the primary `outline.*` capture of a match, with its raw depth (Swift: OutlineCapture) */
export interface PrimaryCapture {
  kind: OutlineKind
  /** the heading's semantic level (1–7) when the capture is `outline.heading.<n>` */
  headingLevel?: number
  range: OutlineRange
  /** raw depth before normalization */
  depth: number
  node: OutlineNode
}

/** level-normalization behavior (Swift: OutlinePolicy.Normalization) */
export interface OutlineNormalization {
  sectionMarkerKinds: ReadonlySet<OutlineKind>
  adjustSectionMarkerDepth: boolean
  flattenLevels: boolean
}

export interface OutlinePolicy {
  normalization: OutlineNormalization
  /** node types skipped when counting ancestor depth */
  ignoredDepthNodeTypes: ReadonlySet<string>
}

const STANDARD_NORMALIZATION: OutlineNormalization = {
  sectionMarkerKinds: new Set<OutlineKind>(['separator']),
  adjustSectionMarkerDepth: false,
  flattenLevels: false,
}

const STANDARD_POLICY: OutlinePolicy = {
  normalization: STANDARD_NORMALIZATION,
  ignoredDepthNodeTypes: new Set(),
}

function policy(overrides: {
  ignoredDepthNodeTypes?: string[]
  normalization?: Partial<OutlineNormalization>
}): OutlinePolicy {
  return {
    ignoredDepthNodeTypes: new Set(overrides.ignoredDepthNodeTypes ?? []),
    normalization: { ...STANDARD_NORMALIZATION, ...(overrides.normalization ?? {}) },
  }
}

/** per-grammar-module outline policies (Swift: TreeSitterSyntax+Outline.swift) */
const OUTLINE_POLICIES: Record<string, OutlinePolicy> = {
  c: policy({ ignoredDepthNodeTypes: ['pointer_declarator', 'array_declarator'] }),
  cpp: policy({
    ignoredDepthNodeTypes: [
      'template_declaration',
      'field_declaration',
      'function_declarator',
      'pointer_declarator',
      'reference_declarator',
      'array_declarator',
    ],
  }),
  go: policy({ ignoredDepthNodeTypes: ['type_spec'] }),
  java: policy({ ignoredDepthNodeTypes: ['variable_declarator'] }),
  javascript: policy({ ignoredDepthNodeTypes: ['export_statement', 'variable_declarator'] }),
  kotlin: policy({ ignoredDepthNodeTypes: ['variable_declaration'] }),
  // node names follow the bundled tree-sitter-lua grammar (tree-sitter-wasms),
  // which differs from upstream's; the intent is the same — only `block`
  // scoping nests, statement wrappers don't
  lua: policy({
    ignoredDepthNodeTypes: [
      'identifier',
      'variable',
      'variable_list',
      'expression_list',
      'variable_assignment',
      'local_variable_declaration',
      'function_definition_statement',
      'local_function_definition_statement',
      'field',
      'field_list',
      'table',
    ],
  }),
  python: policy({ ignoredDepthNodeTypes: ['decorated_definition', 'expression_statement'] }),
  php: policy({ ignoredDepthNodeTypes: ['property_element'] }),
  swift: policy({
    normalization: {
      sectionMarkerKinds: new Set<OutlineKind>(['separator', 'mark']),
      adjustSectionMarkerDepth: true,
    },
  }),
  typescript: policy({
    ignoredDepthNodeTypes: ['ambient_declaration', 'export_statement', 'variable_declarator'],
  }),
}

export function outlinePolicyFor(module: string): OutlinePolicy {
  return OUTLINE_POLICIES[module] ?? STANDARD_POLICY
}

export function nodeRange(node: OutlineNode): OutlineRange {
  return [node.startIndex, node.endIndex]
}

/** the source text of a range */
export function rangeText(source: string, range: OutlineRange): string {
  return source.slice(range[0], range[1])
}

/** the union of ranges (Swift: NSRange.union) */
export function unionRanges(first: OutlineRange, rest: Array<OutlineRange | null>): OutlineRange {
  let from = first[0]
  let to = first[1]
  for (const range of rest) {
    if (range === null) continue
    from = Math.min(from, range[0])
    to = Math.max(to, range[1])
  }
  return [from, to]
}

/** the union of all capture ranges (Swift: QueryMatch.range) */
export function matchRange(match: OutlineQueryMatch): OutlineRange | null {
  const nodes = match.captures
  const firstNode = nodes[0]
  if (!firstNode) return null
  return unionRanges(
    nodeRange(firstNode.node),
    nodes.slice(1).map((capture) => nodeRange(capture.node)),
  )
}

/** all captures with the given name, in match order */
export function capturesNamed(match: OutlineQueryMatch, name: string): OutlineQueryCapture[] {
  return match.captures.filter((capture) => capture.name === name)
}

/** the node of the first valid `outline.*` capture (Swift: QueryMatch.outlineNode) */
export function outlineNode(match: OutlineQueryMatch): OutlineNode | null {
  for (const capture of match.captures) {
    const components = capture.name.split('.')
    if (components[0] === 'outline' && components.length > 1 && OUTLINE_KINDS.has(components[1]!)) {
      return capture.node
    }
  }
  return null
}

/** the raw outline depth for a capture (Swift: OutlinePolicy.depth(captureNameComponents:captureNode:)) */
function captureDepth(components: string[], node: OutlineNode, policy: OutlinePolicy): number {
  if (components.length > 2 && components[1] === 'heading') {
    const level = Number.parseInt(components[2]!, 10)
    return Number.isInteger(level) && level >= 1 && level <= 7 ? level : 1
  }
  const ignored = policy.ignoredDepthNodeTypes
  let depth = 0
  for (let current: OutlineNode | null = node; current !== null; current = current.parent) {
    if (ignored.size === 0 || !ignored.has(current.type)) depth += 1
  }
  return depth
}

/** The first capture of the match that names a valid outline kind, or null. */
export function primaryCapture(
  match: OutlineQueryMatch,
  policy: OutlinePolicy,
): PrimaryCapture | null {
  for (const capture of match.captures) {
    const components = capture.name.split('.')
    if (components[0] !== 'outline' || components.length < 2) continue
    const kind = components[1]!
    if (!OUTLINE_KINDS.has(kind)) continue
    const result: PrimaryCapture = {
      kind: kind as OutlineKind,
      range: nodeRange(capture.node),
      depth: captureDepth(components, capture.node, policy),
      node: capture.node,
    }
    if (kind === 'heading' && components.length > 2) {
      const level = Number.parseInt(components[2]!, 10)
      if (Number.isInteger(level) && level >= 1 && level <= 7) result.headingLevel = level
    }
    return result
  }
  return null
}

/** a pre-normalization outline entry */
export interface RawOutlineEntry {
  title: string
  range: OutlineRange
  kind: OutlineKind
  headingLevel?: number
  /** raw depth; rewritten to a compact 0-based level by {@link normalizeLevels} */
  depth: number
}

/**
 * Normalizes raw depths to a stepwise 0-based hierarchy without skipped levels
 * (Swift: [OutlineItem].normalizedLevels(policy:)). Mutates `depth` in place.
 */
export function normalizeLevels(
  entries: RawOutlineEntry[],
  normalization: OutlineNormalization,
): void {
  if (normalization.flattenLevels) {
    for (const entry of entries) entry.depth = 0
    return
  }

  // for each item, the depth of the next non-section-marker item (Swift builds
  // this to let Swift's MARK dividers adopt the depth of what follows them)
  const nextNonSectionDepths: Array<number | null> = new Array(entries.length).fill(null)
  if (normalization.adjustSectionMarkerDepth) {
    let nearestDepth: number | null = null
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      nextNonSectionDepths[i] = nearestDepth
      if (!normalization.sectionMarkerKinds.has(entries[i]!.kind)) {
        nearestDepth = entries[i]!.depth
      }
    }
  }

  const depthStack: number[] = []
  let lastNormalizedLevel = 0
  let lastKind: OutlineKind | null = null

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!
    if (entry.kind === 'title') {
      // titles sit one level below headings, level with anything else
      entry.depth = lastKind === 'heading' ? lastNormalizedLevel + 1 : lastNormalizedLevel
    } else if (normalization.sectionMarkerKinds.has(entry.kind)) {
      const effectiveDepth = normalization.adjustSectionMarkerDepth
        ? Math.max(entry.depth, nextNonSectionDepths[i] ?? entry.depth)
        : entry.depth
      // section markers must not change the active nesting context
      entry.depth = normalizeDepth(effectiveDepth, [...depthStack])
    } else {
      entry.depth = normalizeDepth(entry.depth, depthStack)
    }

    if (entry.kind !== 'separator') {
      lastNormalizedLevel = entry.depth
      lastKind = entry.kind
    }
  }
}

/** Compacts a raw depth into a 0-based level using the active depth stack. */
function normalizeDepth(depth: number, depthStack: number[]): number {
  const lastDepth = depthStack[depthStack.length - 1]
  if (lastDepth === undefined) {
    depthStack.push(depth)
  } else if (depth > lastDepth) {
    depthStack.push(depth)
  } else if (depth < lastDepth) {
    while (depthStack.length > 0 && depthStack[depthStack.length - 1]! > depth) {
      depthStack.pop()
    }
    if (depthStack[depthStack.length - 1] !== depth) depthStack.push(depth)
  }
  return depthStack.length - 1
}
