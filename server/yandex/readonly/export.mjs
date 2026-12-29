// Operator library only. No HTTP route, default credentials, automatic run or mutation API.
import {Driver} from '@ydbjs/core'
import {AccessTokenCredentialsProvider} from '@ydbjs/auth/access-token'
import {query} from '@ydbjs/query'
import {SaxesParser} from 'saxes'
import {digest} from '../sync.mjs'
import {maxBytes} from '../files.mjs'
import {projectionHash,encodeCopy,readCopy} from '../return-dry-run.mjs'
import {exportFrozen} from '../return-export.mjs'
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {open,link,unlink,readFile} from 'node:fs/promises'
import {dirname} from 'node:path'
const check=(ok,reason='READBACK_MISMATCH')=>{if(!ok)throw Error(reason)}
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const order=([a],[b])=>a<b?-1:a>b?1:0
const pack=m=>({count:m.size,keys:projectionHash([...m.keys()].sort())})
const cap=32*1024*1024

// Only selected fields of auth records leave YDB. No SELECT * or client-side
// filtering of password verifiers. Unknown namespaces fail before publication.
export async function readRows(sql,bindings){
  const result=new Map(),ids=new Map(),counts={}
  for(const {id,emailHash} of bindings){
    check(hex(emailHash)&&!ids.has(id)&&!Array.from(ids.values()).includes(emailHash)&&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id),'INVALID_BINDING')
    ids.set(id,emailHash)
  }
  let scope='',cursor='',size=0
  for(;;){
    const [page]=await sql`SELECT scope_id,row_id,
      CASE WHEN scope_id IN ('accounts','sessions','links') OR scope_id LIKE 'candidate/%'
        OR scope_id LIKE 'staging/%' THEN NULL ELSE payload END AS safe_data,
      CASE WHEN scope_id='accounts' THEN JSON_VALUE(CAST(payload AS Json), '$.uid') ELSE NULL END AS uid,
      CASE WHEN scope_id='accounts' THEN JSON_VALUE(CAST(payload AS Json), '$.email') ELSE NULL END AS email,
      CASE WHEN scope_id='accounts' THEN JSON_VALUE(CAST(payload AS Json), '$.generation') ELSE NULL END AS generation,
      CASE WHEN scope_id='accounts' THEN JSON_VALUE(CAST(payload AS Json), '$.pendingActivation') ELSE NULL END AS pending
      FROM travel_sync WHERE scope_id > ${scope} OR (scope_id = ${scope} AND row_id > ${cursor})
      ORDER BY scope_id,row_id LIMIT 40`
    check(Array.isArray(page)&&page.length<=40)
    if(!page.length)break
    for(const row of page){
      const s=row.scope_id,k=row.row_id
      check([s,k].every(x=>typeof x==='string'&&/^[a-zA-Z0-9_/-]+$/.test(x)))
      check(s>scope||s===scope&&k>cursor)
      scope=s;cursor=k
      const type=s.split('/')[0]
      check(!['staging','candidate','verified-stages','ready-candidates','migration-archive'].includes(type),'DEDICATED_SOURCE_REQUIRED')
      counts[type]=(counts[type]??0)+1
      let key=k,value
      if(s==='accounts'){
        check(ids.get(row.uid)===k&&digest(row.email)===k&&/^\d+$/.test(row.generation)&&
          [null,undefined,'true','false'].includes(row.pending),'INVALID_BINDING')
        const email=row.uid+'@example.invalid'
        key=digest(email)
        value={uid:row.uid,email,generation:Number(row.generation),pendingActivation:row.pending==='true'}
      }else if(['links','sessions'].includes(s)){
        key=digest(s+'/'+k);value=null
      }else{
        value=JSON.parse(row.safe_data)
        if(s==='directory'){
          check(ids.get(k)===digest(value.email)&&value.id===k,'INVALID_BINDING')
          value={...value,email:k+'@example.invalid'}
        }
        if(s==='import-owners'){
          check(ids.get(k)===value,'INVALID_BINDING')
          value=digest(k+'@example.invalid')
        }
      }
      const index=s+':'+key
      size+=Buffer.byteLength(index)+Buffer.byteLength(JSON.stringify(value))
      check(size<=cap&&!result.has(index),'ROW_LIMIT_OR_DUPLICATE')
      result.set(index,value)
    }
  }
  const [total]=await sql`SELECT COUNT(*) AS n FROM travel_sync`
  check(Number(total[0]?.n)===result.size&&counts.accounts===ids.size,'ROW_COUNT')
  return {rows:result,counts}
}

