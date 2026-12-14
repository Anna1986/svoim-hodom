import { Link } from 'react-router-dom'
import type { Trip } from '../db'
import { formatRangeShort } from '../format'
import { IconCalendar } from './navigationIcons'

/** Select an existing trip calendar; not a new global calendar or a data model. */
export function CalendarEntry({trips}: {trips?:Trip[]}) {
  return <section className="calendar-entry" aria-labelledby="calendar-entry-title">
    <h1 id="calendar-entry-title">Календарь</h1>
    <p className="muted">Выберите поездку, чтобы открыть её календарь и план по дням.</p>
    {!trips ? <div className="route-loading" role="status">Загружаем поездки…</div>
      : trips.length ? <ul className="calendar-entry-list">{trips.map(trip=><li key={trip.id}>
        <Link to={`/trips/${trip.id}?tab=plan&view=calendar`}><IconCalendar size={24}/><span><strong>{trip.title}</strong><small>{formatRangeShort(trip.startDate,trip.endDate)||'Даты пока не указаны'}</small></span><span className="calendar-entry-action">Открыть</span></Link>
      </li>)}</ul>
      : <div className="section"><h2>Пока нет поездок</h2><p className="muted">Создайте путешествие — в его календаре появятся даты и события.</p><Link className="btn btn-primary" to="/trips/new">Создать путешествие</Link></div>}
    <Link className="link" to="/trips">Вернуться к моим поездкам</Link>
  </section>
}
