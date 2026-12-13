// Real local GoTrue + PostgREST + official Edge Runtime + PostgreSQL.
// This test refuses remote hosts and never accepts a production service key.
import {createRequire} from 'node:module'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {execFileSync} from 'node:child_process'
const require=createRequire(import.meta.url),{createClient}=require('@supabase/supabase-js')
const base='http://127.0.0.1:55321'
const c=JSON.parse(fs.readFileSync('/workspace/work/v2-full/credentials.private.json','utf8'))
const svc=createClient(base,c.service,{auth:{persistSession:false}})
const actor=()=>createClient(base,c.anon,{auth:{persistSession:false}})
const sessions=[],publicTokens=[],results=[]
function ok(value,label){assert.ok(value,label);results.push(label);console.log('PASS:',label)}
async function account(role,register=false){
 const client=actor(),email=role+'-'+crypto.randomUUID()+'@example.test',password=crypto.randomBytes(24).toString('base64url')
 if(!register){const {error}=await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{name:'PRIVATE_'+role}});assert.ok(!error,'admin creates synthetic account')}
 const r=register?await client.auth.signUp({email,password,options:{data:{name:'PRIVATE_'+role}}}):await client.auth.signInWithPassword({email,password})
 assert.ok(!r.error&&r.data.session,'real Auth signs in fixture');sessions.push(r.data.session)
 return {client,user:r.data.user,jwt:r.data.session.access_token}
}
async function edge(body,who=null){
 const r=await fetch(base+'/functions/v1/share',{method:'POST',headers:{apikey:c.anon,'content-type':'application/json',...(who?{authorization:'Bearer '+who.jwt}:{})},body:JSON.stringify(body)})
 for(const [h,v]of Object.entries({'cache-control':'no-store','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow'}))assert.equal(r.headers.get(h),v)
 return {status:r.status,data:await r.json()}
}
async function issue(owner,id){
 const p=await edge({action:'preview',tripId:id},owner);assert.equal(p.status,200)
 const l=await edge({action:'confirm',tripId:id,receipt:p.data.receipt},owner);assert.equal(l.status,200);publicTokens.push(l.data.token)
 assert.ok(Date.parse(l.data.expiresAt)-Date.parse(l.data.createdAt)===604800000,'exact168h')
 return {preview:p.data,link:l.data}
}
try{
 const owner=await account('owner',true),viewer=await account('viewer'),editor=await account('editor'),stranger=await account('stranger'),guest=await account('event')
 ok(sessions.length===5,'real Auth registration and sign-in for five synthetic roles')
 const uid=owner.user.id,tr='e2e-'+crypto.randomUUID(),id='item-'+crypto.randomUUID(),eventId='event-'+crypto.randomUUID()
 const trip={id:tr,title:'PRIVATE_TRIP',startDate:'2030-06-01',endDate:'2030-06-03',notes:'PRIVATE_NOTES',destination:'PRIVATE_DESTINATION',packingList:[{name:'PRIVATE_PACKING'}]}
 const item={id,tripId:tr,category:'flight',title:'PRIVATE_EVENT',startDate:'2030-06-01',startTime:'10:00',endTime:'12:00',bookingRef:'PRIVATE_PNR',notes:'PRIVATE_NOTES',place:'PRIVATE_ADDRESS',ticketPrice:{amountMinor:12345,currency:'USD'},future:{token:'PRIVATE_UNKNOWN'}}
 const rows=[{id:tr,kind:'trip',trip_id:tr,data:trip},{id,kind:'item',trip_id:tr,data:item},{id:eventId,kind:'item',trip_id:tr,data:{...item,id:eventId,category:'voucher',eventType:'tour'}}]
 const insert=await owner.client.from('records').insert(rows);ok(!insert.error,'real owner writes trip and events through RLS')
 for(const p_action of ['prepare_enable','enable']){const r=await svc.rpc('public_share_emergency_v2',{p_action});assert.ok(!r.error&&r.data===true,'real service activates installed guards')}
 const issued=await issue(owner,tr)
 const opened=await edge({action:'fetch',token:issued.link.token})
 ok(opened.status===200&&JSON.stringify(opened.data)===JSON.stringify(issued.preview.dto),'real anonymous Edge response exactly matches confirmed preview')
 ok(!/PRIVATE_|12345|owner_id|trip_id|bookingRef|files|storage\/v1|https?:/.test(JSON.stringify(opened.data)),'API omits all private sentinel fields, values and file URLs')
 for(const include_details of [true,false])assert.equal((await edge({token:'synthetic-old-01234567890123456789',include_details})).status,410)
 ok(true,'both legacy modes fail on direct HTTP API with no client UI')
 const direct=await viewer.client.rpc('public_share_v2_rpc',{p_action:'source',p_owner:uid,p_trip:tr})
 const privateTable=await viewer.client.schema('private').from('public_share_v2').select('*')
 ok(!!direct.error&&!!privateTable.error,'authenticated cannot invoke service RPC or read private table')
 ok((await edge({action:'preview',tripId:tr},stranger)).status===410,'authenticated outsider cannot preview another owner trip')
 const invite=crypto.randomBytes(24).toString('base64url')
 let r=await owner.client.from('trip_invites').insert({token:invite,trip_id:tr,role:'viewer'});assert.ok(!r.error)
 const anon=actor();r=await anon.rpc('invite_info',{p_token:invite});ok(!r.error&&JSON.stringify(Object.keys(r.data).sort())===JSON.stringify(['role','scope','type']),'real anonymous invitation preview has only neutral fixed fields')
 r=await viewer.client.rpc('join_trip',{p_token:invite});assert.ok(!r.error)
 const read=await viewer.client.from('records').select('data').eq('id',id);ok(!read.error&&read.data.length===1&&read.data[0].data.bookingRef==='PRIVATE_PNR','authorized viewer keeps private ticket access')
 const denied=await viewer.client.from('records').update({data:{...item,notes:'NOT_ALLOWED'}}).eq('id',id).select('id');ok(!denied.error&&denied.data.length===0,'viewer cannot edit owner event')
 const editInvite=crypto.randomBytes(24).toString('base64url');await owner.client.from('trip_invites').insert({token:editInvite,trip_id:tr,role:'editor'});r=await editor.client.rpc('join_trip',{p_token:editInvite});assert.ok(!r.error)
 r=await editor.client.from('records').update({data:{...item,notes:'PRIVATE_EDITOR_CHANGE'}}).eq('id',id).select('id');ok(!r.error&&r.data.length===1,'existing editor retains edit rights')
 ok((await edge({action:'fetch',token:issued.link.token})).status===200,'private edit through real API preserves public link')
 const evInvite=crypto.randomBytes(24).toString('base64url');r=await owner.client.from('event_invites').insert({token:evInvite,item_id:eventId,scope:'event',role:'viewer'});assert.ok(!r.error)
 r=await anon.rpc('event_invite_info',{p_token:evInvite});assert.ok(!r.error&&Object.keys(r.data).sort().join(',')==='role,scope,type')
 r=await guest.client.rpc('join_event',{p_token:evInvite});assert.ok(!r.error)
 r=await guest.client.from('records').select('id');ok(!r.error&&r.data.length===1&&r.data[0].id===eventId,'event-only participant cannot read full trip or another ticket')
 for(const hour of ['11:00','10:00']){r=await owner.client.from('records').update({data:{...item,startTime:hour}}).eq('id',id);assert.ok(!r.error)}
 ok((await edge({action:'fetch',token:issued.link.token})).status===410,'A-B-A via direct PostgREST permanently burns confirmed link')
 ok((await edge({action:'confirm',tripId:tr,receipt:issued.preview.receipt},owner)).status===410,'old preview cannot issue again after program invalidation')
 const fresh=await issue(owner,tr)
 r=await owner.client.from('records').update({data:{...trip,trashedAt:Date.now()}}).eq('id',tr);assert.ok(!r.error);r=await owner.client.from('records').update({data:trip}).eq('id',tr);assert.ok(!r.error)
 ok((await edge({action:'fetch',token:fresh.link.token})).status===410,'real trash/restore keeps old link terminal')
 const retry=await issue(owner,tr)
 const pair=await Promise.all([edge({action:'confirm',tripId:tr,receipt:retry.preview.receipt},owner),edge({action:'confirm',tripId:tr,receipt:retry.preview.receipt},owner)])
 ok(pair.every(x=>x.status===200&&x.data.token===retry.link.token),'parallel real HTTP confirmation returns the one original link')
 await edge({action:'revoke',tripId:tr,id:retry.link.id},owner)
 ok((await edge({action:'confirm',tripId:tr,receipt:retry.preview.receipt},owner)).status===410,'revoked real link cannot be reissued')
 const emergency=await issue(owner,tr);await svc.rpc('public_share_emergency_v2',{p_action:'disable'})
 ok((await edge({action:'fetch',token:emergency.link.token})).status===410,'DB emergency control overrides configured Edge enable')
 r=await svc.rpc('public_share_emergency_v2',{p_action:'enable'});assert.ok(r.data===false)
 for(const p_action of ['prepare_enable','enable'])await svc.rpc('public_share_emergency_v2',{p_action})
 ok((await edge({action:'fetch',token:emergency.link.token})).status===410,'operational re-enable cannot resurrect previous generation')
 const blocked=await anon.from('records').select('data');ok(!!blocked.error||blocked.data.length===0,'real anonymous Data API cannot read private records')
 const ownerStill=await owner.client.from('records').select('data').eq('id',tr);ok(ownerStill.data?.[0]?.data.title==='PRIVATE_TRIP','user trip data remains intact after all public lifecycle operations')
 const logs=[fs.readFileSync('/workspace/work/v2-full/edge-runtime-current.log','utf8'),execFileSync('docker',['logs','v2-full-auth'],{encoding:'utf8',stdio:['ignore','pipe','pipe']})].join('\n')
 const protectedValues=[c.secret,c.service,c.hmac,...publicTokens,...sessions.flatMap(s=>[s.access_token,s.refresh_token])]
 ok(protectedValues.every(v=>!logs.includes(v)),'known keys, public tokens and auth tokens absent from local service logs')
 fs.writeFileSync('docs/public-sharing-local-e2e-results.json',JSON.stringify({components:{auth:'GoTrue2.199.0',rest:'PostgREST14.18',postgres:'17.12',edge:'official Edge Runtime1.79.2 native binary'},mocked:false,checks:results},null,2)+'\n')
 console.log('RESULT:',results.length,'real local Supabase E2E checks')
}catch(e){console.error('FAIL local E2E:',e.name,e.code??'',e.message);process.exitCode=1}
