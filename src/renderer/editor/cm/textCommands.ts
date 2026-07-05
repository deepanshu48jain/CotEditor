import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
  type StateCommand,
} from '@codemirror/state'

export interface TextRange {
  from: number
  to: number
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_$]/u
const OPENING_CONTEXT = /[\s([{<]/

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && WORD_CHAR.test(char)
}

function clampPosition(position: number, length: number): number {
  return Math.max(0, Math.min(position, length))
}

/** Returns the word range touching `position`, preferring the character after the caret. */
export function wordRangeAt(text: string, position: number): TextRange | null {
  const pos = clampPosition(position, text.length)
  let probe = -1
  if (isWordChar(text[pos])) probe = pos
  else if (pos > 0 && isWordChar(text[pos - 1])) probe = pos - 1
  if (probe < 0) return null

  let from = probe
  while (from > 0 && isWordChar(text[from - 1])) from--
  let to = probe + 1
  while (to < text.length && isWordChar(text[to])) to++
  return { from, to }
}

export const selectWord: StateCommand = ({ state, dispatch }) => {
  const text = state.doc.toString()
  const ranges = state.selection.ranges.map((range) => {
    const found = wordRangeAt(text, range.head)
    return found ? EditorSelection.range(found.from, found.to) : range
  })
  const selection = EditorSelection.create(ranges, state.selection.mainIndex)
  if (selection.eq(state.selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

interface SymbolPair {
  open: string
  close: string
  symmetric?: boolean
}

const SYMBOL_PAIRS: readonly SymbolPair[] = [
  { open: '(', close: ')' },
  { open: '[', close: ']' },
  { open: '{', close: '}' },
  { open: '<', close: '>' },
  { open: '"', close: '"', symmetric: true },
  { open: "'", close: "'", symmetric: true },
  { open: '`', close: '`', symmetric: true },
]

function isEscaped(text: string, index: number): boolean {
  let slashCount = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashCount++
  return slashCount % 2 === 1
}

function asymmetricCandidate(text: string, range: SelectionRange, pair: SymbolPair): TextRange | null {
  const boundary = range.from
  const requiredEnd = range.to
  let closeDepth = 0

  for (let open = boundary - 1; open >= 0; open--) {
    const char = text[open]
    if (char === pair.close) {
      closeDepth++
      continue
    }
    if (char !== pair.open) continue
    if (closeDepth > 0) {
      closeDepth--
      continue
    }

    let depth = 1
    for (let close = open + 1; close < text.length; close++) {
      const next = text[close]
      if (next === pair.open) depth++
      else if (next === pair.close) {
        depth--
        if (depth === 0) {
          const candidate = { from: open, to: close + 1 }
          if (candidate.from < range.from && candidate.to > requiredEnd) return candidate
          break
        }
      }
    }
  }

  return null
}

function symmetricCandidate(text: string, range: SelectionRange, pair: SymbolPair): TextRange | null {
  for (let open = range.from - 1; open >= 0; open--) {
    if (text[open] !== pair.open || isEscaped(text, open)) continue
    for (let close = Math.max(range.to, open + 1); close < text.length; close++) {
      if (text[close] !== pair.close || isEscaped(text, close)) continue
      const candidate = { from: open, to: close + 1 }
      if (candidate.from < range.from && candidate.to > range.to) return candidate
      break
    }
  }
  return null
}

/** Finds the smallest bracket/quote pair that strictly encloses the range. */
export function enclosingSymbolsRange(text: string, range: SelectionRange): TextRange | null {
  let best: TextRange | null = null
  for (const pair of SYMBOL_PAIRS) {
    const candidate = pair.symmetric
      ? symmetricCandidate(text, range, pair)
      : asymmetricCandidate(text, range, pair)
    if (!candidate) continue
    if (!best || candidate.to - candidate.from < best.to - best.from) best = candidate
  }
  return best
}

export const selectEnclosingSymbols: StateCommand = ({ state, dispatch }) => {
  const text = state.doc.toString()
  const ranges = state.selection.ranges.map((range) => {
    const found = enclosingSymbolsRange(text, range)
    return found ? EditorSelection.range(found.from, found.to) : range
  })
  const selection = EditorSelection.create(ranges, state.selection.mainIndex)
  if (selection.eq(state.selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

export function insertPlainText(text: string): StateCommand {
  return ({ state, dispatch }) => {
    if (text.length === 0 || state.readOnly) return false
    dispatch(
      state.update({ ...state.replaceSelection(text), scrollIntoView: true, userEvent: 'input' }),
    )
    return true
  }
}

export function parseUnicodeInput(input: string): string | null {
  const tokens = input
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
  if (tokens.length === 0) return null

  let output = ''
  for (const token of tokens) {
    const normalized = token
      .replace(/^U\+/i, '')
      .replace(/^0x/i, '')
      .replace(/^\\u\{?/i, '')
      .replace(/\}$/u, '')
    if (!/^[0-9a-f]{1,6}$/i.test(normalized)) return null
    const codePoint = Number.parseInt(normalized, 16)
    if (
      !Number.isFinite(codePoint) ||
      codePoint < 0 ||
      codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return null
    }
    output += String.fromCodePoint(codePoint)
  }
  return output
}

function smartDoubleQuote(text: string, index: number): string {
  const prev = text[index - 1]
  return index === 0 || OPENING_CONTEXT.test(prev ?? '') ? '“' : '”'
}

function smartSingleQuote(text: string, index: number): string {
  const prev = text[index - 1]
  const next = text[index + 1]
  if (isWordChar(prev) && isWordChar(next)) return '’'
  return index === 0 || OPENING_CONTEXT.test(prev ?? '') ? '‘' : '’'
}

export function replaceQuotes(text: string): string {
  let result = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') result += smartDoubleQuote(text, index)
    else if (char === "'") result += smartSingleQuote(text, index)
    else result += char
  }
  return result
}

export function straightenQuotes(text: string): string {
  return text.replace(/[“”„‟«»]/gu, '"').replace(/[‘’‚‛‹›]/gu, "'")
}

export function replaceDashes(text: string): string {
  return text.replace(/---/gu, '—').replace(/--/gu, '–')
}

export function replaceTextSubstitutions(text: string): string {
  return text
    .replace(/\.\.\./gu, '…')
    .replace(/\(c\)/giu, '©')
    .replace(/\(r\)/giu, '®')
    .replace(/\(tm\)/giu, '™')
    .replace(/\b1\/2\b/gu, '½')
    .replace(/\b1\/4\b/gu, '¼')
    .replace(/\b3\/4\b/gu, '¾')
}

export function transformSelectionOrDocument(transform: (text: string) => string): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false
    const selectedRanges = state.selection.ranges.filter((range) => !range.empty)
    const targets: readonly TextRange[] =
      selectedRanges.length > 0 ? selectedRanges : [{ from: 0, to: state.doc.length }]
    const changes: ChangeSpec[] = []
    for (const range of targets) {
      const original = state.doc.sliceString(range.from, range.to)
      const insert = transform(original)
      if (insert !== original) changes.push({ from: range.from, to: range.to, insert })
    }
    if (changes.length === 0) return false
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'input' }))
    return true
  }
}
