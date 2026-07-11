import type { OutlineKind } from '../model'
import {
  capturesNamed,
  matchRange,
  nodeRange,
  outlineNode,
  rangeText,
  unionRanges,
  type OutlineNode,
  type OutlineQueryMatch,
  type OutlineRange,
  type PrimaryCapture,
} from './outlineCore'

/**
 * Per-grammar outline title formatting, ported 1:1 from upstream's
 * `OutlineFormatter/*.swift`. A formatter turns the primary capture of a query
 * match into the displayed title and the source range the jump bar selects.
 *
 * - `title` returns the raw title and range, or `null` to exclude the match
 *   (upstream: `title(for:capture:source:)`); omit it for the default (the
 *   capture node's text).
 * - `formatTitle` post-processes the title, or returns `null` to exclude the
 *   item (upstream: `formatTitle(_:kind:)`); omit it for identity.
 */

export interface TitleResult {
  title: string
  range: OutlineRange
}

export interface OutlineFormatter {
  title?: (match: OutlineQueryMatch, capture: PrimaryCapture, source: string) => TitleResult | null
  formatTitle?: (title: string, kind: OutlineKind) => string | null
}

/** the raw capture text and range (Swift: defaultTitle(capture:source:)) */
export function defaultTitle(capture: PrimaryCapture, source: string): TitleResult {
  return { title: rangeText(source, capture.range), range: capture.range }
}

/** the first `outline.signature.parameters` capture's range in the match */
function parametersRange(match: OutlineQueryMatch): OutlineRange | null {
  const capture = capturesNamed(match, 'outline.signature.parameters')[0]
  return capture ? nodeRange(capture.node) : null
}

function typeParametersRange(match: OutlineQueryMatch): OutlineRange | null {
  const node = outlineNode(match)?.parent?.childForFieldName('type_parameters')
  return node ? nodeRange(node) : null
}

const collapseWhitespace = (text: string): string => text.replace(/\s+/g, ' ')

/** the shared `name + (params)` normalization (Swift: normalizedClause) */
function normalizedClause(clause: string): string {
  return collapseWhitespace(clause)
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .trim()
}

function functionTitleWithParameters(
  match: OutlineQueryMatch,
  title: string,
  source: string,
  normalize: (clause: string) => string = normalizedClause,
): string {
  const range = parametersRange(match)
  const parameters = range ? normalize(rangeText(source, range)) : '()'
  return title + parameters
}

function signatureRange(match: OutlineQueryMatch, nameRange: OutlineRange): OutlineRange {
  return unionRanges(nameRange, [parametersRange(match)])
}

// ---- Bash ---------------------------------------------------------------------

const bash: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    return {
      title: rangeText(source, capture.range) + '()',
      range: bashSignatureRange(capture.range, source),
    }
  },
}

/** extends the name range over a following `()` when present in source */
function bashSignatureRange(nameRange: OutlineRange, source: string): OutlineRange {
  // 32 is a generous upper bound for whitespace before "()" in a definition
  const searchEnd = Math.min(source.length, nameRange[1] + 32)
  if (nameRange[1] >= searchEnd) return nameRange
  const matched = /^\s*\(\)/.exec(source.slice(nameRange[1], searchEnd))
  if (!matched) return nameRange
  return [nameRange[0], nameRange[1] + matched[0].length]
}

// ---- C / C++ ------------------------------------------------------------------

/** unwraps pointer/array declarators down to the function_declarator */
function functionDeclarator(declarator: OutlineNode): OutlineNode | null {
  if (declarator.type === 'function_declarator') return declarator
  const child = declarator.childForFieldName('declarator')
  return child ? functionDeclarator(child) : null
}

function cIdentifier(declarator: OutlineNode): OutlineNode | null {
  if (declarator.type === 'identifier') return declarator
  const child = declarator.childForFieldName('declarator')
  if (child) return cIdentifier(child)
  for (let i = 0; i < declarator.namedChildCount; i += 1) {
    const named = declarator.namedChild(i)
    if (named) {
      const identifier = cIdentifier(named)
      if (identifier) return identifier
    }
  }
  return null
}

