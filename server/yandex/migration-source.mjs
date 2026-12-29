// One-way, read-only snapshot of the verified source project. No user-provided URL.
import {memberships} from './legacy-acl.mjs'
import {digest} from './sync.mjs'
import {maxBytes} from './files.mjs'
const origin='https://zemjsdirnhhqnlzyltrv.supabase.co'
const pageSize=100
export const sourceKeys=Object.freeze({
  records:'user_id,id',profiles:'user_id',admins:'user_id',visits:'day,visitor',
  support_messages:'id',support_grants:'user_id',support_access_log:'id',
  trip_members:'owner_id,trip_id,user_id',item_members:'owner_id,trip_id,item_id,user_id',
  event_members:'owner_id,item_id,user_id',shares:'token',trip_invites:'token',
  item_invites:'token',event_invites:'token',item_comments:'id',
  item_comment_votes:'comment_id,user_id',planning_orders:'id',planning_comments:'id',
  planning_notifications:'id'
})
const valid=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
const check=(condition,code)=>{if(!condition)throw Error(code)}
// Stable representation independent of returned JSON property order.
function canonical(value){
  if(Array.isArray(value))return value.map(canonical)
  if(value!==null && typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]))
  return value
}
const serialize=value=>JSON.stringify(canonical(value))
async function bytes(response,limit){
  check(response.ok && response.body,'SOURCE_READ_FAILED')
  const reader=response.body.getReader()
  const chunks=[]
  let total=0
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      total+=value.byteLength
      check(total<=limit,'SOURCE_SIZE_LIMIT')
      chunks.push(Buffer.from(value))
    }
    return Buffer.concat(chunks,total)
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}

