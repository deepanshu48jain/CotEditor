/**
 * ICU / NSRegularExpression -> JavaScript RegExp translator.
 *
 * CotEditor compiles every bundled highlight/outline pattern with
 * `NSRegularExpression`, whose dialect is ICU. V8's `RegExp` is close but not
 * identical, so a handful of ICU constructs must be rewritten before a pattern
 * can be handed to `new RegExp`. This module is the correctness lynchpin: every
 * bundled pattern must survive `compileICURegex` without throwing.
 *
 * Because both NSString and JavaScript strings are UTF-16, all match offsets are
 * already in the same units as CotEditor's `NSRange` — the translator only
 * rewrites *syntax*, never indices.
 *
 * What gets rewritten (see `translateICURegex`):
 *   - `\R`                      -> `(?:\r\n|[\n\v\f\r  ])`
 *   - `\h` / `\H`               -> horizontal-whitespace class / negation
 *   - `\v` / `\V`               -> ICU vertical-whitespace class / negation
 *                                  (ICU `\v` is a *class*, unlike JS `\v` = U+000B)
 *   - POSIX `[[:name:]]`        -> `\p{...}` / char-class equivalents
 *   - possessive quantifiers    -> atomic lookahead-capture emulation
 *     (`a*+`, `a++`, `a?+`, `a{2,}+`)
 *   - atomic groups `(?>...)`   -> `(?=(?<name>...))\k<name>`
 *   - `\A` -> `^`, `\z` / `\Z`  -> `$`  (JS has no absolute anchors; with the
 *                                  `m` flag callers always pass, `^`/`$` match at
 *                                  line boundaries — a documented fidelity note)
 *   - `\X` grapheme             -> `(?:\P{M}\p{M}*)`
 *   - leading inline flags       `(?i)(?s)(?m)` -> stripped, reported via flags
 *   - `\x{...}` -> `\u{...}`, `\pL` -> `\p{L}`, `(?P<n>` -> `(?<n>`, `(?#...)` dropped
 *   - lone `{ } ] )` and trailing `\` are escaped so patterns stay `u`-safe
 *
 * Left untouched (V8 already supports): lookbehind, named groups, `\p{...}`,
 * `\u{...}`, scoped inline groups `(?i:...)` (Pattern Modifiers), backreferences.
 */

/** Horizontal-whitespace char-class *contents* (no surrounding brackets). */
const HWS = '\\t\\x20\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000'
/** ICU vertical-whitespace char-class *contents* (no surrounding brackets). */
const VWS = '\\n\\x0b\\f\\r\\u0085\\u2028\\u2029'
/** `\R` — any Unicode line break, as an atomic alternation group. */
const LINEBREAK = '(?:\\r\\n|[\\n\\v\\f\\r\\u0085\\u2028\\u2029])'
/** `\X` — an extended grapheme cluster (best effort). */
const GRAPHEME = '(?:\\P{M}\\p{M}*)'

/** POSIX class -> char-class *contents* (usable inside `[...]`). */
const POSIX: Record<string, string> = {
  alpha: '\\p{L}',
  digit: '\\p{Nd}',
  alnum: '\\p{L}\\p{Nd}',
  upper: '\\p{Lu}',
  lower: '\\p{Ll}',
  space: '\\s',
  word: '\\w',
  punct: '\\p{P}',
  xdigit: '0-9A-Fa-f',
  blank: '\\t\\x20',
  cntrl: '\\x00-\\x1f\\x7f',
  graph: '\\x21-\\x7e',
  print: '\\x20-\\x7e',
}
/** Negated forms for the classes that have a clean single-set complement. */
const POSIX_NEG: Record<string, string> = {
  alpha: '\\P{L}',
  digit: '\\P{Nd}',
  upper: '\\P{Lu}',
  lower: '\\P{Ll}',
  space: '\\S',
  word: '\\W',
  punct: '\\P{P}',
}

function posixReplacement(name: string, negated: boolean): string {
  if (negated) return POSIX_NEG[name] ?? POSIX[name] ?? ''
  return POSIX[name] ?? ''
}

interface GroupFrame {
  /** true for an emulated atomic group `(?>...)`. */
  atomic: boolean
  /** capture name for an atomic group's lookahead. */
  name?: string
  /** index into the output where this group's opening token begins. */
  openOut: number
}

/**
 * Rewrites a single pattern *body* (leading inline flags already removed) from
 * ICU syntax to JS RegExp source. The parser is character-class aware so that
 * context-sensitive tokens (POSIX classes, quantifiers, `\R`) are handled
 * correctly whether or not they appear inside `[...]`.
 */
