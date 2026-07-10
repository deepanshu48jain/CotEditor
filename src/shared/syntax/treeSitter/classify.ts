/**
 * Maps tree-sitter parse nodes onto CotEditor's ten syntax term types without
 * per-language query files: a walk over the tree classifies nodes by their
 * grammar node-type names (shared conventions across tree-sitter grammars)
 * plus a little parent context for call/definition names. Uniform across all
 * bundled grammars, so `.cottheme` colors apply unchanged.
 */

import type { MergedHighlight } from '@shared/syntax/highlightParser'
import type { SyntaxTermType } from '@shared/syntax/model'

/** the minimal cursor surface this classifier needs (mirrors web-tree-sitter's TreeCursor) */
export interface ClassifyCursor {
  nodeType: string
  nodeIsNamed: boolean
  startIndex: number
  endIndex: number
  gotoFirstChild(): boolean
  gotoNextSibling(): boolean
  gotoParent(): boolean
  /** current node's parent type, tracked by the walker (not on the raw cursor) */
}

/** named node types classified purely by name */
const NAMED_TYPE_RULES: Array<[RegExp, SyntaxTermType]> = [
  [/comment/i, 'comments'],
  [/^(string|template_string|string_literal|raw_string_literal|string_fragment|heredoc)/i, 'strings'],
  [/^(char|character|char_literal|character_literal|rune_literal)$/i, 'characters'],
  [/^(escape_sequence)$/i, 'characters'],
  [/(number|integer|float|decimal|numeric)_?(literal)?$/i, 'numbers'],
  [/^(true|false|boolean|null|nil|none|undefined)$/i, 'values'],
  [/^(regex|regex_pattern|regexp)$/i, 'strings'],
  [/^(type_identifier|primitive_type|predefined_type|builtin_type)$/i, 'types'],
  [/^(constant|const_identifier)$/i, 'values'],
  [/^(attribute|decorator|annotation)/i, 'attributes'],
  [/^(tag_name)$/i, 'commands'],
  [/^(attribute_name|property_name)$/i, 'attributes'],
  [/^(attribute_value)$/i, 'strings'],
  [/^(variable|identifier)\.builtin$/i, 'values'],
  [/^(shebang|preproc_directive)/i, 'comments'],
  [/^(boolean_scalar|null_scalar)$/i, 'values'],
  [/^(color_value|integer_value|float_value)$/i, 'numbers'],
  [/^(unit)$/i, 'numbers'],
  [/^(doctype)$/i, 'comments'],
]

/** parent-type contexts that make a plain identifier a function/type/etc. */
const PARENT_CONTEXT_RULES: Array<[parent: RegExp, child: RegExp, type: SyntaxTermType]> = [
  [/^(call_expression|call|function_call|method_invocation|invocation_expression)/i, /identifier|name/i, 'commands'],
  [/^(function_declaration|function_definition|method_declaration|method_definition|function_item|function_signature)/i, /identifier|name/i, 'commands'],
  [/^(class_declaration|class_definition|struct_item|enum_item|trait_item|interface_declaration|impl_item|class_specifier|struct_specifier|enum_specifier)/i, /identifier|name/i, 'types'],
  [/^(pair|keyword_argument|field|property)/i, /^(property_identifier|field_identifier|key|bare_key|quoted_key|flow_node)?$/i, 'attributes'],
]

/** anonymous alphabetic tokens ("if", "return", "class"…) are the keywords */
const KEYWORD_TOKEN = /^[a-z_][a-z_0-9]*$/i
/** anonymous tokens that are operators/punctuation get no color, like upstream */

const MAX_SPANS = 100_000

/** priority for overlap resolution: outer strings/comments swallow inner tokens */
function classifyNamed(type: string, parentType: string): SyntaxTermType | null {
  for (const [parentRe, childRe, term] of PARENT_CONTEXT_RULES) {
    if (parentRe.test(parentType) && childRe.test(type)) return term
  }
  for (const [re, term] of NAMED_TYPE_RULES) {
    if (re.test(type)) return term
  }
  return null
}

/**
 * Walk the tree and emit non-overlapping, sorted highlight spans within
 * `[from, to)`. Container nodes classified as strings/comments swallow their
 * children (their whole range gets the color, and the walk skips inside).
 */
export function classifyTree(
  cursor: ClassifyCursor,
  from: number,
  to: number,
): MergedHighlight[] {
  const spans: MergedHighlight[] = []
  const parents: string[] = ['']

  const push = (start: number, end: number, type: SyntaxTermType) => {
    if (end <= from || start >= to || end <= start) return
    const last = spans[spans.length - 1]
    // the walk is document-ordered; drop anything overlapping the previous span
    if (last && start < last.to) return
    spans.push({ from: Math.max(start, from), to: Math.min(end, to), type })
  }

  let done = false
  while (!done && spans.length < MAX_SPANS) {
    const type = cursor.nodeType
    const parentType = parents[parents.length - 1] ?? ''
    let skipChildren = false

    if (cursor.endIndex > from && cursor.startIndex < to) {
      if (cursor.nodeIsNamed) {
        const term = classifyNamed(type, parentType)
        if (term !== null) {
          push(cursor.startIndex, cursor.endIndex, term)
          // strings/comments color their whole range; don't descend
          if (term === 'strings' || term === 'comments' || term === 'characters') {
            skipChildren = true
          }
        }
      } else if (KEYWORD_TOKEN.test(type)) {
        push(cursor.startIndex, cursor.endIndex, 'keywords')
        skipChildren = true
      }
    } else if (cursor.endIndex <= from || cursor.startIndex >= to) {
      skipChildren = true // outside the requested window
    }

    // pre-order traversal with explicit parent bookkeeping
    if (!skipChildren && cursor.gotoFirstChild()) {
      parents.push(type)
      continue
    }
    for (;;) {
      if (cursor.gotoNextSibling()) break
      if (!cursor.gotoParent()) {
        done = true
        break
      }
      parents.pop()
    }
  }

  return spans
}
