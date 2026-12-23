import { useEffect, useState } from 'react'
import type { Trip } from '../db'
import type { PlanEvent } from '../trip'
import { eventSpan } from '../day'
import { eventPeople } from '../eventMembers'
import { useTripAccess } from '../members'
import { useSyncState } from '../sync'
import { CabinetIcon } from './CabinetIcon'

/** Presentation only: duration is shown only when existing timezone-aware spans are known. */
export function DayDuration({event,trip}: {event:PlanEvent;trip:Trip}) {
  const {start,end}=eventSpan(event,trip)
  if(start===null||end===null)return null
  const minutes=Math.round((end-start)/60000)
  if(minutes<=0)return null
  const text=[Math.floor(minutes/60)?`${Math.floor(minutes/60)} ч`:'',minutes%60?`${minutes%60} мин`:''].filter(Boolean).join(' ')
  return <span className="day-meta"><CabinetIcon name="clock" size={16}/><span>Продолжительность: {text}</span></span>
}
export function DayParticipants({event,tripId,online}: {event:PlanEvent;tripId:string;online:boolean}) {
  const access=useTripAccess(tripId),sync=useSyncState()
  const [count,setCount]=useState<number|null>(null)
  useEffect(()=>{
    let cancelled=false;setCount(null)
    if(!(typeof __YANDEX_TEST__ !== 'undefined' && __YANDEX_TEST__)&&online&&sync.user&&access.role==='owner'&&event.item.category==='voucher'){
      eventPeople(event.item.id).then(people=>{if(!cancelled)setCount(people.length)}).catch(()=>{})
    }
    return()=>{cancelled=true}
  },[event.item.id,event.item.category,tripId,online,access.role,sync.user?.id])
  return count===null?null:<span className="day-meta"><CabinetIcon name="users" size={16}/><span>Участников по приглашению: {count}</span></span>
}
