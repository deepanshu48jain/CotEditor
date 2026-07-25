import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userDataDir = mkdtempSync(join(tmpdir(), 'cot-classify-userdata-'))
const readShortcutLink = vi.fn((_path: string): { target: string } => {
  throw new Error('not a shortcut')
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
  shell: { readShortcutLink: (path: string) => readShortcutLink(path) },
}))

const { classifyOpenTarget, describeFileType, looksBinary, BINARY_SNIFF_LENGTH, UNKNOWN_FILE_TYPE } =
  await import('../src/main/documents/fileTypeDetection')
type Deps = Parameters<typeof classifyOpenTarget>[1]

/** stub deps: no links, an empty head, and a syntax map that knows only `.txt` */
function deps(over: Partial<NonNullable<Deps>> = {}): NonNullable<Deps> {
  return {
    readHead: () => Buffer.alloc(0),
    resolveLink: () => null,
    exists: () => true,
    hasSyntaxMapping: (name) => name.toLowerCase().endsWith('.txt'),
    ...over,
  }
}

describe('looksBinary', () => {
  it('sees a NUL byte anywhere in the sniffed head', () => {
    expect(looksBinary(Buffer.from('plain text'))).toBe(false)
    expect(looksBinary(Buffer.from([0x61, 0x00, 0x62]))).toBe(true)
    expect(looksBinary(Buffer.alloc(0))).toBe(false)
  })

  it('ignores NUL bytes past the sniff window', () => {
    const buf = Buffer.alloc(BINARY_SNIFF_LENGTH + 16, 0x61)
    buf[BINARY_SNIFF_LENGTH + 4] = 0
    expect(looksBinary(buf)).toBe(false)
  })
})

describe('classifyOpenTarget — links (step 1)', () => {
  it('classifies a link by its target', () => {
    const kind = classifyOpenTarget(
      'C:\\proj\\shortcut.lnk',
      deps({
        resolveLink: (path) => (path.endsWith('.lnk') ? 'C:\\proj\\notes.txt' : null),
      }),
    )
    expect(kind).toBe('text')
  })

  it('follows a chain of links', () => {
    const chain: Record<string, string> = {
      'C:\\a.lnk': 'C:\\b.lnk',
      'C:\\b.lnk': 'C:\\c.png',
    }
    expect(
      classifyOpenTarget('C:\\a.lnk', deps({ resolveLink: (p) => chain[p] ?? null })),
    ).toBe('preview')
  })

  it('previews a dangling link', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\broken.lnk',
        deps({ resolveLink: () => 'C:\\gone\\notes.txt', exists: () => false }),
      ),
    ).toBe('preview')
  })

  it('previews a self-referencing link', () => {
    expect(
      classifyOpenTarget('C:\\loop.lnk', deps({ resolveLink: () => 'C:\\loop.lnk' })),
    ).toBe('preview')
  })

  it('previews a link cycle rather than spinning', () => {
    const cycle: Record<string, string> = { 'C:\\a.lnk': 'C:\\b.lnk', 'C:\\b.lnk': 'C:\\a.lnk' }
    expect(
      classifyOpenTarget('C:\\a.lnk', deps({ resolveLink: (p) => cycle[p] ?? null })),
    ).toBe('preview')
  })
})

describe('classifyOpenTarget — magic numbers (step 2)', () => {
  it.each([
    ['binary plist', 'bplist00\u0000\u0000'],
    ['Windows executable', 'MZ\u0090\u0000'],
    ['PDF', '%PDF-1.7'],
  ])('previews a %s however it is named', (_label, head) => {
    const kind = classifyOpenTarget(
      'C:\\proj\\notes.txt', // a name the syntax map claims as text
      deps({ readHead: () => Buffer.from(head, 'latin1') }),
    )
    expect(kind).toBe('preview')
  })

  it('does not mistake text that merely starts with the same letters', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\notes.txt',
        deps({ readHead: () => Buffer.from('MZip archives are great') }),
      ),
    ).toBe('preview') // "MZ" really is the executable prefix

    expect(
      classifyOpenTarget(
        'C:\\proj\\notes.txt',
        deps({ readHead: () => Buffer.from('%PDG is not a thing') }),
      ),
    ).toBe('text')
  })
})

