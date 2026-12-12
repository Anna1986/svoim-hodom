import { useEffect, useState } from 'react'
import type { Trip } from '../db'
import { coverFor } from '../covers'
import photos from '../destinationPhotos.json'
import { IconSuitcase } from './navigationIcons'

export function TripPhoto({trip}: {trip:Trip}) {
  const key=coverFor(trip).key
  const lisbon=!trip.cover&&/лиссабон|lisbon/i.test(trip.destination+' '+trip.title)
  const photo=photos.find(p=>p.key===key)||photos.find(p=>p.key==='coast')!
  const path=lisbon?'images/lisbon-alfama.jpg':photo.path
  const [failed,setFailed]=useState(false)
  useEffect(()=>setFailed(false),[path])
  return failed ? <span className="cabinet-photo-fallback" role="img" aria-label="Обложка недоступна"><IconSuitcase size={32}/></span>
    : <img className="cabinet-photo" src={import.meta.env.BASE_URL+path} alt="" loading="lazy" onError={()=>setFailed(true)}/>
}
