// Local operator only. The immutable staging projection lives solely in RAM.
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {stageSnapshot} from './stage.mjs'
import {prepareCandidate} from './candidate.mjs'
import {sourceReader} from './migration-source.mjs'
import {hash,ensure} from './windows/cloud.mjs'

const root={
  folders:'https://resource-manager.api.cloud.yandex.net/resource-manager/v1/folders',
  databases:'https://ydb.api.cloud.yandex.net/ydb/v1/databases',
  buckets:'https://storage.api.cloud.yandex.net/storage/v1/buckets',
}
const id=x=>{ensure(/^[a-z0-9-]{6,64}$/.test(x??''),'RESOURCE_ID');return x}
export const destination=cloud=>'sh-prod-'+hash('sh43-'+id(cloud)).slice(0,14)

export async function provision({cloud,name,request,state,save,log,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
  ensure(name===destination(cloud),'WRONG_CLOUD')
  async function closed(url){
    const acl=await request(url+':listAccessBindings')
    ensure(!acl.nextPageToken&&!(acl.accessBindings??[]).some(r=>r.subject?.type==='system'||
      ['allUsers','allAuthenticatedUsers'].includes(r.subject?.id)),'PUBLIC_ACCESS')
  }
  async function resource(type,parent,fields){
    log(type)
    const url=root[type],bucket=type==='buckets'
    const list=await request(url+'?'+parent+'&pageSize=100')
    const matches=(list[type]??[]).filter(r=>r.name===name)
    ensure(!list.nextPageToken&&matches.length<=1&&(type==='folders'||matches.length===(list[type]??[]).length),'FOREIGN_RESOURCES')
    const op=state[type]
    ensure(!matches.length||op?.key,'EXISTING_RESOURCE_NOT_OWNED')
    if(!op){
      if(bucket)ensure(!await request(url+'/'+name,{optional:true}),'BUCKET_NAME_TAKEN')
      state[type]={key:randomUUID(),mark:randomUUID()}
      save()
    }
    const current=state[type]
    if(!matches.length){
      ensure(!current.id,'MISSING_RESOURCE')
      if(!current.operation){
        ensure(!current.submitted||Date.now()-current.submitted<300000,'UNCERTAIN_OPERATION')
        if(!current.submitted){current.submitted=Date.now();save()}
        const tag=bucket?{tags:[{key:'shprod',value:current.mark}]}:{labels:{shprod:current.mark}}
        const result=await request(url,{method:'POST',key:current.key,body:{name,...fields,...tag}})
        current.operation=id(result.id)
        save()
      }
      for(let i=0;i<150;i++){
        const result=await request('https://operation.api.cloud.yandex.net/operations/'+id(current.operation))
        ensure(result.id===current.operation&&!result.error,'CREATE_FAILED')
        if(result.done){
          current.id=bucket?name:id(result.response?.id)
          save()
          break
        }
        await sleep(2000)
      }
      ensure(current.id,'OPERATION_PENDING')
    }
    const key=bucket?name:id(matches[0]?.id??current.id)
    const row=await request(url+'/'+key+(bucket?'?view=VIEW_FULL':''))
    ensure(row.name===name&&(!current.id||key===current.id)&&
      (type==='folders'?row.cloudId===cloud:row.folderId===fields.folderId)&&
      (bucket?row.tags?.some(t=>t.key==='shprod'&&t.value===current.mark):row.id===key&&row.labels?.shprod===current.mark),'TARGET_MISMATCH')
    if(type!=='databases')await closed(url+'/'+(bucket?id(row.resourceId):key))
    current.id=key
    save()
    return row
  }
  await closed('https://resource-manager.api.cloud.yandex.net/resource-manager/v1/clouds/'+id(cloud))
  const folder=await resource('folders','cloudId='+cloud,{cloudId:cloud})
  ensure(folder.status==='ACTIVE','FOLDER_INACTIVE')
  const folderId=folder.id,parent='folderId='+id(folderId)
  const db=await resource('databases',parent,{folderId,locationId:'ru-central1',
    serverlessDatabase:{enableThrottlingRcuLimit:true,throttlingRcuLimit:'50',provisionedRcuLimit:'0',storageSizeLimit:'1073741824'}})
  const limits=db.serverlessDatabase
  ensure(db.status==='RUNNING'&&limits?.enableThrottlingRcuLimit&&Number(limits.throttlingRcuLimit)===50&&
    Number(limits.provisionedRcuLimit??0)===0&&Number(limits.storageSizeLimit)===1073741824,'YDB_NOT_READY')
  const endpoint=new URL(db.endpoint)
  ensure(endpoint.protocol==='grpcs:'&&endpoint.hostname==='ydb.serverless.yandexcloud.net'&&
    !endpoint.username&&!endpoint.password&&endpoint.port==='2135'&&
    new RegExp('^/ru-central1/[a-z0-9-]+/'+id(db.id)+'$').test(endpoint.searchParams.get('database')),'YDB_ENDPOINT')
  const b=await resource('buckets',parent,{folderId,defaultStorageClass:'STANDARD',maxSize:'1073741824',
    anonymousAccessFlags:{read:false,list:false,configRead:false}})
  ensure(['list','read','configRead'].every(k=>b.anonymousAccessFlags?.[k]===false)&&
    !b.acl?.grants?.some(g=>g.grantType!=='GRANT_TYPE_ACCOUNT')&&Number(b.maxSize)===1073741824,'BUCKET_UNSAFE')
  return {endpoint:db.endpoint,bucket:name}
}

export async function projection(secret,send){
  const source=await sourceReader(secret,send).snapshot()
  const all=new Map(),files=new Map()
  const store=fn=>fn({get:(s,k)=>all.get(s+':'+k)?.value,put:(scope,key,value)=>all.set(scope+':'+key,{scope,key,value})})
  const objects=(method,key,bytes)=>method==='GET'?files.get(key):files.set(key,Buffer.from(bytes))
  const {id:snapshot,summary}=await stageSnapshot(source,store,objects)
  // A single source role is retained but cannot authorize access without an independent pin.
  await prepareCandidate(snapshot,store,objects,source.historyCounts.admins?{snapshot,defer:true}:undefined)
  const prefix='candidate/'+snapshot+'/'
  files.delete(all.get(prefix+'migration-archive:source').value.key)
  const rows=[...all.values()].filter(r=>r.scope.startsWith(prefix)&&r.scope!==prefix+'migration-archive')
  const accounts=rows.filter(r=>r.scope===prefix+'accounts')
  ensure(accounts.length===source.users.length&&source.users.every(u=>accounts.some(r=>
    r.value.uid===u.id&&r.value.pendingActivation===true))&&files.size===source.files.size,'IDENTITY_OR_FILE_COUNT')
  return {snapshot,summary,rows,files,marker:all.get('ready-candidates:'+snapshot)}
}

export async function copy(plan,{store,read,create,count},log){
  const {snapshot,summary,rows,files,marker}=plan
  const ready=await store(tx=>tx.get(marker.scope,marker.key))
  if(ready!==undefined)ensure(equal(ready,marker.value),'MARKER_MISMATCH')
  log('files')
  for(const [key,bytes] of files){
    let found=await read(key)
    if(found===null&&!ready){await create(key,bytes);found=await read(key)}
    ensure(Buffer.isBuffer(found)&&bytes.equals(found),'FILE_MISMATCH')
  }
  log('database')
  const verify=async batch=>store(async tx=>{
    for(const r of batch)ensure(equal(await tx.get(r.scope,r.key),r.value),'ROW_MISMATCH')
  })
  for(let i=0;i<rows.length;i+=8){
    const batch=rows.slice(i,i+8)
    if(!ready)await store(async tx=>{
      ensure(!await tx.get(marker.scope,marker.key),'CONCURRENT_COPY')
      for(const r of batch){
        const prior=await tx.get(r.scope,r.key)
        if(prior===undefined)await tx.put(r.scope,r.key,r.value)
        else ensure(equal(prior,r.value),'TARGET_CHANGED')
      }
    })
    await verify(batch)
  }
  ensure(await count(snapshot)===rows.length,'UNEXPECTED_ROWS')
  if(!ready)await store(async tx=>{
    ensure(!await tx.get(marker.scope,marker.key),'CONCURRENT_COPY')
    await tx.put(marker.scope,marker.key,marker.value)
  })
  await verify([marker])
  return {snapshot,accounts:summary.accounts,records:summary.trips+summary.trash+summary.items+summary.files+summary.tombstones,
    tombstones:summary.tombstones,files:files.size,messages:summary.historyCounts.support_messages,visits:summary.historyCounts.visits}
}
