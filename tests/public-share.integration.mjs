// Explicit isolated DB integration. Never points to a network/production database.
// Requires disposable Docker container public-v2-qa and approved migrations only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createPublicHandler} from '../supabase/functions/_shared/public-handler.ts'
import {b64} from '../supabase/functions/_shared/public-crypto.ts'
const exec=promisify(execFile)
const sql=async q=>(await exec('docker',['exec','public-v2-qa','psql','-h','127.0.0.1','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-c',q])).stdout.trim()
const quote=v=>v==null?'null':"'"+String(v).replaceAll("'","''")+"'"
const uid='71000000-0000-0000-0000-000000000001',stranger='71000000-0000-0000-0000-000000000002',trip='integration-synthetic'
const settings={PUBLIC_SHARING_ENABLED:'true',PUBLIC_SHARE_HMAC_ACTIVE_KID:'qa',PUBLIC_SHARE_HMAC_KEYS:JSON.stringify({qa:b64(new Uint8Array(32).fill(81))})}
const backend={
 user:async jwt=>jwt==='owner-fixture'?uid:jwt==='stranger-fixture'?stranger:null,
 rate:async()=>true, // durable SQL budget tested separately in SQL suite
 rpc:async(action,args)=>{
  const values={p_action:action,...args};const q=Object.entries(values).map(([k,v])=>k+'=>'+quote(v)).join(',')
  const out=await sql('set role service_role;select public.public_share_v2_rpc('+q+')');return out?JSON.parse(out):null
 }
}
const h=createPublicHandler(k=>settings[k],()=>backend)
const call=async(body,jwt='owner-fixture')=>{
 const res=await h(new Request('https://isolated.invalid/share',{method:'POST',headers:{authorization:'Bearer '+jwt},body:JSON.stringify(body)}));return {status:res.status,body:await res.json()}
}
await sql(`insert into public.records(user_id,id,kind,trip_id,data) values (${quote(uid)},${quote(trip)},'trip',${quote(trip)},'{"startDate":"2030-06-01","title":"PRIVATE_TRIP"}'),(${quote(uid)},'integration-item','item',${quote(trip)},'{"tripId":"${trip}","category":"flight","startDate":"2030-06-01","startTime":"10:00","bookingRef":"PRIVATE_PNR","title":"PRIVATE_TITLE"}');`)
try {
 await test('default readiness denies even valid HMAC configuration',async()=>{const r=await call({action:'preview',tripId:trip});assert.equal(r.status,410)})
 // QA-only seam; do not confuse this with the missing records triggers.
 await sql("create or replace function private.public_share_ready() returns boolean language sql stable set search_path='' as $$select true$$")
 await test('real DB preview/confirm/fetch equal; no private fields, repeat and concurrent confirm idempotent',async()=>{
  const p=await call({action:'preview',tripId:trip});assert.equal(p.status,200)
  const issued=await Promise.all([call({action:'confirm',tripId:trip,receipt:p.body.receipt}),call({action:'confirm',tripId:trip,receipt:p.body.receipt})]);assert.equal(issued[0].status,200);assert.equal(issued[0].body.token,issued[1].body.token)
  const l=issued[0].body;const publicView=await call({action:'fetch',token:l.token},'invalid');assert.deepEqual(publicView.body,p.body.dto);assert.doesNotMatch(JSON.stringify(publicView.body),/PRIVATE|owner_id|trip_id|nonce|bookingRef|files/)
  assert.equal(Date.parse(l.expiresAt)-Date.parse(l.createdAt),604800000)
  await sql(`update public.records set data=jsonb_set(data,'{bookingRef}','"OTHER_PRIVATE"') where id='integration-item' and user_id=${quote(uid)}`)
  assert.equal((await call({action:'fetch',token:l.token})).status,200)
  await call({action:'revoke',tripId:trip,id:l.id})
  assert.equal((await call({action:'fetch',token:l.token})).status,410)
  assert.equal((await call({action:'confirm',tripId:trip,receipt:p.body.receipt})).status,410)
 })
 await test('program changed between preview and confirm denies; private edit does not',async()=>{
  const p=await call({action:'preview',tripId:trip})
  await sql(`update public.records set data=jsonb_set(data,'{startTime}','"11:00"') where id='integration-item' and user_id=${quote(uid)}`)
  assert.equal((await call({action:'confirm',tripId:trip,receipt:p.body.receipt})).status,410)
  const good=await call({action:'preview',tripId:trip});await sql(`update public.records set data=jsonb_set(data,'{title}','"PRIVATE_CHANGED"') where id='integration-item' and user_id=${quote(uid)}`)
  assert.equal((await call({action:'confirm',tripId:trip,receipt:good.body.receipt})).status,200)
 })
 await test('foreign owner, signature tamper, unsupported versions and revoked retry fail',async()=>{
  assert.equal((await call({action:'preview',tripId:trip},'stranger-fixture')).status,410)
  const p=await call({action:'preview',tripId:trip});const l=await call({action:'confirm',tripId:trip,receipt:p.body.receipt});const token=l.body.token
  assert.equal((await call({action:'fetch',token:token.slice(0,-1)+(token.at(-1)==='a'?'b':'a')})).status,410)
  assert.equal((await call({action:'fetch',token:'v1.'+token.slice(3)})).status,410)
  await Promise.all([call({action:'revoke',tripId:trip,id:l.body.id}),call({action:'confirm',tripId:trip,receipt:p.body.receipt})])
  assert.equal((await call({action:'fetch',token})).status,410)
 })
 await test('observed changed/trash state terminalizes, restoration cannot resurrect',async()=>{
  const p=await call({action:'preview',tripId:trip}),l=await call({action:'confirm',tripId:trip,receipt:p.body.receipt})
  await sql(`update public.records set data=jsonb_set(data,'{trashedAt}','123') where id=${quote(trip)} and user_id=${quote(uid)}`)
  assert.equal((await call({action:'fetch',token:l.body.token})).status,410)
  await sql(`update public.records set data=data-'trashedAt' where id=${quote(trip)} and user_id=${quote(uid)}`)
  assert.equal((await call({action:'fetch',token:l.body.token})).status,410)
 })
 await test('readiness closes issuance again after QA seam removal',async()=>{await sql("create or replace function private.public_share_ready() returns boolean language sql stable set search_path='' as $$select false$$");assert.equal((await call({action:'preview',tripId:trip})).status,410)})
 test.todo('A→B→A without public fetch: requires separately approved records triggers, not implemented')
 test.todo('parallel direct-record writes vs issuance/revocation: requires approved statement lock triggers')
} finally {
 await sql("create or replace function private.public_share_ready() returns boolean language sql stable set search_path='' as $$select false$$")
 // Disposable container retains immutable link tombstones for inspection; no production cleanup.
}
