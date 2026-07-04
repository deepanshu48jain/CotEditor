import { type Extension } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

/**
 * CotEditor's automatic link detection: underlines http/https/www URLs in the
 * viewport and opens them on Ctrl/Cmd-click via the supplied `onOpen` callback
 * (the integrator passes an `shell.openExternal` bridge).
 *
 * A {@link MatchDecorator} finds URLs per line; the openable href (with `http://`
 * prefixed for bare `www.` links) is stashed in a `data-cot-url` attribute so the
 * click handler needs no state lookup.
 */

// http(s):// … or bare www. … ; broad body, trimmed of trailing punctuation below
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`(){}\[\]]+/gi

/** trailing characters that are almost always sentence punctuation, not URL */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', '"', "'", '»', '。', '、'])

/** Trim trailing punctuation (and an unbalanced closing paren) from a matched URL. */
function trimUrl(raw: string): string {
  let end = raw.length
  while (end > 0) {
    const ch = raw[end - 1]
    if (ch === undefined) break
    if (TRAILING.has(ch)) {
      end -= 1
      continue
    }
    if (ch === ')') {
      const slice = raw.slice(0, end)
      const opens = (slice.match(/\(/g) ?? []).length
      const closes = (slice.match(/\)/g) ?? []).length
      if (closes > opens) {
        end -= 1
        continue
      }
    }
    break
  }
  return raw.slice(0, end)
}

/** Normalise a detected URL into something openable in a browser. */
function toHref(url: string): string {
  return /^www\./i.test(url) ? `http://${url}` : url
}

const matcher = new MatchDecorator({
  regexp: URL_PATTERN,
  decorate: (add, from, _to, match) => {
    const raw = match[0]
    const url = trimUrl(raw)
    if (url.length === 0) return
    add(
      from,
      from + url.length,
      Decoration.mark({ class: 'cm-cot-link', attributes: { 'data-cot-url': toHref(url) } }),
    )
  },
})

export function urlLinks(onOpen: (url: string) => void): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = matcher.createDeco(view)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = matcher.updateDeco(update, this.decorations)
        }
      }
    },
    {
      decorations: (value) => value.decorations,
      eventHandlers: {
        mousedown(event: MouseEvent): boolean {
          if (!event.metaKey && !event.ctrlKey) return false
          const target = event.target as HTMLElement | null
          const link = target?.closest?.('.cm-cot-link') as HTMLElement | null
          const url = link?.getAttribute('data-cot-url')
          if (url === null || url === undefined || url.length === 0) return false
          event.preventDefault()
          onOpen(url)
          return true
        },
      },
    },
  )
}
