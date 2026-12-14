import { lazy,Suspense,useState } from 'react'
import { Link } from 'react-router-dom'
import type {Trip,Item} from '../db'
import type {PlanEvent} from '../trip'
import { tripDays,initialDay,calendarDate,dayPosition,validDate } from '../day'
import { formatRangeShort } from '../format'
import { russianDayDate } from '../dayProgram'
import { PageHeader } from './ui'
import { CabinetIcon } from './CabinetIcon'
import { PlanCalendar } from './PlanCalendar'
const TripMap=lazy(()=>import('./TripMap'))
export function TripPlanWorkspace({trip,items,byDay,view,onView,canEdit,renderDay}:{trip:Trip;items:Item[];byDay:[string,PlanEvent[]][];view:'list'|'calendar'|'map';onView:(view:'list'|'calendar'|'map')=>void;canEdit:boolean;renderDay:(date:string,events:PlanEvent[])=>React.ReactNode}) {
 const today=calendarDate(Date.now(),trip.timeZone),days=[...new Set([...tripDays(trip,byDay.map(([date])=>date),today),...byDay.map(([date])=>date).filter(validDate)])].sort()
 const [chosen,setChosen]=useState(()=>view==='map'?'all':initialDay(days,today))
 const selected=chosen==='all'?initialDay(days,today):days.includes(chosen)?chosen:initialDay(days,today)
 const choose=(day:string)=>setChosen(day)
 const root=`/trips/${trip.id}`
 return <div className="plan-workspace">
  <PageHeader title={view==='map'?'Карта путешествия':view==='calendar'?'Календарь путешествия':'План путешествия'} back={root} backLabel={`← ${trip.title}`}>{canEdit&&<Link className="btn btn-primary" to={root+'/add'+(view==='calendar'||chosen!=='all'?'?date='+selected:'')}><CabinetIcon name="plus" size={18}/>Добавить событие</Link>}</PageHeader>
  <p className="plan-period">{formatRangeShort(trip.startDate,trip.endDate)||'Даты поездки пока не указаны'}</p>
  <nav className="plan-view-nav" aria-label="Вид плана">{([['list','route','По дням'],['map','map','Карта'],['calendar','calendar','Календарь']] as const).map(([v,icon,label])=><button key={v} className={view===v?'active':''} aria-pressed={view===v} onClick={()=>onView(v)}><CabinetIcon name={icon} size={20}/>{label}</button>)}</nav>
  {view!=='list'&&<div className="plan-day-strip" aria-label="Дни путешествия">
   {view==='map'&&<button className={chosen==='all'?'active':''} aria-pressed={chosen==='all'} onClick={()=>choose('all')}><CabinetIcon name="route" size={18}/><span>Весь маршрут</span></button>}
   {days.map(date=><button key={date} className={(chosen!=='all'&&date===selected)||(view==='calendar'&&date===selected)?'active':''} aria-pressed={date===selected&&(chosen!=='all'||view==='calendar')} aria-label={russianDayDate(date)} onClick={()=>choose(date)}><strong>{new Intl.DateTimeFormat('ru',{day:'numeric',month:'short'}).format(new Date(date+'T12:00:00'))}</strong><small>{new Intl.DateTimeFormat('ru',{weekday:'short'}).format(new Date(date+'T12:00:00'))}{date===today?' · Сегодня':''}</small></button>)}
  </div>}
  {view==='map'?<Suspense fallback={<p role="status">Загружаем карту…</p>}><TripMap trip={trip} items={items} day={chosen==='all'?'all':selected} canEdit={canEdit}/></Suspense>:view==='calendar'?<PlanCalendar byDay={byDay} start={trip.startDate} end={trip.endDate} items={items} selectedDate={selected} onSelect={choose} tripId={trip.id} todayDate={today} renderDay={renderDay}/>:<div className="plan-list-surface">{byDay.length?byDay.map(([date,events])=><section key={date}><div className="plan-list-heading"><h2>{russianDayDate(date)}</h2><Link to={root+'/today?date='+date}>Мой день</Link></div>{renderDay(date,events)}</section>):<p className="muted">Добавьте события с датами — здесь появится план по дням.</p>}</div>}
  {view==='map'&&chosen!=='all'&&<div className="plan-day-footer"><span>{dayPosition(trip,selected)||russianDayDate(selected)}</span><Link className="btn btn-soft" to={root+'/today?date='+selected}><CabinetIcon name="sun" size={18}/>Мой день</Link></div>}
 </div>
}
