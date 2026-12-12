import { useEffect, useRef, useState } from 'react'
import { formatDay } from '../format'
import { russianDayDate } from '../dayProgram'
import { CabinetIcon } from './CabinetIcon'

/** Calendar controls only select existing plan days; no date/model conversion. */
export function DayDatePicker({days,selected,today,onChoose}:{days:string[];selected:string;today:string;onChoose:(date:string)=>void}) {
  const ref=useRef<HTMLDetailsElement>(null)
  const [month,setMonth]=useState(selected.slice(0,7))
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(ref.current&&!ref.current.contains(e.target as Node))ref.current.open=false}
    document.addEventListener('pointerdown',outside)
    return()=>document.removeEventListener('pointerdown',outside)
  },[])
  const year=Number(month.slice(0,4)),monthNumber=Number(month.slice(5,7))
  const first=new Date(year,monthNumber-1,1,12),offset=(first.getDay()+6)%7
  const total=new Date(year,monthNumber,0,12).getDate()
  const move=(delta:number)=>{const d=new Date(year,monthNumber-1+delta,1,12);setMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)}
  const close=()=>{if(ref.current){ref.current.open=false;ref.current.querySelector('summary')?.focus()}}
  return <details className="day-calendar-picker" ref={ref} onToggle={e=>{if(e.currentTarget.open)setMonth(selected.slice(0,7))}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();close()}}}>
    <summary aria-label={`Выбрать дату: ${russianDayDate(selected)}`}><CabinetIcon name="calendar" size={20}/>{russianDayDate(selected)}</summary>
    <div className="day-calendar-panel" role="group" aria-label="Календарь дней путешествия">
      <div className="day-calendar-month"><button className="icon-btn" type="button" aria-label="Предыдущий месяц" disabled={month<=days[0].slice(0,7)} onClick={()=>move(-1)}>←</button><strong aria-live="polite">{new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'}).format(first)}</strong><button className="icon-btn" type="button" aria-label="Следующий месяц" disabled={month>=days[days.length-1].slice(0,7)} onClick={()=>move(1)}>→</button></div>
      <div className="day-calendar-grid">
        {['пн','вт','ср','чт','пт','сб','вс'].map(day=><span className="day-calendar-weekday" key={day}>{day}</span>)}
        {Array.from({length:offset},(_,i)=><span key={'gap'+i} aria-hidden="true"/>)}
        {Array.from({length:total},(_,i)=>{const date=`${month}-${String(i+1).padStart(2,'0')}`;return <button key={date} type="button" disabled={!days.includes(date)} aria-label={formatDay(date)} aria-pressed={date===selected} aria-current={date===today?'date':undefined} onClick={()=>{onChoose(date);close()}}>{i+1}</button>})}
      </div>
    </div>
  </details>
}
