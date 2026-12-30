import Dexie from 'dexie'
import type { SavedSession } from '../yandexAuth'

// One encrypted login per browser profile. No password or refresh credential.
// Non-exportable keys protect stored bytes, not against script execution on this origin.
type Envelope={id:string; key:CryptoKey; iv:Uint8Array<ArrayBuffer>; ciphertext:ArrayBuffer}
const db=new Dexie('svoimhodom-yandex-session-v1')
db.version(1).stores({login:''})
const login=db.table<Envelope,string>('login')
const slot='current'
const signal='sh-session-change'
const encode=new TextEncoder()
export async function remember(value:SavedSession,expected?:string){
  const id=expected??crypto.randomUUID()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode.encode(id)},key,encode.encode(JSON.stringify(value)))
  await db.transaction('rw',login,async()=>{
    if(expected&&(await login.get(slot))?.id!==expected)throw Error('Session changed')
    await login.put({id,key,iv,ciphertext},slot)
  })
  notify()
  return id
}
export async function forget(id:string){
  const removed=await db.transaction('rw',login,async()=>{
    if((await login.get(slot))?.id!==id)return false
    await login.delete(slot)
    return true
  })
  if(removed)notify()
}
export async function current(id:string){
  return (await login.get(slot))?.id===id
}
export async function restore(){
  const row=await login.get(slot)
  if(!row)return null
  try{
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:encode.encode(row.id)},row.key,row.ciphertext)
    const value:SavedSession=JSON.parse(new TextDecoder().decode(bytes))
    if(typeof value.email==='string'&&value.email&&Number.isSafeInteger(value.until)&&(value.deadline??value.until)>Date.now())
      return {id:row.id,value}
  }catch{ /* Unreadable or modified: require a fresh login. */ }
  await forget(row.id)
  return null
}
function notify(){
  try{localStorage.setItem(signal,crypto.randomUUID())}catch{ /* visibility checks remain active */ }
}
export function watch(check:()=>void){
  window.addEventListener('storage',e=>{if(e.key===signal||e.key===null)check()})
  window.addEventListener('focus',check)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()})
}

// Read again inside the origin-wide lock. Other tabs may already have rotated.
// The encrypted slot id stays fixed until explicit logout or another login.
export async function fresh(id:string,rotate:(s:SavedSession)=>Promise<SavedSession>){
  const work=async()=>{
    const row=await restore()
    if(row?.id!==id)throw Object.assign(Error('Session changed'),{status:401})
    const value=row.value
    if(value.refresh&&value.deadline&&value.deadline>value.until&&value.until<=Date.now()+60000){
      const next=await rotate(value)
      await remember(next,id)
      return next
    }
    return value
  }
  return navigator.locks?navigator.locks.request('sh-account-refresh',work):work()
}
