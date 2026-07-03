import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveSyntaxName, type SyntaxMap } from '@shared/syntax/resolver'

const sortedNames = (map: SyntaxMap): string[] =>
  Object.keys(map).sort((a, b) => a.localeCompare(b))

const INLINE_MAP: SyntaxMap = {
  Apache: { extensions: ['conf'], filenames: ['.htaccess'] },
  Makefile: { filenames: ['Makefile', 'makefile', 'GNUmakefile'], interpreters: ['make'] },
  Python: { extensions: ['py', 'pyw'], interpreters: ['python', 'python3'] },
  'Shell Script': { extensions: ['sh'], interpreters: ['sh', 'bash', 'zsh'] },
  XML: { extensions: ['xml', 'xsl'] },
}
const INLINE_ORDER = sortedNames(INLINE_MAP)

describe('resolveSyntaxName (inline map)', () => {
  it('matches by exact filename', () => {
    expect(resolveSyntaxName(INLINE_MAP, { filename: '.htaccess' }, INLINE_ORDER)).toBe('Apache')
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'Makefile' }, INLINE_ORDER)).toBe('Makefile')
  })

  it('matches by file extension', () => {
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'foo.py' }, INLINE_ORDER)).toBe('Python')
  })

  it('matches extensions case-insensitively', () => {
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'FOO.PY' }, INLINE_ORDER)).toBe('Python')
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'Foo.Py' }, INLINE_ORDER)).toBe('Python')
  })

  it('prefers an exact filename over an extension', () => {
    // "makefile" is a filename key; its ".conf"-less name must not fall through.
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'makefile' }, INLINE_ORDER)).toBe('Makefile')
  })

  it('matches a shebang via env', () => {
    expect(
      resolveSyntaxName(INLINE_MAP, { firstLine: '#!/usr/bin/env python3\n' }, INLINE_ORDER),
    ).toBe('Python')
  })

  it('matches a direct-path shebang', () => {
    expect(resolveSyntaxName(INLINE_MAP, { firstLine: '#!/bin/bash\n' }, INLINE_ORDER)).toBe(
      'Shell Script',
    )
  })

  it('skips flags after env when picking the interpreter', () => {
    expect(
      resolveSyntaxName(INLINE_MAP, { firstLine: '#!/usr/bin/env -S python3 -u\n' }, INLINE_ORDER),
    ).toBe('Python')
  })

  it('reads the shebang from contentHead too', () => {
    expect(
      resolveSyntaxName(INLINE_MAP, { contentHead: '#! /bin/sh\necho hi' }, INLINE_ORDER),
    ).toBe('Shell Script')
  })

  it('returns XML for a leading xml declaration', () => {
    expect(
      resolveSyntaxName(INLINE_MAP, { contentHead: '<?xml version="1.0"?>\n<root/>' }, INLINE_ORDER),
    ).toBe('XML')
  })

  it('does not treat a non-leading xml declaration as XML', () => {
    expect(resolveSyntaxName(INLINE_MAP, { contentHead: 'text\n<?xml ' }, INLINE_ORDER)).toBeNull()
  })

  it('returns null when nothing matches', () => {
    expect(resolveSyntaxName(INLINE_MAP, { filename: 'foo.unknownext' }, INLINE_ORDER)).toBeNull()
    expect(resolveSyntaxName(INLINE_MAP, {}, INLINE_ORDER)).toBeNull()
    expect(resolveSyntaxName(INLINE_MAP, { contentHead: 'plain text' }, INLINE_ORDER)).toBeNull()
  })

  it('prefers a filename match over a shebang', () => {
    expect(
      resolveSyntaxName(
        INLINE_MAP,
        { filename: '.htaccess', firstLine: '#!/bin/bash' },
        INLINE_ORDER,
      ),
    ).toBe('Apache')
  })
})

describe('resolveSyntaxName conflict resolution by priority', () => {
  const conflict: SyntaxMap = {
    Alpha: { extensions: ['shared'], interpreters: ['dup'] },
    Beta: { extensions: ['shared'], interpreters: ['dup'] },
  }

  it('picks the earliest name in priorityOrder for a shared extension', () => {
    expect(resolveSyntaxName(conflict, { filename: 'x.shared' }, ['Beta', 'Alpha'])).toBe('Beta')
    expect(resolveSyntaxName(conflict, { filename: 'x.shared' }, ['Alpha', 'Beta'])).toBe('Alpha')
  })

  it('picks the earliest name in priorityOrder for a shared interpreter', () => {
    expect(resolveSyntaxName(conflict, { firstLine: '#!/usr/bin/dup' }, ['Beta', 'Alpha'])).toBe(
      'Beta',
    )
  })

  it('ignores names absent from priorityOrder', () => {
    expect(resolveSyntaxName(conflict, { filename: 'x.shared' }, ['Alpha'])).toBe('Alpha')
    expect(resolveSyntaxName(conflict, { filename: 'x.shared' }, [])).toBeNull()
  })
})

describe('resolveSyntaxName against the real SyntaxMap.json', () => {
  const map = JSON.parse(
    readFileSync(join(__dirname, '..', 'resources', 'SyntaxMap.json'), 'utf8'),
  ) as SyntaxMap
  const order = sortedNames(map)

  it('resolves real filenames, extensions, shebangs, and xml', () => {
    expect(resolveSyntaxName(map, { filename: '.htaccess' }, order)).toBe('Apache')
    expect(resolveSyntaxName(map, { filename: 'Makefile' }, order)).toBe('Makefile')
    expect(resolveSyntaxName(map, { filename: 'main.swift' }, order)).toBe('Swift')
    expect(resolveSyntaxName(map, { filename: 'script.PY' }, order)).toBe('Python')
    expect(resolveSyntaxName(map, { firstLine: '#!/usr/bin/env python3' }, order)).toBe('Python')
    expect(resolveSyntaxName(map, { firstLine: '#!/bin/bash' }, order)).toBe('Shell Script')
    expect(resolveSyntaxName(map, { firstLine: '#!/usr/bin/ruby' }, order)).toBe('Ruby')
    expect(resolveSyntaxName(map, { contentHead: '<?xml version="1.0"?>' }, order)).toBe('XML')
    expect(resolveSyntaxName(map, { filename: 'notes.zzz' }, order)).toBeNull()
  })
})
