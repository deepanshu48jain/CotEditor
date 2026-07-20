/**
 * Syntax-menu ordering and visibility (Swift: SyntaxManager's map order plus
 * the "Customize Syntax Menu" reordering). Drives Format › Syntax and the
 * toolbar syntax popup, which share one entry list.
 */

/**
 * Order `names` by a custom order: names listed in `order` come first, in that
 * order (skipping any that no longer exist), then the remainder alphabetically.
 */
export function orderSyntaxNames(names: readonly string[], order: readonly string[]): string[] {
  const available = new Set(names)
  const ordered = order.filter((name) => available.has(name))
  const placed = new Set(ordered)
  const rest = names.filter((name) => !placed.has(name)).sort((a, b) => a.localeCompare(b))
  return [...ordered, ...rest]
}

/**
 * The syntax names to show in the menu: hidden ones are dropped, except
 * `keepVisible` (the active document's syntax) so its checkmark still appears
 * and it can be reselected. The result honors the custom order.
 */
export function syntaxMenuNames(
  names: readonly string[],
  hidden: readonly string[],
  order: readonly string[],
  keepVisible: string | null = null,
): string[] {
  const hiddenSet = new Set(hidden.filter((name) => name !== keepVisible))
  const visible = names.filter((name) => !hiddenSet.has(name))
  return orderSyntaxNames(visible, order)
}
