import React from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/base.css'
import { AppShell } from '../shell/AppShell'

const container = document.getElementById('root')
if (!container) throw new Error('missing #root')

createRoot(container).render(
  <React.StrictMode>
    <AppShell />
  </React.StrictMode>,
)
