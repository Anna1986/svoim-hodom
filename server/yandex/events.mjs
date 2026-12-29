import {randomBytes} from 'node:crypto'
import {ApiError,requireInput,digest} from './sync.mjs'
const deny=()=>{throw new ApiError(403,'forbidden')}
const valid=s=>typeof s==='string'&&/^[\w-]{1,80}$/.test(s)
const guestKey=(owner,id)=>owner+'/'+id
async function resource(tx,trip,id){
  if(!valid(trip)||!valid(id))deny()
  const head=await tx.get('trips',trip)
  const root=await tx.get('records/'+trip,trip)
  const item=await tx.get('records/'+trip,id)
  if(!head||head.draft||!root||root.data.trashedAt!=null||item?.kind!=='item'||
    item.deleted||item.data.category!=='voucher'||item.data.tripId!==trip)deny()
  return {owner:head.owner,trip,id,item:item.data,gen:await tx.get('event-generation/'+trip,id)??0}
}
async function access(tx,uid,owner,id){
  if(!valid(owner)||!valid(id))deny()
  const row=await tx.get('guest/'+uid,guestKey(owner,id))
  if(!row)deny()
  const r=await resource(tx,row.trip,id)
  const member=await tx.get('event-members/'+r.trip+'/'+id,uid)
  if(r.owner!==owner||row.gen!==r.gen||member?.gen!==r.gen||member.scope!=='event')deny()
  return r
}
function projection(item){
  const {id,category,title,place,startDate,startTime,endDate,endTime,notes,link,bookingRef,ticketPrice,eventType}=item
  return {id,category,title,place,startDate,startTime,endDate,endTime,notes,link,bookingRef,ticketPrice,eventType}
}
export async function eventAction(tx,uid,b,now){
  const {action,itemId:id,tripId:trip,ownerId,token}=b
  if(action==='event-list'){
    const list=[]
    for(const row of await tx.after('guest/'+uid,'',101)){
      try{
        const r=await access(tx,uid,row.owner,row.id)
        list.push({owner_id:r.owner,item:projection(r.item)})
      }catch(e){if(!(e instanceof ApiError&&e.status===403))throw e}
    }
    requireInput(list.length<=100)
    return list
  }
  if(action==='event-open'||action==='event-file'){
    const r=await access(tx,uid,ownerId,id)
    const scope='files/'+r.trip+'/'+id
    if(action==='event-file'){
      requireInput(valid(b.fileId))
      const file=await tx.get(scope,b.fileId)
      if(!file||file.metadata?.ownerId!==id||file.metadata.id!==b.fileId)deny()
      return file
    }
    const files=await tx.after(scope,'',101)
    requireInput(files.length<=100)
    return {item:projection(r.item),files:files.map(f=>{
      if(f.metadata.ownerId!==id)deny()
      const {id:fileId,name,mime,createdAt}=f.metadata
      return {id:fileId,ownerId:id,ownerType:'item',name,mime,createdAt,size:f.size}
    })}
  }
  if(action==='event-info'||action==='event-join'){
    requireInput(typeof token==='string'&&/^[\w-]{43}$/.test(token))
    const hash=digest(token),link=await tx.get('event-links',hash)
    if(!link||link.until<=now)deny()
    const r=await resource(tx,link.trip,link.id)
    const {scope,role}=link
    const memberScope='event-members/'+r.trip+'/'+r.id
    const current=await tx.get(memberScope,uid)
    if(r.owner!==link.owner||r.gen!==link.gen||
      !link.epoch||(await tx.get('event-keys/'+r.trip,r.id))?.epoch!==link.epoch||
      link.seq<=(await tx.get('event-withdrawn/'+r.trip+'/'+r.id,uid)??0)||
      (scope==='trip'&&link.barrier!==(await tx.get('event-barrier',r.trip)??null)))deny()
    const own=r.owner===uid
    const result={item_id:r.id,trip_id:scope==='trip'?r.trip:null,scope,role,own}
    if(action==='event-info')return {...result,title:r.item.title,owner_name:(await tx.get('profiles',r.owner))?.name??'',
      joined:current?.gen===r.gen}
    if(!own){
      if(scope==='trip'){
        const prior=await tx.get('members/'+r.trip,uid)
        if(!prior){
          await tx.put('members/'+r.trip,uid,{userId:uid,role})
          await tx.put('shared/'+uid,r.trip,{id:r.trip})
        }
      }
      // An independent event grant is never silently widened by a trip membership.
      if(scope==='event'||current?.gen!==r.gen){
        await tx.put(memberScope,uid,{userId:uid,scope,gen:r.gen})
        if(scope==='event')await tx.put('guest/'+uid,guestKey(r.owner,r.id),{owner:r.owner,id:r.id,trip:r.trip,gen:r.gen})
      }
    }
    return {...result,owner_id:r.owner}
  }
  const r=action==='event-remove'&&b.userId===uid?await access(tx,uid,ownerId,id):await resource(tx,trip,id)
  if(r.owner!==uid&&!(action==='event-remove'&&b.userId===uid))deny()
  const members='event-members/'+r.trip+'/'+id,keys='event-keys/'+r.trip
  const previous=await tx.get(keys,id)
  if(action==='event-people'){
    const people=[]
    const rows=await tx.after(members,'',101)
    requireInput(rows.length<=100)
    for(const m of rows){
      if(m.gen!==r.gen)continue
      const role=m.scope==='trip'?(await tx.get('members/'+r.trip,m.userId))?.role:'viewer'
      if(role)people.push({user_id:m.userId,scope:m.scope,role,name:(await tx.get('profiles',m.userId))?.name??''})
    }
    return people
  }
  if(action==='event-active')return !!previous&&previous.gen===r.gen&&
    (previous.eventUntil>now||previous.tripUntil>now&&previous.barrier===(await tx.get('event-barrier',r.trip)??null))
  requireInput(['event-invite','event-remove','event-revoke'].includes(action))
  const seq=(previous?.seq??0)+1
  if(action==='event-revoke'){
    await tx.put(keys,id,{seq,gen:r.gen})
    return true
  }
  if(action==='event-remove'){
    requireInput(valid(b.userId)&&ownerId===r.owner)
    // Revoke all older invitations for this user, not for other guests.
    await tx.put('event-withdrawn/'+r.trip+'/'+id,b.userId,previous?.seq??0)
    await tx.remove(members,b.userId)
    await tx.remove('guest/'+b.userId,guestKey(r.owner,id))
  }
  if(action!=='event-invite')return true
  requireInput(['event','trip'].includes(b.scope)&&['viewer','editor'].includes(b.role))
  const secret=randomBytes(32).toString('base64url'),hash=digest(secret),until=now+604800000
  const state=previous?.gen===r.gen?previous:{}
  const epoch=state.epoch??randomBytes(16).toString('hex')
  const barrier=await tx.get('event-barrier',trip)??null
  await tx.put(keys,id,{...state,seq,epoch,gen:r.gen,...(b.scope==='event'?{eventUntil:until}:{tripUntil:until,barrier})})
  await tx.put('event-links',hash,{trip,id,owner:uid,gen:r.gen,scope:b.scope,until,epoch,seq,
    role:b.scope==='event'?'viewer':b.role,barrier})
  return {token:secret}
}
