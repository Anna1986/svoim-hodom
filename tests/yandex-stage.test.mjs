import test from 'node:test'
import assert from 'node:assert/strict'
import {stageSnapshot} from '../server/yandex/stage.mjs'
const uid='12345678-0000-4000-8000-000000000001'
const source={users:[{id:uid,email:'demo@example.invalid',email_confirmed_at:'2026-01-01'}],
 profiles:[{user_id:uid,name:'Test'}],files:new Map([[uid+'/f',Buffer.from('abc')]]),
 records:['trip','item','attachment'].map((kind,i)=>({kind,id:['t','i','f'][i],user_id:uid,deleted:false,trip_id:'t',
 data:[{id:'t'},{id:'i',tripId:'t'},{id:'f',ownerType:'item',ownerId:'i',size:3}][i]}))}
function setup(){
 const db=new Map(),files=new Map()
 const store=fn=>fn({get:(s,k)=>db.get(s+':'+k),put:(s,k,v)=>db.set(s+':'+k,structuredClone(v))})
 const storage=(method,key,v)=>method==='GET'?files.get(key):files.set(key,v)
 return {db,files,store,storage}
}
test('stage verifies each row, isolates live data and replays without duplicates',async()=>{
 const {db,files,store,storage}=setup()
 db.set('trips:t','live')
 const first=await stageSnapshot(source,store,storage)
 const size=db.size
 assert.deepEqual(await stageSnapshot(source,store,storage),first)
 assert.equal(size,db.size)
 assert.equal(size,first.summary.rows+2)
 assert.equal(db.get('trips:t'),'live')
 assert.equal(files.size,1)
})
test('corrupt file never receives verified marker',async()=>{
 const {db,store}=setup()
 await assert.rejects(stageSnapshot(source,store,()=>Buffer.from('bad')),/Object mismatch/)
 assert.equal(db.size,0)
})
test('interrupted staging resumes and never marks a partial snapshot',async()=>{
 const {db,store,storage}=setup()
 let calls=0
 await assert.rejects(stageSnapshot(source,fn=>{if(++calls===3)throw Error('offline');return store(fn)},storage),/offline/)
 assert.ok(db.size>0 && ![...db.keys()].some(k=>k.startsWith('verified-stages:')))
 const {id}=await stageSnapshot(source,store,storage)
 assert.ok(db.has('verified-stages:'+id))
})

import {transactional} from '../server/yandex/store.mjs'
import {createHandler} from '../server/yandex/handler.mjs'
import {accountClient} from '../src/yandexAuth.ts'
import {tripSync} from '../src/yandexSync.ts'

test('isolated cutover: recover imported identity, read trip and bytes, reject unrelated account',async()=>{
  const {db,store,storage}=setup()
  const {id}=await stageSnapshot(source,store,storage)
  const prefix='staging/'+id+'/'
  const original=structuredClone(db)
  const rows=new Map([...db].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),structuredClone(v)]))
  const copy=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,k,n)=>[...rows].filter(([key])=>key.startsWith(s+':')&&key>s+':'+k)
      .sort().slice(0,n).map(([key,v])=>[key.slice(s.length+1),v])
  }))
  const mail=new Map()
  const api=createHandler(copy,{limit:()=>true,objects:storage,deliver:m=>mail.set(m.email,m.token)})
  const origin='https://demo.invalid'
  const send=async(url,init)=>{
    const r=await api({path:new URL(url).pathname,headers:init.headers,httpMethod:'POST',body:init.body})
    return Response.json(JSON.parse(r.body),{status:r.statusCode})
  }
  const client=accountClient(origin,send), email=source.users[0].email, password='sample-only-123'
  await client.recover(email)
  await client.confirm(email,mail.get(email),password)
  await client.login(email,password)
  assert.deepEqual((await client.listTrips()).map(t=>t.id),['t'])
  const request={tripId:'t',cursor:0,operations:[]}
  await tripSync(origin,client.session,send)(request,async(_,page)=>{
    assert.equal(page.owner,uid)
    assert.deepEqual(page.changes.map(r=>r.id).sort(),['i','t'])
  })
  assert.equal((await client.files('t','i')).files.length,1)
  assert.equal(await (await client.download('t','i','f')).text(),'abc')
  const other=accountClient(origin,send), address='other@example.invalid'
  await other.signup(address)
  await other.confirm(address,mail.get(address),password)
  await other.login(address,password)
  assert.deepEqual(await other.listTrips(),[])
  await assert.rejects(other.download('t','i','f'),{status:403})
  assert.deepEqual(db,original)
})
