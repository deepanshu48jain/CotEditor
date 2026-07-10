/**
 * Compiles the tree-sitter grammars that the prebuilt `tree-sitter-wasms`
 * npm package does not ship (LaTeX, Makefile, Markdown block + inline) from
 * pinned grammar sources, using the same emscripten toolchain that built
 * web-tree-sitter 0.20.8 (emscripten/emsdk:3.1.29 via Docker), so the dylink
 * format and language ABI (13–14) match the bundled runtime.
 *
 * Requires Docker. The resulting WASMs are committed in resources/tree-sitter/
 * so this only needs re-running when a grammar pin changes.
 *
 * Usage: tsx scripts/build-tree-sitter-extra.ts
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** emsdk image matching web-tree-sitter 0.20.8 (tree-sitter-cli 0.20.8's pin) */
const EMSDK_IMAGE = 'emscripten/emsdk:3.1.29'

interface GrammarPin {
  /** exported symbol suffix and output file name: tree-sitter-<module>.wasm */
  module: string
  /** GitHub repo */
  repo: string
  /** commit SHA or tag (immutable pin) */
  ref: string
  /** path of the grammar's directory inside the tarball (after the top-level dir) */
  subdir?: string
  /** extra sources next to src/parser.c */
  scanner?: boolean
}

/** pinned versions: all committed parser.c with language ABI 13–14 */
const GRAMMARS: GrammarPin[] = [
  {
    module: 'make',
    repo: 'alemuller/tree-sitter-make',
    ref: 'a4b9187417d6be349ee5fd4b6e77b4172c6827dd',
  },
  { module: 'latex', repo: 'latex-lsp/tree-sitter-latex', ref: 'v0.3.0', scanner: true },
  {
    module: 'markdown',
    repo: 'tree-sitter-grammars/tree-sitter-markdown',
    ref: 'v0.2.3',
    subdir: 'tree-sitter-markdown',
    scanner: true,
  },
  {
    module: 'markdown_inline',
    repo: 'tree-sitter-grammars/tree-sitter-markdown',
    ref: 'v0.2.3',
    subdir: 'tree-sitter-markdown-inline',
    scanner: true,
  },
]

const projectRoot = resolve(__dirname, '..')
const outDir = join(projectRoot, 'resources', 'tree-sitter')
mkdirSync(outDir, { recursive: true })

// resolve 8.3 short names (DEEPAN~1…) — Docker Desktop needs the long path
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'ts-grammars-')))
try {
  const fetched = new Set<string>()
  for (const grammar of GRAMMARS) {
    const key = `${grammar.repo}@${grammar.ref}`
    const repoDir = join(work, key.replace(/[/@]/g, '-'))
    if (!fetched.has(key)) {
      console.log(`fetching ${key}…`)
      mkdirSync(repoDir, { recursive: true })
      const refPath = /^[0-9a-f]{40}$/.test(grammar.ref)
        ? grammar.ref
        : `refs/tags/${grammar.ref}`
      // relative paths + cwd: GNU tar on Windows reads `C:\…` as a remote host:file
      execFileSync(
        'curl',
        ['-fsSL', `https://codeload.github.com/${grammar.repo}/tar.gz/${refPath}`, '-o', 'src.tar.gz'],
        { cwd: repoDir },
      )
      execFileSync('tar', ['xzf', 'src.tar.gz', '--strip-components=1'], { cwd: repoDir })
      fetched.add(key)
    }
    const grammarDir = grammar.subdir ? join(repoDir, grammar.subdir) : repoDir
    if (!existsSync(join(grammarDir, 'src', 'parser.c')))
      throw new Error(`no src/parser.c in ${grammarDir}`)

    console.log(`compiling tree-sitter-${grammar.module}.wasm…`)
    const sources = ['src/parser.c', ...(grammar.scanner ? ['src/scanner.c'] : [])]
    // flags mirror `tree-sitter build-wasm` (tree-sitter-cli 0.20.8)
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '-v',
        `${grammarDir}:/src`,
        '-w',
        '/src',
        EMSDK_IMAGE,
        'emcc',
        '-o',
        `tree-sitter-${grammar.module}.wasm`,
        '-Os',
        '-s',
        'WASM=1',
        '-s',
        'SIDE_MODULE=1',
        '-s',
        'TOTAL_MEMORY=33554432',
        '-s',
        'NODEJS_CATCH_EXIT=0',
        '-s',
        'NODEJS_CATCH_REJECTION=0',
        '-s',
        `EXPORTED_FUNCTIONS=["_tree_sitter_${grammar.module}"]`,
        '-fno-exceptions',
        '-I',
        'src',
        ...sources,
      ],
      { stdio: 'inherit' },
    )
    copyFileSync(
      join(grammarDir, `tree-sitter-${grammar.module}.wasm`),
      join(outDir, `tree-sitter-${grammar.module}.wasm`),
    )
  }
  console.log(`Built ${GRAMMARS.length} grammars -> ${outDir}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
