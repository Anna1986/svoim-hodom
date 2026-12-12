import { TripCard } from '../components/TripCard'
import { CalendarEntry } from '../components/CalendarEntry'
import { Welcome } from '../components/Welcome'
import { PlanningHelp } from '../components/PlanningHelp'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { tripPhase, type Phase } from '../trip'
import { PageHeader } from '../components/ui'
import { IconSuitcase } from '../components/navigationIcons'
import { useSyncState } from '../sync'
import { useSharedTrips } from '../members'
import { InvitedEvents } from '../components/InvitedEvents'
import { TripsOverview } from '../components/TripsOverview'

const WIDE_TRIPS = '(min-width: 1100px)'

const SECTIONS: { phase: Phase; title: string }[] = [
  { phase: 'current', title: 'Сейчас' },
  { phase: 'upcoming', title: 'Предстоящие' },
  { phase: 'undated', title: 'Без дат' },
  { phase: 'past', title: 'Прошедшие' },
]

export default function TripsList() {
  const [params] = useSearchParams()
  const [filter,setFilter]=useState<Phase|'all'>('all')
  const trips = useLiveQuery(() => db.trips.filter(t => !t.trashedAt).toArray(), [])
  const sync = useSyncState()
  const sharedTrips = useSharedTrips()
  const [wide, setWide] = useState(() => matchMedia(WIDE_TRIPS).matches)
  useEffect(() => {
    const media = matchMedia(WIDE_TRIPS)
    const update = () => setWide(media.matches)
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [])
  if (params.get('view') === 'calendar') return <CalendarEntry trips={trips} />
  if (!trips) return sync.user ? <div className="route-loading" role="status">Загружаем путешествия…</div> : <Welcome />
  if (!sync.user && trips.length === 0) return <Welcome />

  const sections = SECTIONS.map(({ phase, title }) => ({
    phase, title, list: trips.filter((t) => tripPhase(t) === phase && (filter==='all'||filter===phase)).sort((a, b) =>
      phase === 'past'
        ? (b.startDate || b.endDate).localeCompare(a.startDate || a.endDate)
        : (a.startDate || a.endDate || '').localeCompare(b.startDate || b.endDate || '') || b.createdAt - a.createdAt,
    ),
  })).filter(({ list }) => list.length > 0)
  const featured = trips.find(t=>tripPhase(t)==='current')||trips.filter(t=>tripPhase(t)==='upcoming').sort((a,b)=>a.startDate.localeCompare(b.startDate))[0]||trips.find(t=>tripPhase(t)==='undated')

  return (
    <div className="route-cabinet">
      <PageHeader title="Мои путешествия" className="cabinet-heading">
        <div className="cabinet-toolbar">
          <Link to="/settings/trash" className="btn">Корзина</Link>
          <Link to="/trips/new" className="btn btn-primary">Новое путешествие</Link>
        </div>
      </PageHeader>
      {sync.ready && !sync.user && <Link to="/settings" className="cabinet-local-note">Сохраните поездки в аккаунте, чтобы открыть их на другом устройстве</Link>}
      <InvitedEvents />
      <div className="cabinet-filters" role="group" aria-label="Фильтры путешествий">
        {([{key:'all',label:'Все'},{key:'current',label:'Сейчас'},{key:'upcoming',label:'Предстоящие'},{key:'past',label:'Завершённые'}] as const).map(f=><button key={f.key} aria-pressed={filter===f.key} className="cabinet-filter" onClick={()=>setFilter(f.key)}>{f.label}<span>{trips.filter(t=>f.key==='all'||tripPhase(t)===f.key).length}</span></button>)}
      </div>
      {trips.length===0 ? <section className="cabinet-empty"><IconSuitcase size={36}/><h2>Пока нет путешествий</h2><p>Создайте первую поездку. Здесь будут её билеты, бронирования и план по дням.</p></section>
        : <div className="cabinet-layout">
          <div className="cabinet-trips">
            {sections.length===0&&<section className="cabinet-empty"><h2>Путешествий с таким статусом пока нет</h2><button className="btn" onClick={()=>setFilter('all')}>Показать все</button></section>}
            {sections.map(({phase,title,list})=><section className="cabinet-group" key={phase}>
              <h2>{title==='Прошедшие'?'Завершённые':title}</h2>
              <ul>{list.map(t=><li key={t.id}><TripCard trip={t} shared={!!sharedTrips[t.id]}/></li>)}</ul>
            </section>)}
          </div>
          {wide&&<TripsOverview trip={featured}/>}
        </div>}
      <PlanningHelp />
      <a className="cabinet-photo-credit" href="./images/destinations/ATTRIBUTION.txt" target="_blank" rel="noopener noreferrer">Источники и лицензии фотографий обложек</a>
    </div>
  )
}
