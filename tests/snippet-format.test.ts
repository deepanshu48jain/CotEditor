import { describe, expect, it } from 'vitest'
import {
  fileDropItemFor,
  relativePath,
  renderFileDrop,
  renderSnippet,
  snippetsForScope,
} from '../src/shared/text/snippet'
import type { FileDropItem, SnippetItem } from '../src/shared/settings/types'

describe('renderSnippet', () => {
  it('places the caret at <<<CURSOR>>>', () => {
    expect(renderSnippet('<p><<<CURSOR>>></p>', '')).toEqual({ text: '<p></p>', cursorOffset: 3 })
  })

  it('wraps the selection with <<<SELECTION>>>', () => {
    expect(renderSnippet('**<<<SELECTION>>>**', 'bold')).toEqual({
      text: '**bold**',
      cursorOffset: null,
    })
  })

  it('combines selection and cursor tokens', () => {
    const result = renderSnippet('<a href="<<<CURSOR>>>"><<<SELECTION>>></a>', 'link')
    expect(result.text).toBe('<a href=""><link</a>'.replace('<link', 'link')) // sanity below
    expect(result.text).toBe('<a href="">link</a>')
    expect(result.cursorOffset).toBe(9)
  })
})

describe('snippetsForScope', () => {
  const snippets: SnippetItem[] = [
    { name: 'all', format: 'a' },
    { name: 'md-only', scope: 'Markdown', format: 'b' },
    { name: 'html-only', scope: 'HTML', format: 'c' },
  ]

  it('keeps unscoped snippets and matching scopes', () => {
    expect(snippetsForScope(snippets, 'Markdown').map((s) => s.name)).toEqual(['all', 'md-only'])
    expect(snippetsForScope(snippets, null).map((s) => s.name)).toEqual(['all'])
  })
})

describe('relativePath', () => {
  it('walks up from the document directory', () => {
    expect(relativePath('C:\\proj\\docs\\readme.md', 'C:\\proj\\img\\logo.png')).toBe(
      '../img/logo.png',
    )
  })

  it('stays flat for siblings', () => {
    expect(relativePath('C:\\proj\\a.md', 'C:\\proj\\b.png')).toBe('b.png')
  })

  it('falls back to the absolute path across drives or without a document', () => {
    expect(relativePath('C:\\proj\\a.md', 'D:\\x\\y.png')).toBe('D:/x/y.png')
    expect(relativePath(null, 'C:\\x\\y.png')).toBe('C:/x/y.png')
  })
})

describe('fileDropItemFor', () => {
  const items: FileDropItem[] = [
    { format: 'img', extensions: ['png', 'jpg'], scope: 'Markdown' },
    { format: 'any-img', extensions: ['png'] },
    { format: 'fallback' },
  ]

  it('honors extension and scope, in order', () => {
    expect(fileDropItemFor(items, 'png', 'Markdown')?.format).toBe('img')
    expect(fileDropItemFor(items, 'png', 'HTML')?.format).toBe('any-img')
    expect(fileDropItemFor(items, 'txt', 'HTML')?.format).toBe('fallback')
  })

  it('returns null when nothing matches', () => {
    expect(fileDropItemFor(items.slice(0, 2), 'txt', null)).toBeNull()
  })
})

describe('renderFileDrop', () => {
  it('substitutes the file variables', () => {
    const text = renderFileDrop(
      '![<<<FILENAME-NOSUFFIX>>>](<<<RELATIVE-PATH>>>) <<<FILEEXTENSION-UPPER>>>',
      { path: 'C:\\proj\\img\\logo.png', documentPath: 'C:\\proj\\docs\\readme.md' },
    )
    expect(text).toBe('![logo](../img/logo.png) PNG')
  })

  it('fills image dimensions when provided and leaves unknown tokens intact', () => {
    expect(
      renderFileDrop('<img width="<<<IMAGEWIDTH>>>" x="<<<UNKNOWN>>>"/>', {
        path: 'C:\\a.png',
        documentPath: null,
        imageWidth: 640,
      }),
    ).toBe('<img width="640" x="<<<UNKNOWN>>>"/>')
  })
})
