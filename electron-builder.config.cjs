/**
 * electron-builder configuration. A JS config so the file-association list
 * can be derived from the bundled syntax packages' file maps at build time
 * (see src/shared/syntax/fileAssociations.ts for the pure logic mirrored
 * here; keep the exclusion rules in sync).
 */
'use strict'

const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

/** extensions Windows treats as executable/dangerous: never associate */
const EXCLUDED = new Set(['exe', 'bat', 'cmd', 'com', 'scr', 'msi', 'dll', 'lnk'])

function collectFileAssociations() {
  const syntaxesDir = join(__dirname, 'resources', 'syntaxes')
  const byExt = new Map()
  let names = []
  try {
    names = readdirSync(syntaxesDir).filter((n) => n.endsWith('.cotsyntax'))
  } catch {
    return []
  }
  for (const dirName of names.sort()) {
    const name = dirName.slice(0, -'.cotsyntax'.length)
    const infoPath = join(syntaxesDir, dirName, 'Info.json')
    if (!existsSync(infoPath)) continue
    let extensions = []
    try {
      const info = JSON.parse(readFileSync(infoPath, 'utf8'))
      if (info.fileMap && Array.isArray(info.fileMap.extensions)) {
        extensions = info.fileMap.extensions.filter((e) => typeof e === 'string')
      }
    } catch {
      continue
    }
    for (const rawExt of extensions) {
      const ext = rawExt.replace(/^\./, '').toLowerCase()
      if (!ext || EXCLUDED.has(ext) || byExt.has(ext)) continue
      if (!/^[a-z0-9_+-]+$/.test(ext)) continue
      byExt.set(ext, {
        ext,
        name: `${name} File`,
        description: `${name} document (CotEditor)`,
        // openable, never the default handler: role is declared per association
        role: 'Editor',
      })
    }
  }
  return [...byExt.values()]
}

/**
 * Optional Authenticode signing. When build/signing/coteditor-selfsigned.pfx
 * exists (created once by `npm run signing:cert`), the app executable, the
 * uninstaller, and the installer are all signed with it. Free — no CA
 * certificate needed; `npm run signing:trust` makes the signature fully
 * trusted on this machine. A CA-issued certificate drops in via
 * COTEDITOR_SIGN_PFX / COTEDITOR_SIGN_PASSWORD; COTEDITOR_SIGN_DISABLE=1
 * skips signing entirely (e.g. offline builds, since timestamping needs
 * network access).
 */
function signtoolOptions() {
  if (process.env.COTEDITOR_SIGN_DISABLE === '1') return null
  const certificateFile =
    process.env.COTEDITOR_SIGN_PFX || join(__dirname, 'build', 'signing', 'coteditor-selfsigned.pfx')
  if (!existsSync(certificateFile)) return null
  return {
    certificateFile,
    certificatePassword: process.env.COTEDITOR_SIGN_PASSWORD || 'coteditor-local',
    signingHashAlgorithms: ['sha256'],
    rfc3161TimeStampServer: process.env.COTEDITOR_SIGN_TSA || 'http://timestamp.digicert.com',
  }
}

const signing = signtoolOptions()

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.coteditor.windows-port',
  productName: 'CotEditor',
  directories: {
    output: 'dist',
    buildResources: 'build',
  },
  files: ['out/**/*', 'package.json'],
  extraResources: [
    {
      from: 'resources',
      to: 'resources',
    },
  ],
  // a 1024px PNG (the owner's AI-generated pen artwork); electron-builder
  // converts it into the multi-size .ico embedded in the exe and installer
  icon: 'build/icon.png',
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    ...(signing ? { signtoolOptions: signing } : {}),
  },
  fileAssociations: collectFileAssociations(),
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    include: 'build/installer.nsh',
    shortcutName: 'CotEditor',
    artifactName: 'CotEditor-Setup-${version}.${ext}',
  },
}
