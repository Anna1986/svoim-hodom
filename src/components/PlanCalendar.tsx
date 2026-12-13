import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import type {Item} from '../db'
import type {PlanEvent} from '../trip'
import {validDate} from '../day'
import {todayISO} from '../format'
import {russianDayDate} from '../dayProgram'
import {CabinetIcon,type CabinetIconName} from './CabinetIcon'
const icons:Record<string,CabinetIconName>={flight:'plane',transport:'train',hotel:'bed',car:'car',voucher:'ticket',route:'route',other:'file-text'}
const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
export function PlanCalendar({byDay,start,end,items,renderDay,selectedDate,onSelect,tripId,todayDate}:{byDay:[string,PlanEvent[]][];start:string;end:string;items:Item[];renderDay:(date:string,events:PlanEvent[])=>React.ReactNode;selectedDate?:string;onSelect?:(date:string)=>void;tripId?:string;todayDate?:string}) {
 const dates=[start,end,...byDay.map(([date])=>date)].filter(validDate).sort(),from=dates[0],to=dates.at(-1),today=todayDate||todayISO()
 const [local,setLocal]=useState(()=>from?today>=from&&today<=to!?today:from:'')
 const selected=selectedDate||local
 const [month,setMonth]=useState(()=>selected.slice(0,7)||today.slice(0,7))
 useEffect(()=>{if(validDate(selected))setMonth(selected.slice(0,7))},[selected])
 if(!from||!to)return <section className="plan-empty"><CabinetIcon name="calendar" size={32}/><h2>Пока нет дат для календаря</h2><p>Укажите период путешествия или добавьте событие с датой.</p></section>
 const choose=(date:string)=>{setLocal(date);onSelect?.(date)}
 const [year,num]=month.split('-').map(Number),first=new Date(year,num-1,1,12),offset=(first.getDay()+6)%7,total=new Date(year,num,0).getDate()
 const move=(delta:number)=>{const date=iso(new Date(year,num-1+delta,1,12));setMonth(date.slice(0,7));choose(date<from?from:date>to?to:date)}
 const stays=(date:string)=>(items.filter(i=>['hotel','car'].includes(i.category)&&validDate(i.startDate)&&validDate(i.endDate)&&i.startDate<=date&&date<=i.endDate))
 const eventDays=new Map(byDay),events=eventDays.get(selected)||[],ongoing=stays(selected).filter(i=>!events.some(e=>e.item.id===i.id))
 return <div className="cal plan-calendar">
  <section className="cal-month" aria-label="Месячный календарь">
   <div className="plan-month-nav"><button className="icon-btn" aria-label="Предыдущий месяц" disabled={month<=from.slice(0,7)} onClick={()=>move(-1)}>←</button><h2 className="cal-title" aria-live="polite">{new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'}).format(first)}</h2><button className="icon-btn" aria-label="Следующий месяц" disabled={month>=to.slice(0,7)} onClick={()=>move(1)}>→</button></div>
   <div className="cal-grid">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(w=><span className="cal-wd" key={w}>{w}</span>)}
    {Array.from({length:Math.ceil((offset+total)/7)*7},(_,n)=>{
     const number=n-offset+1;if(number<1||number>total)return <span key={'gap'+n} aria-hidden="true"/>
     const date=iso(new Date(year,num-1,number,12)),ev=eventDays.get(date)||[],inTrip=date>=(validDate(start)?start:from)&&date<=(validDate(end)?end:to)
     const cats=[...new Set([...ev.map(e=>e.item.category),...stays(date).map(i=>i.category)])].slice(0,3)
     return <button key={date} className={['cal-day',inTrip?'cal-in':'',date===selected?'cal-sel':'',date===today?'cal-today':'',ev.length?'cal-has':''].join(' ')} disabled={date<from||date>to} onClick={()=>choose(date)} aria-label={russianDayDate(date)} aria-pressed={date===selected} aria-current={date===today?'date':undefined}><span className="cal-num">{number}</span><span className="cal-icons">{cats.map(c=><CabinetIcon key={c} name={icons[c]||'file-text'} size={13}/>)}</span></button>
    })}
   </div>
   <div className="plan-calendar-legend"><span><i/>Даты путешествия</span><span><i className="is-selected"/>Выбранный день</span></div>
  </section>
  <section className="cal-details" aria-label="План выбранного дня"><div className="plan-list-heading"><h2>{russianDayDate(selected)}</h2>{tripId&&<Link className="btn btn-soft" to={`/trips/${tripId}/today?date=${selected}`}><CabinetIcon name="sun" size={18}/>Мой день</Link>}</div>
   {ongoing.map(it=><Link className="plan-stay" key={it.id} to={`/items/${it.id}`}><CabinetIcon name={it.category==='hotel'?'bed':'car'} size={22}/><span><small>{it.category==='hotel'?'Проживание':'Аренда автомобиля'}</small><strong>{it.title}</strong></span></Link>)}
   {events.length?renderDay(selected,events):!ongoing.length?<div className="plan-empty"><CabinetIcon name="sun" size={28}/><h3>День для новых впечатлений</h3><p className="muted">На этот день ничего не запланировано.</p></div>:null}
  </section>
 </div>
}
