/**
 * Copies CotEditor's bundled data files (syntaxes, themes, SyntaxMap.json)
 * from a CotEditor source checkout into resources/.
 *
 * Usage: tsx scripts/copy-cot-resources.ts [path-to-CotEditor-src]
 * Default source: env COT_SRC or the session scratchpad clone.
 */
import { cpSync, existsSync, mkdirSync, rmSync, copyFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const projectRoot = resolve(__dirname, '..')
const defaultSrc =
  process.env.COT_SRC ??
  'C:/Users/DEEPAN~1/AppData/Local/Temp/claude/C--Users-Deepanshu-Desktop-AI-Apps-CotEditor/252ebe39-395f-48b3-9017-3b630aebe762/scratchpad/CotEditor-src'
const src = resolve(process.argv[2] ?? defaultSrc)

const syntaxesSrc = join(src, 'CotEditor/Resources/Syntaxes')
const themesSrc = join(src, 'CotEditor/Resources/Themes')
const syntaxMapSrc = join(src, 'CotEditor/Resources/SyntaxMap.json')

for (const p of [syntaxesSrc, themesSrc, syntaxMapSrc]) {
  if (!existsSync(p)) {
    console.error(`Source not found: ${p}`)
    process.exit(1)
  }
}

const resDir = join(projectRoot, 'resources')
const syntaxesDest = join(resDir, 'syntaxes')
const themesDest = join(resDir, 'themes')

rmSync(syntaxesDest, { recursive: true, force: true })
rmSync(themesDest, { recursive: true, force: true })
mkdirSync(syntaxesDest, { recursive: true })
mkdirSync(themesDest, { recursive: true })

cpSync(syntaxesSrc, syntaxesDest, { recursive: true })
cpSync(themesSrc, themesDest, { recursive: true })
copyFileSync(syntaxMapSrc, join(resDir, 'SyntaxMap.json'))

const nSyntaxes = readdirSync(syntaxesDest).filter((n) => n.endsWith('.cotsyntax')).length
const nThemes = readdirSync(themesDest).filter((n) => n.endsWith('.cottheme')).length
console.log(`Copied ${nSyntaxes} syntaxes, ${nThemes} themes, SyntaxMap.json -> ${resDir}`)