describe('classifyOpenTarget — extensions (steps 3 and 4)', () => {
  it.each(['.png', '.jpg', '.mp4', '.mp3', '.zip', '.7z', '.exe', '.dll', '.pdb', '.pdf'])(
    'previews %s',
    (ext) => {
      expect(classifyOpenTarget(`C:\\proj\\asset${ext}`, deps())).toBe('preview')
    },
  )

  it('opens SVG as text, the way upstream treats XML', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\logo.svg',
        deps({ readHead: () => Buffer.from('<svg xmlns="…"></svg>'), hasSyntaxMapping: () => false }),
      ),
    ).toBe('text')
  })

  it('opens a syntax-mapped name as text', () => {
    expect(classifyOpenTarget('C:\\proj\\readme.txt', deps())).toBe('text')
  })

  it('opens an extensionless file as text without consulting its bytes', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\Makefile',
        deps({ readHead: () => null, hasSyntaxMapping: () => false }),
      ),
    ).toBe('text')
  })
})

describe('classifyOpenTarget — head sniff (step 5)', () => {
  it('opens an unmapped but text-looking file as text', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\data.weird',
        deps({ readHead: () => Buffer.from('key = value\n'), hasSyntaxMapping: () => false }),
      ),
    ).toBe('text')
  })

  it('previews an unmapped file with NUL bytes', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\data.weird',
        deps({
          readHead: () => Buffer.from([0x44, 0x41, 0x54, 0x00, 0x01]),
          hasSyntaxMapping: () => false,
        }),
      ),
    ).toBe('preview')
  })

  it('previews an unreadable file rather than claiming it is editable', () => {
    expect(
      classifyOpenTarget(
        'C:\\proj\\locked.weird',
        deps({ readHead: () => null, hasSyntaxMapping: () => false }),
      ),
    ).toBe('preview')
  })
})

describe('classifyOpenTarget — against the real file system', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cot-classify-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads real files through the default dependencies', () => {
    const text = join(dir, 'notes.txt')
    writeFileSync(text, 'hello')
    expect(classifyOpenTarget(text)).toBe('text')

    const image = join(dir, 'pic.png')
    writeFileSync(image, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    expect(classifyOpenTarget(image)).toBe('preview')

    const executable = join(dir, 'tool.weird')
    writeFileSync(executable, Buffer.from('MZ\u0090\u0000', 'latin1'))
    expect(classifyOpenTarget(executable)).toBe('preview')

    expect(classifyOpenTarget(join(dir, 'missing.weird'))).toBe('preview')
  })

  it('follows a real symlink to its target', () => {
    const target = join(dir, 'target.txt')
    writeFileSync(target, 'hello')
    const link = join(dir, 'link')
    try {
      symlinkSync(target, link)
    } catch {
      return // symlink creation needs elevation on some Windows setups
    }
    expect(classifyOpenTarget(link)).toBe('text')
  })
})

describe('describeFileType — the %@ in "The file appears to be %@."', () => {
  it('names a type from the extension', () => {
    const d = deps()
    expect(describeFileType('C:/x/logo.PNG', d)).toBe('an image')
    expect(describeFileType('C:/x/clip.mov', d)).toBe('a movie')
    expect(describeFileType('C:/x/song.flac', d)).toBe('an audio file')
    expect(describeFileType('C:/x/pack.zip', d)).toBe('an archive')
    expect(describeFileType('C:/x/app.dll', d)).toBe('an executable')
    expect(describeFileType('C:/x/Inter.woff2', d)).toBe('a font')
    expect(describeFileType('C:/x/slides.pptx', d)).toBe('an office document')
  })

  it('lets magic numbers outrank a lying extension', () => {
    const asPe = deps({ readHead: () => Buffer.from([0x4d, 0x5a, 0x90, 0x00]) })
    expect(describeFileType('C:/x/notes.txt', asPe)).toBe('an executable')
    const asPdf = deps({ readHead: () => Buffer.from('%PDF-1.7', 'ascii') })
    expect(describeFileType('C:/x/report.doc', asPdf)).toBe('a PDF document')
  })

  it('falls back to upstream’s "an unknown type"', () => {
    const d = deps()
    expect(describeFileType('C:/x/mystery', d)).toBe(UNKNOWN_FILE_TYPE)
    expect(UNKNOWN_FILE_TYPE).toBe('an unknown type')
    expect(describeFileType('C:/x/thing.qqq', d)).toBe('an unknown type')
  })
})