function translateBody(src: string): string {
  const len = src.length
  let out = ''
  let i = 0
  // Start (in `out`) of the most recently emitted quantifiable atom, or -1.
  let atomStart = -1
  let atomicCount = 0
  const stack: GroupFrame[] = []

  const wrapPossessive = (quant: string): void => {
    if (atomStart < 0) {
      out += quant.replace(/[*+?{}]/g, '\\$&')
      return
    }
    const atom = out.slice(atomStart)
    const name = `__atomic${atomicCount}`
    atomicCount += 1
    out = out.slice(0, atomStart) + '(?=(?<' + name + '>' + atom + quant + '))\\k<' + name + '>'
    atomStart = -1
  }

  // Consumes an optional possessive `+` / lazy `?` suffix after `quant`.
  const applyQuantifier = (quant: string): void => {
    const mod = src.charAt(i)
    if (mod === '+') {
      i += 1
      wrapPossessive(quant)
    } else if (mod === '?') {
      i += 1
      out += quant + '?'
      atomStart = -1
    } else {
      out += quant
      atomStart = -1
    }
  }

  // --- character class ---------------------------------------------------
  const readClass = (): void => {
    const classStart = out.length
    out += '['
    i += 1
    if (src.charAt(i) === '^') {
      out += '^'
      i += 1
    }
    // a leading `]` is a literal member
    if (src.charAt(i) === ']') {
      out += '\\]'
      i += 1
    }
    while (i < len && src.charAt(i) !== ']') {
      const ch = src.charAt(i)
      // POSIX `[:name:]`
      if (ch === '[' && src.charAt(i + 1) === ':') {
        const close = src.indexOf(':]', i + 2)
        if (close !== -1) {
          let name = src.slice(i + 2, close)
          let neg = false
          if (name.charAt(0) === '^') {
            neg = true
            name = name.slice(1)
          }
          out += posixReplacement(name, neg)
          i = close + 2
          continue
        }
      }
      if (ch === '\\') {
        const nx = src.charAt(i + 1)
        if (nx === 'h') {
          out += HWS
          i += 2
          continue
        }
        if (nx === 'v') {
          out += VWS
          i += 2
          continue
        }
        if (nx === 'x' && src.charAt(i + 2) === '{') {
          const close = src.indexOf('}', i + 3)
          if (close !== -1) {
            out += '\\u{' + src.slice(i + 3, close) + '}'
            i = close + 1
            continue
          }
        }
        if (nx === '') {
          out += '\\\\'
          i += 1
          continue
        }
        out += '\\' + nx
        i += 2
        continue
      }
      out += ch
      i += 1
    }
    if (src.charAt(i) === ']') {
      out += ']'
      i += 1
    }
    atomStart = classStart
  }

  // --- group opener ------------------------------------------------------
  const readGroupOpen = (): void => {
    const openOut = out.length
    if (src.charAt(i + 1) !== '?') {
      // plain capturing group
      stack.push({ atomic: false, openOut })
      out += '('
      atomStart = -1
      i += 1
      return
    }
    const c2 = src.charAt(i + 2)
    // atomic group `(?>...)`
    if (c2 === '>') {
      const name = `__atomic${atomicCount}`
      atomicCount += 1
      stack.push({ atomic: true, name, openOut })
      out += '(?=(?<' + name + '>'
      atomStart = -1
      i += 3
      return
    }
    // comment group `(?#...)` — no JS equivalent, drop it entirely
    if (c2 === '#') {
      const close = src.indexOf(')', i + 3)
      i = close === -1 ? len : close + 1
      return
    }
    // Python-style named group `(?P<name>...)` -> `(?<name>...)`
    if (c2 === 'P' && src.charAt(i + 3) === '<') {
      stack.push({ atomic: false, openOut })
      out += '(?<'
      atomStart = -1
      i += 4
      return
    }
    // lookbehind `(?<=` / `(?<!`
    if (c2 === '<' && (src.charAt(i + 3) === '=' || src.charAt(i + 3) === '!')) {
      stack.push({ atomic: false, openOut })
      out += '(?<' + src.charAt(i + 3)
      atomStart = -1
      i += 4
      return
    }
    // named capture `(?<name>...)`
    if (c2 === '<') {
      stack.push({ atomic: false, openOut })
      out += '(?<'
      atomStart = -1
      i += 3
      return
    }
    // non-capturing / lookahead `(?:` `(?=` `(?!`
    if (c2 === ':' || c2 === '=' || c2 === '!') {
      stack.push({ atomic: false, openOut })
      out += '(?' + c2
      atomStart = -1
      i += 3
      return
    }
    // inline flag group: scoped `(?flags:...)` (kept — V8 supports Pattern
    // Modifiers) or unscoped `(?flags)` mid-pattern (dropped — best effort).
    const flagMatch = /^\(\?([a-zA-Z-]*)([:)])/.exec(src.slice(i))
    if (flagMatch) {
      if (flagMatch[2] === ':') {
        stack.push({ atomic: false, openOut })
        out += flagMatch[0]
        atomStart = -1
        i += flagMatch[0].length
        return
      }
      i += flagMatch[0].length
      return
    }
    // anything else `(?...` — pass the `(` through and hope the ladder copes
    stack.push({ atomic: false, openOut })
    out += '('
    atomStart = -1
    i += 1
  }

  // --- escape (outside a character class) --------------------------------
  const readEscape = (): void => {
    const nx = src.charAt(i + 1)
    switch (nx) {
      case '':
        out += '\\\\'
        atomStart = out.length - 2
        i += 1
        return
      case 'R':
        atomStart = out.length
        out += LINEBREAK
        i += 2
        return
      case 'h':
        atomStart = out.length
        out += '[' + HWS + ']'
        i += 2
        return
      case 'H':
        atomStart = out.length
        out += '[^' + HWS + ']'
        i += 2
        return
      case 'v':
        atomStart = out.length
        out += '[' + VWS + ']'
        i += 2
        return
      case 'V':
        atomStart = out.length
        out += '[^' + VWS + ']'
        i += 2
        return
      case 'X':
        atomStart = out.length
        out += GRAPHEME
        i += 2
        return
      case 'A':
        out += '^'
        atomStart = -1
        i += 2
        return
      case 'z':
      case 'Z':
        out += '$'
        atomStart = -1
        i += 2
        return
      case 'G':
      case 'K':
        // `\G` (previous-match anchor) and `\K` (keep-out) have no JS analogue.
        atomStart = -1
        i += 2
        return
      case 'E':
        // stray end-of-quote — drop
        i += 2
        return
      case 'Q': {
        // `\Q ... \E` literal quote
        let j = i + 2
        let literal = ''
        while (j < len && !(src.charAt(j) === '\\' && src.charAt(j + 1) === 'E')) {
          literal += src.charAt(j)
          j += 1
        }
        atomStart = out.length
        out += literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        i = j < len ? j + 2 : len
        return
      }
      case 'p':
      case 'P':
      case 'u':
      case 'x': {
        if (src.charAt(i + 2) === '{') {
          const close = src.indexOf('}', i + 3)
          if (close !== -1) {
            const inner = src.slice(i + 3, close)
            const letter = nx === 'x' ? 'u' : nx
            atomStart = out.length
            out += '\\' + letter + '{' + inner + '}'
            i = close + 1
            return
          }
        }
        // `\pL` shorthand -> `\p{L}` (JS requires braces under `u`)
        if ((nx === 'p' || nx === 'P') && /[A-Za-z]/.test(src.charAt(i + 2))) {
          atomStart = out.length
          out += '\\' + nx + '{' + src.charAt(i + 2) + '}'
          i += 3
          return
        }
        atomStart = out.length
        out += '\\' + nx
        i += 2
        return
      }
      case 'k': {
        // `\k<name>` backreference
        if (src.charAt(i + 2) === '<') {
          const gt = src.indexOf('>', i + 3)
          if (gt !== -1) {
            atomStart = out.length
            out += src.slice(i, gt + 1)
            i = gt + 1
            return
          }
        }
        atomStart = out.length
        out += '\\k'
        i += 2
        return
      }
      default:
        // standard escapes (\d \w \s \b \n \1 \c… ) and identity escapes
        atomStart = out.length
        out += '\\' + nx
        i += 2
        return
    }
  }

  // --- main loop ---------------------------------------------------------
  while (i < len) {
    const c = src.charAt(i)

    if (c === '\\') {
      readEscape()
      continue
    }
    if (c === '[') {
      readClass()
      continue
    }
    if (c === '(') {
      readGroupOpen()
      continue
    }
    if (c === ')') {
      const frame = stack.pop()
      if (!frame) {
        out += '\\)'
        atomStart = out.length - 2
        i += 1
        continue
      }
      if (frame.atomic) {
        out += '))\\k<' + frame.name + '>'
      } else {
        out += ')'
      }
      atomStart = frame.openOut
      i += 1
      continue
    }
    if (c === '*' || c === '+' || c === '?') {
      if (atomStart < 0) {
        out += '\\' + c
        atomStart = out.length - 2
        i += 1
        continue
      }
      i += 1
      applyQuantifier(c)
      continue
    }
    if (c === '{') {
      const q = /^\{\d+(?:,\d*)?\}/.exec(src.slice(i))
      if (q && atomStart >= 0) {
        i += q[0].length
        applyQuantifier(q[0])
      } else {
        out += '\\{'
        atomStart = out.length - 2
        i += 1
      }
      continue
    }
    if (c === '}') {
      out += '\\}'
      atomStart = out.length - 2
      i += 1
      continue
    }
    if (c === ']') {
      out += '\\]'
      atomStart = out.length - 2
      i += 1
      continue
    }
    if (c === '.') {
      atomStart = out.length
      out += '.'
      i += 1
      continue
    }
    if (c === '^' || c === '$') {
      out += c
      atomStart = -1
      i += 1
      continue
    }
    if (c === '|') {
      out += '|'
      atomStart = -1
      i += 1
      continue
    }
    // ordinary literal character
    atomStart = out.length
    out += c
    i += 1
  }

  return out
}

