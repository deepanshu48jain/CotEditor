/**
 * Converts cached legacy YAML syntax definitions (fetch-legacy-syntaxes.ts) into
 * the current `.cotsyntax` regex JSON, filling the Regex/ folder for the 22
 * tree-sitter languages so the Windows port highlights them with one engine.
 *
 * Faithful port of CotEditor's Syntax+LegacyYAML.swift:
 *   beginString->begin, endString->end, regularExpression->regularExpression,
 *   outlineMenu->outlines (keyString->template, template "–" => kind separator),
 *   quote-pair string/character highlights (begin==end, only "'` ) => Edit.json
 *   PairDelimiters; commentDelimiters{inline,begin,end} => Edit.json comment.
 *
 * We only WRITE the missing pieces: Regex/Highlights.json + Regex/Outlines.json
 * (and merge recovered comment/string delimiters into the existing Edit.json when
 * the v7 package lacks them). Info.json/kind/fileMap stay as shipped in v7.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { load as parseYaml } from 'js-yaml'

const TAG = '6.1.2'
const projectRoot = resolve(__dirname, '..')
const cacheDir = join(projectRoot, '.legacy-syntax-cache', TAG)
const syntaxesDir = join(projectRoot, 'resources', 'syntaxes')

const TERM_TYPES = [
  'keywords', 'commands', 'types', 'attributes', 'variables',
  'values', 'numbers', 'strings', 'characters', 'comments',
] as const

interface LegacyHighlight {
  beginString?: string
  endString?: string
  regularExpression?: boolean
  ignoreCase?: boolean
  isMultiline?: boolean
  description?: string
}

interface LegacyOutline {
  beginString?: string
  keyString?: string
  ignoreCase?: boolean
  kind?: string
  description?: string
}

interface Highlight {
  begin: string
  end?: string
  regularExpression?: boolean
  ignoreCase?: boolean
  isMultiline?: boolean
  description?: string
}

interface PairDelimiter {
  begin: string
  end: string
  escapeCharacter?: string
  description?: string
}

/** encode a Highlight omitting default/false fields, matching the v7 JSON shape */
function encodeHighlight(h: Highlight): Record<string, unknown> {
  const out: Record<string, unknown> = { begin: h.begin }
  if (h.end !== undefined && h.end !== '') out.end = h.end
  if (h.regularExpression) out.regularExpression = true
  if (h.ignoreCase) out.ignoreCase = true
  if (h.isMultiline) out.isMultiline = true
  if (h.description) out.description = h.description
  return out
}

/** Syntax+LegacyYAML.swift extractDelimiters: quote pairs (begin==end, only "'`) become PairDelimiters */
function extractDelimiters(highlights: Highlight[]): {
  remaining: Highlight[]
  delimiters: PairDelimiter[]
} {
  const remaining: Highlight[] = []
  const delimiters: PairDelimiter[] = []
  for (const h of highlights) {
    if (
      !h.regularExpression &&
      h.end !== undefined &&
      h.end !== '' &&
      h.begin === h.end &&
      [...h.begin].every((c) => `"'\``.includes(c))
    ) {
      delimiters.push({ begin: h.begin, end: h.end, escapeCharacter: '\\', description: h.description })
    } else {
      remaining.push(h)
    }
  }
  return { remaining, delimiters }
}

function mapHighlight(l: LegacyHighlight): Highlight {
  return {
    begin: l.beginString ?? '',
    end: l.endString,
    regularExpression: l.regularExpression ?? false,
    ignoreCase: l.ignoreCase ?? false,
    isMultiline: l.isMultiline ?? false,
    description: l.description,
  }
}

interface LegacyDoc {
  [key: string]: unknown
  outlineMenu?: LegacyOutline[]
  commentDelimiters?: Record<string, string>
}

