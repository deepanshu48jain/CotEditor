import React from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/base.css'
import { SettingsWindow } from '@renderer/settings/SettingsWindow'

const container = document.getElementById('root')
if (!container) throw new Error('missing #root')

createRoot(container).render(
  <React.StrictMode>
    <SettingsWindow />
  </React.StrictMode>,
)
