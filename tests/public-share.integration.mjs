// Explicit isolated DB integration. Never points to a network/production database.
// Requires disposable Docker container public-v2-qa and approved migrations only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createPublicHandler} from '../supabase/functions/_shared/public-handler.ts'
import {b64} from '../supabase/functions/_shared/public-crypto.ts'
const exec=promisify(execFile)
const db=process.env.PUBLIC_SHARE_QA_DATABASE||'postgres'
assert.ok(['postgres','sql_regression'].includes(db),'local DB only')
const sql=async q=>(await exec('docker',['exec','public-v2-qa','psql','-h','127.0.0.1','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db,'-c',q])).stdout.trim()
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
 await sql("set role service_role;select public.public_share_emergency_v2('prepare_enable');select public.public_share_emergency_v2('enable');")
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
 await test('operational emergency disable closes issuance',async()=>{await sql("set role service_role;select public.public_share_emergency_v2('disable')");assert.equal((await call({action:'preview',tripId:trip})).status,410)})
 await test('A→B→A without fetch, including one transaction, permanently burns link and preview',async()=>{
  await sql("set role service_role;select public.public_share_emergency_v2('prepare_enable');select public.public_share_emergency_v2('enable')")
  for(const sameTransaction of [false,true]){
   const p=await call({action:'preview',tripId:trip}),l=await call({action:'confirm',tripId:trip,receipt:p.body.receipt})
   assert.equal(l.status,200)
   const a=`update public.records set data=jsonb_set(data,'{startTime}','"15:00"') where id='integration-item' and user_id=${quote(uid)}`
   const b=`update public.records set data=jsonb_set(data,'{startTime}','"11:00"') where id='integration-item' and user_id=${quote(uid)}`
   if(sameTransaction)await sql('begin;'+a+';'+b+';commit');else{await sql(a);await sql(b)}
   assert.equal((await call({action:'fetch',token:l.body.token})).status,410)
   assert.equal((await call({action:'confirm',tripId:trip,receipt:p.body.receipt})).status,410)
  }
 })
 await test('parallel direct record edit and confirm linearize; no stale program escapes',async()=>{
  const p=await call({action:'preview',tripId:trip})
  const [issued]=await Promise.all([call({action:'confirm',tripId:trip,receipt:p.body.receipt}),sql(`update public.records set data=jsonb_set(data,'{startTime}','"16:00"') where id='integration-item' and user_id=${quote(uid)}`)])
  if(issued.status===200)assert.equal((await call({action:'fetch',token:issued.body.token})).status,410);else assert.equal(issued.status,410)
 })
} finally {
 await sql("set role service_role;select public.public_share_emergency_v2('disable')")
 // Disposable container retains immutable link tombstones for inspection; no production cleanup.
}
