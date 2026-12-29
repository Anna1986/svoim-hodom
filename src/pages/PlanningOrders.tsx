import { planningRequestsOpen } from '../planningAvailability'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/ui'
import { useSyncState, syncNow } from '../sync'
import { isAdmin } from '../admin'
import { addOrderComment, composeOrder, deliverOrder, getOrder, listOrders, orderComments, planningCustomers, setOrderStatus, type PlanningComment, type PlanningCustomer, type PlanningOrder } from '../planning'
import { HOLIDAYS, ORDER_STATUSES, type OrderStatus } from '../planningModel'
import { formatRangeShort } from '../format'
import {CabinetIcon} from '../components/CabinetIcon'
import {PlanningOrderCard} from '../components/PlanningOrderCard'

function useOrderAccess(admin: boolean) {
  const {user,ready}=useSyncState()
  const [checked,setChecked]=useState<{uid:string;ok:boolean}|null>(null)
  useEffect(()=>{
    let live=true
    if(user && admin) void isAdmin().then(ok=>{if(live)setChecked({uid:user.id,ok})})
    return ()=>{live=false}
  },[user?.id,admin])
  return {user,ready,allowed:!!user&&(!admin||(checked?.uid===user.id&&checked.ok)),checking:!!user&&admin&&checked?.uid!==user.id}
}
function Denied({admin}:{admin:boolean}) {
  return <div className="planner-page planning-orders-page"><PageHeader title={admin?'Заказы на составление путешествий':'Мои заявки'} back="/trips" /><p className="muted">{admin?'Раздел доступен только авторизованным администраторам.':'Войдите в аккаунт, чтобы увидеть свои заявки.'}</p><Link className="btn" to="/settings">Профиль</Link></div>
}
export function PlanningOrders({admin=false}:{admin?:boolean}) {
  const {user,ready,allowed,checking}=useOrderAccess(admin)
  const [rows,setRows]=useState<PlanningOrder[]|null>(null),[customers,setCustomers]=useState<PlanningCustomer[]>([])
  const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[error,setError]=useState('')
  useEffect(()=>{
    let live=true; setRows(null);setCustomers([]);setError('')
    if(!allowed)return
    const load=()=>{void Promise.all([listOrders(admin?undefined:user!.id),admin?planningCustomers():Promise.resolve([])]).then(([orders,people])=>{if(live){setRows(orders);setCustomers(people);setError('')}}).catch(e=>{if(live)setError(e.message)})}
    load();const timer=setInterval(()=>{if(document.visibilityState==='visible'&&navigator.onLine)load()},30_000)
    window.addEventListener('focus',load);window.addEventListener('online',load)
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('online',load)}
  },[allowed,user?.id,admin])
  if(!ready||checking)return <p className="muted">Проверяю доступ…</p>
  if(!allowed)return <Denied admin={admin} />
  const prefix=admin?'/admin/orders':'/planning'
  const filtered=rows?.filter(o=>{
    const c=customers.find(c=>c.user_id===o.customer_id)
    return (!status||o.status===status)&&`${o.details.destination} ${o.details.origin} ${o.id} ${c?.name||''} ${c?.email||''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  })
  return <div className="planner-page planning-orders-page"><PageHeader title={admin?'Заказы на составление путешествий':'Мои заявки'} back={admin?'/admin':'/trips'}>
    {planningRequestsOpen&&!admin&&<Link to="/planning/new" className="btn btn-primary">Заказать план путешествия</Link>}
    </PageHeader>
    <p className="planner-intro">{admin?'Новые заявки, пожелания заказчиков и работа над путешествиями.':'Ваши пожелания, статус работы и готовое путешествие — здесь.'}</p>
    {rows&&<div className="planning-counts" aria-label="Количество заявок по статусам">{Object.entries(ORDER_STATUSES).map(([key,label])=><button key={key} aria-pressed={status===key} className={`chip ${status===key?'chip-active':''}`} onClick={()=>setStatus(status===key?'':key)}>{label}: {rows.filter(o=>o.status===key).length}</button>)}</div>}
    <div className="section planning-order-filters">
      <label className="field"><span>Поиск заявок</span><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={admin?'Направление, заказчик или номер':'Направление или номер заявки'} /></label>
      <label className="field"><span>Статус</span><select aria-label="Статус" value={status} onChange={e=>setStatus(e.target.value)}><option value="">Все статусы</option>{Object.entries(ORDER_STATUSES).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
    {!rows&&!error&&<p className="muted">Загружаю заявки…</p>}
    {filtered?.length===0&&<div className="planning-empty"><CabinetIcon name="file-text" size={32}/><p className="muted">Заявок не найдено.</p></div>}
    <div className="rows planning-order-list">{filtered?.map(o=>{
      const c=customers.find(c=>c.user_id===o.customer_id)
      return <PlanningOrderCard key={o.id} order={o} customer={admin?c:undefined} prefix={prefix}/>
    })}</div>
  </div>
}
export function PlanningOrderView({admin=false}:{admin?:boolean}) {
  const {id}=useParams(),navigate=useNavigate(),[params]=useSearchParams()
  const {user,ready,allowed,checking}=useOrderAccess(admin)
  const [order,setOrder]=useState<PlanningOrder|null|undefined>(),[comments,setComments]=useState<PlanningComment[]>([]),[customer,setCustomer]=useState<PlanningCustomer|null>(null)
  const [body,setBody]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
  async function load() {
    const o=await getOrder(id!);setOrder(o)
    if(admin&&o){const [notes,people]=await Promise.all([orderComments(o.id),planningCustomers()]);setComments(notes);setCustomer(people.find(p=>p.user_id===o.customer_id)??null)}
  }
  useEffect(()=>{setOrder(undefined);setComments([]);setCustomer(null);setError('');if(allowed&&id)void load().catch(e=>setError(e.message))},[allowed,id,user?.id])
  async function act(fn:()=>Promise<unknown>) {setBusy(true);setError('');setMessage('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  if(!ready||checking)return <p className="muted">Проверяю доступ…</p>
  if(!allowed)return <Denied admin={admin}/>
  if(!order)return <><PageHeader title="Заявка" back={admin?'/admin/orders':'/planning'}/><p className={error?'error':'muted'}>{error||(order===null?'Заявка не найдена или недоступна.':'Загружаю заявку…')}</p></>
  const d=order.details, mine=order.planner_id===user!.id
  return <div className={`planner-page planning-detail-page ${admin?'planning-admin-detail':''}`}><PageHeader title={`Заявка · ${d.destination}`} back={admin?'/admin/orders':'/planning'}/>
    {params.get('sent')&&<p className="notice" role="status">Заявка отправлена! Мы изучим пожелания. Следите за статусом в «Моих заявках».</p>}
    <div className="planning-detail-grid"><section className="section planning-request"><h2 className={'planning-status planning-status-'+order.status}>{ORDER_STATUSES[order.status]}</h2><p className="muted small planning-id">№ {order.id} · {new Date(order.created_at).toLocaleString('ru-RU')}</p>
      {admin&&customer&&<p><b>Заказчик:</b> {customer.name} · {customer.email}</p>}
      <dl className="planning-details">
        <dt>Направление</dt><dd>{d.destination}</dd><dt>Отправление</dt><dd>{d.origin}</dd>
        <dt>Даты</dt><dd>{d.startDate?formatRangeShort(d.startDate,d.endDate):'Пока не определены'} · {d.duration} дней</dd>
        <dt>Участники</dt><dd>Взрослых: {d.adults}. Детей: {d.children.length}{d.children.length?` (возраст: ${d.children.join(', ')})`:''}</dd>
        <dt>Бюджет на всех</dt><dd>{d.budget?`${new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(d.budget))} ${d.currency}`:'Уточняется'}</dd>
        <dt>Отдых</dt><dd>{d.preferences.map(p=>HOLIDAYS[p as keyof typeof HOLIDAYS]).join(', ')||'Без предпочтений'}</dd>
        <dt>Пожелания</dt><dd className="preserve-lines">{d.wishes||'Не указаны'}</dd>
      </dl>
      {!admin&&order.delivered_at&&order.trip_id&&<div className="planning-result"><h3>Ваше путешествие готово</h3><p className="muted">Откройте план, чтобы посмотреть программу и продолжить подготовку к поездке.</p><button className="btn btn-primary" disabled={busy} onClick={()=>act(async()=>{await syncNow();navigate(`/trips/${order.trip_id}`)})}>Открыть готовое путешествие</button></div>}
    </section>
    {admin&&<aside className="planning-admin-work">
      <section className="section"><h2>Работа над заказом</h2>
        <label className="field"><span>Статус заявки</span><select aria-label="Статус заявки" value={order.status} disabled={busy||!!order.delivered_at} onChange={e=>act(async()=>{await setOrderStatus(order.id,e.target.value as OrderStatus);await load();setMessage('Статус обновлён')})}>{Object.entries(ORDER_STATUSES).map(([key,label])=><option key={key} value={key} disabled={key==='ready'&&!order.delivered_at}>{label}</option>)}</select></label>
        {order.planner_id&&!mine&&<p className="muted">Путешествие составляет другой администратор. Заявка и внутренние комментарии доступны здесь.</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy||order.status==='cancelled'||!!order.planner_id&&!mine} onClick={()=>act(async()=>navigate(`/trips/${await composeOrder(order.id)}`))}>{order.trip_id?'Открыть путешествие':'Создать путешествие'}</button>
          {mine&&order.trip_id&&!order.delivered_at&&<button className="btn" disabled={busy||order.status==='cancelled'} onClick={()=>act(async()=>{await deliverOrder(order.id);await load();setMessage('Путешествие передано заказчику. Он получил доступ к редактированию и уведомление.')})}>Передать путешествие заказчику</button>}
        </div>
        {order.delivered_at?<p className="notice">Передано {new Date(order.delivered_at).toLocaleString('ru-RU')}. Используется одно путешествие; заказчик может его редактировать.</p>:<p className="muted small">Черновик доступен составителю. Добавьте билеты, проживание, события, места и бюджет привычными инструментами. Перед передачей изменения синхронизируются.</p>}
      </section>
      <section className="section"><h2>Внутренние комментарии</h2><p className="muted small">Доступны только администраторам. Заказчик их не видит.</p>
        {comments.map(c=><div className="planning-comment" key={c.id}><p className="preserve-lines">{c.body}</p><span className="muted small">{new Date(c.created_at).toLocaleString('ru-RU')}</span></div>)}
        <form className="form" onSubmit={e=>{e.preventDefault();void act(async()=>{await addOrderComment(order.id,body);setBody('');await load()})}}>
          <label className="field"><span>Комментарий администратора</span><textarea aria-label="Комментарий администратора" required maxLength={4000} value={body} onChange={e=>setBody(e.target.value)} /></label><button className="btn" disabled={busy||!body.trim()}>Добавить комментарий</button>
        </form>
      </section>
    </aside>}
    </div>
    {message&&<p className="notice" role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </div>
}