function cResolvedSignature(
  declarator: OutlineNode,
  source: string,
  normalize: (clause: string) => string,
  nameNodeFor: (fn: OutlineNode) => OutlineNode | null,
): TitleResult | null {
  const fn = functionDeclarator(declarator)
  if (!fn) return null
  const name = nameNodeFor(fn)
  const parameters = fn.childForFieldName('parameters')
  if (!name || !parameters) return null
  const title = rangeText(source, nodeRange(name)) + normalize(rangeText(source, nodeRange(parameters)))
  return { title, range: unionRanges(nodeRange(name), [nodeRange(parameters)]) }
}

const c: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const node = outlineNode(match)
    const resolved = node
      ? cResolvedSignature(node, source, collapseWhitespace, (fn) => {
          const child = fn.childForFieldName('declarator')
          return child ? cIdentifier(child) : null
        })
      : null
    return resolved ?? defaultTitle(capture, source)
  },
}

function cppNameNode(fn: OutlineNode): OutlineNode | null {
  const child = fn.childForFieldName('declarator')
  if (!child) return null
  switch (child.type) {
    case 'identifier':
    case 'field_identifier':
    case 'qualified_identifier':
    case 'operator_name':
    case 'destructor_name':
      return child
    default:
      return cppNameNode(child)
  }
}

const cpp: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const node = outlineNode(match)
    const resolved = node ? cResolvedSignature(node, source, normalizedClause, cppNameNode) : null
    return resolved ?? defaultTitle(capture, source)
  },
}

// ---- C# -----------------------------------------------------------------------

function csharpNormalizedSignature(signature: string): string {
  return collapseWhitespace(signature)
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+\(/g, '(')
    .replace(/\s+</g, '<')
    .replace(/<\s+/g, '<')
    .replace(/\s+>/g, '>')
    .replace(/\.\s+/g, '.')
    .replace(/\s*,\s*/g, ', ')
    .trim()
}

function csharpExplicitInterfaceRange(match: OutlineQueryMatch): OutlineRange | null {
  const declaration = outlineNode(match)?.parent
  if (!declaration) return null
  for (let i = 0; i < declaration.namedChildCount; i += 1) {
    const child = declaration.namedChild(i)
    if (child?.type === 'explicit_interface_specifier') return nodeRange(child)
  }
  return null
}

const c_sharp: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind === 'value') {
      const range = unionRanges(capture.range, [csharpExplicitInterfaceRange(match)])
      return { title: csharpNormalizedSignature(rangeText(source, range)), range }
    }
    if (capture.kind === 'function') {
      // a destructor's name capture misses the leading '~'
      let nameRange = capture.range
      if (
        outlineNode(match)?.parent?.type === 'destructor_declaration' &&
        nameRange[0] > 0 &&
        source[nameRange[0] - 1] === '~'
      ) {
        nameRange = [nameRange[0] - 1, nameRange[1]]
      }
      const typeParameters = outlineNode(match)?.parent?.childForFieldName('type_parameters')
      const range = unionRanges(nameRange, [
        csharpExplicitInterfaceRange(match),
        typeParameters ? nodeRange(typeParameters) : null,
        parametersRange(match),
      ])
      return { title: csharpNormalizedSignature(rangeText(source, range)), range }
    }
    return defaultTitle(capture, source)
  },
}

// ---- CSS ----------------------------------------------------------------------

const css: OutlineFormatter = {
  formatTitle: (title) => {
    const cut = title.search(/[{;]/)
    const header = cut === -1 ? title : title.slice(0, cut)
    const normalized = collapseWhitespace(header).trim()
    return normalized.length === 0 ? null : normalized
  },
}

// ---- Go -----------------------------------------------------------------------

function goNormalizedClause(clause: string): string {
  return collapseWhitespace(clause)
    .replace(/\(\s+/g, '(')
    .replace(/\[\s+/g, '[')
    .replace(/\s+\)/g, ')')
    .replace(/\s+\]/g, ']')
    .replace(/\s*,\s*/g, ', ')
}

const go: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const typeParametersNode = outlineNode(match)?.parent?.childForFieldName('type_parameters')
    const typeParameters = typeParametersNode
      ? goNormalizedClause(rangeText(source, nodeRange(typeParametersNode)))
      : ''
    const paramsRange = parametersRange(match)
    const parameters = paramsRange ? goNormalizedClause(rangeText(source, paramsRange)) : '()'

    let prefix = ''
    const declaration = outlineNode(match)?.parent
    if (declaration?.type === 'method_declaration') {
      const receiverType = declaration
        .childForFieldName('receiver')
        ?.namedChild(0)
        ?.childForFieldName('type')
      if (receiverType) {
        const type = collapseWhitespace(rangeText(source, nodeRange(receiverType))).trim()
        prefix = type.startsWith('*') ? `(${type}).` : `${type}.`
      }
    }
    return {
      title: `${prefix}${rangeText(source, capture.range)}${typeParameters}${parameters}`,
      range: unionRanges(capture.range, [
        typeParametersNode ? nodeRange(typeParametersNode) : null,
        paramsRange,
      ]),
    }
  },
}

