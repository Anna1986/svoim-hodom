// Opt-in synthetic service. Never register on the preview or migration worker.
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {ApiError,requireInput,sync,digest} from './sync.mjs'
import {session} from './auth.mjs'
import {eventAction} from './events.mjs'

const deny=()=>{throw new ApiError(403,'forbidden')}
const conflict=()=>{throw new ApiError(409,'conflict')}
const valid=s=>typeof s==='string'&&/^[\w-]{1,80}$/.test(s)
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const text=(s,max=4000)=>typeof s==='string'&&s.length<=max
const date=n=>new Date(n).toISOString()
const admin=async(tx,uid)=>(await tx.get('workspace-role','admin'))?.uid===uid
const bounded=async(tx,scope)=>{
  const rows=await tx.after(scope,'',101)
  if(rows.length>100)throw new ApiError(413,'test_capacity')
  return rows
}
const person=async(tx,user_id)=>({user_id,name:(await tx.get('profiles',user_id))?.name??'',
  email:(await tx.get('directory',user_id))?.email??''})

// Source dates are calendar labels, not timestamps. Never shift or merge visitor IDs.
async function traffic(tx,now,requested){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Samara'}).format(now)
  const day=requested??date(Date.parse(today)-86400000).slice(0,10)
  requireInput(typeof day==='string'&&/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&
    date(Date.parse(day)).slice(0,10)===day&&day<today)
  const totals=await tx.get('source-totals','supabase')
  const bySource={}
  for(const source of ['supabase','yandex']){
    const rows=await tx.after('visits/'+source,'',10001)
    if(rows.length>10000||source==='supabase'&&rows.length!==(totals?.visits??0))throw new ApiError(409,'inventory_mismatch')
    const closed=rows.filter(r=>r.day<=day)
    const last=rows.at(-1)?.day
    const unique=n=>new Set(closed.filter(v=>Date.parse(day)-Date.parse(v.day)<n*86400000).map(v=>v.visitor)).size
    const daily=new Map()
    for(const v of closed)if(Date.parse(day)-Date.parse(v.day)<30*86400000)daily.set(v.day,(daily.get(v.day)??0)+1)
    bySource[source]=rows.length?{last_observed:last,visitors_total:unique(Infinity),
      visitors_today:last>=day?unique(1):null,visitors_7d:last>=day?unique(7):null,
      visitors_30d:last>=day?unique(30):null,visits_by_day:[...daily].map(([day,n])=>({day,n}))}:null
  }
  return {closed_day:day,timezone:'Europe/Samara',by_source:bySource,shares_at_snapshot:totals?.shares_active??null}
}

function details(d){
  const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&date(Date.parse(s)).slice(0,10)===s
  const range=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b
  requireInput(d&&text(d.destination,200)&&d.destination.trim()&&text(d.origin,120)&&d.origin.trim()&&
    range(d.adults,1,20)&&range(d.duration,1,365)&&Array.isArray(d.children)&&d.children.length<=20&&
    d.children.every(a=>range(a,0,17))&&text(d.wishes)&&
    (d.startDate===''||day(d.startDate))&&(d.endDate===''||day(d.startDate)&&day(d.endDate)&&
      (Date.parse(d.endDate)-Date.parse(d.startDate))/86400000+1===d.duration)&&
    Array.isArray(d.preferences)&&d.preferences.length<=7&&d.preferences.every(p=>
      ['beach','culture','nature','active','family','food','relax'].includes(p))&&
    ['RUB','USD','EUR','KZT','BYN','GEL','AED','CNY'].includes(d.currency)&&
    text(d.budget,15)&&(!d.budget||/^\d{1,12}(\.\d{1,2})?$/.test(d.budget)))
  const {destination,origin,startDate,endDate,duration,adults,children,budget,currency,preferences,wishes}=d
  return {destination:destination.trim(),origin:origin.trim(),startDate,endDate,duration,adults,children,budget,currency,preferences,wishes}
}

