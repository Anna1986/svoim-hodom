import { useEffect, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { getAnalyticsConsent, observeAnalyticsRoute, setAnalyticsConsent, subscribeAnalytics } from '../analytics'
export function useAnalyticsRoute(){
  const {pathname,key}=useLocation()
  useEffect(()=>observeAnalyticsRoute(pathname,key),[pathname,key])
}
function useConsent(){return useSyncExternalStore(subscribeAnalytics,getAnalyticsConsent,()=> 'unknown' as const)}
const explanation='Метрика получает обезличенные названия экранов и успешных действий, разрешённые источники переходов и технические данные браузера. Яндекс также видит IP-адрес соединения и может использовать технические cookies. Счётчик изолирован от данных поездок, форм и документов. Вебвизор, карта кликов и автоматический сбор ссылок выключены. Выбор можно изменить в профиле.'
export function AnalyticsConsent(){
  const consent=useConsent()
  if(consent!=='unknown')return null
  return <section className="section analytics-consent" aria-label="Согласие на аналитику">
    <p><b>Помогите улучшать «Своим ходом»</b></p>
    <p className="muted small">С вашего согласия подключим Яндекс Метрику для статистики посещений и успешных действий. Данные ваших поездок не передаются.</p>
    <details className="muted small"><summary>Подробнее о данных</summary><p>{explanation}</p><a href="https://yandex.ru/legal/metrica_termsofuse/" target="_blank" rel="noopener noreferrer">Условия Яндекс Метрики</a></details>
    <div className="form-actions">
      <button className="btn btn-primary" onClick={()=>setAnalyticsConsent('granted')}>Разрешить аналитику</button>
      <button className="btn" onClick={()=>setAnalyticsConsent('denied')}>Без аналитики</button>
    </div>
  </section>
}
export function AnalyticsSettings(){
  const consent=useConsent()
  return <section className="section"><h2>Аналитика и конфиденциальность</h2><p className="muted small">{explanation}</p>
    <p>Аналитика {consent==='granted'?'разрешена':consent==='denied'?'выключена':'ожидает вашего согласия'}.</p>
    <div className="form-actions"><button className="btn" disabled={consent==='granted'} onClick={()=>setAnalyticsConsent('granted')}>Разрешить аналитику</button><button className="btn" disabled={consent==='denied'} onClick={()=>setAnalyticsConsent('denied')}>Отключить аналитику</button></div>
    <p className="muted small"><a href="https://yandex.ru/legal/metrica_termsofuse/" target="_blank" rel="noopener noreferrer">Условия Яндекс Метрики</a></p>
  </section>
}
