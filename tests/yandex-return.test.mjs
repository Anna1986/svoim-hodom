import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {sync,digest} from '../server/yandex/sync.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {companions} from '../server/yandex/companions.mjs'
import {fileRequest} from '../server/yandex/files.mjs'
import {rehearse} from '../server/yandex/rehearsal.mjs'
import {encodeCopy,readCopy,restoreCopy,reversePlan,projectionHash,journal,restoreJournal} from '../server/yandex/return-dry-run.mjs'

async function changed(){
  const [owner,guest,t,i,f,other,device]=Array.from({length:7},()=>randomUUID())
  const users=[owner,guest],profiles=users.map(user_id=>({user_id,name:null}))
  const metadata={id:f,ownerId:i,ownerType:'item',name:'a.txt',size:3,mime:'text/plain',createdAt:1}
  const bytes=Buffer.from('abc'),path=owner+'/'+f
  const baseline={users,profiles,trip_members:[],objects:[{path,size:3,sha256:digest(bytes)}],
    records:[['trip',{id:t,title:'A'}],['item',{id:i,tripId:t,title:'old'}],['attachment',metadata]]
      .map(([kind,data])=>({id:data.id,user_id:owner,trip_id:t,kind,data,deleted:false,updated_at:1}))}
  const snapshot=await rehearse(baseline.records,new Set(users),new Map([[path,bytes]]),
    {users:users.map((id,n)=>({id,email:n+'@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'})),profiles})
  const rows=new Map(snapshot.rows)
  const store=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,c,n)=>[...rows].filter(([k])=>k.startsWith(s+':')&&k>s+':'+c).sort().slice(0,n).map(([k,v])=>[k.slice(s.length+1),v])
  }))
  const action=(uid,body)=>store(tx=>companions(tx,uid,{tripId:t,...body},100))
  const {token}=await action(owner,{action:'invite',role:'editor'})
  await action(guest,{action:'join',token})
  const write=(uid,id,base,data)=>store(tx=>sync(tx,uid,{tripId:t,cursor:0,operations:[
    {key:randomUUID(),kind:id===t?'trip':'item',id,base,data,deleted:false}]}))
  await write(guest,i,2,{id:i,tripId:t,title:'new'})
  await write(owner,other,0,{id:other,tripId:t,title:'second'})
  const jobs=[{seq:7,key:randomUUID(),tripId:t,kind:'attachment',deleted:false,
    data:{...metadata,id:randomUUID(),blob:Uint8Array.from(bytes).buffer}}]
  const args={rows,baseline,destination:structuredClone(baseline),sourceHash:projectionHash(baseline),
    objects:snapshot.objects,cutoff:500,journals:[journal(owner,device,jobs)]}
  return {args,t,i,owner,guest,f,device,jobs,store,trash:()=>write(owner,t,1,{id:t,title:'A',trashedAt:300})}
}
test('reverse rehearsal after real sync, role grant and trash preserves bytes, IDs and device journal',async()=>{
  const {args,t,i,owner,guest,device,jobs,trash}=await changed()
  await trash()
  const before=structuredClone(args.baseline)
  const a=await reversePlan(args)
  assert.deepEqual(a.manifest.counts,{trips:0,trash:1,items:2,files:1,tombstones:0,roles:1,profiles:2,pending:1})
  assert.equal(a.restored.records.find(r=>r.id===i).data.title,'new')
  assert.deepEqual(a.restored.trip_members,[{owner_id:owner,user_id:guest,trip_id:t,role:'editor'}])
  assert.equal([...a.files.values()][0].toString(),'abc')
  const [{payload,sha256}]=a.recovery
  assert.deepEqual(restoreJournal(payload,sha256,owner,device),jobs)
  assert.throws(()=>restoreJournal(payload,sha256,guest,device))
  const again=await reversePlan({...args,destination:a.restored})
  assert.equal(again.status,'unchanged')
  assert.equal(again.sha256,a.sha256)
  assert.deepEqual(args.baseline,before)
  const archive=encodeCopy(a)
  const copy=await readCopy(archive,a.sha256)
  await assert.rejects(readCopy(archive.subarray(0,-1),a.sha256))
  await assert.rejects(readCopy(archive,'wrong'),/HASH_MISMATCH/)
  assert.deepEqual(copy.counts,a.manifest.counts)
  assert.deepEqual(copy.queues.get(owner+'/'+device),jobs)
  assert.equal(copy.rows.get('members/'+t+':'+guest).role,'editor')
  assert.equal(copy.rows.get('records/'+t+':'+t).data.trashedAt,300)
  assert.equal([...copy.objects.values()][0].toString(),'abc')
  assert(![...copy.rows.keys()].some(k=>/^(invitations|sessions|links):/.test(k)))
  const tx={get:(s,k)=>copy.rows.get(s+':'+k),after:()=>[]}
  await assert.rejects(sync(tx,guest,{tripId:t,cursor:0,operations:[]}),{status:403})
  await assert.rejects(sync(tx,randomUUID(),{tripId:t,cursor:0,operations:[]}),{status:403})
  assert.equal((await sync(tx,owner,{tripId:t,cursor:copy.rows.get('trips:'+t).revision,operations:[]})).role,'owner')
  await assert.rejects(restoreCopy({...a,files:new Map()},a.sha256))
  await assert.rejects(restoreCopy({...a,restored:{...a.restored,trip_members:[]}},a.sha256),/HASH_MISMATCH/)
  payload.jobs[0].data.content='AAAA'
  await assert.rejects(restoreCopy(a,a.sha256),/HASH_MISMATCH/)
  assert.throws(()=>restoreJournal(payload,sha256,owner,device))
})
test('return stops on independent edits, identity collisions, broken ACL, duplicate queues, missing or corrupt bytes',async()=>{
  const {args,t,i,f,guest}=await changed()
  await assert.rejects(reversePlan({...args,sourceHash:'wrong'}),/SOURCE_MISMATCH/)
  await assert.rejects(reversePlan({...args,journals:args.journals.concat(args.journals)}),/DUPLICATE/)
  const destination=structuredClone(args.destination)
  destination.records[0].data.title='independent'
  await assert.rejects(reversePlan({...args,destination}),/DIVERGED/)
  const drop=k=>new Map([...args.rows].filter(([key])=>k!==key))
  await assert.rejects(reversePlan({...args,rows:drop('shared/'+guest+':'+t)}),/ROLE_MISMATCH/)
  await assert.rejects(reversePlan({...args,rows:drop('files/'+t+'/'+i+':'+f)}),/UNEXPLAINED_LOSS/)
  await assert.rejects(reversePlan({...args,objects:new Map()}),/FILE_MISMATCH/)
  const collision=new Map(args.rows)
  collision.set('trips:'+t,{...collision.get('trips:'+t),owner:guest})
  await assert.rejects(reversePlan({...args,rows:collision}),/COLLISION/)
  ;[...args.objects.values()][0][0]^=1
  await assert.rejects(reversePlan(args),/FILE_MISMATCH/)
})
test('only an explicit file detach can turn an original object into a tombstone',async()=>{
  const {args,t,i,f,owner,store}=await changed()
  const token='A'.repeat(43)
  args.rows.set('sessions:'+digest(token),{until:100,account:'synthetic',generation:1})
  args.rows.set('accounts:synthetic',{uid:owner,generation:1})
  await fileRequest(store,null,'Bearer '+token,1,{tripId:t,itemId:i,fileId:f},true,'detach')
  const a=await reversePlan(args)
  assert.equal(a.restored.records.find(r=>r.id===f).deleted,true)
  assert.equal(a.files.size,0)
  assert.equal(args.objects.size,1)
})

