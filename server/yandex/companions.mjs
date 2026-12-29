import {randomBytes} from 'node:crypto'
import {ApiError,digest,requireInput} from './sync.mjs'
const deny=()=>{throw new ApiError(403,'forbidden')}
const valid=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
const roles=['viewer','editor']
export async function companions(tx,uid,body,now){
  const {action,role,userId,token}=body
  if(action==='shared'){
    const cursor=body.cursor??''
    requireInput(cursor===''||valid(cursor))
    const page=await tx.after('shared/'+uid,cursor,21)
    const trips=[]
    for(const {id} of page.slice(0,20)){
      const membership=await tx.get('members/'+id,uid)
      if(!roles.includes(membership?.role)) continue
      const trip=await tx.get('records/'+id,id)
      if(trip && !trip.deleted && trip.data.trashedAt==null)
        trips.push({id,title:String(trip.data.title??'').slice(0,200),role:membership.role})
    }
    return {trips,next:page.length>20?page[19].id:null}
  }
  let tripId=body.tripId, invite
  if(action==='join'||action==='info'){
    requireInput(typeof token==='string' && /^[\w-]{43}$/.test(token))
    invite=await tx.get('invitations',digest(token))
    if(!invite || invite.until<=now || !roles.includes(invite.role)) deny()
    tripId=invite.tripId
  }
  requireInput(valid(tripId))
  const head=await tx.get('trips',tripId)
  if(!head) deny()
  if(head.draft&&!(uid===head.owner&&action==='people'))deny()
  const members='members/'+tripId
  const trip=await tx.get('records/'+tripId,tripId)
  if(!trip || trip.deleted) deny()
  if(action==='join'||action==='info'){
    if(head.owner!==invite.owner || trip.data.trashedAt!=null ||
      await tx.get('invite-keys/'+tripId,invite.role)!==digest(token)) deny()
    // A removed or downgraded member cannot reuse a previously issued link.
    // A fresh invitation with a different secret can grant access again.
    const excluded=await tx.get('withdrawn/'+tripId,uid)
    if(excluded?.includes(digest(token))) deny()
    const previous=await tx.get(members,uid)
    if(action==='info') return {
      trip_id:tripId,role:invite.role,title:trip.data.title,
      owner_name:(await tx.get('profiles',head.owner))?.name??null,
      own:head.owner===uid,joined:Boolean(previous),
    }
    if(head.owner===uid) deny()
    if(!previous){
      await tx.put(members,uid,{role:invite.role,userId:uid})
      await tx.put('shared/'+uid,tripId,{id:tripId})
    }
    return {tripId,role:previous?.role??invite.role}
  }
  if(action==='remove' && userId===uid && uid!==head.owner){
    await tx.remove(members,uid)
    await tx.remove('shared/'+uid,tripId)
    return {removed:true}
  }
  if(head.owner!==uid && !(action==='people' && trip.data.trashedAt==null &&
    roles.includes((await tx.get(members,uid))?.role))) deny()
  if(action==='active'){
    for(const kind of roles){
      const key=await tx.get('invite-keys/'+tripId,kind)
      if(key && (await tx.get('invitations',key))?.until>now)return {active:true}
    }
    return {active:false}
  }
  if(action==='remove'||action==='role'){
    requireInput(valid(userId)&&userId!==uid)
    if(!await tx.get(members,userId)) deny()
    if(action==='remove'||role==='viewer'){
      await tx.put('event-barrier',tripId,randomBytes(16).toString('hex'))
      const tokens=[]
      for(const kind of roles){
        const key=await tx.get('invite-keys/'+tripId,kind)
        if(key)tokens.push(key)
      }
      await tx.put('withdrawn/'+tripId,userId,tokens)
    }
    if(action==='remove'){
      await tx.remove(members,userId)
      await tx.remove('shared/'+userId,tripId)
      return {removed:true}
    }
    requireInput(roles.includes(role))
    await tx.put(members,userId,{role,userId})
    return {role}
  }
  if(action==='people'){
    const cursor=body.cursor??''
    requireInput(cursor===''||valid(cursor))
    const page=await tx.after(members,cursor,21)
    const people=[]
    for(const member of page.slice(0,20)){
      const profile=await tx.get('profiles',member.userId)
      people.push({userId:member.userId,role:member.role,name:profile?.name??null})
    }
    return {people,owner:{userId:head.owner,name:(await tx.get('profiles',head.owner))?.name??null,role:'owner'},next:page.length>20?page[19].userId:null}
  }
  requireInput(action==='revoke'||(action==='invite'&&roles.includes(role)))
  if(action==='revoke')await tx.put('event-barrier',tripId,randomBytes(16).toString('hex'))
  const keys='invite-keys/'+tripId
  for(const kind of action==='invite'?[role]:roles){
    const old=await tx.get(keys,kind)
    if(old) {await tx.remove('invitations',old);await tx.remove(keys,kind)}
  }
  if(action==='revoke') return {revoked:true}
  if(trip.data.trashedAt!=null) deny()
  const secret=randomBytes(32).toString('base64url')
  const until=now+7*86400000
  await tx.put(keys,role,digest(secret))
  await tx.put('invitations',digest(secret),{owner:uid,role,tripId,until})
  return {token:secret,until}
}
