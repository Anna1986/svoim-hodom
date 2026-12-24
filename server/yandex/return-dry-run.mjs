// Offline only. No credentials, network, SQL or destination writer.
// Input is a frozen rehearsal Map (same keys as rehearse), not a live database.
import {digest} from './sync.mjs'
import {rehearse} from './rehearsal.mjs'
import {maxBytes} from './files.mjs'
import {isDeepStrictEqual as equal} from 'node:util'

const check=(ok,reason='INVALID_RETURN_DATA')=>{if(!ok)throw Error(reason)}
const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
const ordered=(a,b)=>a<b?-1:a>b?1:0
const byId=(a,b)=>ordered(a.id,b.id)
const pack=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
const checksum=v=>digest(pack(v))
const put=(map,k,v)=>{check(!map.has(k),'DUPLICATE');map.set(k,v)}

// Queue entries belong to one device and account. Archive them separately,
// including binary uploads, without acknowledging or replaying any operation.
export function journal(uid,device,jobs){
  check(uuid(uid)&&uuid(device))
  let seq=0
  const seen=new Set()
  return {uid,device,jobs:jobs.map(job=>{
    const {key,tripId,kind,deleted,data}=job
    check(Number.isSafeInteger(job.seq)&&job.seq>seq&&uuid(key)&&!seen.has(key))
    check(uuid(tripId)&&uuid(data.id)&&typeof deleted==='boolean')
    check(kind==='trip'?data.id===tripId:kind==='item'?data.tripId===tripId:
      kind==='attachment'&&data.ownerType==='item'&&uuid(data.ownerId))
    seq=job.seq
    seen.add(key)
    const copy=structuredClone(data)
    if(kind==='attachment'){
      check(copy.blob instanceof ArrayBuffer&&copy.blob.byteLength===copy.size&&copy.size>0&&copy.size<=maxBytes)
      copy.content=Buffer.from(copy.blob).toString('base64')
      delete copy.blob
    }
    return {seq,key,tripId,kind,deleted,data:copy}
  })}
}

export function restoreJournal(bundle,expected,uid,device){
  check(bundle.uid===uid&&bundle.device===device&&checksum(bundle)===expected,'JOURNAL_MISMATCH')
  const jobs=structuredClone(bundle.jobs)
  for(const {kind,data} of jobs)if(kind==='attachment'){
    data.blob=Uint8Array.from(Buffer.from(data.content,'base64')).buffer
    delete data.content
  }
  check(equal(journal(uid,device,jobs),bundle))
  return jobs
}

export const projectionHash=checksum