async function orders(tx,uid,b,now,isAdmin){
  const {action,id}=b,stamp=date(now)
  const visible=o=>!isAdmin&&!o.delivered_at?{...o,trip_id:null,planner_id:null}:o
  if(action==='order-list'){
    if(b.customerId&&b.customerId!==uid&&!isAdmin)deny()
    return (await bounded(tx,'orders')).filter(o=>(isAdmin||o.customer_id===uid)&&
      (!b.customerId||o.customer_id===b.customerId)).map(visible).sort((a,b)=>b.created_at.localeCompare(a.created_at))
  }
  if(action==='order-customers'){
    if(!isAdmin)deny()
    const customers=[]
    for(const u of new Set((await bounded(tx,'orders')).map(o=>o.customer_id)))customers.push(await person(tx,u))
    return customers
  }
  if(action==='order-alerts'||action==='order-read'){
    const scope='alerts/'+uid
    if(action==='order-alerts')return bounded(tx,scope)
    requireInput(uuid(id))
    await tx.remove(scope,id)
    return true
  }
  requireInput(uuid(id))
  const order=await tx.get('orders',id)
  if(action==='order-submit'){
    const data=details(b.details)
    if(order){
      if(order.customer_id!==uid||!isDeepStrictEqual(order.details,data))conflict()
      return visible(order)
    }
    const row={id,customer_id:uid,details:data,status:'new',planner_id:null,trip_id:null,
      delivered_at:null,created_at:stamp,updated_at:stamp,version:1}
    await tx.put('orders',id,row)
    for(const u of await bounded(tx,'directory'))if(await admin(tx,u.id))
      await tx.put('alerts/'+u.id,id,{id,order_id:id,kind:'new_order',read_at:null})
    return row
  }
  if(!order||!isAdmin&&order.customer_id!==uid)deny()
  if(action==='order-get')return visible(order)
  if(!isAdmin)deny()
  if(action==='order-comments')return (await bounded(tx,'comments/'+id)).sort((a,b)=>a.created_at.localeCompare(b.created_at))
  if(action==='order-comment'){
    requireInput(uuid(b.key)&&text(b.body)&&b.body.trim())
    const prev=await tx.get('comments/'+id,b.key)
    if(prev&&(prev.admin_id!==uid||prev.body!==b.body.trim()))conflict()
    if(!prev)await tx.put('comments/'+id,b.key,{id:b.key,admin_id:uid,body:b.body.trim(),created_at:stamp})
    return true
  }
  if(order.planner_id&&order.planner_id!==uid)deny()
  const save=patch=>tx.put('orders',id,{...order,...patch,version:order.version+1,updated_at:stamp})
  if(action==='order-status'){
    requireInput(['new','working','clarify','cancelled'].includes(b.status))
    if(order.delivered_at)conflict()
    if(order.status===b.status)return true
    if(b.version!==order.version)conflict()
    await save({status:b.status})
    return true
  }
  if(order.customer_id===uid||order.status==='cancelled')deny()
  const compose=action==='order-compose'
  requireInput(compose||action==='order-deliver')
  if(order.trip_id&&(compose||order.delivered_at))return order.trip_id
  if(order.version!==b.version)conflict()
  if(!compose&&!order.trip_id)deny()
  const tripId=order.trip_id??randomUUID(),d=order.details
  const current=await tx.get('records/'+tripId,tripId)
  if(compose?current:(!current||current.data.planningOrderId!==id||!current.data.planningDraft||current.data.trashedAt!=null))conflict()
  const data=compose?{id:tripId,title:d.destination,destination:d.destination,startDate:d.startDate,
    endDate:d.endDate,notes:'',createdAt:now,updatedAt:now,planningOrderId:id,planningDraft:true}:
    {...current.data,planningDraft:false,updatedAt:now}
  await sync(tx,uid,{tripId,cursor:0,operations:[{key:randomUUID(),base:current?.revision??0,
    id:tripId,kind:'trip',deleted:false,data}]},{orderId:id,draft:compose})
  if(compose)await save({trip_id:tripId,planner_id:uid,status:'working'})
  else{
    const customer=order.customer_id
    await tx.put('members/'+tripId,customer,{userId:customer,role:'editor'})
    await tx.put('shared/'+customer,tripId,{id:tripId})
    await tx.put('alerts/'+customer,id,{id,order_id:id,kind:'delivered',read_at:null})
    await save({delivered_at:stamp,status:'ready'})
  }
  return tripId
}

