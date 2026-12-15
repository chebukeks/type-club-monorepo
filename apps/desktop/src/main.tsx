import React from 'react'
import ReactDOM from 'react-dom/client'
import { AuthProvider } from './context/AuthContext'
import App from './App'
import { config } from './config'
import './index.css'

(window as any).__TYPE_CLUB_SITE_URL__ = config.siteUrl

window.addEventListener('error', (e) => {
  console.error('[UNCAUGHT ERROR]', e.error || e.message, e)
})

window.addEventListener('unhandledrejection', (e) => {
  console.error('[UNHANDLED REJECTION]', e.reason)
})

function render() {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </React.StrictMode>,
  )
}

// Import before the editor persists defaults or reopens the last workspace.
if (window.__TYPECLUB_MIGRATE__ && window.api.importElectronProfile &&
    !localStorage.getItem('electron-profile-imported')) {
  window.api.importElectronProfile(true).then(() => {
    localStorage.setItem('electron-profile-imported', '1')
  }).catch(() => {
    // A missing or unreadable profile must never block startup.
    console.warn('Electron profile import failed. Retry from Settings.')
  }).finally(render)
} else {
  render()
}
