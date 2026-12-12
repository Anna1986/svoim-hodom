import { useEffect, useState } from 'react'
import { listPeople, type Person, type TripAccess } from '../members'
import { nameInitial, personName } from '../profile'
import { useSyncState } from '../sync'

export function TripPeoplePreview({tripId,access,onOpen,compact=false}: {tripId:string;access:TripAccess;onOpen:()=>void;compact?:boolean}) {
  const sync=useSyncState()
  const [people,setPeople]=useState<Person[]|null>(null)
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const [online,setOnline]=useState(navigator.onLine)
  useEffect(()=>{
    let live=true
    setPeople(null);setError('')
    const load=()=>{
      setOnline(navigator.onLine)
      if(!sync.user||!access.ownerId||!navigator.onLine||document.visibilityState!=='visible')return
      void listPeople(access.ownerId,tripId).then(rows=>{if(live){setPeople(rows);setError('')}}).catch(()=>{if(live)setError('Не удалось загрузить попутчиков.')})
    }
    load();const timer=setInterval(load,30_000)
    window.addEventListener('focus',load);window.addEventListener('online',load);window.addEventListener('offline',load)
    document.addEventListener('visibilitychange',load)
    return()=>{live=false;clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('online',load);window.removeEventListener('offline',load);document.removeEventListener('visibilitychange',load)}
  },[tripId,access.ownerId,sync.user?.id,sync.user?.name,retry])
  return <section className={compact?"cabinet-people cabinet-people-compact":"cabinet-people"} aria-label="Попутчики поездки">
    <div className="cabinet-section-heading"><h2>Попутчики</h2>{!compact&&<button className="link" onClick={onOpen}>Участники</button>}</div>
    {!sync.user?<p className="muted">Войдите в профиль, чтобы пригласить попутчиков.</p>
      : error?<p className="cabinet-people-error" role="status">{error} <button className="link" onClick={()=>setRetry(n=>n+1)}>Повторить</button></p>
      : people===null?<p className="muted">{online?'Загружаем попутчиков…':'Список попутчиков будет доступен после подключения.'}</p>
      : people.length===0?<p className="muted">Список попутчиков пока пуст.</p>
      : <ul>{people.slice(0,compact?3:4).map(p=><li key={p.user_id}><span className="cabinet-initial" aria-hidden>{nameInitial(p.name)}</span><span><strong title={personName(p.name)}>{personName(p.name)}</strong><small>{p.role==='owner'?'Организатор':'Участник'}</small></span></li>)}</ul>}
    {people&&people.length>(compact?3:4)&&<p className="muted">Ещё {people.length-(compact?3:4)} — в списке участников</p>}
    {!online&&people&&<p className="muted">Без сети. Показан последний загруженный список.</p>}
  </section>
}
