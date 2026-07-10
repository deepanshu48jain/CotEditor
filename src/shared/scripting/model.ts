/**
 * Script-menu model (Swift: Script protocol + ScriptDescriptor). Scripts are
 * plain files in the user's Scripts folder; their filenames carry menu order
 * and an optional keyboard shortcut, and their source carries I/O directives.
 *
 * Filename: "02) Insert Date.@d.py"
 *   - a leading "NN)" prefix orders the menu and is stripped from the title
 *   - a penultimate ".@d"-style extension declares the shortcut; modifier
 *     symbols map to Windows keys (@ Cmd->Ctrl, ~ Opt->Alt, ^ Ctrl->Alt,
 *     $ Shift->Shift, per this port's global convention)
 *
 * Source directives (first ~50 lines):
 *   %%%{CotEditorXInput=Selection|AllText|None}%%%
 *   %%%{CotEditorXOutput=ReplaceSelection|ReplaceAllText|InsertAfterSelection|
 *                        AppendToAllText|NewDocument|Pasteboard|Discard}%%%
 * plus the 7.0 keywords CurrentLine (input) / ReplaceCurrentLine (output).
 */

export type ScriptInputType = 'selection' | 'allText' | 'currentLine' | 'none'

export type ScriptOutputType =
  | 'replaceSelection'
  | 'replaceAllText'
  | 'replaceCurrentLine'
  | 'insertAfterSelection'
  | 'appendToAllText'
  | 'newDocument'
  | 'pasteboard'
  | 'discard'

export interface ScriptIO {
  input: ScriptInputType
  output: ScriptOutputType
}

export interface ParsedScriptName {
  /** menu title (order prefix and shortcut extension stripped, no extension) */
  title: string
  /** Windows accelerator string, e.g. 'Ctrl+Shift+D' */
  shortcut: string | null
  /** numeric order prefix, or null (alphabetical fallback) */
  order: number | null
}

const MODIFIER_MAP: Record<string, string> = {
  '@': 'Ctrl', // Command
  '~': 'Alt', // Option
  '^': 'Alt', // macOS Control (this port maps Control-combos to Alt)
  $: 'Shift',
}

/** Parse a script filename into title / shortcut / order. */
export function parseScriptName(filename: string): ParsedScriptName {
  // strip the real file extension
  const dot = filename.lastIndexOf('.')
  let stem = dot > 0 ? filename.slice(0, dot) : filename

  // "NN)" order prefix
  let order: number | null = null
  const orderMatch = /^(\d+)\)\s*/.exec(stem)
  if (orderMatch?.[1]) {
    order = parseInt(orderMatch[1], 10)
    stem = stem.slice(orderMatch[0].length)
  }

  // ".@d"-style shortcut extension on the stem
  let shortcut: string | null = null
  const shortcutMatch = /\.([@~^$]+)([a-zA-Z0-9])$/.exec(stem)
  if (shortcutMatch?.[1] && shortcutMatch[2]) {
    const mods = [...new Set(shortcutMatch[1].split('').map((s) => MODIFIER_MAP[s] ?? ''))]
      .filter(Boolean)
      .sort((a, b) => ['Ctrl', 'Alt', 'Shift'].indexOf(a) - ['Ctrl', 'Alt', 'Shift'].indexOf(b))
    // a shortcut needs a real modifier to be reachable
    if (mods.length > 0) {
      shortcut = [...mods, shortcutMatch[2].toUpperCase()].join('+')
      stem = stem.slice(0, stem.length - shortcutMatch[0].length)
    }
  }

  return { title: stem, shortcut, order }
}

const INPUT_RE = /%%%\{CotEditorXInput=([A-Za-z]+)\}%%%/
const OUTPUT_RE = /%%%\{CotEditorXOutput=([A-Za-z]+)\}%%%/

const INPUT_MAP: Record<string, ScriptInputType> = {
  Selection: 'selection',
  AllText: 'allText',
  CurrentLine: 'currentLine',
  None: 'none',
}

const OUTPUT_MAP: Record<string, ScriptOutputType> = {
  ReplaceSelection: 'replaceSelection',
  ReplaceAllText: 'replaceAllText',
  ReplaceCurrentLine: 'replaceCurrentLine',
  InsertAfterSelection: 'insertAfterSelection',
  AppendToAllText: 'appendToAllText',
  NewDocument: 'newDocument',
  Pasteboard: 'pasteboard',
  Discard: 'discard',
}

/** Parse the I/O directives from a script's source (defaults: none / discard). */
export function parseScriptIO(source: string): ScriptIO {
  // directives conventionally sit near the top; cap the scan for huge scripts
  const head = source.split('\n', 50).join('\n')
  const inputMatch = INPUT_RE.exec(head)
  const outputMatch = OUTPUT_RE.exec(head)
  return {
    input: (inputMatch?.[1] !== undefined ? INPUT_MAP[inputMatch[1]] : undefined) ?? 'none',
    output: (outputMatch?.[1] !== undefined ? OUTPUT_MAP[outputMatch[1]] : undefined) ?? 'discard',
  }
}

/** one row of the Scripts menu (folders nest) */
export interface ScriptMenuItem {
  kind: 'script' | 'folder'
  /** absolute path of the file or folder */
  path: string
  title: string
  shortcut: string | null
  children?: ScriptMenuItem[]
}

export interface ScriptRunResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number | null
  /** launch failure (interpreter missing etc.), distinct from a non-zero exit */
  error?: string
}
