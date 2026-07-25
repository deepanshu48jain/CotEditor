/**
 * Generates a compact Unicode Character Database table for the character
 * inspector (resources/ucd.json) from the cached UCD source files in
 * .ucd-cache/ (UnicodeData.txt + Blocks.txt + DerivedAge.txt, Unicode license).
 *
 * Output shape (parsed lazily by src/main/unicode/ucd.ts):
 *   version   UCD version string derived from Blocks.txt header
 *   blocks    [start, end, name][]
 *   singles   "HEX;NAME;CAT" lines joined by \n (one per named code point)
 *   ranges    [start, end, namePrefix, cat][]  name = `${prefix}${HEX}`;
 *             the special prefix "HANGUL SYLLABLE " is composed algorithmically
 *   ageNames  the distinct Unicode versions referenced by `ages`
 *   ages      [start, end, ageNameIndex][] — the DerivedAge property, i.e. the
 *             Unicode version that first assigned each code point. Range-based
 *             and run-merged, so the whole property costs a few tens of kB.
 *
 * Usage: tsx scripts/generate-ucd-data.ts  (npm run resources:ucd)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const projectRoot = resolve(__dirname, '..')
const cacheDir = join(projectRoot, '.ucd-cache')
const outPath = join(projectRoot, 'resources', 'ucd.json')

const unicodeData = readFileSync(join(cacheDir, 'UnicodeData.txt'), 'utf8')
const blocksData = readFileSync(join(cacheDir, 'Blocks.txt'), 'utf8')
const derivedAgeData = readFileSync(join(cacheDir, 'DerivedAge.txt'), 'utf8')

// ---- Blocks.txt: "0000..007F; Basic Latin" ----------------------------------
const blocks: Array<[number, number, string]> = []
let version = ''
for (const line of blocksData.split('\n')) {
  const versionMatch = line.match(/^#\s*Blocks-([\d.]+)\.txt/)
  if (versionMatch?.[1]) version = versionMatch[1]
  const match = line.match(/^([0-9A-F]+)\.\.([0-9A-F]+);\s*(.+?)\s*$/)
  if (match?.[1] && match[2] && match[3]) {
    blocks.push([parseInt(match[1], 16), parseInt(match[2], 16), match[3]])
  }
}

// ---- UnicodeData.txt --------------------------------------------------------
// fields: 0 code; 1 name; 2 general category; 10 Unicode 1.0 name (control alias)
const singles: string[] = []
const ranges: Array<[number, number, string, string]> = []
let pendingRangeStart: { cp: number; name: string; cat: string } | null = null

for (const line of unicodeData.split('\n')) {
  if (!line) continue
  const fields = line.split(';')
  const cpHex = fields[0]
  let name = fields[1] ?? ''
  const cat = fields[2] ?? 'Cn'
  if (!cpHex || !name) continue
  const cp = parseInt(cpHex, 16)

  if (name.endsWith(', First>')) {
    pendingRangeStart = { cp, name: name.slice(1, -', First>'.length), cat }
    continue
  }
  if (name.endsWith(', Last>')) {
    if (pendingRangeStart) {
      const rangeName = pendingRangeStart.name
      // "CJK Ideograph Extension A" etc. -> algorithmic "CJK UNIFIED IDEOGRAPH-XXXX"
      const prefix = rangeName.startsWith('CJK Ideograph')
        ? 'CJK UNIFIED IDEOGRAPH-'
        : rangeName === 'Hangul Syllable'
          ? 'HANGUL SYLLABLE '
          : rangeName.startsWith('Tangut Ideograph')
            ? 'TANGUT IDEOGRAPH-'
            : `${rangeName.toUpperCase()}-`
      ranges.push([pendingRangeStart.cp, cp, prefix, pendingRangeStart.cat])
      pendingRangeStart = null
    }
    continue
  }

  // control characters are named "<control>"; use the readable 1.0 alias
  if (name.startsWith('<')) {
    const alias = fields[10]
    name = alias && alias.length > 0 ? alias : name.slice(1, -1).toUpperCase()
  }

  singles.push(`${cpHex};${name};${cat}`)
}

// ---- DerivedAge.txt: "1F400..1F43E ; 6.0 # [63] RAT..PAW PRINTS" -----------
// The property is naturally range-based, so it stays a range table: the parsed
// rows are sorted and neighbouring runs with the same version are merged, which
// is what keeps the whole of DerivedAge down to a few tens of kB.
const ageNames: string[] = []
const ageIndex = new Map<string, number>()
const parsedAges: Array<[number, number, number]> = []

for (const line of derivedAgeData.split('\n')) {
  if (line.startsWith('#')) continue
  const match = line.match(/^([0-9A-F]+)(?:\.\.([0-9A-F]+))?\s*;\s*([\d.]+)/)
  if (!match?.[1] || !match[3]) continue
  const start = parseInt(match[1], 16)
  const end = match[2] ? parseInt(match[2], 16) : start
  const name = match[3]
  let index = ageIndex.get(name)
  if (index === undefined) {
    index = ageNames.push(name) - 1
    ageIndex.set(name, index)
  }
  parsedAges.push([start, end, index])
}

parsedAges.sort((a, b) => a[0] - b[0])
const ages: Array<[number, number, number]> = []
for (const row of parsedAges) {
  const last = ages.at(-1)
  if (last && last[2] === row[2] && row[0] === last[1] + 1) last[1] = row[1]
  else ages.push(row)
}

const payload = {
  version,
  blocks,
  singles: singles.join('\n'),
  ranges,
  ageNames,
  ages,
}

const json = JSON.stringify(payload)
writeFileSync(outPath, json)
const sizeMb = (Buffer.byteLength(json) / (1024 * 1024)).toFixed(2)
const ageKb = (Buffer.byteLength(JSON.stringify({ ageNames, ages })) / 1024).toFixed(1)
console.log(
  `Wrote ${outPath} (${sizeMb} MB): ${singles.length} named code points, ` +
    `${ranges.length} ranges, ${blocks.length} blocks, ` +
    `${ages.length} age ranges over ${ageNames.length} versions (${ageKb} kB), UCD ${version}`,
)
