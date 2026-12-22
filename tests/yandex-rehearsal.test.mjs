import {test} from 'node:test'
import assert from 'node:assert/strict'
import {rehearse} from '../server/yandex/rehearsal.mjs'
function fixture(){
 const records=[], files=new Map(), owners=new Set(['a','b'])
 function add(kind,id,trip_id,data){records.push({kind,id,user_id:'a',trip_id,data:{id,...data},deleted:false})}
 for(let i=0;i<10;i++)add('trip','t'+i,'t'+i,i>=8?{trashedAt:123}:{})
 for(let i=0;i<15;i++)add('item','i'+i,'t0',{tripId:'t0'})
 for(let i=0;i<7;i++){
  const size=i?19:1296060
  add('attachment','f'+i,'t0',{ownerId:'i'+i,ownerType:'item',size})
  files.set('a/f'+i,Buffer.alloc(size,i))
 }
 for(let i=0;i<20;i++)records.push({kind:i===0?'trip':i<15?'item':'attachment',id:'d'+i,user_id:'a',deleted:true,updated_at:101})
 return [records,owners,files]
}
test('replay shuffled synthetic snapshot twice with trash, files and deletions',async()=>{
 const args=fixture();args[0].reverse()
 assert.deepEqual(await rehearse(...args),{trips:8,trash:2,items:15,files:7,tombstones:20})
})
for(const [name,mutate] of Object.entries({
 owner:r=>r[10].user_id='b',missing:r=>r[25].data.ownerId='missing',
 crossTrip:r=>r[25].trip_id='t1',duplicate:r=>r.push(r[0]),
 unconfirmed:(r,o)=>o.clear(),size:r=>r[25].data.size++,
 missingFile:(r,o,f)=>f.delete('a/f0'),extraFile:(r,o,f)=>f.set('unknown',Buffer.alloc(1))
}))test('reject '+name,async()=>{const args=fixture();mutate(...args);await assert.rejects(rehearse(...args))})
import {probe} from '../server/yandex/probe.mjs'
test('combined snapshot survives serialization and cleans only its own row', async()=>{
 const db=new Map([['existing','keep']])
 const run=fn=>fn({put:(s,k,v)=>db.set(s+k,JSON.stringify(v)),get:(s,k)=>db.has(s+k)?JSON.parse(db.get(s+k)):undefined,remove:(s,k)=>db.delete(s+k)})
 assert.deepEqual(await probe(run),{accounts:6,profiles:6,trips:8,trash:2,items:15,files:7,tombstones:20})
 assert.deepEqual([...db],[['existing','keep']])
})