// ---- HTML ---------------------------------------------------------------------

function htmlTextRanges(node: OutlineNode): OutlineRange[] {
  if (node.type === 'text' || node.type === 'entity' || node.type === 'raw_text') {
    return [nodeRange(node)]
  }
  const ranges: OutlineRange[] = []
  for (let i = 0; i < node.childCount; i += 1) {
    const child = node.child(i)
    if (child) ranges.push(...htmlTextRanges(child))
  }
  return ranges
}

/** whether the inter-fragment gap contains whitespace outside tags and quotes */
function htmlContainsVisibleWhitespace(gap: string): boolean {
  let isInsideTag = false
  let quote: string | null = null
  for (const character of gap) {
    if (quote !== null) {
      if (character === quote) quote = null
    } else if (isInsideTag) {
      if (character === '"' || character === "'") quote = character
      else if (character === '>') isInsideTag = false
    } else if (character === '<') {
      isInsideTag = true
    } else if (/\s/.test(character)) {
      return true
    }
  }
  return false
}

const html: OutlineFormatter = {
  title: (match, capture, source) => {
    const node = outlineNode(match)
    if (!node) return defaultTitle(capture, source)
    const ranges = htmlTextRanges(node)
    const first = ranges[0]
    const last = ranges[ranges.length - 1]
    if (!first || !last) return null
    let title = ''
    let previousEnd: number | null = null
    for (const range of ranges) {
      if (previousEnd !== null && range[0] > previousEnd) {
        const gap = source.slice(previousEnd, range[0])
        if (!title.endsWith(' ') && htmlContainsVisibleWhitespace(gap)) title += ' '
      }
      title += rangeText(source, range)
      previousEnd = range[1]
    }
    return { title, range: [first[0], last[1]] }
  },
  formatTitle: (title) => {
    const normalized = collapseWhitespace(title).trim()
    return normalized.length === 0 ? null : normalized
  },
}

// ---- Java / Kotlin / Lua / PHP ---------------------------------------------------

const functionWithParameters: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    return {
      title: functionTitleWithParameters(match, rangeText(source, capture.range), source),
      range: signatureRange(match, capture.range),
    }
  },
}

const java = functionWithParameters
const kotlin = functionWithParameters

// the bundled Lua grammar's parameter_list spans only the names ("a, b"), and
// empty parens omit the node entirely — wrap the clause like Ruby does
const lua: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const range = parametersRange(match)
    let parameters = '()'
    if (range) {
      const normalized = normalizedClause(rangeText(source, range))
      if (normalized.length > 0) {
        parameters = normalized.startsWith('(') ? normalized : `(${normalized})`
      }
    }
    return {
      title: rangeText(source, capture.range) + parameters,
      range: signatureRange(match, capture.range),
    }
  },
}

const php: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const normalize = (clause: string): string => normalizedClause(clause).replace(/,\s*\)/g, ')')
    return {
      title: functionTitleWithParameters(match, rangeText(source, capture.range), source, normalize),
      range: signatureRange(match, capture.range),
    }
  },
}

// ---- JavaScript ------------------------------------------------------------------

const javascript: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    // assigned callables (const f = () => {}) show the bare name
    if (outlineNode(match)?.parent?.type === 'variable_declarator') {
      return defaultTitle(capture, source)
    }
    return {
      title: functionTitleWithParameters(match, rangeText(source, capture.range), source),
      range: signatureRange(match, capture.range),
    }
  },
}

// ---- LaTeX --------------------------------------------------------------------

