import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fetchShared, expired, type PublicTripDTO } from '../share'
import { PublicProgram } from '../components/PublicProgram'
import { Empty } from '../components/ui'
export default function SharedTrip() {
  const {token}=useParams()
  const [state,setState]=useState<{token:string;dto:PublicTripDTO|null}|null>(null)
  useEffect(()=>{let active=true;setState(null);fetchShared(token??'').then(dto=>{if(active)setState({token:token??'',dto})});return()=>{active=false}},[token])
  if(!state||state.token!==token)return <p role="status">Открываю программу…</p>
  return <div className="shared-page public-program-page"><h1>Программа путешествия</h1>{state.dto?<PublicProgram dto={state.dto} heading={false}/>:<Empty icon="🔒"><p>{navigator.onLine?expired:'Нет интернета. Подключитесь, чтобы проверить ссылку.'}</p><a href={location.pathname} className="btn">Открыть приложение «Своим ходом»</a></Empty>}</div>
}
