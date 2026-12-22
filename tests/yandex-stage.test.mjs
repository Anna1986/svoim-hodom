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
