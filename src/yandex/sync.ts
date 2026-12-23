import { useSyncExternalStore } from 'react'
import { accountClient } from '../yandexAuth'
import { tripSync } from '../yandexSync'
import { readCabinet } from '../yandexCabinet'
import { openTestDatabase } from '../db'
import { nameProblem } from '../profile'
import type { SyncState } from '../sync'
import type { SharedMap } from '../access'
import { replica } from './queue'

export type { SyncState }
const local = location.origin==='http://127.0.0.1:5192'
if (!local && (!location.hostname.startsWith('sh-test-') || location.protocol!=='https:' || /(^|\.)svoimhodom\.online$/.test(location.hostname))) throw Error('Test origin required')
// Keep the HTTPS-only adapter contract. Only the fixed loopback test server uses HTTP.
const origin=local?'https://loopback.invalid':location.origin
const send:typeof fetch=(url,init)=>{
  const target=new URL(String(url))
  if (target.origin!==origin || !target.pathname.startsWith('/v1/')) throw Error('Unexpected endpoint')
  return fetch(target.pathname,{...init,credentials:location.hostname.endsWith('.localhost')?'same-origin':'omit',signal:AbortSignal.timeout(20000)})
}
export const account=accountClient(origin,send)
const flush=tripSync(origin,account.session,send)
let state: SyncState & {shared:SharedMap} = {
  ready:true,user:null,syncing:false,pending:0,lastSync:null,error:'',shared:Object.create(null),
}
const listeners=new Set<()=>void>()
function update(patch:Partial<typeof state>) {
  state={...state,...patch}
  for(const listener of listeners) listener()
}
export function useSyncState(){
  return useSyncExternalStore(cb=>{listeners.add(cb);return ()=>listeners.delete(cb)},()=>state)
}
export function message(e:unknown) {
  const status=(e as {status?:number})?.status
  if (status===401) return 'Сессия завершена. Войдите снова. Очередь сохранена.'
  if (status===403) return 'Недостаточно прав. Проверьте доступ у владельца поездки.'
  if (status===409) return 'Запись изменилась на другом устройстве. Локальная версия сохранена. Сохраните копию перед сверкой.'
  if (status===429) return 'Слишком много запросов. Повторите позже.'
  if (status===413) return 'Файл пуст или больше 1,75 МиБ. Синхронизация поездки приостановлена.'
  if (status===400) return 'Проверьте данные. Размер записи ограничен 32 КиБ.'
  if (status && status>=500) return 'Сервис временно недоступен. Повторим позже.'
  return 'Нет связи с сервером или истекло время ожидания. Повторим позже.'
}
let client: ReturnType<typeof replica> | undefined
let running: Promise<void>|undefined
let timer: ReturnType<typeof setTimeout>
function schedule(delay=700) {
  clearTimeout(timer)
  timer=setTimeout(()=>void syncNow(),delay)
}
async function changed(){
  if (!client) return
  update({pending:await client.count()})
  schedule()
}
async function synchronize() {
  if (!client || !state.user) return
  update({syncing:true,error:''})
  try {
    if(!navigator.onLine) throw Error('Offline')
    const profile=await client.sync()
    if(state.user) update({lastSync:Date.now(),user:{...state.user,name:profile.name??''}})
  } catch(e) {
    update({error:message(e)})
    if ((e as {status?:number})?.status===401 || !account.session()) {
      update({user:null,ready:true})
      void account.logout().catch(()=>{})
    }
  } finally {
    update({syncing:false,shared:await client.shared(),pending:await client.count()})
  }
}
export function syncNow():Promise<void> {
  if(running) { schedule(1200); return running }
  running=synchronize().finally(()=>{running=undefined})
  return running
}
export async function signIn(email:string,password:string) {
  try {
    if(client){ location.reload(); return '' }
    const id=await account.login(email,password)
    const db=openTestDatabase(JSON.stringify([location.origin,id]))
    client=replica(db,account,flush,readCabinet,()=>void changed())
    await db.open()
    window.addEventListener('online',()=>schedule(0))
    window.addEventListener('offline',()=>update({error:message(null)}))
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(0)})
    setInterval(()=>{
      if (!document.hidden && (state.pending || !account.session() || Date.now()-(state.lastSync??0)>=300000)) schedule(0)
    },60000)
    update({ready:false,user:{id,email,name:''},pending:await client.count()})
    await syncNow()
    update({ready:true})
    return ''
  } catch(e) {
    return (e as {status?:number})?.status===401?'Неверная почта или пароль':message(e)
  }
}
export async function updateName(name:string){
  const error=nameProblem(name)
  if (error) return error
  try {
    const result=await account.rename(name.trim())
    if(state.user)update({user:{...state.user,name:result.name}})
    return ''
  } catch(e){return message(e)}
}
export async function signOut(){
  update({user:null})
  try {await account.logout()} catch { /* local bearer already discarded */ }
  location.replace(location.pathname)
  location.reload()
}

// The shared AccountSection is mounted only for signed-in profiles.
export async function sendPasswordReset(email:string) {
  try {await account.recover(email);return ''} catch(e){return message(e)}
}
export async function signUp(email:string) {
  try {await account.signup(email);return {error:'',needsConfirm:true}}
  catch(e){return {error:message(e),needsConfirm:false}}
}
