import {useState} from 'react'
import {Link,useParams} from 'react-router-dom'
import {useLiveQuery} from 'dexie-react-hooks'
import {CATEGORY_ORDER,CATEGORIES,db,deleteItem,type Category,type Item} from '../db'
import {budgetPercent,formatMoneyTotal,formatTicketPrice,tripBudget} from '../money'
import {plural} from '../format'
import {PageHeader} from '../components/ui'
import {CabinetIcon} from '../components/CabinetIcon'
import {bookingIcons} from '../components/BookingCard'
import {BudgetSummary} from '../components/BudgetSummary'
import {useTripAccess} from '../members'

export default function TripBudget(){
 const {id}=useParams(),trip=useLiveQuery(async()=>(await db.trips.get(id!))??null,[id])
 const items=useLiveQuery(()=>db.items.where('tripId').equals(id!).toArray(),[id]),access=useTripAccess(id)
 const [busy,setBusy]=useState(''),[error,setError]=useState('')
 if(trip===undefined||items===undefined)return <p className="muted" role="status">Загружаем бюджет…</p>
 if(!trip||trip.trashedAt)return <section className="cabinet-empty"><CabinetIcon name="wallet" size={36}/><h1>{trip?'Поездка в корзине.':'Поездка не найдена.'}</h1><Link to={trip?'/settings/trash':'/trips'} className="btn">{trip?'Открыть корзину':'К поездкам'}</Link></section>
 const budget=tripBudget(trip.id,items),groups=[...budget.groups].sort((a,b)=>CATEGORY_ORDER.indexOf(a.category as Category)-CATEGORY_ORDER.indexOf(b.category as Category))
 async function remove(item:Item){
  if(!access.canEdit||busy||!window.confirm(`Удалить «${item.title}» вместе с файлами?`))return
  setBusy(item.id);setError('')
  try{const current=await db.trips.get(id!);if(!current||current.trashedAt)throw new Error();await deleteItem(item.id)}catch{setError('Не получилось удалить расход. Попробуйте ещё раз.')}finally{setBusy('')}
 }
 return <div className="trip-budget-page">
  <PageHeader title="Бюджет" back={`/trips/${trip.id}`} backLabel={`← ${trip.title}`}>{access.canEdit&&<Link to={`/trips/${trip.id}/items/new?category=other&from=budget`} className="btn btn-primary"><CabinetIcon name="plus" size={18}/>Добавить расход</Link>}</PageHeader>
  <BudgetSummary key={trip.id} trip={trip} totals={budget.totals} canEdit={access.canEdit} missingCount={budget.missingCount}/>
  {error&&<p className="error" role="alert">{error}</p>}
  <section className="budget-breakdown" aria-label="Расходы по категориям"><div className="budget-breakdown-heading"><h2>Расходы по категориям</h2><p className="muted small">Жильё — один раз за весь период. Доли — в каждой валюте отдельно.</p></div>
   {!groups.length?<div className="budget-empty"><CabinetIcon name="wallet" size={32}/><h3>Расходов пока нет</h3><p className="muted">Добавьте стоимость билетов, проживания и мероприятий или внесите расход вручную.</p></div>:groups.map(group=>{
    const category=group.category as Category,icon=bookingIcons[category]||'file-text'
    return <details className="budget-category" key={category}><summary><div className="budget-category-title"><CabinetIcon name={icon} size={24}/><h3>{CATEGORIES[category]?.label??'Другое'}<small>{group.items.length} {plural(group.items.length,'запись','записи','записей')}</small></h3></div>
     <div className="budget-category-totals">{group.totals.length?group.totals.map(total=>{
      const percent=budgetPercent(total.amountMinor,budget.totals.find(t=>t.currency===total.currency)!.amountMinor)
      return <div key={total.currency}><div className="budget-category-amount"><strong>{formatMoneyTotal(total)}</strong><small>{percent}% · {total.currency}</small></div><progress value={percent} max={100} aria-label={`${CATEGORIES[category]?.label??'Другое'}: доля в ${total.currency}`}/></div>
     }):<span className="muted small">Стоимость не указана</span>}</div></summary>
     <ul className="budget-items">{group.items.map(item=><li key={item.id}><div className="budget-item"><Link to={`/items/${item.id}`} className="budget-item-name">{item.title}<span className="row-sub">{item.category==='hotel'?'За весь период проживания':'Подробнее'}</span></Link><span className="budget-item-price">{formatTicketPrice(item.ticketPrice)||'Не указана'}</span></div>{access.canEdit&&<div className="budget-item-actions"><Link className="btn" to={`/items/${item.id}/edit`}>Изменить</Link><button className="icon-btn" disabled={!!busy} aria-label={`Удалить расход «${item.title}»`} onClick={()=>void remove(item)}><CabinetIcon name="trash" size={18}/></button></div>}</li>)}</ul>
    </details>
   })}
  </section>
 </div>
}