async function support(tx,uid,b,now,isAdmin){
  const {action,userId}=b
  const target=userId??uid
  if(!valid(target)||target!==uid&&!isAdmin)deny()
  const scope='support-chat/'+target
  const grant=await tx.get('support-grants',target)
  const active=grant&&Date.parse(grant.expires_at)>now
  const audit=async(kind,grantId)=>{
    const row={kind,actor:uid,grantId,at:date(now)}
    await tx.put('support-audit/'+target,String(9999999999999-now)+'-'+randomUUID(),row)
  }
  if(action==='support-open'||action==='support-close'){
    if(target!==uid)deny()
    if(action==='support-close'){
      if(grant)await audit('close',grant.id)
      await tx.remove('support-grants',uid)
    }else{
      requireInput(b.hours===24&&text(b.note))
      const id=randomUUID()
      await tx.put('support-grants',uid,{id,user_id:uid,note:b.note.trim(),created_at:date(now),expires_at:date(now+86400000)})
      await audit('open',id)
    }
    return true
  }
  if(action==='support-grant'&&target===uid)return active?grant:null
  if(action==='support-log'&&target===uid)return (await tx.after('support-audit/'+uid,'',100))
    .filter(e=>e.kind==='view').slice(0,10).map(e=>e.at)
  if(action==='support-messages'||action==='support-unread'||action==='support-read'||action==='support-send'){
    const rows=await tx.after(scope,'',100)
    const from_admin=target!==uid
    if(action==='support-messages')return rows.reverse()
    const unread=rows.filter(m=>m.from_admin!==from_admin&&!m.read_at)
    if(action==='support-unread')return unread.length
    if(action==='support-read'){
      for(const m of unread)await tx.put(scope,String(Number.MAX_SAFE_INTEGER-m.id),{...m,read_at:date(now)})
      return true
    }
    requireInput(text(b.text)&&b.text.trim()&&uuid(b.key))
    const fingerprint=digest(JSON.stringify([target,b.text]))
    const prev=await tx.get('support-receipts/'+uid,b.key)
    if(prev&&prev!==fingerprint)conflict()
    if(!prev){
      const id=Math.max(now,(rows[0]?.id??0)+1)
      await tx.put(scope,String(Number.MAX_SAFE_INTEGER-id),{id,from_admin,text:b.text.trim(),created_at:date(now),read_at:null})
      await tx.put('support-receipts/'+uid,b.key,fingerprint)
    }
    return true
  }
  if(!isAdmin)deny()
  if(action==='support-view'){
    if(!active||!userId||grant.user_id!==target)deny()
    const trips=[],items=[]
    for(const t of await bounded(tx,'owned/'+target)){
      const head=await tx.get('trips',t.id)
      if(t.trash||head?.owner!==target||head.orderId)continue
      for(const row of await bounded(tx,'records/'+t.id)){
        if(row.deleted||['visa','insurance'].includes(row.data.category))continue
        const {id,tripId,title,destination,category,startDate,startTime,endDate,endTime,place,placeTo}=row.data
        if(row.kind==='trip')trips.push({id,title,destination,startDate,endDate})
        if(row.kind==='item')items.push({id,tripId,title,category,startDate,startTime,endDate,endTime,place,placeTo})
      }
    }
    await audit('view',grant.id)
    return {trips,items}
  }
  if(action==='support-list'){
    const result=[]
    for(const g of await bounded(tx,'support-grants'))if(Date.parse(g.expires_at)>now)
      result.push({...g,...await person(tx,g.user_id)})
    return result
  }
  if(action==='support-threads'||action==='admin-users'||action==='admin-stats'){
    const result=[]
    let trips=0,items=0,files=0,recent=0,dated=true
    for(const u of await bounded(tx,'directory')){
      if(action==='support-threads'){
        const chat=await tx.after('support-chat/'+u.id,'',100)
        if(chat.length)result.push({...await person(tx,u.id),last_at:chat[0].created_at,last_text:chat[0].text,
          last_from_admin:chat[0].from_admin,unread:chat.filter(m=>!m.from_admin&&!m.read_at).length})
        continue
      }
      const owned=await bounded(tx,'owned/'+u.id)
      result.push({...u,trips_count:owned.length})
      if(action!=='admin-stats')continue
      trips+=owned.length
      for(const t of owned)for(const row of await bounded(tx,'records/'+t.id)){
        if(row.deleted)continue
        if(row.kind==='trip'&&!Number.isFinite(row.data.createdAt))dated=false
        if(row.kind==='trip'&&row.data.createdAt>=now-604800000)recent++
        if(row.kind==='item'){items++;files+=(await bounded(tx,'files/'+t.id+'/'+row.id)).length}
      }
    }
    if(action!=='admin-stats')return result
    return {...await traffic(tx,now,b.day),users_total:result.length,users_active_7d:null,
      visitors_today:null,visitors_7d:null,visitors_30d:null,visitors_total:null,visits_by_day:[],
      users_7d:result.every(u=>u.created_at)?result.filter(u=>Date.parse(u.created_at)>=now-604800000).length:null,
      trips_total:trips,trips_7d:dated?recent:null,items_total:items,files_total:files,shares_active:null}
  }
  deny()
}

export async function workspace(store,objects,bearer,b,clock){
  requireInput(typeof b.action==='string'&&!('uid' in b||'admin' in b||'from_admin' in b))
  const perform=()=>store(async tx=>{
    const now=clock()
    const {uid}=await session(tx,bearer,now)
    if(b.action.startsWith('event-'))return eventAction(tx,uid,b,now)
    const isAdmin=await admin(tx,uid)
    if(b.action==='is-admin')return isAdmin
    return b.action.startsWith('order-')?orders(tx,uid,b,now,isAdmin):support(tx,uid,b,now,isAdmin)
  })
  const result=await perform()
  if(b.action!=='event-file')return result
  const bytes=await objects('GET',result.key)
  if(bytes.length!==result.size||digest(bytes)!==result.hash)throw Error('File mismatch')
  if(!isDeepStrictEqual(await perform(),result))deny()
  return {content:bytes.toString('base64')}
}
