import { useEffect, useState } from 'react'
import type { Trip } from '../db'
import { coverFor } from '../covers'
import { IconSuitcase } from './navigationIcons'

export function TripPhoto({trip}: {trip:Trip}) {
  const photo=coverFor(trip)
  const path=photo.src
  const [failed,setFailed]=useState(false)
  useEffect(()=>setFailed(false),[path])
  return failed ? <span className="cabinet-photo-fallback" role="img" aria-label="Обложка недоступна"><IconSuitcase size={32}/></span>
    : <img className="cabinet-photo" src={path} style={{objectPosition:photo.position}} alt="" loading="lazy" onError={()=>setFailed(true)}/>
}
