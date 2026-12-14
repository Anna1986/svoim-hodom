import {useState,type FormEvent} from 'react'
import {db,type Trip} from '../db'
import {CURRENCIES,isCurrency,budgetUsage,formatBudgetBalance,formatMoneyTotal,parseTicketPrice,priceInput,type Currency,type MoneyTotal,type TicketPrice} from '../money'
import {CabinetIcon} from './CabinetIcon'

function BudgetLimitForm({trip,onClose}:{trip:Trip;onClose:()=>void}) {
 const [amount,setAmount]=useState(priceInput(trip.budgetLimit)),[currency,setCurrency]=useState<Currency>(trip.budgetLimit&&isCurrency(trip.budgetLimit.currency)?trip.budgetLimit.currency:'RUB')
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 async function save(e:FormEvent){
  e.preventDefault();if(busy)return
  setError('')
  let budgetLimit:TicketPrice|undefined
  try{budgetLimit=parseTicketPrice(amount,currency)}catch(e){setError((e as Error).message);return}
  setBusy(true)
  try{
   await db.transaction('rw',db.trips,async()=>{
    const current=await db.trips.get(trip.id)
    if(!current||current.trashedAt)throw new Error('Поездка недоступна.')
    await db.trips.update(trip.id,{budgetLimit,updatedAt:Date.now()})
   });onClose()
  }catch{setError('Не получилось сохранить бюджет. Попробуйте ещё раз.')}finally{setBusy(false)}
 }
 return <form className="budget-limit-form" aria-label="Плановый бюджет" onSubmit={e=>void save(e)}>
  <div className="budget-limit-fields"><label>Общий бюджет<input autoFocus inputMode="decimal" autoComplete="off" placeholder="Например, 150 000" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Валюта<select aria-label="Валюта" value={currency} onChange={e=>setCurrency(e.target.value as Currency)}>{Object.entries(CURRENCIES).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label></div>
  <p className="muted small">Оставьте сумму пустой, чтобы убрать лимит. Расходы сохранятся.</p>
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="form-actions"><button className="btn btn-primary" disabled={busy}>{busy?'Сохраняем…':'Сохранить бюджет'}</button><button type="button" className="btn" disabled={busy} onClick={onClose}>Отмена</button></div>
 </form>
}
export function BudgetSummary({trip,totals,canEdit,missingCount}:{trip:Trip;totals:MoneyTotal[];canEdit:boolean;missingCount:number}){
 const [editing,setEditing]=useState(false),usage=budgetUsage(trip.budgetLimit,totals)
 const amount=(value:bigint)=>formatBudgetBalance({amountMinor:value,currency:usage!.currency})
 const other=usage?totals.filter(t=>t.currency!==usage.currency):[]
 return <section className="budget-overview" aria-label="Обзор бюджета">
  <div className="budget-overview-heading"><h2>Бюджет путешествия</h2>{canEdit&&<button className="link-btn" onClick={()=>setEditing(v=>!v)} aria-expanded={editing}>{editing?'Закрыть':usage?'Изменить бюджет':'Задать бюджет'}</button>}</div>
  <dl className="budget-metrics">
   <div><dt>Общий бюджет</dt><dd data-budget="planned">{usage?amount(usage.planned):<span className="budget-unset">Не задан</span>}</dd></div>
   <div><dt>Учтённые расходы</dt><dd data-budget="spent">{usage?amount(usage.spent):totals.length?totals.map(t=><span key={t.currency}>{formatMoneyTotal(t)}</span>):'—'}</dd></div>
   <div className={usage?.exceeded?'budget-exceeded':''}><dt>{usage?.exceeded?'Перерасход':'Остаток бюджета'}</dt><dd data-budget="remaining">{usage?amount(usage.remaining<0n?-usage.remaining:usage.remaining):'—'}</dd></div>
  </dl>
  <div className={'budget-utilization'+(usage?.exceeded?' budget-exceeded':'')}>
   <progress value={usage?.progress??0} max={100} aria-label="Использование бюджета"/>
   <div><span>{usage?usage.exceeded?'Бюджет превышен':'Учтено от бюджета':'Задайте бюджет, чтобы видеть остаток'}</span>{usage&&<strong>{usage.planned===0n?'Лимит — 0':`${usage.percent}%`}</strong>}</div>
  </div>
  {usage&&other.length>0&&<p className="budget-other-currencies">Отдельно: {other.map(t=>formatMoneyTotal(t)).join(' · ')}. Не вычитаются из бюджета в {usage.currency}.</p>}
  {!usage&&totals.length>1&&<p className="muted small">Валюты показаны отдельно, без пересчёта по курсу.</p>}
  {missingCount>0&&<p className="budget-missing">Без указанной стоимости: {missingCount}. Эти записи не включены в итог.</p>}
  {editing&&canEdit&&<BudgetLimitForm trip={trip} onClose={()=>setEditing(false)}/>}
  <p className="budget-accounting-note"><CabinetIcon name="file-text" size={16}/>Стоимость из записей поездки. Оплата отдельно не отслеживается.</p>
 </section>
}
