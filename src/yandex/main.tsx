import { planningRequestsOpen } from '../planningAvailability'
import '../styles.css'
import '../design-system.css'
import '../cabinet.css'
import '../my-day.css'
import '../bookings.css'
import '../trip-plan.css'
import '../budget-packing.css'
import '../planner.css'
import {createRoot} from 'react-dom/client'
import Compare from './Review'
import Offline from './Offline'
import {HashRouter,Navigate,useLocation} from 'react-router-dom'
import Password from './password'
import {useSyncState} from './sync'
import App from '../App'
import {requestPersistentStorage} from '../db'

import {PublicHome} from '../components/PublicHome'
import {AppNavigation} from '../components/AppNavigation'
import {PageHeader} from '../components/ui'
const live=typeof __YANDEX_LIVE__!=='undefined'&&__YANDEX_LIVE__
function Gate(){
  const s=useSyncState()
  const route=useLocation()
  if(!planningRequestsOpen&&/^\/planning\/new\/*$/i.test(route.pathname))return <Navigate to="/trips" replace/>
  const home=['/','/trips'].includes(route.pathname)
  if(live)document.querySelector('meta[name=robots]')?.setAttribute('content',home&&!s.user?'index, follow':'noindex, nofollow')
  if(live&&home&&!s.user&&!s.error)return <PublicHome analytics={false}/>
  if(!s.ready) return <p className="route-loading" role="status">Загружаем путешествия…</p>
  if(live&&!s.user)return <div className="app route-shell">
    <AppNavigation pathname={route.pathname} search={route.search}/>
    <main className="main route-main" id="main-content" tabIndex={-1}>
      <PageHeader title="Вход и настройки"/>
      {s.error ? <section className="section"><p role="alert">{s.error}</p><button className="btn" onClick={()=>location.reload()}>Войти снова</button></section> : <Password/>}
      <Offline/>
    </main>
  </div>
  if(!s.user) return <main className="main">
    {s.error ? <section className="section"><p role="alert">{s.error}</p><button className="btn" onClick={()=>location.reload()}>Войти снова</button></section> : <><Password/><Offline/></>}
  </main>
  return <><App/>{route.pathname==='/settings'&&<div className="main"><Offline/></div>}{s.conflict&&<div className="main"><Compare/></div>}{s.error && <p className="notice" role="alert">{s.error}</p>}</>
}
// Reject invalid files before the form commits an unsendable journal entry.
// JSON backups have their own integrity and size validation.
document.addEventListener('change',event=>{
  const input=event.target
  if (!(input instanceof HTMLInputElement) || input.type!=='file' || input.accept.includes('application/json')) return
  if ([...(input.files??[])].some(f=>!f.size || f.size>1792*1024 || f.name.length>512)) {
    event.stopPropagation()
    input.value=''
    window.alert('Выберите непустой файл до 1,75 МиБ с названием до 512 символов.')
  }
},true)
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
void requestPersistentStorage()
if('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(()=>{})
createRoot(document.getElementById('root')!).render(<HashRouter><Gate/></HashRouter>)
