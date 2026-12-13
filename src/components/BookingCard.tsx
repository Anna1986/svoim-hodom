import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CATEGORIES,db,eventTypeOf,type Item,type Category } from '../db'
import { russianDayDate } from '../dayProgram'
import { bookingDuration,bookingNights } from '../bookingMetrics'
import { formatTicketPrice } from '../money'
import { matchAirport,prettyStation } from '../stations'
import { directionsUrl,eventSpan } from '../day'
import { useMapProvider } from '../geo'
import { CopyValue,Linkify } from './ui'
import { LocalAttachmentLink } from './Attachments'
import { CabinetIcon,type CabinetIconName } from './CabinetIcon'

export const bookingIcons:Record<Category,CabinetIconName>={flight:'plane',transport:'train',hotel:'bed',car:'car',voucher:'ticket',visa:'file-text',insurance:'shield',route:'route',other:'file-text'}
const place=(item:Item,value:string)=>item.category==='flight'?matchAirport(value)?.label||value:item.category==='transport'?prettyStation(value):value

export function BookingSummary({item}: {item:Item}) {
  const transit=['flight','transport'].includes(item.category),stay=item.category==='hotel'
  const trip=useLiveQuery(()=>db.trips.get(item.tripId),[item.tripId])
  const span=trip&&transit?eventSpan({key:item.id,date:item.startDate,time:item.startTime,timeEnd:item.endTime,label:'',item},trip):null
  const duration=span?bookingDuration(span.start,span.end):'',nights=bookingNights(item)
  return <div className={'booking-summary'+(stay?' booking-summary-stay':'')}>
    {(transit||stay)?<div className="booking-journey">
      <div><span className="booking-caption">{stay?'Заезд':'Отправление'}</span><strong className="booking-time">{item.startTime||'—'}</strong><span className="booking-date">{item.startDate?russianDayDate(item.startDate):'Дата не указана'}</span>{!stay&&item.place&&<p>{place(item,item.place)}</p>}</div>
      <div className="booking-between"><CabinetIcon name={bookingIcons[item.category]} size={24}/>{duration&&<span>{duration}</span>}{nights!==null&&<span>{nights} {nights%10===1&&nights%100!==11?'ночь':nights%10>=2&&nights%10<=4&&(nights%100<12||nights%100>14)?'ночи':'ночей'}</span>}</div>
      <div><span className="booking-caption">{stay?'Выезд':'Прибытие'}</span><strong className="booking-time">{item.endTime||'—'}</strong><span className="booking-date">{item.endDate||item.endTime?russianDayDate(item.endDate||item.startDate):'Дата не указана'}</span>{!stay&&item.placeTo&&<p>{place(item,item.placeTo)}</p>}</div>
    </div>:<div className="booking-other"><CabinetIcon name={bookingIcons[item.category]} size={24}/><div>{item.startDate&&<p>{russianDayDate(item.startDate)}{item.startTime&&` · ${item.startTime}`}</p>}{(item.endDate||item.endTime)&&<p className="muted small">До {item.endDate?russianDayDate(item.endDate):russianDayDate(item.startDate)}{item.endTime&&` · ${item.endTime}`}</p>}{item.place&&<p>{place(item,item.place)}</p>}{item.placeTo&&<p>{place(item,item.placeTo)}</p>}</div></div>}
    {stay&&item.place&&<p className="booking-address"><CabinetIcon name="map-pin" size={16}/>{item.place}</p>}
    {formatTicketPrice(item.ticketPrice)&&<p className="booking-price">{formatTicketPrice(item.ticketPrice)}{stay&&<small>за весь период</small>}</p>}
  </div>
}
export function BookingFiles({item}: {item:Item}) {
  const files=useLiveQuery(()=>db.attachments.where('ownerId').equals(item.id).filter(a=>a.ownerType==='item').toArray(),[item.id])
  const provider=useMapProvider()
  const route=item.category==='hotel'?directionsUrl(provider,{text:item.place,ll:item.placeLL}):''
  return <div className="booking-actions">
    {files?.length===1&&<LocalAttachmentLink key={files[0].id} a={files[0]} className="btn btn-soft">{item.category==='hotel'?'Открыть подтверждение':['flight','transport','voucher'].includes(item.category)?'Открыть билет':item.category==='car'?'Открыть бронирование':'Открыть файл'}</LocalAttachmentLink>}
    {!!files&&files.length>1&&<details className="booking-files"><summary>Выбрать файл · {files.length}</summary><ul>{files.map(file=><li key={file.id}><LocalAttachmentLink a={file} className="link">{file.name}</LocalAttachmentLink></li>)}</ul></details>}
    {route&&<a className="btn" href={route} target="_blank" rel="noopener noreferrer"><CabinetIcon name="map" size={18}/>Построить маршрут</a>}
  </div>
}
export function BookingCard({item}: {item:Item}) {
  return <article className="booking-card" aria-label={item.title}>
    <header className="booking-card-heading"><CabinetIcon name={bookingIcons[item.category]} size={24}/><div><span className="booking-caption">{eventTypeOf(item)?.label||CATEGORIES[item.category].one}</span><h3><Link to={`/items/${item.id}`}>{item.title}</Link></h3></div></header>
    <BookingSummary item={item}/><BookingFiles item={item}/>
    <details className="booking-more"><summary>Подробнее</summary><div>
      {item.bookingRef&&<p className="booking-reference"><span>{CATEGORIES[item.category].ref||'Номер'}</span><CopyValue value={item.bookingRef}/></p>}
      {item.notes&&<p className="description"><Linkify text={item.notes}/></p>}
      {item.link&&<p><a className="link break" href={item.link} target="_blank" rel="noopener noreferrer">Ссылка бронирования</a></p>}
      <Link to={`/items/${item.id}`} className="btn">Открыть запись</Link>
    </div></details>
  </article>
}
