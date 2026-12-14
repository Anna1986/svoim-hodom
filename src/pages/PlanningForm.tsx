import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader } from '../components/ui'
import { AccountSection } from '../components/Account'
import { useSyncState } from '../sync'
import { emptyPlanningDetails, HOLIDAYS, inclusiveDuration, ORDER_CURRENCIES, planningProblem, type PlanningDetails } from '../planningModel'
import { submitOrder } from '../planning'
import { DESTINATIONS } from '../destinations'
import {CabinetIcon} from '../components/CabinetIcon'
interface Draft { id: string; details: PlanningDetails }
const GUEST_KEY='planning:draft:guest'
function loadDraft(uid?: string): Draft {
  try {
    const text=localStorage.getItem(uid?`planning:draft:${uid}`:GUEST_KEY) || localStorage.getItem(GUEST_KEY)
    if(text) {const d=JSON.parse(text); if(d.id && d.details && typeof d.details.destination==='string' && Array.isArray(d.details.children)) return d}
  } catch { /* start a clean form if this browser storage is unavailable */ }
  return {id:crypto.randomUUID(),details:emptyPlanningDetails()}
}
export default function PlanningForm() {
  const {user,ready}=useSyncState()
  const navigate=useNavigate()
  const [draft,setDraft]=useState<Draft>(()=>loadDraft(user?.id))
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[storageError,setStorageError]=useState('')
  const key=user?`planning:draft:${user.id}`:GUEST_KEY
  useEffect(()=>{
    // Keep an anonymous form intact through login/registration. Never auto-send it.
    if(user) {
      try {
        const guest=localStorage.getItem(GUEST_KEY)
        if(guest) {
          const parsed=JSON.parse(guest), d=parsed.details
          const meaningful=d&&(d.destination||d.origin||d.wishes||d.startDate||d.endDate||d.budget||d.children?.length||d.preferences?.length||d.adults!==1||d.duration!==7)
          if(meaningful){localStorage.setItem(key,guest);setDraft(parsed)}
          localStorage.removeItem(GUEST_KEY)
        }
        else setDraft(loadDraft(user.id))
      } catch {setStorageError('Браузер не смог сохранить черновик. Не закрывайте страницу до отправки.')}
    }
  },[user?.id])
  useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(draft));setStorageError('')}catch{setStorageError('Браузер не смог сохранить черновик. Не закрывайте страницу до отправки.')}},[key,draft])
  const d=draft.details
  function patch(changes: Partial<PlanningDetails>) {setDraft(value=>({...value,details:{...value.details,...changes}}))}
  function dates(startDate: string,endDate: string) {patch({startDate,endDate,...(inclusiveDuration(startDate,endDate)?{duration:inclusiveDuration(startDate,endDate)!}:{})})}
  async function send(e: FormEvent) {
    e.preventDefault();setError('')
    const invalid=planningProblem(d);if(invalid)return setError(invalid)
    if(!user)return setError('Войдите или зарегистрируйтесь ниже. Заполненная форма сохранена.')
    if(!navigator.onLine)return setError('Для отправки нужен интернет. Черновик формы сохранён.')
    setBusy(true)
    try {const order=await submitOrder(draft.id,d);try{localStorage.removeItem(key)}catch{};navigate(`/planning/${order.id}?sent=1`)}catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <div className="planner-page planning-form-page"><PageHeader title="Заказать план путешествия" back="/trips" />
    <p className="planner-intro">Расскажите о поездке. После отправки заявка появится в разделе «Мои заявки».</p>
    {storageError && <p className="error">{storageError}</p>}
    <form className="form planning-form" onSubmit={send} noValidate>
      <section className="planning-form-block"><h2><CabinetIcon name="map-pin" size={22}/>Направление и даты</h2>
      <div className="field-row"><label className="field"><span>Желаемое направление</span><input required maxLength={200} list="planning-destinations" value={d.destination} onChange={e=>patch({destination:e.target.value})} /></label>
      <datalist id="planning-destinations">{DESTINATIONS.map(v=><option key={v.code} value={`${v.city}, ${v.country}`} />)}</datalist>
      <label className="field"><span>Город отправления</span><input required maxLength={120} value={d.origin} onChange={e=>patch({origin:e.target.value})} /></label></div>
      <div className="field-row">
        <label className="field"><span>Дата начала</span><input type="date" value={d.startDate} onChange={e=>dates(e.target.value,d.endDate)} /></label>
        <label className="field"><span>Дата окончания</span><input type="date" min={d.startDate} value={d.endDate} onChange={e=>dates(d.startDate,e.target.value)} /></label>
      </div>
      <p className="muted small">Если даты ещё неизвестны, укажите только продолжительность.</p>
      <label className="field"><span>Продолжительность, дней</span><input type="number" min={1} max={365} value={d.duration||''} onChange={e=>patch({duration:Number(e.target.value),...(d.startDate&&d.endDate?{endDate:''}:{})})} /></label>
      </section>
      <section className="planning-form-block"><h2><CabinetIcon name="users" size={22}/>Путешественники</h2>
      <div className="field-row">
        <label className="field"><span>Взрослых</span><input type="number" min={1} max={20} value={d.adults||''} onChange={e=>patch({adults:Number(e.target.value)})} /></label>
        <label className="field"><span>Детей</span><input type="number" min={0} max={20} value={d.children.length} onChange={e=>{const n=Math.max(0,Math.min(20,Number(e.target.value)||0));patch({children:Array.from({length:n},(_,i)=>d.children[i]??-1)})}} /></label>
      </div>
      {d.children.map((age,i)=><label className="field" key={i}><span>Возраст ребёнка {i+1}, лет</span><input type="number" min={0} max={17} value={age<0?'':age} onChange={e=>patch({children:d.children.map((a,j)=>j===i?(e.target.value===''?-1:Number(e.target.value)):a)})} /></label>)}
      </section>
      <section className="planning-form-block"><h2><CabinetIcon name="wallet" size={22}/>Бюджет поездки</h2>
      <div className="planning-budget">
        <label className="planning-budget-title" htmlFor="planning-budget-amount">Ориентировочный бюджет на всех</label>
        <div className="planning-budget-fields">
          <input id="planning-budget-amount" inputMode="decimal" aria-describedby="planning-budget-help" value={d.budget} onChange={e=>patch({budget:e.target.value.replace(',','.')})} placeholder="Например, 150 000" />
          <select aria-label="Валюта" value={d.currency} onChange={e=>patch({currency:e.target.value})}>{ORDER_CURRENCIES.map(c=><option key={c}>{c}</option>)}</select>
        </div>
        <p id="planning-budget-help" className="muted small">Если бюджет пока неизвестен, оставьте поле пустым</p>
      </div>
      </section>
      <section className="planning-form-block"><h2><CabinetIcon name="sun" size={22}/>Интересы и предпочтения</h2>
      <fieldset className="planning-preferences"><legend>Предпочтения по видам отдыха</legend>{Object.entries(HOLIDAYS).map(([key,label])=><label key={key}><input type="checkbox" checked={d.preferences.includes(key)} onChange={e=>patch({preferences:e.target.checked?[...d.preferences,key]:d.preferences.filter(p=>p!==key)})} /> {label}</label>)}</fieldset>
      </section>
      <section className="planning-form-block"><h2><CabinetIcon name="file-text" size={22}/>Дополнительные пожелания</h2>
      <label className="field"><span>Дополнительные пожелания</span><textarea aria-label="Дополнительные пожелания" rows={4} maxLength={4000} value={d.wishes} onChange={e=>patch({wishes:e.target.value})} /></label>
      </section>
      <div className="planning-submit">
      {error && <div className="error" role="alert">{error}</div>}
      <button className="btn btn-primary" disabled={busy||!ready}>{busy?'Отправляю…':'Отправить заявку'}</button>
      <Link to="/planning" className="btn">Мои заявки</Link>
      </div>
    </form>
    {!user && <><p className="notice">Для отправки войдите или зарегистрируйтесь. Заполненная форма сохранится; после входа нажмите «Отправить заявку».</p><AccountSection /></>}
  </div>
}
