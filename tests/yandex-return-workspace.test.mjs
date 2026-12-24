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
  assert.equal(w.messages.length,2)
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
