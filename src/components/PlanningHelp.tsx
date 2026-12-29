import { planningRequestsOpen } from '../planningAvailability'
import { PlanningHelpContent } from './Welcome'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSyncState } from '../sync'
import { isAdmin } from '../admin'
import { listOrders, planningNotifications, readPlanningNotification, type PlanningNotification } from '../planning'

export function PlanningHelp() {
  const {user}=useSyncState()
  const [hasOrders,setHasOrders]=useState(false)
  const [admin,setAdmin]=useState(false)
  const [alerts,setAlerts]=useState<PlanningNotification[]>([])
  useEffect(()=>{
    setAdmin(false); setAlerts([]); setHasOrders(false)
    if(!user) return
    let live=true
    if(!planningRequestsOpen)void listOrders(user.id).then(rows=>{if(live)setHasOrders(rows.length>0)}).catch(()=>{})
    void isAdmin().then(value=>{if(live) setAdmin(value)})
    const refresh=()=>{if(navigator.onLine && document.visibilityState==='visible') void planningNotifications().then(rows=>{if(live) setAlerts(rows)}).catch(()=>{})}
    refresh(); const timer=setInterval(refresh,30_000)
    window.addEventListener('focus',refresh);window.addEventListener('online',refresh)
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh)}
  },[user?.id])
  if(!planningRequestsOpen&&!admin&&!hasOrders&&!alerts.length)return null
  return <PlanningHelpContent footer={alerts.map(alert=><Link className="banner planning-alert" key={alert.id} to={`${alert.kind==='new_order'?'/admin/orders':'/planning'}/${alert.order_id}`} onClick={()=>{void readPlanningNotification(alert.id).then(()=>setAlerts(rows=>rows.filter(r=>r.id!==alert.id))).catch(()=>{})}}>
      {alert.kind==='new_order'?'Новая заявка на план путешествия':'Ваше путешествие готово — открыть'}
    </Link>)}>
      {user && (planningRequestsOpen||hasOrders) && <Link to="/planning" className="btn">Мои заявки</Link>}
      {admin && <Link to="/admin/orders" className="btn">Заказы на составление путешествий{alerts.filter(a=>a.kind==='new_order').length ? ` · ${alerts.filter(a=>a.kind==='new_order').length}` : ''}</Link>}
    </PlanningHelpContent>

}
