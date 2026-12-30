import { useSyncExternalStore } from 'react'
import { accountClient } from '../yandexAuth'
import { tripSync } from '../yandexSync'
import { readCabinet } from '../yandexCabinet'
import { openTestDatabase } from '../db'
import { remember, restore, fresh, forget, current, watch } from './session'
import { forgetView } from './offline-view'
import { nameProblem } from '../profile'
import type { SyncState } from '../sync'
import type { SharedMap } from '../access'
import { replica, type Review } from './queue'

export type { SyncState }
declare const __YANDEX_LIVE__: boolean
const live=typeof __YANDEX_LIVE__!=='undefined' && __YANDEX_LIVE__
if(live && location.origin!=='https://svoimhodom.online') throw Error('Wrong site')
const local = location.origin==='http://127.0.0.1:5192'
if (!live && !local && (!location.hostname.startsWith('sh-test-') || location.protocol!=='https:' || /(^|\.)svoimhodom\.online$/.test(location.hostname))) throw Error('Test origin required')
// Keep the HTTPS-only adapter contract. Only the fixed loopback test server uses HTTP.
const gateway=live?document.querySelector<HTMLMetaElement>('meta[name="sh-api"]')?.content:''
if(live&&gateway!=='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net')throw Error('Invalid API')
const origin=live?gateway!:local?'https://loopback.invalid':location.origin
const send:typeof fetch=async(url,init)=>{
  const target=new URL(String(url))
  if (target.origin!==origin || !target.pathname.startsWith('/v1/')) throw Error('Unexpected endpoint')
  const headers=new Headers(init?.headers)
  if(live&&headers.has('authorization')){
    headers.set('X-SH-Session',headers.get('authorization')!)
    headers.delete('authorization')
  }
  const response=await fetch(live?target.href:target.pathname,{...init,headers,redirect:'error',credentials:location.hostname.endsWith('.localhost')?'same-origin':'omit',signal:AbortSignal.timeout(20000)})
  if(response.status===401&&new Headers(init?.headers).has('authorization'))lockSession()
  return response
}
export const account=accountClient(origin,send)
const flush=tripSync(origin,account.session,send)
let state: SyncState & {shared:SharedMap; conflict?:boolean} = {
  ready:!live,user:null,syncing:false,pending:0,lastSync:null,error:'',shared:Object.create(null),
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
  if (status===403) return 'Доступ ограничен. Неотправленные правки изолированы на устройстве. Обратитесь к владельцу поездки.'
  if (status===409) return 'Запись изменилась на другом устройстве. Правки сохранены на устройстве. Сравните версии.'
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
  const pending=await client.count()
  if(!state.user)return
  update({pending})
  schedule()
}
async function synchronize() {
  if (!client || !state.user) return
  update({syncing:true,error:'',conflict:false})
  try {
    if(!navigator.onLine) throw Error('Offline')
    const profile=await client.sync()
    if(state.user) update({lastSync:Date.now(),user:{...state.user,name:profile.name??''}})
  } catch(e) {
    if(!state.user)return
    update({error:message(e),conflict:(e as {status?:number})?.status===409})
    if ((e as {status?:number})?.status===401 || !account.session()) {
      lockSession()
    }
  } finally {
    const shared=await client.shared(),pending=await client.count()
    update(state.user?{syncing:false,shared,pending}:{syncing:false})
  }
}
export function syncNow():Promise<void> {
  if(state.user&&!account.session())return renew()
  if(running) { schedule(1200); return running }
  running=synchronize().finally(()=>{running=undefined})
  return running
}
let savedId:string|undefined
async function discard(){
  const id=savedId
  savedId=undefined
  if(id)await forget(id).catch(()=>{})
}
function lockSession(){
  if(!state.user)return
  clearTimeout(timer)
  void discard()
  forgetView()
  update({user:null,ready:true,error:message({status:401}),shared:{},pending:0,conflict:false})
  void account.logout().catch(()=>{})
}
export async function inspectConflict(){
  if(!client||!state.user)throw Error('Locked')
  return await client.review()
}
export async function resolveConflict(review:Review,choice:'local'|'server'){
  if(!client||!state.user||state.user.id!==review.uid)throw Error('Locked')
  await client.resolve(review,choice)
  await syncNow()
}
export async function signIn(email:string,password:string) {
  // The form may be unmounted and reopened while the request is in flight.
  if(!state.ready)return 'Вход уже выполняется.'
  if(client){ location.reload(); return '' }
  if(live)update({ready:false})
  try {
    const id=await account.login(email,password,live&&!!navigator.locks)
    await mount(id,email)
    return ''
  } catch(e) {
    update({ready:true,user:null,shared:{},pending:0})
    return (e as {status?:number})?.status===401?'Неверная почта или пароль':message(e)
  }
}
async function mount(id:string,email:string){
    const restoring=savedId
    const db=openTestDatabase(JSON.stringify([location.origin,id]))
    const next=replica(db,account,flush,readCabinet,()=>void changed())
    await db.open()
    const pending=await next.count()
    // A logout or account switch in another tab can also occur during DB open.
    if(restoring&&(restoring!==savedId||!await current(restoring)))
      throw Object.assign(Error('Session changed'),{status:401})
    client=next
    window.addEventListener('online',()=>schedule(0))
    window.addEventListener('offline',()=>update({error:message(null)}))
    document.addEventListener('visibilitychange',()=>{
      if(!account.session())void renew()
      else if(!document.hidden)schedule(0)
    })

    setInterval(()=>{
      if (!document.hidden && (state.pending || !account.session() || Date.now()-(state.lastSync??0)>=300000)) schedule(0)
    },60000)
    update({ready:false,user:{id,email,name:''},pending})
    await syncNow()
    // Never mount an old shared cache if the first ACL read failed.
    if(state.user&&!client.verified()){
      update({user:null,ready:true,shared:{},pending:0})
      if(!savedId)void account.logout().catch(()=>{})
      return
    }
    const saved=account.snapshot(email)
    if(live&&!savedId&&saved&&state.user){
      const id=await remember(saved).catch(()=>undefined)
      if(account.session()?.token===saved.token)savedId=id
      else if(id)await forget(id)
    }
    arm()
    update({ready:true})
}

