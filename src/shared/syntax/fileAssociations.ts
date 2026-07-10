/**
 * Derives the installer's file-association list from the syntax packages'
 * file maps. Pure over pre-read Info.json contents so it can be unit-tested;
 * the electron-builder config feeds it the real resources directory.
 */

export interface AssociationInput {
  /** syntax display name */
  name: string
  /** raw Info.json text of the package */
  infoJson: string
}

export interface FileAssociation {
  ext: string
  name: string
  description: string
}

/** extensions Windows treats as executable/dangerous: never associate */
const EXCLUDED = new Set(['exe', 'bat', 'cmd', 'com', 'scr', 'msi', 'dll', 'lnk'])

/** Collect unique, sorted associations (first syntax claiming an extension names it). */
export function collectFileAssociations(inputs: AssociationInput[]): FileAssociation[] {
  const byExt = new Map<string, FileAssociation>()
  for (const input of inputs) {
    let extensions: string[] = []
    try {
      const info = JSON.parse(input.infoJson) as {
        fileMap?: { extensions?: unknown }
      }
      const raw = info.fileMap?.extensions
      if (Array.isArray(raw)) {
        extensions = raw.filter((e): e is string => typeof e === 'string')
      }
    } catch {
      continue
    }
    for (const rawExt of extensions) {
      const ext = rawExt.replace(/^\./, '').toLowerCase()
      if (ext.length === 0 || EXCLUDED.has(ext) || byExt.has(ext)) continue
      if (!/^[a-z0-9_+-]+$/.test(ext)) continue
      byExt.set(ext, {
        ext,
        name: `${input.name} File`,
        description: `${input.name} document (CotEditor)`,
      })
    }
  }
  return [...byExt.values()].sort((a, b) => a.ext.localeCompare(b.ext))
}
