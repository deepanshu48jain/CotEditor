import React from 'react'
import { createRoot } from 'react-dom/client'
import '../theme/base.css'

const container = document.getElementById('root')
if (!container) throw new Error('missing #root')

createRoot(container).render(
  <React.StrictMode>
    <div className="window-chrome">Panel (Phase 6)</div>
  </React.StrictMode>,
)