export async function reversePlan({baseline,sourceHash,destination,rows,objects,journals=[],cutoff}){
  check(sourceHash===checksum(baseline),'SOURCE_MISMATCH')
  check(equal(Object.keys(baseline).sort(),['objects','profiles','records','trip_members','users']),'UNSUPPORTED_SOURCE')
  check(baseline.trip_members.length===0,'UNSUPPORTED_SOURCE_ROLES')
  check(Number.isSafeInteger(cutoff)&&cutoff>0)
  const db=new Map()
  for(const [k,v] of rows)put(db,k,v)
  const users=new Set(baseline.users)
  check(users.size===baseline.users.length&&users.size>0&&[...users].every(uuid))
  const old=new Map(),records=new Map(),heads=new Map(),files=new Map(),roles=[],profiles=[]
  for(const row of baseline.records){
    check(users.has(row.user_id)&&uuid(row.id)&&['trip','item','attachment'].includes(row.kind))
    put(old,row.id,row)
  }
  const originalFiles=new Map()
  for(const o of baseline.objects){
    const [owner,id]=o.path.split('/')
    const r=old.get(id)
    check(r?.kind==='attachment'&&!r.deleted&&r.user_id===owner&&o.path===owner+'/'+id&&
      /^[0-9a-f]{64}$/.test(o.sha256)&&r.data.size===o.size,'SOURCE_FILE_MISMATCH')
    put(originalFiles,id,o.sha256)
  }
  for(const r of old.values())if(r.kind==='attachment'&&!r.deleted)check(originalFiles.has(r.id))
  for(const [key,head] of db)if(key.startsWith('trips:')){
    const id=key.slice(6)
    check(uuid(id)&&users.has(head.owner)&&Number.isSafeInteger(head.revision)&&head.revision>0)
    put(heads,id,head)
  }
  const add=(id,trip_id,kind,data,deleted=false)=>{
    const owner=heads.get(trip_id)?.owner,prev=old.get(id)
    check(owner&&uuid(id)&&(!prev||(!prev.deleted&&prev.user_id===owner&&prev.kind===kind&&prev.trip_id===trip_id)),'IDENTITY_COLLISION')
    check(deleted||data?.id===id)
    const row={...prev,user_id:owner,id,kind,trip_id,deleted,data:structuredClone(data)}
    if(!equal(row,prev))row.updated_at=cutoff
    put(records,id,row)
  }
  for(const [key,value] of db){
    const [scope,id]=key.split(':'),[type,trip,item]=scope.split('/')
    const head=heads.get(trip)
    if(type==='records'){
      check(head&&id===value.id&&value.revision>0&&value.revision<=head.revision&&
        equal(db.get('feed/'+trip+':'+String(value.revision).padStart(16,'0')),value),'FEED_MISMATCH')
      check(value.kind==='trip'?trip===id&&!value.deleted:value.kind==='item'&&id!==trip)
      add(id,trip,value.kind,value.data,value.deleted)
    }else if(type==='files'){
      const {metadata,key:objectKey,hash,size}=value,bytes=objects.get(objectKey)
      check(head&&metadata?.ownerId===item&&metadata.id===id&&metadata.size===size&&
        objectKey===digest(JSON.stringify([trip,item,id,hash]))&&Buffer.isBuffer(bytes)&&
        bytes.length===size&&digest(bytes)===hash,'FILE_MISMATCH')
      if(originalFiles.has(id))check(originalFiles.get(id)===hash,'FILE_ID_REUSED')
      put(files,head.owner+'/'+id,Buffer.from(bytes))
      add(id,trip,'attachment',metadata)
    }else if(type==='members'){
      check(head&&users.has(id)&&value.userId===id&&id!==head.owner&&
        ['editor','viewer'].includes(value.role)&&db.get('shared/'+id+':'+trip)?.id===trip,'ROLE_MISMATCH')
      roles.push({owner_id:head.owner,trip_id:trip,user_id:id,role:value.role})
    }else if(type==='shared'){
      check(db.has('members/'+id+':'+trip)&&value.id===id,'ROLE_MISMATCH')
    }else if(type==='accounts'){
      check(users.has(value.uid),'UNMAPPED_ACCOUNT')
    }else if(type==='profiles'){
      check(users.has(id)&&(value.name===null||typeof value.name==='string'))
      profiles.push({user_id:id,name:value.name})
    }
  }
  for(const [id,head] of heads){
    check(records.get(id)?.kind==='trip'&&db.has('feed/'+id+':'+String(head.revision).padStart(16,'0')),'MISSING_TRIP')
  }
  for(const [id,row] of old){
    if(row.deleted)put(records,id,structuredClone(row))
    else if(!records.has(id)){
      check(row.kind==='attachment'&&db.get('detached/'+row.trip_id+'/'+row.data.ownerId+':'+id)?.hash===
        originalFiles.get(id)&&
        db.has('detached/'+row.trip_id+'/'+row.data.ownerId+':'+id),'UNEXPLAINED_LOSS')
      add(id,row.trip_id,row.kind,{},true)
    }
  }
  check(profiles.length===users.size,'PROFILE_MISMATCH')
  const restored={users:[...users].sort(),profiles:profiles.sort((a,b)=>ordered(a.user_id,b.user_id)),
    records:[...records.values()].sort(byId),trip_members:roles.sort((a,b)=>ordered(pack(a),pack(b))),
    objects:[...files].sort(([a],[b])=>ordered(a,b)).map(([path,b])=>({path,size:b.length,sha256:digest(b)}))}
  // A destination must be exactly the frozen source, or the complete prior result.
  // Never combine changes based on timestamps, even if the target is newer.
  const same=equal(destination,restored)
  check(same||equal(destination,baseline),'DESTINATION_DIVERGED')
  const counts=await rehearse(restored.records,users,files)
  const pending=new Map()
  for(const q of journals){
    check(users.has(q.uid))
    const sha256=checksum(q)
    restoreJournal(q,sha256,q.uid,q.device)
    put(pending,q.uid+'/'+q.device,{payload:structuredClone(q),sha256})
  }
  const recovery=[...pending].sort(([a],[b])=>ordered(a,b)).map(([,v])=>v)
  const manifest={source:checksum(baseline),target:checksum(restored),journal:checksum(recovery),
    counts:{...counts,roles:roles.length,profiles:profiles.length,pending:recovery.reduce((n,q)=>n+q.payload.jobs.length,0)}}
  return {status:same?'unchanged':'candidate',restored,files,recovery,manifest,sha256:checksum(manifest)}
}
