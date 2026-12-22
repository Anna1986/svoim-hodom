import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {candidateStore} from './candidate.mjs'
import {createHandler} from './handler.mjs'
import {digest} from './sync.mjs'
import {accountClient} from '../../src/yandexAuth.ts'
import {tripSync} from '../../src/yandexSync.ts'
import {readCabinet} from '../../src/yandexCabinet.ts'

const check=ok=>{if(!ok)throw Error('MISMATCH')}

// Only shadow credentials and sessions in this invocation. Never delegate mutations.
export async function exercise(store,objects,user){
  const overlay=new Map()
  const shadow=work=>store(async tx=>{
    const pending=new Map()
    const write=(s,k,v)=>{
      check(['accounts','links','sessions'].includes(s))
      pending.set(s+':'+k,v)
    }
    const result=await work({
      after:tx.after,
      get:(s,k)=>overlay.has(s+':'+k)?overlay.get(s+':'+k):tx.get(s,k),
      put:write,remove:(s,k)=>write(s,k,undefined)
    })
    return {result,pending}
  }).then(({result,pending})=>{
    for(const [k,v] of pending)overlay.set(k,v)
    return result
  })
  let code
  const api=createHandler(shadow,{objects,limit:()=>true,deliver:m=>{code=m.token}})
  const send=async(url,init)=>{
    const r=await api({path:new URL(url).pathname,headers:init.headers,httpMethod:'POST',body:init.body})
    return new Response(r.body,{status:r.statusCode})
  }
  const origin='https://cabinet.invalid',auth=accountClient(origin,send),password=randomUUID()
  await auth.recover(user.email)
  await auth.confirm(user.email,code,password)
  check(await auth.login(user.email,password)===user.id)
  const cabinet=await readCabinet(auth,tripSync(origin,auth.session,send))
  const token=auth.session().token
  await auth.logout()
  check((await send(origin+'/v1/profile',{headers:{Authorization:'Bearer '+token},body:'{}'})).status===401)
  return cabinet
}

export async function verifyCabinets(db,id,storage){
  const store=candidateStore(db,id)
  const objects=(method,key)=>{check(method==='GET');return storage(method,key)}
  const meta=await db(tx=>tx.get('staging/'+id+'/migration-archive','source'))
  check(meta && meta.key===digest('source-archive-v1/'+meta.sha256))
  const bytes=await objects('GET',meta.key)
  check(bytes.length===meta.size&&digest(bytes)===meta.sha256)
  const {users,profiles,records,objects:files}=JSON.parse(bytes.toString())
  const counts={accounts:0,trips:0,trash:0,items:0,files:0,trashFiles:0}
  for(const user of users){
    const c=await exercise(store,objects,user)
    check(c.uid===user.id && c.profile.name===profiles.find(p=>p.user_id===user.id).name)
    check(!Object.keys(c.shared).length)
    counts.accounts++
    for(const r of records.filter(r=>!r.deleted&&r.user_id===user.id)){
      const {id:key,trip_id:trip,data}=r
      if(r.kind==='attachment'){
        const f=files.find(f=>f.path===user.id+'/'+key)
        if(records.some(t=>t.kind==='trip'&&t.id===trip&&t.data?.trashedAt!=null)){
          check(!c.attachments.has(key))
          const saved=await store(tx=>tx.get('files/'+trip+'/'+data.ownerId,key))
          check(saved.hash===f.sha256&&digest(await objects('GET',saved.key))===f.sha256)
          counts.trashFiles++
        }else{
          const file=c.attachments.get(key)
          check(file?.ownerId===data.ownerId && digest(Buffer.from(await file.blob.arrayBuffer()))===f.sha256)
          c.attachments.delete(key)
        }
        counts.files++
      }else{
        const entry=c.records.get(key)
        check(entry?.tripId===trip && entry.row.kind===r.kind && isDeepStrictEqual(entry.row.data,data))
        c.records.delete(key)
        counts[r.kind==='item'?'items':data.trashedAt!=null?'trash':'trips']++
      }
    }
    check(!c.records.size&&!c.attachments.size)
  }
  const summary=await db(tx=>tx.get('ready-candidates',id))
  for(const field of ['accounts','trips','trash','items','files'])check(counts[field]===summary[field])
  check(counts.accounts>0&&counts.accounts===summary.profiles)
  return counts
}
