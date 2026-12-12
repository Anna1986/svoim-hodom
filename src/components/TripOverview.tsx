import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Trip, Item } from '../db'
import type { TripAccess } from '../members'
import { buildPlan } from '../trip'
import { eventPlace, nextTripEvent } from '../day'
import { formatRangeShort, formatShort } from '../format'
import { IconCalendar, IconCompass, IconSuitcase } from './navigationIcons'
import { IconBack, IconList } from './icons'
import { TripPhoto } from './TripPhoto'
import { TripPeoplePreview } from './TripPeoplePreview'

export function TripOverview({trip,items,access,onMembers,onShare}: {trip:Trip;items:Item[];access:TripAccess;onMembers:()=>void;onShare:()=>void}) {
  const [now,setNow]=useState(Date.now())
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60_000);return()=>clearInterval(timer)},[])
  const plan=buildPlan(items)
  const next=nextTripEvent(trip,plan.byDay,items,now)
  const root=`/trips/${trip.id}`
  return <div className="cabinet-overview">
    <div className="cabinet-overview-toolbar"><Link to="/trips" className="link"><IconBack size={18}/>Мои путешествия</Link>
      {!access.shared&&!trip.planningDraft&&<button className="btn" onClick={onShare}>Поделиться</button>}</div>
    <header className="cabinet-trip-header">
      <div><h1>{trip.title}</h1>{trip.destination&&<p className="cabinet-trip-destination">{trip.destination}</p>}
        <p className="cabinet-dates"><IconCalendar size={20}/>{formatRangeShort(trip.startDate,trip.endDate)||'Даты пока не указаны'}</p>
        {access.shared&&<p className="cabinet-access-note">Общая поездка · {access.canEdit?'можно редактировать':'только просмотр'}</p>}
      </div>
      <TripPhoto trip={trip}/>
    </header>
    <div className="cabinet-overview-grid">
      <section className="cabinet-next" aria-label="Ближайшее событие поездки">
        <div className="cabinet-section-heading"><h2>{next?.kind==='current'?'Сейчас':'Ближайшее событие'}</h2><Link to={root+'/today'} className="link">Мой день</Link></div>
        {next?<>
          <p className="cabinet-next-date">{formatShort(next.event.date)}{next.event.time&&` · ${next.event.time}`}{next.event.timeEnd&&`–${next.event.timeEnd}`}{next.kind==='schedule'&&' · по расписанию'}</p>
          <Link className="cabinet-next-title" to={`/items/${next.event.item.id}`}>{next.event.item.title}</Link>
          {eventPlace(next.event).text&&<p className="muted">{eventPlace(next.event).text}</p>}
        </>:<p className="muted">{items.length?'Предстоящих событий с датой пока нет.':'Добавьте билеты, жильё и события — здесь появится ближайший пункт плана.'}</p>}
        <Link className="cabinet-next-program" to={root+'?tab=plan'}>Весь план поездки</Link>
      </section>
      {trip.planningDraft?<section className="cabinet-people"><h2>Черновик плана</h2><p className="muted">Путешествие доступно составителю до передачи заказчику.</p></section>:<TripPeoplePreview tripId={trip.id} access={access} onOpen={onMembers}/>}
    </div>
    <nav className="cabinet-shortcuts" aria-label="Быстрые ссылки путешествия">
      <Link to={root+'/today'}><IconCalendar size={24}/><span>Мой день</span></Link>
      <Link to={root+'?tab=plan&view=map'}><IconCompass size={24}/><span>Карта</span></Link>
      <Link to={root+'?tab=plan&view=calendar'}><IconCalendar size={24}/><span>Календарь</span></Link>
      <Link to={root+'/budget'}><IconList size={24}/><span>Бюджет</span></Link>
      <Link to={root+'?tab=packing'}><IconSuitcase size={24}/><span>Взять с собой</span></Link>
    </nav>
  </div>
}