const LATEX_TITLE_FIELDS: Record<string, string> = {
  title_declaration: 'text',
  part: 'text',
  chapter: 'text',
  section: 'text',
  subsection: 'text',
  subsubsection: 'text',
  paragraph: 'text',
  subparagraph: 'text',
  caption: 'long',
  environment_definition: 'name',
}

const latex: OutlineFormatter = {
  title: (match, capture, source) => {
    const node = outlineNode(match)
    const fieldName = node ? LATEX_TITLE_FIELDS[node.type] : undefined
    const fieldNode = fieldName ? node!.childForFieldName(fieldName) : null
    if (!fieldNode) return defaultTitle(capture, source)
    // strip the surrounding braces of the curly group
    const range = nodeRange(fieldNode)
    const inner: OutlineRange = range[1] - range[0] >= 2 ? [range[0] + 1, range[1] - 1] : range
    return { title: rangeText(source, inner), range: inner }
  },
  formatTitle: (title) => {
    const normalized = collapseWhitespace(title).trim()
    return normalized.length === 0 ? null : normalized
  },
}

// ---- Markdown -------------------------------------------------------------------

const markdown: OutlineFormatter = {
  formatTitle: (title, kind) => {
    if (kind !== 'heading') return title
    // setext headings include the underline on the following line
    const firstLine = title.split('\n', 1)[0] ?? title
    const normalized = firstLine
      .replace(/^#{1,6}[ \t]*/, '') // ATX prefix
      .replace(/[ \t]*#+[ \t]*$/, '') // optional ATX closing
      .trim()
    return normalized.length === 0 ? null : normalized
  },
}

// ---- Python -------------------------------------------------------------------

function pythonAncestor(node: OutlineNode | null, type: string): OutlineNode | null {
  for (let current = node; current !== null; current = current.parent) {
    if (current.type === type) return current
  }
  return null
}

const python: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind === 'value') {
      // only class variables make the outline; module/function locals do not
      const assignment = pythonAncestor(outlineNode(match), 'assignment')
      const block = pythonAncestor(assignment, 'block')
      if (!block || block.parent?.type !== 'class_definition') return null
      return defaultTitle(capture, source)
    }
    if (capture.kind === 'function') {
      return {
        title: functionTitleWithParameters(match, rangeText(source, capture.range), source),
        range: signatureRange(match, capture.range),
      }
    }
    return defaultTitle(capture, source)
  },
}

// ---- Ruby ---------------------------------------------------------------------

const ruby: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const method = outlineNode(match)?.parent
    const receiverNode = method?.childForFieldName('object') ?? null
    const parametersNode = method?.childForFieldName('parameters') ?? null
    const receiver = receiverNode ? rangeText(source, nodeRange(receiverNode)) + '.' : ''
    let parameters = '()'
    if (parametersNode) {
      const normalized = normalizedClause(rangeText(source, nodeRange(parametersNode)))
      if (normalized.length === 0) parameters = '()'
      else parameters = normalized.startsWith('(') ? normalized : `(${normalized})`
    }
    return {
      title: receiver + rangeText(source, capture.range) + parameters,
      range: unionRanges(capture.range, [
        receiverNode ? nodeRange(receiverNode) : null,
        parametersNode ? nodeRange(parametersNode) : null,
      ]),
    }
  },
}

// ---- Rust ---------------------------------------------------------------------

function rustNormalizedClause(clause: string): string {
  return collapseWhitespace(clause)
    .replace(/\(\s+/g, '(')
    .replace(/\[\s+/g, '[')
    .replace(/<\s+/g, '<')
    .replace(/\s+\)/g, ')')
    .replace(/\s+\]/g, ']')
    .replace(/\s+>/g, '>')
    .replace(/\s*,\s*/g, ', ')
}

const rust: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const typeParams = typeParametersRange(match)
    const typeParameters = typeParams ? rustNormalizedClause(rangeText(source, typeParams)) : ''
    const paramsRange = parametersRange(match)
    const parameters = paramsRange ? rustNormalizedClause(rangeText(source, paramsRange)) : '()'
    return {
      title: `${rangeText(source, capture.range)}${typeParameters}${parameters}`,
      range: unionRanges(capture.range, [typeParams, paramsRange]),
    }
  },
}

// ---- Scala --------------------------------------------------------------------

