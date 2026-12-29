import { account, message, syncNow, useSyncState } from './sync'
import type { Person, TripAccess, InviteInfo } from '../members'
import type { Role } from '../access'

export function useSharedTrips(){ return useSyncState().shared }
export function useTripAccess(id?:string):TripAccess {
  const {shared,user}=useSyncState()
  const grant=id && Object.hasOwn(shared,id) ? shared[id] : undefined
  return grant ? {ownerId:grant.owner,role:grant.role,shared:true,canEdit:grant.role==='editor'}
    : {ownerId:user?.id??null,role:'owner',shared:false,canEdit:Boolean(user)}
}
export const ROLE_LABEL={owner:'владелец',editor:'может менять',viewer:'только смотрит'}
async function request(...args:Parameters<typeof account.companions>){
  try { return await account.companions(...args) }
  catch(e){ throw Error(message(e)) }
}
export async function listPeople(ownerId:string,tripId:string){
  const result:Person[]=[]
  let cursor=''
  do {
    const page=await request('people',{tripId,cursor})
    if(page.owner.userId!==ownerId) throw Error('Владелец изменился')
    if(!cursor) result.push({user_id:ownerId,name:page.owner.name??'',role:'owner'})
    for(const p of page.people) result.push({user_id:p.userId,name:p.name??'',role:p.role})
    if(page.next!==null && !(page.next>cursor)) throw Error('Ошибка загрузки участников')
    cursor=page.next
  } while(cursor)
  return result
}
export const setMemberRole=(tripId:string,userId:string,role:Role)=>request('role',{tripId,userId,role})
export const removeMember=(tripId:string,userId:string)=>request('remove',{tripId,userId})
export async function leaveTrip(tripId:string){
  const user=account.session()
  if(!user) throw Error('Войдите снова')
  await removeMember(tripId,user.uid)
  await syncNow()
}
export const inviteUrl=(token:string)=>location.origin+'/#/join/'+token
export async function getInvite(tripId:string,role:Role){
  await syncNow()
  return (await request('invite',{tripId,role})).token
}
export const hasInvites=async(tripId:string)=>(await request('active',{tripId})).active
export const revokeInvites=(tripId:string)=>request('revoke',{tripId})
export async function inviteInfo(token:string):Promise<InviteInfo|null>{
  if(!/^[\w-]{43}$/.test(token))return null
  try {return await account.companions('info',{token})}
  catch(e){if((e as {status?:number}).status===403)return null;throw Error(message(e))}
}
export async function joinTrip(token:string){
  const {tripId}=await request('join',{token})
  await syncNow()
  return tripId
}
// The gate preserves the hash until login. Never persist invitation tokens.
export const pendingInvite=()=>null
export function setPendingInvite(){}
