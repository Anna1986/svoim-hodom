import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceReader} from '../server/yandex/migration-source.mjs'
import {stageSnapshot} from '../server/yandex/stage.mjs'
import {handler} from '../server/yandex/migration-worker.mjs'

const uid='12345678-0000-4000-8000-000000000001'
const key='sb_secret_test-only'
function fixture({changed=false,damaged=false,active=false,extraFile=false}={}){
  const users=[{id:uid,email:'demo@example.invalid',email_confirmed_at:'2026-01-01',encrypted_password:'never-copy'}]
  const records=['trip','item','attachment'].map((kind,i)=>({kind,id:['t','i','f'][i],user_id:uid,deleted:false,trip_id:'t',
    updated_at:1,data:[{id:'t'},{id:'i',tripId:'t'},{id:'f',ownerType:'item',ownerId:'i',size:3}][i]}))
  const tables={records,profiles:[{user_id:uid,name:'Test'}],shares:[{token:'old-bearer',user_id:uid,trip_id:'t'}],
    visits:Array.from({length:105},(_,i)=>({day:'2026-01-01',visitor:String(i).padStart(3,'0')})),
    trip_members:active?[{owner_id:uid,trip_id:'t',user_id:'other'}]:[]}
  let metaReads=0,fileReads=0
  async function send(url,init){
    assert.equal(url.origin,'https://zemjsdirnhhqnlzyltrv.supabase.co')
    assert.equal(init.headers.apikey,key)
    assert.equal(init.redirect,'error')
    if(url.pathname==='/auth/v1/admin/users'){
      metaReads++
      return Response.json({users})
    }
    if(url.pathname.startsWith('/rest/v1/')){
      const name=url.pathname.split('/').at(-1)
      const rows=structuredClone(tables[name]??[])
      if(changed&&metaReads>1&&name==='records')rows[0].data.title='changed'
      const offset=Number(url.searchParams.get('offset')),limit=Number(url.searchParams.get('limit'))
      return Response.json(rows.slice(offset,offset+limit),{headers:{'content-range':'0-0/'+rows.length}})
    }
    if(url.pathname==='/storage/v1/object/list/files'){
      const {prefix}=JSON.parse(init.body)
      return Response.json(prefix?[{name:'f',id:'object',metadata:{size:3},updated_at:'2026-01-01'},...(extraFile?[{name:'extra',id:'extra',metadata:{size:3}}]:[])]:[{name:uid,id:null}])
    }
    assert.equal(url.pathname,'/storage/v1/object/files/'+uid+'/f')
    fileReads++
    return new Response(damaged&&fileReads>1?'xyz':'abc')
  }
  return send
}
function setup(){
  const rows=new Map(),storage=new Map()
  const db=fn=>fn({get:(s,k)=>rows.get(s+':'+k),put:(s,k,v)=>rows.set(s+':'+k,structuredClone(v))})
  const objects=(method,key,v)=>method==='GET'?storage.get(key):storage.set(key,Buffer.from(v))
  return {db,rows,objects,storage}
}
test('real-copy worker reads only source, archives historical rows and verifies bytes without activation',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const archive=JSON.parse(source.archive)
  assert.equal(archive.history.visits.length,105)
  assert.equal(archive.history.shares[0].token,undefined)
  assert.match(archive.history.shares[0].token_sha256,/^[a-f0-9]{64}$/)
  assert.equal(archive.users[0].encrypted_password,undefined)
  assert.equal(archive.objects[0].size,3)
  const {db,rows,objects,storage}=setup()
  rows.set('trips:t','existing')
  const result=await stageSnapshot(source,db,objects),size=rows.size
  assert.equal(result.summary.archiveVerified,true)
  assert.equal(result.summary.historyCounts.visits,105)
  assert.equal(result.summary.files,1)
  assert.equal(storage.size,2)
  assert.deepEqual(await stageSnapshot(source,db,objects),result)
  assert.equal(rows.size,size)
  assert.equal(rows.get('trips:t'),'existing')
  assert.ok([...rows.keys()].every(k=>k==='trips:t'||k.startsWith('staging/')||k.startsWith('verified-stages:')))
})
for(const [name,opts,code] of [
  ['edited metadata',{changed:true},'SOURCE_CHANGED'],
  ['changed bytes',{damaged:true},'SOURCE_CHANGED'],
  ['active membership',{active:true},'UNSUPPORTED_ACTIVE_DATA'],
  ['unexpected object',{extraFile:true},'SOURCE_FILE_SET_MISMATCH']
])test('abort on '+name,async()=>assert.rejects(sourceReader(key,fixture(opts)).snapshot(),{message:code}))
test('archive corruption leaves no verified marker',async()=>{
  const source=await sourceReader(key,fixture()).snapshot(),{db,rows,objects}=setup()
  await assert.rejects(stageSnapshot(source,db,(method,key,data)=>{
    if(method==='GET'&&objects(method,key).equals(source.archive))return Buffer.alloc(1)
    return objects(method,key,data)
  }),/Object mismatch/)
  assert.equal(rows.size,0)
})
test('worker does not accept HTTP routes or event-supplied credentials',async()=>{
  assert.equal((await handler({check:'stage-real-copy',httpMethod:'POST'})).statusCode,400)
  const r=await handler({check:'stage-real-copy',SUPABASE_SECRET_KEY:key},{})
  assert.equal(JSON.parse(r.body).check,'SERVICE_ACCOUNT_REQUIRED')
})
