import { AnalyticsNotice, explanation } from './AnalyticsNotice'
import { useEffect, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { getAnalyticsConsent, observeAnalyticsRoute, setAnalyticsConsent, subscribeAnalytics } from '../analytics'
export function useAnalyticsRoute(){
  const {pathname,key}=useLocation()
  useEffect(()=>observeAnalyticsRoute(pathname,key),[pathname,key])
}
function useConsent(){return useSyncExternalStore(subscribeAnalytics,getAnalyticsConsent,()=> 'unknown' as const)}
export function AnalyticsConsent(){
  const consent=useConsent()
  if(consent!=='unknown')return null
  return <AnalyticsNotice onGrant={()=>setAnalyticsConsent('granted')} onDeny={()=>setAnalyticsConsent('denied')} />
}

export function AnalyticsSettings(){
  const consent=useConsent()
  return <section className="section"><h2>Аналитика и конфиденциальность</h2><p className="muted small">{explanation}</p>
    <p>Аналитика {consent==='granted'?'разрешена':consent==='denied'?'выключена':'ожидает вашего согласия'}.</p>
    <div className="form-actions"><button className="btn" disabled={consent==='granted'} onClick={()=>setAnalyticsConsent('granted')}>Разрешить аналитику</button><button className="btn" disabled={consent==='denied'} onClick={()=>setAnalyticsConsent('denied')}>Отключить аналитику</button></div>
    <p className="muted small"><a href="https://yandex.ru/legal/metrica_termsofuse/" target="_blank" rel="noopener noreferrer">Условия Яндекс Метрики</a></p>
  </section>
}
