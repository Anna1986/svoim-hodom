import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import type { TripAccess } from '../members'
import { CabinetIcon } from './CabinetIcon'

/** A native disclosure, not an ARIA menu: normal Tab navigation and Escape dismissal. */
export function TripActions({tripId,access,leaving,onRemove,onLeave}: {
  tripId:string;access:TripAccess;leaving:boolean;onRemove:()=>void;onLeave:()=>void
}) {
  const ref=useRef<HTMLDetailsElement>(null)
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(ref.current&&!ref.current.contains(e.target as Node))ref.current.open=false}
    document.addEventListener('pointerdown',outside)
    return()=>document.removeEventListener('pointerdown',outside)
  },[])
  return <details className="cabinet-actions" ref={ref} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();if(ref.current){ref.current.open=false;ref.current.querySelector('summary')?.focus()}}}}>
    <summary aria-label="Ещё — дополнительные действия"><CabinetIcon name="dots" size={20}/>Ещё</summary>
    <div className="cabinet-actions-panel">
      {access.canEdit&&<Link to={`/trips/${tripId}/edit`}>Изменить</Link>}
      {access.shared?<button onClick={onLeave}>{leaving?'Точно выйти из поездки?':'Выйти из поездки'}</button>:<button className="cabinet-action-danger" onClick={onRemove}>В корзину</button>}
    </div>
  </details>
}