export function sourceReader(secret,send=fetch){
  check(typeof secret==='string' && /^sb_secret_[A-Za-z0-9_-]+$/.test(secret),'CHECK_SUPABASE_SECRET_KEY')
  // Supabase's gateway maps server secret API keys to service_role.
  async function request(path,params={},body,extra={}){
    const url=new URL(path,origin)
    check(url.origin===origin,'SOURCE_URL')
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v))
    check(body===undefined||path==='/storage/v1/object/list/files','SOURCE_URL')
    return await send(url,{method:body===undefined?'GET':'POST',
      headers:{apikey:secret,'Content-Type':'application/json','Cache-Control':'no-store',...extra},redirect:'error',
      signal:AbortSignal.timeout(15000),...(body===undefined?{}:{body:JSON.stringify(body)})})
  }
  async function json(response){return JSON.parse((await bytes(response,2*1024*1024)).toString('utf8'))}
  async function table(name,pk){
    const rows=[],seen=new Set()
    let count
    for(let offset=0;offset<=10000;offset+=pageSize){
      const response=await request('/rest/v1/'+name,
        {select:'*',order:pk.split(',').map(k=>k+'.asc').join(','),limit:pageSize,offset},
        undefined,{Prefer:'count=exact'})
      const range=response.headers.get('content-range')
      check(range && /\/\d+$/.test(range),'SOURCE_TABLE_COUNT_FAILED')
      const total=Number(range.split('/').at(-1))
      check(Number.isSafeInteger(total) && total<=10000 && (count===undefined||count===total),'SOURCE_CHANGED')
      count=total
      const part=await json(response)
      check(Array.isArray(part)&&part.length===Math.min(pageSize,count-offset),'SOURCE_TABLE_PAGE_FAILED')
      for(const row of part){
        const values=pk.split(',').map(k=>row[k])
        check(values.every(v=>v!==undefined&&v!==null),'SOURCE_TABLE_KEY_FAILED')
        const id=serialize(values)
        check(!seen.has(id),'SOURCE_CHANGED')
        seen.add(id);rows.push(row)
      }
      if(rows.length===count)return rows
    }
    throw Error('SOURCE_SIZE_LIMIT')
  }
  async function users(){
    const result=[],seen=new Set()
    for(let page=1;page<=101;page++){
      const response=await request('/auth/v1/admin/users',{page,per_page:pageSize})
      const resultPage=await json(response)
      const part=resultPage.users
      check(Array.isArray(part)&&part.length<=pageSize,'SOURCE_AUTH_FAILED')
      for(const {id,email,email_confirmed_at,created_at=null,last_sign_in_at=null} of part){
        check(valid(id)&&!seen.has(id)&&typeof email==='string'&&typeof email_confirmed_at==='string','SOURCE_AUTH_FAILED')
        seen.add(id);result.push({id,email,email_confirmed_at,created_at,last_sign_in_at})
      }
      if(part.length<pageSize){
        const total=response.headers.get('x-total-count')??resultPage.total
        if(total!=null)check(Number(total)===result.length,'SOURCE_AUTH_FAILED')
        return result.sort((a,b)=>a.id.localeCompare(b.id))
      }
    }
    throw Error('SOURCE_SIZE_LIMIT')
  }
  async function listing(prefix){
    const rows=[]
    for(let offset=0;offset<=10000;offset+=pageSize){
      const part=await json(await request('/storage/v1/object/list/files',{},
        {prefix,limit:pageSize,offset,sortBy:{column:'name',order:'asc'}}))
      check(Array.isArray(part)&&part.length<=pageSize,'SOURCE_STORAGE_LIST_FAILED')
      rows.push(...part)
      if(part.length<pageSize)return rows
    }
    throw Error('SOURCE_SIZE_LIMIT')
  }
  async function catalog(){
    const result=[]
    const root=await listing('')
    for(const folder of root){
      check(valid(folder.name)&&!folder.id,'SOURCE_STORAGE_LAYOUT')
      for(const entry of await listing(folder.name)){
        check(valid(entry.name)&&entry.id&&Number.isSafeInteger(entry.metadata?.size)&&
          entry.metadata.size>0&&entry.metadata.size<=maxBytes,'SOURCE_STORAGE_LAYOUT')
        result.push({path:folder.name+'/'+entry.name,size:entry.metadata.size,updated_at:entry.updated_at})
      }
    }
    result.sort((a,b)=>a.path.localeCompare(b.path))
    check(new Set(result.map(f=>f.path)).size===result.length,'SOURCE_CHANGED')
    return result
  }
  async function readMeta(){
    const identities=await users(), data={}
    for(const [name,pk] of Object.entries(sourceKeys))data[name]=await table(name,pk)
    return {users:identities,tables:data,objects:await catalog()}
  }
  async function download(path){
    check(path.split('/').length===2 && path.split('/').every(valid),'SOURCE_STORAGE_LAYOUT')
    return bytes(await request('/storage/v1/object/files/'+path),maxBytes)
  }
  async function snapshot(){
    const meta=await readMeta()
    const {records,profiles,...extra}=meta.tables
    // Current converter supports only trip/item ownership and attachments.
    // Prevent silently staging unsupported active relationships.
    memberships(records,new Set(meta.users.map(u=>u.id)),extra.trip_members)
    check(['item_members','event_members','item_comments','item_comment_votes',
      'planning_orders','planning_comments','planning_notifications','support_grants'].every(name=>extra[name].length===0),'UNSUPPORTED_ACTIVE_DATA')
    const expected=records.filter(r=>r.kind==='attachment'&&!r.deleted).map(r=>r.user_id+'/'+r.id).sort()
    check(serialize(expected)===serialize(meta.objects.map(o=>o.path).sort()),'SOURCE_FILE_SET_MISMATCH')
    check(meta.objects.reduce((n,o)=>n+o.size,0)<=32*1024*1024,'SOURCE_SIZE_LIMIT')
    const files=new Map()
    for(const {path,size} of meta.objects){
      const content=await download(path)
      check(content.length===size,'SOURCE_FILE_SET_MISMATCH')
      files.set(path,content)
    }
    // Read again to catch concurrent edits before any destination writes.
    const again=await readMeta()
    check(serialize(again)===serialize(meta),'SOURCE_CHANGED')
    for(const [path,content] of files)check(content.equals(await download(path)),'SOURCE_CHANGED')
    // Old public capability tokens must not be re-enabled or archived as bearer credentials.
    for(const name of ['shares','trip_invites','item_invites','event_invites']){
      extra[name]=extra[name].map(({token,...row})=>{
        check(typeof token==='string'&&token.length>0,'SOURCE_TABLE_KEY_FAILED')
        return {...row,token_sha256:digest(token)}
      })
    }
    const archive=Buffer.from(serialize({format:'source-projection-v1',users:meta.users,
      records,profiles,history:extra,objects:meta.objects.map(o=>({...o,sha256:digest(files.get(o.path))}))}))
    check(archive.length<=maxBytes,'SOURCE_SIZE_LIMIT')
    return {users:meta.users,profiles,records,files,archive,trip_members:extra.trip_members,
      historyCounts:Object.fromEntries(Object.entries(extra).map(([k,v])=>[k,v.length]))}
  }
  return {snapshot}
}
