import { _electron as electron } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const app = await electron.launch({ args: [join(process.cwd(),'out','main','index.js')], env: { ...process.env, COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(),'cot-u-')) } })
const info = await app.evaluate(async ({ app }) => {
  return { appPath: app.getAppPath(), isPackaged: app.isPackaged, resourcesPath: process.resourcesPath }
})
console.log(JSON.stringify(info, null, 2))
await app.close()
