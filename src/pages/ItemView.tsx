import { formatTicketPrice } from '../money'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CATEGORIES, db, deleteItem, eventTypeOf, type Item } from '../db'
import { pointUrl, useMapProvider, type MapProvider } from '../geo'
import { matchAirport, matchStation, prettyStation } from '../stations'
import { formatDateTime } from '../format'
import { CopyValue, Empty, Linkify, PageHeader } from '../components/ui'
import { Attachments } from '../components/Attachments'
import { useTripAccess } from '../members'
import { BookingSummary,BookingFiles,bookingIcons } from '../components/BookingCard'
import { CabinetIcon } from '../components/CabinetIcon'
import { useEffect, useState } from 'react'
import { eventPeople, type EventPerson } from '../eventMembers'
import { EventMembersSheet } from '../components/EventMembersSheet'

export function placeInfo(category: Item['category'], raw: string, provider: MapProvider, ll?: [number, number]): { text: string; href: string } {
  if (ll) return { text: raw, href: pointUrl(provider, ll) }
  const known = category === 'flight' ? matchAirport(raw) : category === 'transport' ? matchStation(raw) : null
  const text = known?.label ?? (category === 'transport' ? prettyStation(raw) : raw)
  if (known?.ll) return { text, href: pointUrl(provider, known.ll) }
  const q = encodeURIComponent(category === 'transport' && !/вокзал/i.test(text) ? `${text} вокзал` : text)
  return { text, href: provider === 'yandex' ? `https://yandex.ru/maps/?text=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}` }
}

export default function ItemView() {
  const { itemId } = useParams()
  const navigate = useNavigate()
  const provider = useMapProvider()
  const [membersOpen, setMembersOpen] = useState(false)
  const [participants, setParticipants] = useState<EventPerson[] | null>(null)
  const [participantsError, setParticipantsError] = useState('')
  const item = useLiveQuery(async () => (await db.items.get(itemId!)) ?? null, [itemId])
  const trip = useLiveQuery(async () => (item ? (await db.trips.get(item.tripId)) ?? null : null), [item?.tripId])
  const access = useTripAccess(item?.tripId)

  useEffect(() => {
    if ((typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__) || !itemId || item?.category !== 'voucher' || access.role !== 'owner') return
    let cancelled = false
    const refresh = () => { eventPeople(itemId).then(rows => { if (!cancelled) { setParticipants(rows); setParticipantsError('') } }).catch(() => { if (!cancelled) setParticipantsError('Не удалось загрузить участников.') }) }
    refresh()
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible) }
  }, [itemId, item?.category, access.role, membersOpen])

  if (item === undefined) return null
  if (item === null) return <Empty icon="🤷"><p>Запись не найдена.</p><Link to="/trips" className="btn">К поездкам</Link></Empty>

  const cfg = CATEGORIES[item.category]
  const tripBack = `/trips/${item.tripId}`

  async function remove() {
    if (!window.confirm(`Удалить «${item!.title}» вместе с файлами?`)) return
    await deleteItem(item!.id)
    navigate(tripBack, { replace: true })
  }

  return (
    <div className="booking-page booking-detail">
      <PageHeader title={item.title} back={tripBack} backLabel={`← ${trip?.title ?? 'Поездка'}`}>
        {access.canEdit&&<Link to={`/items/${item.id}/edit`} className="btn"><CabinetIcon name="pencil" size={18}/>Редактировать</Link>}
      </PageHeader>
      <div className="booking-kind"><CabinetIcon name={bookingIcons[item.category]} size={24}/>{eventTypeOf(item)?.label||cfg.one}</div>
      <section className="booking-card" aria-label="Основная информация"><BookingSummary key={item.id} item={item}/><BookingFiles key={item.id} item={item}/></section>
      <details className="booking-detail-more"><summary>Подробнее</summary>

      <dl className="details">
            {formatTicketPrice(item.ticketPrice) && <><dt>{item.category === 'hotel' ? 'Стоимость за весь период' : 'Стоимость'}</dt><dd className="strong">{formatTicketPrice(item.ticketPrice)}</dd></>}
        {item.place && cfg.place && (
          <><dt>{cfg.place}</dt><dd><a href={placeInfo(item.category, item.place, provider, item.placeLL).href} target="_blank" rel="noopener" className="link">{placeInfo(item.category, item.place, provider, item.placeLL).text}</a></dd></>
        )}
        {item.placeTo && cfg.placeTo && (
          <><dt>{cfg.placeTo}</dt><dd><a href={placeInfo(item.category, item.placeTo, provider, item.placeToLL).href} target="_blank" rel="noopener" className="link">{placeInfo(item.category, item.placeTo, provider, item.placeToLL).text}</a></dd></>
        )}
        {item.startDate && (<><dt>{cfg.start}</dt><dd className="strong">{formatDateTime(item.startDate, item.startTime)}</dd></>)}
        {(item.endDate || item.endTime) && cfg.end && (
          <><dt>{cfg.end}</dt><dd className="strong">{formatDateTime(item.endDate || (item.endTime ? item.startDate : ''), item.endTime)}</dd></>
        )}
        {item.bookingRef && (<><dt>{cfg.ref || 'Номер'}</dt><dd><CopyValue value={item.bookingRef} /></dd></>)}
        {item.link && (<><dt>Ссылка</dt><dd><a href={item.link} target="_blank" rel="noopener" className="link break">{item.link.replace(/^https?:\/\//, '')}</a></dd></>)}
      </dl>

      {item.notes && <p className="description"><Linkify text={item.notes} /></p>}

      </details>
      {item.category === 'voucher' && access.role === 'owner' && (
        <section className="section">
          <h2>Участники события</h2>
          {typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__
            ? <p className="muted">На тестовом стенде можно пригласить попутчика только в поездку целиком.</p> : <>
          {participants === null && !participantsError && <p className="muted small">Загружаем участников…</p>}
          {participantsError && <p className="error">{participantsError}</p>}
          {participants?.length === 0 && <p className="muted">Пока никто не присоединился.</p>}
          {!!participants?.length && <ul className="people">{participants.map(p => <li key={p.user_id} className="person">
            <span className="person-avatar">{(p.name || '?').trim().charAt(0).toUpperCase()}</span>
            <span className="person-body"><span className="person-name">{p.name}</span><span className="muted small">{p.scope === 'trip' ? 'Доступ ко всей поездке' : 'Участник события'}</span></span>
          </li>)}</ul>}
          <p className="muted small">Список обновляется при возвращении в приложение.</p>
          <button className="btn btn-soft" onClick={() => setMembersOpen(true)}><CabinetIcon name="users" size={20}/>Добавить участника</button></>}
        </section>
      )}
      {membersOpen && item.category === 'voucher' && access.role === 'owner' && <EventMembersSheet itemId={item.id} title={item.title} onClose={() => setMembersOpen(false)} />}

      <Attachments key={item.id} ownerType="item" ownerId={item.id} readOnly={!access.canEdit} />

      {access.canEdit && (
        <div className="form-actions">
          <button className="btn btn-danger" onClick={remove}>Удалить</button>
        </div>
      )}
    </div>
  )
}
