import { app } from 'electron'
import { join } from 'node:path'

/**
 * Absolute path to the bundled read-only `resources/` directory.
 *
 * Dev/unpackaged: the built main lives at `<project>/out/main/index.js`, so
 * resources sit two levels up (`app.getAppPath()` unhelpfully points at
 * `out/main`, not the project root). Packaged: electron-builder copies
 * `resources/` next to the app via `extraResources` (see electron-builder.yml).
 */
export function resourcesRoot(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'resources')
    : join(__dirname, '..', '..', 'resources')
}