async function bounded(response,limit){
  check(response.ok&&response.status===200&&response.body)
  const parts=[]
  let n=0
  for await(const chunk of response.body){
    n+=chunk.length
    check(n<=limit,'BODY_LIMIT')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}
function parseList(bytes){
  const p=new SaxesParser(),items=[],meta={}
  let current,field,text=''
  p.on('doctype',()=>{throw Error('XML_FORMAT')})
  p.on('opentag',tag=>{
    field=tag.name;text=''
    if(field==='Contents')current={}
  })
  p.on('text',v=>{text+=v})
  p.on('closetag',tag=>{
    if(tag.name===field)(current??meta)[field]=text
    if(tag.name==='Contents'){items.push(current);current=null}
    field=''
  })
  p.write(bytes.toString()).close()
  check(meta.Prefix==='attachments/'&&Number(meta.KeyCount)===items.length&&['true','false'].includes(meta.IsTruncated),'STORAGE_LIST')
  return {items,next:meta.IsTruncated==='true'?meta.NextContinuationToken:null}
}
export async function readObjects(bucket,token,send=fetch){
  check(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
  const base='https://storage.yandexcloud.net/'+bucket+'/'
  const get=path=>send(base+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+token}})
  const objects=new Map(),versions={},digests={},seen=new Set()
  let next='',total=0
  do{
    check(typeof next==='string'&&!seen.has(next)&&seen.size<1000)
    seen.add(next)
    const list=parseList(await bounded(await get('?list-type=2&prefix=attachments%2F&max-keys=100'+
      (next?'&continuation-token='+encodeURIComponent(next):'')),1024*1024))
    for(const {Key,Size,ETag} of list.items){
      const key=Key?.slice(12),size=Number(Size)
      total+=size
      check(hex(key)&&Key==='attachments/'+key&&!objects.has(key)&&size>0&&size<=maxBytes&&total<=cap)
      const r=await get(Key)
      const version=r.headers.get('x-amz-version-id')
      check(version&&version!=='null'&&ETag&&r.headers.get('etag')===ETag,'VERSION_REQUIRED')
      const bytes=await bounded(r,size)
      check(bytes.length===size)
      objects.set(key,bytes);versions[key]=version;digests[key]=digest(bytes)
    }
    next=list.next
    check(next===null||!!next)
  }while(next!==null)
  return {objects,versions,digests}
}
function pages(values,revision){
  return async cursor=>{
    const i=Number(cursor)
    return {revision,entries:values.slice(i,i+100),next:i+100<values.length?String(i+100).padStart(12,'0'):null}
  }
}
export function inventory({rows,counts},{objects,versions,digests},options){
  const {revision,endpoint,bucket,bindings,baseline,destination,journals,admins,cutoff}=options
  check(hex(revision)&&Array.isArray(journals)&&options.frozen===true)
  return {rows:{revision,...pack(rows)},objects:{revision,...pack(objects)},versions,digests,counts,
    payload:projectionHash([...rows].sort(order)),journal:projectionHash(journals),
    context:projectionHash({endpoint,bucket,bindings,baseline,destination,admins,cutoff})}
}
export async function compile(data,files,options,approved){
  const manifest=inventory(data,files,options)
  check(hex(approved)&&projectionHash(manifest)===approved,'SNAPSHOT_CHANGED')
  const {revision,bindings,baseline,destination,journals,admins,cutoff}=options
  const source={
    rows:pages([...data.rows].map(([key,v])=>{
      const [scope_id,row_id]=key.split(':')
      return {scope_id,row_id,payload:JSON.stringify(v)}
    }),revision),
    objects:pages([...files.objects].map(([key,b])=>({key,size:b.length})),revision),
    read:key=>files.objects.get(key)
  }
  const plan=await exportFrozen(source,manifest,{baseline,destination,sourceHash:projectionHash(baseline),
    cutoff,journals,review:{identities:bindings.map(({id})=>({id,email:id+'@example.invalid'})),admins,counts:data.counts}})
  // Never issue DML. Bind exact changes, including absent grants, to the verified source.
  const changes=[]
  const tables={users:v=>v,profiles:v=>v.user_id,records:v=>v.id,objects:v=>v.path,
    trip_members:v=>[v.owner_id,v.trip_id,v.user_id].join('/')}
  for(const [table,identity] of Object.entries(tables)){
    const hashes=rows=>new Map(rows.map(row=>[identity(row),projectionHash(row)]))
    const before=hashes(baseline[table]),after=hashes(plan.restored[table])
    check(before.size===baseline[table].length&&after.size===plan.restored[table].length)
    for(const id of [...new Set([...before.keys(),...after.keys()])].sort()){
      if(before.get(id)!==after.get(id))changes.push({table,id,before:before.get(id)??null,after:after.get(id)??null})
    }
  }
  return {plan,manifest,changes}
}