const scala: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind !== 'function') return defaultTitle(capture, source)
    const clauses = capturesNamed(match, 'outline.signature.parameters').map((parameters) =>
      scalaParametersClause(parameters.node, source),
    )
    return {
      title: rangeText(source, capture.range) + clauses.join(''),
      range: matchRange(match) ?? capture.range,
    }
  },
}

function scalaParametersClause(parameters: OutlineNode, source: string): string {
  const clause = normalizedClause(rangeText(source, nodeRange(parameters)))
  const names: string[] = []
  for (let i = 0; i < parameters.namedChildCount; i += 1) {
    const parameter = parameters.namedChild(i)
    if (parameter?.type !== 'parameter') continue
    const name = parameter.childForFieldName('name')
    if (name) names.push(rangeText(source, nodeRange(name)))
  }
  if (names.length === 0) return clause
  if (clause.startsWith('(using ')) return `(using ${names.join(', ')})`
  if (clause.startsWith('(implicit ')) return `(implicit ${names.join(', ')})`
  return `(${names.join(', ')})`
}

// ---- Swift --------------------------------------------------------------------

const swift: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind === 'value') {
      const name = capturesNamed(match, 'outline.name')[0]
      if (name) return { title: rangeText(source, nodeRange(name.node)), range: nodeRange(name.node) }
      return defaultTitle(capture, source)
    }
    if (capture.kind === 'function') {
      const title = rangeText(source, capture.range)
      const range = matchRange(match) ?? capture.range
      if (title === 'deinit') return { title: 'deinit', range }
      const signatureText = rangeText(source, range)
      const baseName =
        title === 'init' ? (/^init[!?]?/.exec(signatureText)?.[0] ?? title) : title
      const labels = capturesNamed(match, 'outline.signature.parameter')
        .map((parameter) => {
          const label =
            parameter.node.childForFieldName('external_name') ??
            parameter.node.childForFieldName('name')
          return label ? rangeText(source, nodeRange(label)) : null
        })
        .filter((label): label is string => label !== null)
      const displayed =
        labels.length === 0
          ? `${baseName}()`
          : `${baseName}(${labels.map((label) => `${label}:`).join('')})`
      return { title: displayed, range }
    }
    return defaultTitle(capture, source)
  },
  formatTitle: (title, kind) => {
    if (kind !== 'mark') return title
    const inline = /^\/\/\s*(.+)$/.exec(title)
    const block = /^\/\*+\s*(.+?)\s*\*\/$/.exec(title)
    const comment = (inline?.[1] ?? block?.[1] ?? title).trim().replace(/^MARK:\s*-?\s*/, '')
    return comment.length === 0 ? null : comment
  },
}

// ---- TypeScript ------------------------------------------------------------------

function typescriptNormalizedClause(clause: string): string {
  return collapseWhitespace(clause)
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+\(/g, '(')
    .replace(/,\s*\)/g, ')')
    .replace(/\s+</g, '<')
    .replace(/<\s+/g, '<')
    .replace(/\s+>/g, '>')
    .replace(/\s*,\s*/g, ', ')
    .trim()
}

const typescript: OutlineFormatter = {
  title: (match, capture, source) => {
    if (capture.kind === 'container') {
      const node = outlineNode(match)
      if (node && (node.type === 'internal_module' || node.type === 'module')) {
        const name = node.childForFieldName('name')
        if (name) return { title: rangeText(source, nodeRange(name)), range: nodeRange(name) }
      }
      return defaultTitle(capture, source)
    }
    if (capture.kind === 'function') {
      if (outlineNode(match)?.parent?.type === 'variable_declarator') {
        return defaultTitle(capture, source)
      }
      const range = unionRanges(capture.range, [typeParametersRange(match), parametersRange(match)])
      return { title: typescriptNormalizedClause(rangeText(source, range)), range }
    }
    return defaultTitle(capture, source)
  },
}

/** formatter per grammar module; modules not listed use the default behavior */
export const OUTLINE_FORMATTERS: Record<string, OutlineFormatter> = {
  bash,
  c,
  cpp,
  c_sharp,
  css,
  go,
  html,
  java,
  javascript,
  kotlin,
  latex,
  lua,
  markdown,
  php,
  python,
  ruby,
  rust,
  scala,
  swift,
  typescript,
}
