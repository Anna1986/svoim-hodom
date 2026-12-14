import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { requestPersistentStorage } from './db'
import { initSync } from './sync'
import { handleAuthRedirect } from './supabase'
import { trackVisit, watchSupport } from './admin'
import './styles.css'
import './design-system.css'
import './cabinet.css'
import './my-day.css'
import './bookings.css'
import './trip-plan.css'
import './budget-packing.css'
import './planner.css'

// Ссылки из писем (сброс пароля, подтверждение почты) — до отрисовки приложения
handleAuthRedirect()
requestPersistentStorage()
initSync()
trackVisit()
watchSupport()

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