/** The result of {@link translateWithFlags}. */
export interface TranslateResult {
  /** Translated JS RegExp source (leading inline flags removed). */
  source: string
  /** Inline flags hoisted from a leading `(?…)` group — a subset of `ism`. */
  inlineFlags: string
}

/** Strips leading unscoped inline flag groups `(?i)(?s)(?m)` from `pattern`. */
function extractLeadingFlags(pattern: string): { flags: string; rest: string } {
  let rest = pattern
  let flags = ''
  for (;;) {
    const m = /^\(\?([a-zA-Z]+)\)/.exec(rest)
    if (!m || !/^[imsxuU]+$/.test(m[1] ?? '')) break
    for (const ch of m[1] ?? '') {
      if ((ch === 'i' || ch === 's' || ch === 'm') && !flags.includes(ch)) flags += ch
    }
    rest = rest.slice(m[0].length)
  }
  return { flags, rest }
}

/**
 * Translates an ICU pattern to JS RegExp source and reports any inline flags
 * (`i`, `s`, `m`) hoisted from a leading `(?…)` group so the caller can OR them
 * into the RegExp flags.
 */
export function translateWithFlags(pattern: string): TranslateResult {
  const { flags, rest } = extractLeadingFlags(pattern)
  return { source: translateBody(rest), inlineFlags: flags }
}

