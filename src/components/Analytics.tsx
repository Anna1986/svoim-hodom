import { AnalyticsNotice } from './AnalyticsNotice'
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
  return <section className="section analytics-settings"><h2>Аналитика и конфиденциальность</h2>
    <p className="muted small">Обезличенная статистика помогает улучшать приложение. Билеты, документы и данные поездок не передаются. Вебвизор выключен.</p>
    <label className="analytics-toggle"><span>Яндекс Метрика</span><input type="checkbox" role="switch" aria-label="Яндекс Метрика" checked={consent==='granted'} onChange={e=>setAnalyticsConsent(e.target.checked?'granted':'denied')}/></label>
    <p className="muted small"><a href="https://yandex.ru/legal/confidential/" target="_blank" rel="noopener noreferrer">Условия конфиденциальности</a></p>
  </section>
}
