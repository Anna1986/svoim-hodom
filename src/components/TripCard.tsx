import { Link } from 'react-router-dom'
import type { Trip } from '../db'
import { formatRangeShort } from '../format'
import { tripCountdown, tripPhase } from '../trip'
import { IconCalendar, IconUser } from './navigationIcons'
import { IconChevron } from './icons'
import { TripPhoto } from './TripPhoto'

export function TripCard({trip,shared}: {trip:Trip;shared:boolean}) {
  const phase=tripPhase(trip)
  return <Link to={`/trips/${trip.id}`} className="cabinet-trip-card">
    <TripPhoto trip={trip}/>
    <div className="cabinet-card-body">
      <h3>{trip.title}</h3>
      {trip.destination&&<p className="cabinet-destination">{trip.destination}</p>}
      <p className="cabinet-dates"><IconCalendar size={16}/>{formatRangeShort(trip.startDate,trip.endDate)||'Даты пока не указаны'}</p>
      <div className="cabinet-card-meta">
        <span>{phase==='past'?'Завершено':tripCountdown(trip)||'Без дат'}</span>
        {shared&&<span><IconUser size={16}/>Общая поездка</span>}
      </div>
    </div>
    <IconChevron size={20} className="cabinet-card-chevron"/>
  </Link>
}
