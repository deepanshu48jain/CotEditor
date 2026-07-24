import React from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/base.css'
import { SettingsWindow } from '@renderer/settings/SettingsWindow'
import { MenuHost } from '@renderer/ui/Menu/MenuHost'

const container = document.getElementById('root')
if (!container) throw new Error('missing #root')

createRoot(container).render(
  <React.StrictMode>
    <SettingsWindow />
    {/* renders open context menus (e.g. Mode-list) in a body portal */}
    <MenuHost />
  </React.StrictMode>,
)