const header=Buffer.from('SH43-RETURN-1')
export async function verifyArchive(path,key,approved,expected){
  const blob=await readFile(path)
  check(blob.subarray(0,header.length).equals(header))
  const n=header.length
  const dec=createDecipheriv('aes-256-gcm',key,blob.subarray(n,n+12))
  dec.setAAD(header);dec.setAuthTag(blob.subarray(-16))
  const body=JSON.parse(Buffer.concat([dec.update(blob.subarray(n+12,-16)),dec.final()]))
  check(projectionHash(body.manifest)===approved)
  await readCopy(Buffer.from(body.copy,'base64'),expected)
  return body
}
export async function publish(path,key,{plan,manifest,changes=[]}){
  check(Buffer.isBuffer(key)&&key.length===32)
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce)
  cipher.setAAD(header)
  const copy=encodeCopy(plan).toString('utf8')
  check(!/"(?:password|access_token|refresh_token|verifier|salt|token|authorization|encrypted_password)"\s*:/i.test(copy),'SECRET_FIELD')
  const blob=Buffer.concat([header,nonce,cipher.update(JSON.stringify({manifest,changes,copy:encodeCopy(plan).toString('base64')})),cipher.final(),cipher.getAuthTag()])
  const tmp=path+'.'+randomBytes(16).toString('hex')
  const fd=await open(tmp,'wx',0o600)
  try{
    try{await fd.writeFile(blob);await fd.sync()}finally{await fd.close()}
    await verifyArchive(tmp,key,projectionHash(manifest),plan.sha256)
    await link(tmp,path) // same filesystem, fails if destination exists
    const parent=await open(dirname(path),'r')
    try{await parent.sync()}finally{await parent.close()}
  }finally{await unlink(tmp)}
  return {sha256:digest(blob),plan:plan.sha256,delta:projectionHash(changes),counts:plan.manifest.counts}
}

// Two explicit calls, separated by independent approval of the frozen inventory.
// Obtain the short-lived, read-only token and the data key outside this library.
export async function capture(options,{token,approved,key,path}){
  check(options.frozen===true&&hex(options.revision)&&typeof token==='string'&&token.length>20&&
    /^grpcs:\/\/ydb\.serverless\.yandexcloud\.net:2135\/\?database=\/ru-central1\/[a-z0-9-]+\/[a-z0-9-]+$/.test(options.endpoint),'SOURCE_REQUIRED')
  if(approved!==undefined)check(hex(approved)&&typeof path==='string'&&Buffer.isBuffer(key)&&key.length===32)
  let driver
  try{
    driver=new Driver(options.endpoint,{credentialsProvider:new AccessTokenCredentialsProvider({token})})
    await driver.ready(AbortSignal.timeout(10000))
    const sql=query(driver)
    const data=await readRows(sql,options.bindings)
    const files=await readObjects(options.bucket,token)
    const manifest=inventory(data,files,options)
    if(approved===undefined)return {manifest,sha256:projectionHash(manifest)}
    const result=await compile(data,files,options,approved)
    const after=inventory(await readRows(sql,options.bindings),await readObjects(options.bucket,token),options)
    check(projectionHash(after)===approved)
    return await publish(path,key,result)
  }catch{throw Error('CAPTURE_STOPPED')}
  finally{await driver?.close()}
}
