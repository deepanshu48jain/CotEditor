/**
 * Pure file -> syntax-name resolver. Ports `SyntaxMappingTable.swift`.
 *
 * Resolution order (first match wins):
 *   1. exact filename match
 *   2. lowercased file-extension match
 *   3. shebang (`#!`) interpreter match
 *   4. leading `<?xml ` declaration -> "XML"
 *
 * When several syntaxes claim the same key, the tie is broken by
 * `priorityOrder` (the caller passes a pre-sorted name list: user syntaxes
 * first, then bundled, each `localeCompare`-sorted). The earliest name wins.
 */

/** The reverse-mappable file map for each syntax, as stored in `SyntaxMap.json`. */
export interface SyntaxMap {
  [name: string]: {
    extensions?: string[]
    filenames?: string[]
    interpreters?: string[]
  }
}

export interface ResolveOptions {
  filename?: string
  firstLine?: string
  contentHead?: string
}

interface ReverseIndex {
  extensions: Map<string, string[]>
  filenames: Map<string, string[]>
  interpreters: Map<string, string[]>
}

function append(index: Map<string, string[]>, key: string, name: string): void {
  const existing = index.get(key)
  if (existing) {
    existing.push(name)
  } else {
    index.set(key, [name])
  }
}

/** Builds reverse-lookup tables, appending names in priority order (earliest wins). */
function buildIndex(map: SyntaxMap, priorityOrder: string[]): ReverseIndex {
  const index: ReverseIndex = {
    extensions: new Map(),
    filenames: new Map(),
    interpreters: new Map(),
  }
  for (const name of priorityOrder) {
    const fileMap = map[name]
    if (!fileMap) continue
    for (const ext of fileMap.extensions ?? []) append(index.extensions, ext.toLowerCase(), name)
    for (const filename of fileMap.filenames ?? []) append(index.filenames, filename, name)
    for (const interpreter of fileMap.interpreters ?? []) append(index.interpreters, interpreter, name)
  }
  return index
}

/**
 * The file extension of a filename, following `NSString.pathExtension`:
 * the substring after the last dot of the last path component, or `undefined`
 * when there is none or the name is dot-prefixed (e.g. `.htaccess`).
 */
function pathExtension(filename: string): string | undefined {
  const base = filename.split(/[/\\]/).pop() ?? filename
  const dotIndex = base.lastIndexOf('.')
  if (dotIndex <= 0) return undefined
  const ext = base.slice(dotIndex + 1)
  return ext.length > 0 ? ext : undefined
}

/**
 * Parses a leading shebang (`#!`) and returns the interpreter name, mirroring
 * `SyntaxMappingTable.scanInterpreterInShebang`. The interpreter is the last
 * path component of the first token; when that is `env`, the first non-flag
 * word of the remainder is used instead.
 */
function scanInterpreterInShebang(source: string): string | undefined {
  const match = /^#!\s*(\S+)([^\n]*)/.exec(source)
  if (!match) return undefined

  const first = match[1] ?? ''
  const rest = match[2] ?? ''
  const interpreter = first.split('/').filter((s) => s.length > 0).pop()
  if (interpreter === undefined) return undefined

  if (interpreter === 'env') {
    return rest.split(/\s+/).find((word) => word.length > 0 && !word.startsWith('-'))
  }
  return interpreter
}

/**
 * Resolves the syntax name for a file from its name and/or leading content.
 *
 * @param map The file maps keyed by syntax name (from `SyntaxMap.json`).
 * @param opts The filename and/or leading content to inspect.
 * @param priorityOrder Syntax names pre-sorted by priority (earliest wins ties).
 * @returns The resolved syntax name, or `null` if nothing matches.
 */
export function resolveSyntaxName(
  map: SyntaxMap,
  opts: ResolveOptions,
  priorityOrder: string[],
): string | null {
  const index = buildIndex(map, priorityOrder)

  if (opts.filename !== undefined && opts.filename !== '') {
    const byFilename = index.filenames.get(opts.filename)
    if (byFilename && byFilename.length > 0) return byFilename[0] ?? null

    const ext = pathExtension(opts.filename)
    if (ext !== undefined) {
      const byExtension = index.extensions.get(ext.toLowerCase())
      if (byExtension && byExtension.length > 0) return byExtension[0] ?? null
    }
  }

  const head = opts.contentHead ?? opts.firstLine
  if (head !== undefined && head !== '') {
    const interpreter = scanInterpreterInShebang(head)
    if (interpreter !== undefined) {
      const byInterpreter = index.interpreters.get(interpreter)
      if (byInterpreter && byInterpreter.length > 0) return byInterpreter[0] ?? null
    }

    if (head.startsWith('<?xml ')) return 'XML'
  }

  return null
}