function convert(name: string, yaml: string): {
  highlights: Record<string, Record<string, unknown>[]>
  outlines: Record<string, unknown>[]
  stringDelimiters: PairDelimiter[]
  characterDelimiters: PairDelimiter[]
  comment: { inlines?: { begin: string }[]; blocks?: { begin: string; end: string }[] }
} {
  const doc = parseYaml(yaml) as LegacyDoc

  const highlights: Record<string, Record<string, unknown>[]> = {}
  let stringDelimiters: PairDelimiter[] = []
  let characterDelimiters: PairDelimiter[] = []

  for (const type of TERM_TYPES) {
    const raw = (doc[type] as LegacyHighlight[] | undefined) ?? []
    let mapped = raw.map(mapHighlight).filter((h) => h.begin !== '')
    if (type === 'strings') {
      const { remaining, delimiters } = extractDelimiters(mapped)
      mapped = remaining
      stringDelimiters = delimiters
    } else if (type === 'characters') {
      const { remaining, delimiters } = extractDelimiters(mapped)
      mapped = remaining
      characterDelimiters = delimiters
    }
    if (mapped.length > 0) highlights[type] = mapped.map(encodeHighlight)
  }

  // outlineMenu -> outlines; template "–" (en dash) => separator kind
  const outlines = ((doc.outlineMenu as LegacyOutline[] | undefined) ?? []).map((o) => {
    const out: Record<string, unknown> = {
      pattern: o.beginString ?? '',
      template: o.keyString ?? '',
    }
    if (o.ignoreCase) out.ignoreCase = true
    if (o.template === '–' || o.keyString === '–') {
      out.template = ''
      out.kind = 'separator'
    } else if (o.kind) {
      out.kind = o.kind
    }
    if (o.description) out.description = o.description
    return out
  })

  // legacy flat commentDelimiters dict -> v7 comment object
  const cd = doc.commentDelimiters ?? {}
  const comment: { inlines?: { begin: string }[]; blocks?: { begin: string; end: string }[] } = {}
  if (cd.inlineDelimiter) comment.inlines = [{ begin: cd.inlineDelimiter }]
  if (cd.beginDelimiter && cd.endDelimiter) {
    comment.blocks = [{ begin: cd.beginDelimiter, end: cd.endDelimiter }]
  }

  return { highlights, outlines, stringDelimiters, characterDelimiters, comment }
}

/** hand-written Git Ignore highlights (no upstream regex definition exists) */
function gitIgnoreFill(): { highlights: Record<string, unknown>; outlines: unknown[] } {
  return {
    highlights: {
      comments: [{ begin: '#' }],
      keywords: [{ begin: '^!.*$', regularExpression: true }],
    },
    outlines: [],
  }
}

/** stable pretty JSON with sorted keys (mirrors CotEditor's .sortedKeys encoder) */
function stableJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2) + '\n'
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortKeys((value as Record<string, unknown>)[key])
    }
    return sorted
  }
  return value
}

function mergeEditJson(
  pkgDir: string,
  stringDelimiters: PairDelimiter[],
  characterDelimiters: PairDelimiter[],
  comment: { inlines?: { begin: string }[]; blocks?: { begin: string; end: string }[] },
): void {
  const editPath = join(pkgDir, 'Edit.json')
  const existing: Record<string, unknown> = existsSync(editPath)
    ? JSON.parse(readFileSync(editPath, 'utf8') || '{}')
    : {}

  // v7 packages already carry authoritative Edit.json for these languages; only
  // fill fields they lack so we never override the shipped comment/quote rules.
  if (!('comment' in existing) && (comment.inlines || comment.blocks)) {
    existing.comment = comment
  }
  if (!('stringDelimiters' in existing) && stringDelimiters.length > 0) {
    existing.stringDelimiters = stringDelimiters
  }
  if (!('characterDelimiters' in existing) && characterDelimiters.length > 0) {
    existing.characterDelimiters = characterDelimiters
  }

  if (Object.keys(existing).length > 0) {
    writeFileSync(editPath, stableJson(existing), 'utf8')
  }
}

function main(): void {
  if (!existsSync(syntaxesDir)) {
    throw new Error(`resources/syntaxes not found — run "npm run resources" first`)
  }
  if (!existsSync(cacheDir)) {
    throw new Error(`legacy cache not found — run "tsx scripts/fetch-legacy-syntaxes.ts" first`)
  }

  let filled = 0
  const files = readdirSync(cacheDir).filter((f) => f.endsWith('.yml'))

  for (const file of files) {
    const name = file.slice(0, -4)
    const pkgDir = join(syntaxesDir, `${name}.cotsyntax`)
    if (!existsSync(pkgDir)) {
      console.warn(`  skip ${name}: no v7 package`)
      continue
    }
    const regexDir = join(pkgDir, 'Regex')
    // do not clobber a package that already ships regex highlights
    if (existsSync(join(regexDir, 'Highlights.json'))) continue

    mkdirSync(regexDir, { recursive: true })

    if (name === 'Git Ignore') {
      const gi = gitIgnoreFill()
      writeFileSync(join(regexDir, 'Highlights.json'), stableJson(gi.highlights), 'utf8')
      writeFileSync(join(regexDir, 'Outlines.json'), stableJson(gi.outlines), 'utf8')
      filled++
      continue
    }

    const { highlights, outlines, stringDelimiters, characterDelimiters, comment } = convert(
      name,
      readFileSync(join(cacheDir, file), 'utf8'),
    )

    writeFileSync(join(regexDir, 'Highlights.json'), stableJson(highlights), 'utf8')
    writeFileSync(join(regexDir, 'Outlines.json'), stableJson(outlines), 'utf8')
    mergeEditJson(pkgDir, stringDelimiters, characterDelimiters, comment)
    filled++
  }

  console.log(`Filled regex definitions for ${filled} languages -> ${syntaxesDir}`)
}

main()
