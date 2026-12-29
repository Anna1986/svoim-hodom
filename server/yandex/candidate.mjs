// A verified backup cannot serve requests directly: account recovery and sync
// change rows. Build a separate, inactive working namespace from the snapshot.
import {isDeepStrictEqual} from 'node:util'
import {memberships} from './legacy-acl.mjs'
import {historyRows} from './history.mjs'
import {digest} from './sync.mjs'
import {rehearse} from './rehearsal.mjs'

const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
const check=(ok,message='SNAPSHOT_INCONSISTENT')=>{if(!ok)throw Error(message)}
const equal=isDeepStrictEqual

export async function prepareCandidate(id,store,objects,approval){
  check(validId(id),'CHECK_SNAPSHOT_ID')
  const prefix='staging/'+id+'/', target='candidate/'+id+'/'
  const summary=await store(tx=>tx.get('verified-stages',id))
  check(summary?.archiveVerified===true,'SNAPSHOT_NOT_VERIFIED')
  const already=await store(tx=>tx.get('ready-candidates',id))

  const archiveRow=await store(tx=>tx.get(prefix+'migration-archive','source'))
  check(validId(archiveRow?.sha256)&&archiveRow.key===digest('source-archive-v1/'+archiveRow.sha256))
  const archive=await objects('GET',archiveRow.key)
  check(Buffer.isBuffer(archive)&&archive.length===archiveRow.size&&digest(archive)===archiveRow.sha256)
  const data=JSON.parse(archive.toString('utf8'))
  check(data.format==='source-projection-v1'&&Array.isArray(data.records)&&Array.isArray(data.objects)&&
    Array.isArray(data.users)&&Array.isArray(data.profiles)&&data.history)
  const historyCounts=Object.fromEntries(Object.entries(data.history).map(([k,v])=>{check(Array.isArray(v));return [k,v.length]}))
  check(equal(archiveRow.historyCounts,historyCounts)&&equal(summary.historyCounts,historyCounts))
  const working=historyRows(data,id,approval)
  const marker={...summary,historyVersion:1}
  if(already!==undefined){check(equal(already,marker),'CANDIDATE_CONFLICT');return summary}
  const files=new Map()
  for(const meta of data.objects){
    const r=data.records.find(r=>!r.deleted&&r.kind==='attachment'&&r.user_id+'/'+r.id===meta.path)
    check(r&&validId(meta.sha256)&&!files.has(meta.path))
    const key=digest(JSON.stringify([r.trip_id,r.data.ownerId,r.id,meta.sha256]))
    const bytes=await objects('GET',key)
    check(Buffer.isBuffer(bytes)&&bytes.length===meta.size&&digest(bytes)===meta.sha256)
    files.set(meta.path,bytes)
  }
  const plan=await rehearse(data.records,new Set(data.users.map(u=>u.id)),files,{users:data.users,profiles:data.profiles})
  plan.rows.push(...memberships(data.records,new Set(data.users.map(u=>u.id)),data.history.trip_members??[]))
  const expected=plan.rows.map(([composite,value])=>{
    const i=composite.indexOf(':')
    return [composite.slice(0,i),composite.slice(i+1),value]
  })
  expected.push(['migration-archive','source',archiveRow])
  check(equal(summary,{...plan.counts,accounts:data.users.length,profiles:data.profiles.length,rows:expected.length,archiveVerified:true,historyCounts}))
  const verified=[]
  for(let i=0;i<expected.length;i+=8){
    const batch=expected.slice(i,i+8)
    await store(async tx=>{
      const loaded=[]
      for(const [scope,key,value] of batch){
        const staged=await tx.get(prefix+scope,key)
        // The archive sorts JSON keys. Import receipt fingerprints reflect the
        // original field ordering and must match the original snapshot digest.
        if(scope.startsWith('receipts/')){
          check(validId(staged?.fingerprint)&&staged.revision===value.revision)
        }else check(equal(staged,value))
        loaded.push([scope,key,staged])
      }
      return loaded
    }).then(rows=>verified.push(...rows))
  }
  check(digest(JSON.stringify(verified))===id)
  // The immutable stage and its digest stay unchanged. Only hydrate the writable namespace.
  verified.push(...working)
  for(let i=0;i<verified.length;i+=8){
    const batch=verified.slice(i,i+8)
    await store(async tx=>{
      // Once marked ready, never re-copy rows into an account that could have changed.
      if(await tx.get('ready-candidates',id)!==undefined)return
      for(const [scope,key,value] of batch){
        const prior=await tx.get(target+scope,key)
        if(prior===undefined)await tx.put(target+scope,key,value)
        else check(equal(prior,value),'CANDIDATE_CONFLICT')
      }
    })
    await store(async tx=>{
      if(await tx.get('ready-candidates',id)!==undefined)return
      for(const [scope,key,value] of batch)check(equal(await tx.get(target+scope,key),value),'CANDIDATE_READBACK_FAILED')
    })
  }
  await store(async tx=>{
    const ready=await tx.get('ready-candidates',id)
    if(ready===undefined){
      check(equal(await tx.get(target+'workspace-role','admin'),approval?.uid?{uid:approval.uid}:undefined),'ADMIN_MISMATCH')
      await tx.put('ready-candidates',id,marker)
    }
    else check(equal(ready,marker))
  })
  return summary
}

export function candidateStore(store,id){
  check(validId(id),'CHECK_SNAPSHOT_ID')
  const prefix='candidate/'+id+'/'
  return work=>store(async tx=>{
    const marker=await tx.get('ready-candidates',id)
    if(marker?.archiveVerified!==true||marker.historyVersion!==1)throw Error('CANDIDATE_NOT_READY')
    return work({
      get:(s,k)=>tx.get(prefix+s,k),
      after:(s,k,n)=>tx.after(prefix+s,k,n),
      put:(s,k,v)=>tx.put(prefix+s,k,v),
      remove:(s,k)=>tx.remove(prefix+s,k)
    })
  })
}
