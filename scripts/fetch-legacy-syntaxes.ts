/**
 * Fetches legacy (pre-7.0) YAML syntax definitions from a CotEditor git tag.
 *
 * CotEditor 7 migrated 22 languages from its regex engine to tree-sitter, so
 * those `.cotsyntax` packages no longer ship `Regex/Highlights.json`. To keep a
 * single (regex) highlight engine on Windows, we recover the last regex
 * definitions from tag 6.1.2 and convert them (see convert-legacy-yaml.ts).
 *
 * Results are cached in .legacy-syntax-cache/ so builds are offline-reproducible.
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const TAG = '6.1.2'
const projectRoot = resolve(__dirname, '..')
const cacheDir = join(projectRoot, '.legacy-syntax-cache', TAG)

/** the 22 tree-sitter languages in v7 whose regex definitions we recover (Plain Text has none to recover) */
const LANGUAGES = [
  'C#', 'C', 'C++', 'CSS', 'Git Ignore', 'Go', 'HTML', 'Java', 'JavaScript',
  'Kotlin', 'LaTeX', 'Lua', 'Makefile', 'PHP', 'Python', 'Ruby', 'Scala',
  'Shell Script', 'SQL', 'Swift', 'TypeScript',
]

async function main(): Promise<void> {
  mkdirSync(cacheDir, { recursive: true })
  let fetched = 0
  let cached = 0

  for (const name of LANGUAGES) {
    const cachePath = join(cacheDir, `${name}.yml`)
    if (existsSync(cachePath) && readFileSync(cachePath, 'utf8').length > 0) {
      cached++
      continue
    }
    const url = `https://raw.githubusercontent.com/coteditor/CotEditor/${TAG}/CotEditor/Resources/Syntaxes/${encodeURIComponent(name)}.yml`
    const res = await fetch(url)
    if (!res.ok) {
      throw new Error(`Failed to fetch ${name}.yml (${res.status}) from ${url}`)
    }
    writeFileSync(cachePath, await res.text(), 'utf8')
    fetched++
  }

  console.log(`Legacy syntaxes @${TAG}: ${fetched} fetched, ${cached} cached -> ${cacheDir}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
