import TripView from '../src/pages/TripView'
import TripBudget from '../src/pages/TripBudget'
import AddItem from '../src/pages/AddItem'
import ItemForm from '../src/pages/ItemForm'
import ItemView from '../src/pages/ItemView'
import MyDay from '../src/pages/MyDay'
import '../src/bookings.css'
import '../src/my-day.css'
import '../src/budget-packing.css'
import '../src/trip-plan.css'
import {createRoot} from 'react-dom/client'
import {HashRouter,Link,Routes,Route,useLocation} from 'react-router-dom'
import {useState} from 'react'
import {cabinetSync} from './cabinet-sync.mjs'
import TripsList from '../src/pages/TripsList'
import TripForm from '../src/pages/TripForm'
import Trash from '../src/pages/Trash'
import {db} from '../src/db'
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
const {save,load,push:pushChanges}=cabinetSync(db,auth,flush)
const guest=new URLSearchParams(location.search).has('guest')
async function boot(){
  const email=guest?'guest@example.invalid':'cabinet@example.invalid'
  const password='local-example-only'
  await auth.signup(email)
  if(link)await auth.confirm(email,link,password)
  await auth.login(email,password)
  const list=await auth.listTrips()
  if(!guest&&!list.length){
    const t={id:'preview',title:'Стамбул в январе',destination:'Стамбул',startDate:'2027-01-03',endDate:'2027-01-09',notes:'',createdAt:1,updatedAt:1}
    await save(t)
    await save({...t,id:'archive',title:'Выходные в Казани',destination:'Казань',trashedAt:Date.now()})
  }
  globalThis.__sandboxShared=await load()
  root.render(<HashRouter><Cabinet/></HashRouter>)
}
function Cabinet(){
 const {pathname}=useLocation()
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 async function access(action){
   setBusy(true)
   const tripId='preview'
   try{
     if(action==='join'){
       await auth.companions('join',{token:pathname.slice('/join/'.length)})
       location.replace('?guest=1&joined=1#/trips')
       return
     }
     if(action==='invite'){
       const {token}=await auth.companions('invite',{tripId,role:'viewer'})
       location.assign('?guest=1#/join/'+token)
       return
     }
     const {people}=await auth.companions('people',{tripId})
     if(people.length!==1){setStatus('Нужен один тестовый участник');return}
     await auth.companions(action,{tripId,userId:people[0].userId,...(action==='role'?{role:'editor'}:{})})
     setStatus(action==='role'?'Гость может редактировать':'Доступ гостя отозван')
   }catch{setStatus('Не удалось изменить доступ')}
   finally{setBusy(false)}
 }
 async function push(){
   setBusy(true)
   try{
     await pushChanges()
     setStatus('Сохранено на тестовом сервере')
   }catch(e){setStatus(e.status===409?'Конфликт версий. Изменения не отправлены.':'Ошибка синхронизации')}
   finally{setBusy(false)}
 }
 return <><p>Локальная проверка. Только вымышленные данные. Перед перезагрузкой нажмите «Синхронизировать».</p>
 <p>{guest?'Гость':'Владелец'} · <a href={guest?'?owner=1#/trips':'?guest=1#/trips'}>{guest?'Открыть кабинет владельца':'Открыть кабинет гостя'}</a></p>
 {guest ? pathname.startsWith('/join/')&&<button className="btn" disabled={busy} onClick={()=>access('join')}>Принять приглашение</button> :
 <fieldset disabled={busy}><legend>Тестовое путешествие в Стамбул</legend>
 <button className="btn" onClick={()=>access('invite')}>Пригласить и перейти к гостю</button>
 <button className="btn" onClick={()=>access('role')}>Разрешить редактирование</button>
 <button className="btn" onClick={()=>access('remove')}>Отозвать доступ</button></fieldset>}
 <Link className="btn" to="/trips">Все путешествия</Link>
 <button className="btn" disabled={busy} onClick={push}>Синхронизировать</button>
 <p role="status">{status}</p>
 <Routes><Route path="/trips/new" element={<TripForm/>}/><Route path="/trips/:id/edit" element={<TripForm/>}/>
 <Route path="/trips/:id" element={<TripView/>}/>
 <Route path="/trips/:id/today" element={<MyDay/>}/>
 <Route path="/trips/:id/budget" element={<TripBudget/>}/>
 <Route path="/trips/:id/add" element={<AddItem/>}/>
 <Route path="/trips/:id/items/new" element={<ItemForm key={pathname}/>}/>
 <Route path="/items/:itemId" element={<ItemView key={pathname}/>}/>
 <Route path="/items/:itemId/edit" element={<ItemForm key={pathname}/>}/><Route path="/settings/trash" element={<Trash/>}/>
 <Route path="/trips" element={<TripsList/>}/><Route path="/" element={<TripsList/>}/>
 <Route path="*" element={<p>Раздел пока недоступен на стенде.</p>}/></Routes></>
}
window.addEventListener('pagehide',e=>{if(!e.persisted)void db.delete()})
boot().catch(()=>root.render(<p role="alert">Ошибка запуска тестового кабинета</p>))
