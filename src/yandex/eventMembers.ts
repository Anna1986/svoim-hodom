import type {EventPerson,EventInviteInfo,InviteScope,GuestEvent,EventFile} from '../eventMembers'
import type {Role} from '../access'
import {db,type Item} from '../db'
import {request} from './request'
import {account,syncForHandoff,syncNow} from './sync'

async function target(itemId:string){
  const row=await db.items.get(itemId)
  if(!row)throw Error('Событие недоступно')
  return {itemId,tripId:row.tripId}
}
export async function eventPeople(itemId:string){return request<EventPerson[]>('event-people',await target(itemId))}
export async function eventInvitesExist(itemId:string){return request<boolean>('event-active',await target(itemId))}
export async function createEventInvite(itemId:string,scope:InviteScope,role:Role){
  await syncForHandoff()
  const {token}=await request<{token:string}>('event-invite',{...await target(itemId),scope,role})
  return location.origin+'/#/event-join/'+token
}
export async function revokeEventInvites(itemId:string){await request('event-revoke',await target(itemId))}
export async function removeEventMember(ownerId:string,itemId:string,userId:string){
  const item=userId===account.session()?.uid?{itemId}:await target(itemId)
  await request('event-remove',{...item,userId,ownerId})
}
async function nullable<T>(action:string,fields:object){
  try{return await request<T>(action,fields)}
  catch(e){if((e as {status?:number}).status===403)return null;throw e}
}
export const eventInviteInfo=(token:string)=>nullable<EventInviteInfo>('event-info',{token})
export async function joinEvent(token:string){
  const result=await request<EventInviteInfo&{owner_id:string}>('event-join',{token})
  if(result.scope==='trip'||result.own)await syncNow()
  return result
}
export const myEvents=()=>request<GuestEvent[]>('event-list')
export async function fetchGuestEvent(ownerId:string,itemId:string){
  const result=await nullable<{item:Item;files:Omit<EventFile,'url'>[]}>('event-open',{ownerId,itemId})
  if(!result)return null
  return {item:result.item,files:result.files.map(f=>({...f,url:'',download:async()=>{
    const {content}=await request<{content:string}>('event-file',{ownerId,itemId,fileId:f.id})
    const bytes=Uint8Array.from(atob(content),c=>c.charCodeAt(0))
    if(bytes.length!==f.size)throw Error('Не удалось проверить размер файла.')
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
    a.download=f.name
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }}))}
}
// Hash routing survives authentication. Never persist invite tokens.
export const pendingEventInvite=()=>null
export function setPendingEventInvite(){}