test('disk export restores a fresh SQLite database, reopens and rejects destination drift without repair',async t=>{
  const {DatabaseSync}=await import('node:sqlite')
  const {temporaryTarget}=await import('../server/yandex/return-sqlite.mjs')
  const {args,guest,owner,trash}=await changed()
  await trash()
  const plan=await reversePlan(args)
  const target=temporaryTarget()
  t.after(()=>target.close())
  target.export(plan)
  await assert.rejects(target.restore('incorrect'),/HASH_MISMATCH/)
  const first=await target.restore(plan.sha256)
  assert.equal(first.status,'restored')
  assert.deepEqual(first.counts,{identities:2,profiles:2,records:4,trip_members:1,objects:1,journals:1,jobs:1,receipt:1})
  assert.equal((await target.restore(plan.sha256)).status,'unchanged')
  const db=new DatabaseSync(target.path)
  try{
    const role=db.prepare('SELECT * FROM trip_members WHERE uid=?').get(guest)
    assert.equal(role.owner,owner)
    assert.equal(role.role,'editor')
    const trip=db.prepare('SELECT payload FROM records WHERE id=?').get(role.trip)
    assert.equal(JSON.parse(trip.payload).data.trashedAt,300)
    assert.equal(Buffer.from(db.prepare('SELECT bytes FROM objects').get().bytes).toString(),'abc')
    db.exec("UPDATE objects SET bytes=x'646566'")
  }finally{db.close()}
  await assert.rejects(target.restore(plan.sha256),/SQLITE_RETURN_MISMATCH/)
  const read=new DatabaseSync(target.path,{readOnly:true})
  try{assert.equal(Buffer.from(read.prepare('SELECT bytes FROM objects').get().bytes).toString(),'def')}finally{read.close()}
})

test('return refuses unsupported order, event and support relationships before export',async()=>{
  const {args}=await changed()
  for(const k of ['orders:sample','guest/user:ref','event-members/trip/event:user','test-admins:user','support-chat/user:entry','support-grants:user']){
    const rows=new Map(args.rows)
    rows.set(k,{})
    await assert.rejects(reversePlan({...args,rows}),/UNSUPPORTED_RETURN_SCOPE/)
  }
})
