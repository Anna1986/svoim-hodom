import {createRoot} from 'react-dom/client'
import {HashRouter,Link,Routes,Route,useParams,useNavigate} from 'react-router-dom'
import {useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import TripsList from '../src/pages/TripsList'
import TripForm from '../src/pages/TripForm'
import Trash from '../src/pages/Trash'
import {db,trashTrip} from '../src/db'
import {accountClient} from '../src/yandexAuth'
import {tripSync} from '../src/yandexSync'
import '../src/styles.css'
import '../src/design-system.css'
import '../src/cabinet.css'

if(location.origin!=='http://127.0.0.1:5187'||!db.name.startsWith('sandbox-cabinet-')) throw Error('Sandbox only')
const root=createRoot(document.getElementById('root'))
const origin='https://sandbox.invalid'
let link
const send=async(url,init)=>{
  const response=await fetch(new URL(url).pathname,init)
  link=response.headers.get('X-Demo-Mail')
  return response
}
const auth=accountClient(origin,send)
const flush=tripSync(origin,auth.session,send)
const revisions=new Map()
const saved=new Map()
async function save(trip){
  const base=revisions.get(trip.id)??0
  if(saved.get(trip.id)===JSON.stringify(trip))return
  const operation={key:crypto.randomUUID(),base,id:trip.id,kind:'trip',deleted:false,data:trip}
  await flush({tripId:trip.id,cursor:base,operations:[operation]},async(_,page)=>{
    revisions.set(trip.id,page.acknowledgements[0].revision)
    saved.set(trip.id,JSON.stringify(trip))
  })
}
async function boot(){
  const email='cabinet@example.invalid'
  const password='local-example-only'
  await auth.signup(email)
  if(link)await auth.confirm(email,link,password)
  await auth.login(email,password)
  const list=await auth.listTrips()
  if(!list.length){
    const t={id:'preview',title:'Стамбул в январе',destination:'Стамбул',startDate:'2027-01-03',endDate:'2027-01-09',notes:'',createdAt:1,updatedAt:1}
    await save(t)
    await save({...t,id:'archive',title:'Выходные в Казани',destination:'Казань',trashedAt:Date.now()})
  }
  for(const {id} of await auth.listTrips()){
    let cursor=0,more=true
    while(more)more=await flush({tripId:id,cursor,operations:[]},async(_,page)=>{
      for(const row of page.changes){
        if(row.kind==='trip'){
          await db.trips.put(row.data)
          revisions.set(id,row.revision)
          saved.set(id,JSON.stringify(row.data))
        }else if(!row.deleted) await db.items.put(row.data)
      }
      cursor=page.cursor
    })
  }
  root.render(<HashRouter><Cabinet/></HashRouter>)
}
function Detail(){
  const {id}=useParams(),navigate=useNavigate()
  const trip=useLiveQuery(()=>db.trips.get(id),[id])
  return trip?<section><h1>{trip.title}</h1><p>{trip.destination}</p><p>{trip.notes}</p>
    <Link className="btn" to={'/trips/'+id+'/edit'}>Изменить</Link>
    <button className="btn" onClick={async()=>{await trashTrip(id);navigate('/trips')}}>В корзину</button></section>:null
}
function Cabinet(){
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 async function push(){
   setBusy(true)
   try{
     for(const trip of await db.trips.toArray())await save(trip)
     setStatus('Сохранено на тестовом сервере')
   }catch(e){setStatus(e.status===409?'Конфликт версий. Изменения не отправлены.':'Ошибка синхронизации')}
   finally{setBusy(false)}
 }
 return <><p>Локальная проверка. Только вымышленные данные. Перед перезагрузкой нажмите «Синхронизировать».</p>
 <Link className="btn" to="/trips">Все путешествия</Link>
 <button className="btn" disabled={busy} onClick={push}>Синхронизировать</button>
 <p role="status">{status}</p>
 <Routes><Route path="/trips/new" element={<TripForm/>}/><Route path="/trips/:id/edit" element={<TripForm/>}/>
 <Route path="/trips/:id" element={<Detail/>}/><Route path="/settings/trash" element={<Trash/>}/>
 <Route path="/trips" element={<TripsList/>}/><Route path="/" element={<TripsList/>}/>
 <Route path="*" element={<p>Раздел пока недоступен на стенде.</p>}/></Routes></>
}
window.addEventListener('pagehide',e=>{if(!e.persisted)void db.delete()})
boot().catch(()=>root.render(<p role="alert">Ошибка запуска тестового кабинета</p>))
