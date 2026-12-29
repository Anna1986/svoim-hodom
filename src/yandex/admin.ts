import {useSyncExternalStore} from 'react'
import type {Trip,Item} from '../db'
import type {Stats,SupportRequest,Grant,ChatMessage,Thread,AdminUserRow} from '../admin'
import {request} from './request'
import {account,syncForHandoff} from './sync'

export const isAdmin=()=>request<boolean>('is-admin').catch(()=>false)
export const adminStats=()=>request<Stats>('admin-stats')
export const adminUsersList=()=>request<AdminUserRow[]>('admin-users')
export const supportList=()=>request<SupportRequest[]>('support-list')
export const userTrips=(userId:string)=>request<{trips:Trip[];items:Item[]}>('support-view',{userId})
export const myGrant=()=>request<Grant|null>('support-grant')
export const myAccessLog=()=>request<string[]>('support-log')
async function change(action:string,fields:object={}){
  try{
    if(action==='support-open')await syncForHandoff()
    await request(action,fields)
    return ''
  }catch(e){return (e as Error).message}
}
export const openSupport=(hours:number,note:string)=>change('support-open',{hours,note})
export const closeSupport=()=>change('support-close')
export const myMessages=()=>request<ChatMessage[]>('support-messages')
export const sendSupportMessage=(text:string)=>change('support-send',{text,key:crypto.randomUUID()})
export const adminThreads=()=>request<Thread[]>('support-threads')
export async function adminThread(userId:string){
  const rows=await request<ChatMessage[]>('support-messages',{userId})
  if(rows.some(m=>!m.from_admin&&!m.read_at))await request('support-read',{userId})
  return rows
}
export const adminReply=(userId:string,text:string)=>change('support-send',{userId,text,key:crypto.randomUUID()})
let unread=0
const listeners=new Set<()=>void>()
function update(n:number){unread=n;for(const fn of listeners)fn()}
export async function markSupportRead(){
  try{await request('support-read');update(0)}catch{/* refresh after reconnect */}
}
async function refresh(){
  if(document.hidden||!navigator.onLine||!account.session())return
  try{update(await request<number>('support-unread'))}catch{/* retain previous count */}
}
let timer:ReturnType<typeof setInterval>
function subscribe(fn:()=>void){
  listeners.add(fn)
  if(listeners.size===1){void refresh();timer=setInterval(refresh,60000)}
  return ()=>{listeners.delete(fn);if(!listeners.size)clearInterval(timer)}
}
export const useSupportUnread=()=>useSyncExternalStore(subscribe,()=>unread)
