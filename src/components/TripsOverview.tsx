import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CATEGORIES, db, eventTypeOf, type Trip } from '../db'
import { calendarDate, eventsForDay, initialDay, tripDays } from '../day'
import { formatShort } from '../format'
import { buildPlan } from '../trip'
import { IconChevron } from './icons'

export function TripsOverview({ trip }: { trip?: Trip }) {
  if (!trip) {
    return <aside className="trips-overview">
      <section className="trips-panel">
        <h2>Следующая поездка</h2>
        <p className="muted small">Здесь появится план, когда ты добавишь предстоящую поездку.</p>
        <Link className="btn btn-soft" to="/explore">Куда поехать</Link>
      </section>
    </aside>
  }
  return <aside className="trips-overview"><TripPreview key={trip.id} trip={trip} /></aside>
}

function TripPreview({ trip }: { trip: Trip }) {
  const items = useLiveQuery(() => db.items.where('tripId').equals(trip.id).toArray(), [trip.id])
  const today = calendarDate(Date.now(), trip.timeZone)
  const plan = buildPlan(items ?? [])
  const dates = tripDays(trip, plan.byDay.map(([date]) => date), today)
  const selected = initialDay(dates, today)
  const events = eventsForDay(plan.byDay, items ?? [], selected).slice(0, 3)
  const isToday = selected === today
  const root = `/trips/${trip.id}`

  return <>
    <section className="trips-panel" aria-label={isToday ? 'Мой день' : 'План поездки'}>
      <div className="trips-panel-head">
        <h2>{isToday ? 'Мой день' : 'План поездки'}</h2>
        <time className="muted small" dateTime={selected}>{formatShort(selected)}</time>
      </div>
      <p className="trips-panel-trip muted small">{trip.title}</p>
      {items === undefined ? <p className="muted small">Загружаем план…</p>
        : events.length ? <ul className="trips-preview-events">
          {events.map((event) => <li key={event.key}>
            <Link to={`/items/${event.item.id}`}>
              <span className="trips-preview-time">{event.time || 'Без времени'}</span>
              <span>
                <strong>{event.item.title}</strong>
                <small className="muted">{event.label || eventTypeOf(event.item)?.label || CATEGORIES[event.item.category].one}</small>
              </span>
            </Link>
          </li>)}
        </ul>
        : <p className="muted small">{isToday ? 'На сегодня ничего не запланировано.' : 'На этот день пока нет событий.'}</p>}
      <Link className="btn btn-soft" to={`${root}/today?date=${selected}`}>Открыть план дня <IconChevron size={16} /></Link>
    </section>
    <section className="trips-panel" aria-label="Нужное в поездке">
      <h2>Нужное в поездке</h2>
      <nav className="trips-preview-links" aria-label="Быстрые ссылки поездки">
        <Link to={root}>Брони и билеты <IconChevron size={17} /></Link>
        <Link to={`${root}?tab=plan&view=map`}>Карта маршрута <IconChevron size={17} /></Link>
      </nav>
    </section>
  </>
}
