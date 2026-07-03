import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'node:path'

test('app launches and renders the window chrome', async () => {
  const app = await electron.launch({
    args: [join(__dirname, '..', 'out', 'main', 'index.js')],
  })
  const window = await app.firstWindow()
  await expect(window.getByTestId('window-chrome')).toBeVisible()
  await app.close()
})