/**
 * Rewrites an ICU / NSRegularExpression pattern to equivalent JS RegExp source.
 * Leading inline flags are stripped (retrieve them with {@link translateWithFlags}).
 */
export function translateICURegex(pattern: string): string {
  return translateWithFlags(pattern).source
}

/** Options mirroring the relevant `NSRegularExpression.Options`. */
export interface RegexCompileOptions {
  /** ICU `.caseInsensitive` — the JS `i` flag. */
  ignoreCase?: boolean
  /** ICU `.anchorsMatchLines` — the JS `m` flag. */
  anchorsMatchLines?: boolean
  /** ICU `.dotMatchesLineSeparators` — the JS `s` flag. */
  dotAll?: boolean
  /**
   * CotEditor's `isMultiline` highlight flag, which *is* `dotMatchesLineSeparators`
   * (dot spans line breaks). Mapped to the JS `s` flag, same as {@link dotAll}.
   */
  multiline?: boolean
  /** Adds the `g` (and `d`) flags for stateful, index-carrying matching. */
  global?: boolean
}

/** Thrown when a pattern cannot be compiled to a JS `RegExp` by any flag set. */
export class RegexCompileError extends Error {
  readonly pattern: string
  /** The translated JS source that also failed to compile. */
  readonly source?: string
  override readonly cause?: unknown

  constructor(pattern: string, cause?: unknown, source?: string) {
    super(`Failed to compile regular expression: ${pattern}`)
    this.name = 'RegexCompileError'
    this.pattern = pattern
    this.cause = cause
    this.source = source
  }
}

function buildFlags(
  opts: RegexCompileOptions,
  inlineFlags: string,
  unicode: '' | 'u' | 'v',
): string {
  const ignoreCase = opts.ignoreCase === true || inlineFlags.includes('i')
  const anchors = opts.anchorsMatchLines === true || inlineFlags.includes('m')
  const dotAll = opts.dotAll === true || opts.multiline === true || inlineFlags.includes('s')
  let flags = ''
  if (ignoreCase) flags += 'i'
  if (anchors) flags += 'm'
  if (dotAll) flags += 's'
  if (opts.global === true) flags += 'gd'
  flags += unicode
  return flags
}

/**
 * Translates then compiles an ICU pattern to a JS `RegExp`, trying flag sets in
 * a compile ladder: `u` (best Unicode semantics) first, then `v`, then neither.
 * `anchorsMatchLines` -> `m`, `dotAll`/`multiline` -> `s`, `ignoreCase` -> `i`,
 * `global` -> `gd`. Any inline flags found in the pattern are OR'd in.
 *
 * @throws {RegexCompileError} when no flag set compiles.
 */
export function compileICURegex(pattern: string, opts: RegexCompileOptions = {}): RegExp {
  const { source, inlineFlags } = translateWithFlags(pattern)
  let lastError: unknown
  for (const unicode of ['u', 'v', ''] as const) {
    try {
      return new RegExp(source, buildFlags(opts, inlineFlags, unicode))
    } catch (error) {
      lastError = error
    }
  }
  throw new RegexCompileError(pattern, lastError, source)
}
