import assert from 'node:assert/strict'
import test from 'node:test'
import {scenario} from './return-fixture.mjs'
import {reversePlan,encodeCopy,readCopy} from '../server/yandex/return-dry-run.mjs'

test('reviewed synthetic identities and product relationships survive a serialized return',async()=>{
  const {args,admin,owner,guest,outsider,T,E,delivered,order}=await scenario()
  const plan=await reversePlan(args),archive=encodeCopy(plan)
  const {workspace:w,queues}=await readCopy(archive,plan.sha256)
  assert.equal(w.accounts.length,4)
  assert.equal(w.orders.length,2)
  assert.equal(w.comments.length,1)
  assert.equal(w.notifications.length,3)
  assert.equal(w.orders.find(o=>o.id===order).trip_id,delivered)
  assert.deepEqual(w.admins,[admin])
  assert.deepEqual(w.messages.map(m=>m.target_id),[17,18,19])
  assert(w.messages[0].done_at)
  assert.equal(w.history.filter(h=>h.scope==='visits/supabase').length,1)
  assert.equal(w.audit.length,4)
  assert.equal(w.grants.length,1)
  assert.equal(w.events.length,1)
  assert.equal(w.events[0].user_id,guest)
  assert.equal(w.invitations.length,3)
  assert(w.invitations.every(i=>i.revoked))
  assert.equal(queues.size,1)
  assert(!/"(verifier|salt|password|token|epoch|barrier)"/.test(archive.toString()))
  assert.equal((await reversePlan({...args,destination:plan.restored})).status,'unchanged')
  const invalid=async(edit)=>{
    const rows=structuredClone(args.rows),review=structuredClone(args.review)
    edit(rows,review)
    await assert.rejects(reversePlan({...args,rows,review}))
  }
  await invalid((_,r)=>{r.identities[1].id=owner})
  await invalid((_,r)=>{r.identities[1].email=r.identities[0].email})
  await invalid(rows=>rows.set('test-admins:'+outsider,{enabled:true}))
  await invalid(rows=>rows.delete('guest/'+guest+':'+owner+'/'+E))
  await invalid(rows=>{rows.get('orders:'+order).planner_id=guest})
  await invalid(rows=>{rows.get('support-grants:'+guest).id=owner})
  await invalid(rows=>rows.delete('support-chat/'+owner+':'+String(Number.MAX_SAFE_INTEGER-w.messages[0].id)))
  await invalid(rows=>rows.set('unknown:'+T,{}))
  await invalid(rows=>rows.delete('profiles:'+guest))
})

test('paged frozen YDB projection and byte inventory fail closed on drift, omission, duplicate and lost queue',async()=>{
  const {exportFrozen}=await import('../server/yandex/return-export.mjs')
  const {projectionHash}=await import('../server/yandex/return-dry-run.mjs')
  const {digest}=await import('../server/yandex/sync.mjs')
  const {args}=await scenario()
  const {rows,objects,...options}=args
  const projection=[...rows].map(([key,value])=>{
    const [scope_id,row_id]=key.split(':')
    if(scope_id==='sessions'||scope_id==='links')value=null
    if(scope_id==='accounts'){
      const {uid,email,generation}=value
      value={uid,email,generation}
    }
    return {scope_id,row_id,payload:JSON.stringify(value)}
  })
  const revision='frozen-1'
  const pages=all=>async cursor=>{
    const n=Number(cursor)
    return {entries:all.slice(n,n+7),next:n+7>=all.length?null:String(n+7).padStart(6,'0'),revision}
  }
  const source={rows:pages(projection),objects:pages([...objects].map(([key,b])=>({key,size:b.length}))),read:k=>objects.get(k)}
  const inventory=m=>({revision,count:m.size,keys:projectionHash([...m.keys()].sort())})
  const manifest={rows:inventory(rows),objects:inventory(objects),journal:projectionHash(args.journals),
    payload:projectionHash(projection.map(r=>[r.scope_id+':'+r.row_id,JSON.parse(r.payload)]).sort(([a],[b])=>a<b?-1:1)),
    digests:Object.fromEntries([...objects].map(([k,b])=>[k,digest(b)]))}
  assert.equal((await exportFrozen(source,manifest,options)).sha256,(await reversePlan(args)).sha256)
  for(const patch of [{rows:pages(projection.slice(1))},{rows:pages([...projection,projection[0]])},
    {objects:pages([])},{read:()=>Buffer.alloc(4)},{rows:async c=>({...await source.rows(c),revision:'changed'})}])
    await assert.rejects(exportFrozen({...source,...patch},manifest,options),/EXPORT_MISMATCH/)
  await assert.rejects(exportFrozen(source,manifest,{...options,journals:[]}),/EXPORT_MISMATCH/)
})
