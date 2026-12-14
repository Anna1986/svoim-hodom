import { CabinetIcon } from './CabinetIcon'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Trip, Item } from '../db'
import type { TripAccess } from '../members'
import { buildPlan } from '../trip'
import { eventPlace, nextTripEvent } from '../day'
import { formatRangeShort, formatShort } from '../format'
import { IconCalendar } from './navigationIcons'
import { IconBack } from './icons'
import { TripPhoto } from './TripPhoto'
import { TripPeoplePreview } from './TripPeoplePreview'

export function TripOverview({trip,items,access,onMembers,actions}: {trip:Trip;items:Item[];access:TripAccess;onMembers:()=>void;actions?:React.ReactNode}) {
  const [now,setNow]=useState(Date.now())
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60_000);return()=>clearInterval(timer)},[])
  const plan=buildPlan(items)
  const next=nextTripEvent(trip,plan.byDay,items,now)
  const root=`/trips/${trip.id}`
  return <div className="cabinet-overview">
    <div className="cabinet-overview-toolbar"><Link to="/trips" className="link"><IconBack size={18}/>Мои путешествия</Link>
      <div className="cabinet-overview-actions">{!access.shared&&!trip.planningDraft&&<button className="btn" onClick={onMembers}>Пригласить попутчика</button>}{access.canEdit&&<Link className="btn" to={root+'/edit'}><CabinetIcon name="pencil" size={18}/>Изменить</Link>}{actions}</div></div>
    <header className="cabinet-trip-header">
      <div><h1>{trip.title}</h1>{trip.destination&&<p className="cabinet-trip-destination">{trip.destination}</p>}
        <p className="cabinet-dates"><IconCalendar size={20}/>{formatRangeShort(trip.startDate,trip.endDate)||'Даты пока не указаны'}</p>
        {access.shared&&<p className="cabinet-access-note">Общая поездка · {access.canEdit?'можно редактировать':'только просмотр'}</p>}
      </div>
      <TripPhoto trip={trip}/>
      {trip.planningDraft?<p className="cabinet-draft-note muted">Черновик плана, доступен составителю до передачи.</p>:<TripPeoplePreview tripId={trip.id} access={access} onOpen={onMembers} compact/>}
    </header>
      <section className="cabinet-next" aria-label="Ближайшее событие поездки">
        <div className="cabinet-section-heading"><h2>{next?.kind==='current'?'Сейчас':'Ближайшее событие'}</h2></div>
        {next?<>
          <div className="cabinet-next-event">
            <div className="cabinet-next-when"><strong className={'cabinet-next-time'+(!next.event.time?' is-untimed':'')}>{next.event.time||'Без времени'}</strong>{next.event.timeEnd&&<small>до {next.event.timeEnd}</small>}<p className="cabinet-next-date">{formatShort(next.event.date)}{next.kind==='schedule'&&' · по расписанию'}</p></div>
            <div><Link className="cabinet-next-title" to={`/items/${next.event.item.id}`}>{next.event.item.title}</Link>{eventPlace(next.event).text&&<p className="muted">{eventPlace(next.event).text}</p>}</div>
          </div>
        </>:<p className="muted">{items.length?'Предстоящих событий с датой пока нет.':'Добавьте билеты, жильё и события — здесь появится ближайший пункт плана.'}</p>}
        <Link className="cabinet-next-program" to={root+'?tab=plan'}>Весь план поездки</Link>
      </section>
    <nav className="cabinet-shortcuts" aria-label="Быстрые ссылки путешествия">
      <Link to={root+'/today'}><CabinetIcon name="sun"/><span>Мой день</span></Link>
      <Link to={root+'?tab=plan&view=map'}><CabinetIcon name="map"/><span>Карта</span></Link>
      <Link to={root+'?tab=plan&view=calendar'}><CabinetIcon name="calendar"/><span>Календарь</span></Link>
      <Link to={root+'/budget'}><CabinetIcon name="wallet"/><span>Бюджет</span></Link>
      <Link to={root+'?tab=packing'}><CabinetIcon name="backpack"/><span>Взять с собой</span></Link>
      {!trip.planningDraft&&<button onClick={onMembers}><CabinetIcon name="users"/><span>Попутчики</span></button>}
    </nav>
  </div>
}