let expiry:ReturnType<typeof setTimeout>
let renewal:ReturnType<typeof setTimeout>
let refreshing=false
function arm(){
  clearTimeout(expiry)
  clearTimeout(renewal)
  if(!state.user)return
  const saved=account.snapshot(state.user.email)
  expiry=setTimeout(()=>void renew(),account.remaining())
  if(savedId&&saved?.refresh&&saved.deadline&&saved.deadline>saved.until)
    renewal=setTimeout(()=>void renew(),Math.max(0,account.remaining()-60000))
}
async function renew(){
  if(!state.user)return
  const id=savedId
  if(!id)return lockSession()
  const expired=!account.session()
  if(expired)update({ready:false})
  if(refreshing)return
  refreshing=true
  try{
    const next=await fresh(id,account.rotate)
    if(!state.user||savedId!==id)return
    await account.resume(next,true)
    if(!state.user||savedId!==id)return
    if(!await current(id))return lockSession()
    arm()
    if(!state.ready){
      await running
      if(!state.user||savedId!==id)return
      client?.invalidateAccess()
      await syncNow()
      if(state.user&&!client?.verified()){
        update({ready:true,user:null,shared:{},pending:0,error:state.error||message(null)})
      }else if(state.user)update({ready:true})
    }
  }catch(e){
    if(!state.user||savedId!==id)return
    if((e as {status?:number}).status===401)return lockSession()
    if(!account.session()){
      // Keep encrypted credentials for a later online retry, hide the cabinet.
      update({user:null,ready:true,shared:{},pending:0,error:message(e)})
      return
    }
    renewal=setTimeout(()=>void renew(),15000)
  }finally{refreshing=false}
}
async function bootstrap(){
  const saved=await restore().catch(()=>null)
  if(!saved){update({ready:true});return}
  savedId=saved.id
  try{
    await account.resume(await fresh(saved.id,account.rotate))
    if(!await current(saved.id))throw Object.assign(Error('Session changed'),{status:401})
    await mount(saved.value.uid,saved.value.email)
  }catch(e){
    const denied=(e as {status?:number}).status===401
    if(denied)await discard()
    update({ready:true,user:null,error:denied?'':message(e)})
  }
}
if(live){
  watch(()=>{
    const id=savedId
    if(id)void current(id).then(ok=>{
      if(!ok&&savedId===id){
        savedId=undefined
        lockSession()
      }
    }).catch(()=>lockSession())
  })
  // Confirmation links must reach the password form even with an existing session.
  if(location.hash.startsWith('#/account/confirm?'))update({ready:true})
  else void bootstrap()
}
export async function syncForHandoff(){
  if(!client||!state.user||!navigator.onLine)throw Error('Для передачи нужен вход и интернет.')
  await syncNow()
  if(!state.user||state.error||state.syncing||await client.count())
    throw Error('Сначала синхронизируйте все изменения и проверьте права.')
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
  forgetView()
  update({user:null,shared:{},pending:0,conflict:false})
  const clear=discard()
  try {await account.logout()} catch { /* local bearer already discarded */ }
  await clear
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
