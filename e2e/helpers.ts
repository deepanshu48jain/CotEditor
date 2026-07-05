import { _electron as electron } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ELECTRON_GPU_FLAGS = ['--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu']

export async function launchApp() {
  const app = await electron.launch({
    args: [...ELECTRON_GPU_FLAGS, join(__dirname, '..', 'out', 'main', 'index.js')],
    env: {
      ...process.env,
      COT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), 'cot-e2e-')),
    },
  })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never
  })
  return app
}
