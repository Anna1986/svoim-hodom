import test from 'node:test'
import assert from 'node:assert/strict'
import {project,canonical,parsePublicDTO,date,time} from '../supabase/functions/_shared/public-program.ts'
import {configuration,b64,nonce,sign,verify,digest} from '../supabase/functions/_shared/public-crypto.ts'
import {createPublicHandler} from '../supabase/functions/_shared/public-handler.ts'
const secret=b64(new Uint8Array(32).fill(37)) // synthetic fixed test key only
const settings={PUBLIC_SHARING_ENABLED:'true',PUBLIC_SHARE_HMAC_ACTIVE_KID:'qa',PUBLIC_SHARE_HMAC_KEYS:JSON.stringify({qa:secret})}
const get=k=>settings[k]
const trip={id:'PRIVATE_TRIP',title:'PRIVATE_TITLE',ownerName:'PRIVATE_OWNER',notes:'PRIVATE_NOTES',startDate:'2030-06-01',endDate:'2030-06-03',future:{secret:'PRIVATE_FUTURE'}}
const item={id:'PRIVATE_ITEM',category:'flight',title:'PRIVATE_TITLE',startDate:'2030-06-01',startTime:'10:00',endTime:'12:00',endDate:'2030-06-01',bookingRef:'PRIVATE_PNR',notes:'PRIVATE_NOTES',place:'PRIVATE_ADDRESS',placeLL:[11,22],files:[{url:'PRIVATE_FILE'}],ticketPrice:{amountMinor:12345,currency:'USD'},future:{secret:'PRIVATE_FUTURE'}}
test('new allowlisted DTO omits every private field, identifier and unknown nested property',()=>{
 const dto=project(trip,[item]);assert.doesNotMatch(canonical(dto),/PRIVATE_|12345|place|files|bookingRef|ownerName|notes|title.*PRIVATE/);assert.equal(dto.days[0].events[0].label,'Перелёт');assert.equal(dto.days[0].events[0].ordinal,1)
 assert.equal(canonical(dto),canonical(JSON.parse(JSON.stringify(dto))))
})
test('date/time validity, invalid text never copied',()=>{
 for(const v of ['2030-02-29','PRIVATE_DATE','2020-13-01','0001-01-01',{},true])assert.equal(date(v),null)
 assert.equal(date('2032-02-29'),'2032-02-29');for(const v of ['24:00','12:60','PRIVATE_TIME',12])assert.equal(time(v),null)
 assert.equal(time('00:00'),'00:00')
})
test('deterministic sorting, undated and untimed blocks, hotel checkin/checkout only',()=>{
 const items=[{...item,startTime:'15:00'},{...item,startTime:''},{category:'hotel',startDate:'2030-06-01',startTime:'14:00',endDate:'2030-06-03',endTime:'11:00'},{category:'route',startDate:'',title:'PRIVATE_TITLE'}]
 const a=project(trip,items),b=project(trip,[...items].reverse());assert.equal(canonical(a),canonical(b));assert.equal(a.days.length,2);assert.equal(a.days[0].events[0].label,'Заселение');assert.equal(a.days[0].events.at(-1).startTime,null);assert.equal(a.days[1].events[0].label,'Выезд');assert.equal(a.undated[0].label,'Прогулка')
})
test('changing only private fields cannot change canonical DTO or digest',async()=>{
 const a=project(trip,[item]),b=project({...trip,title:'OTHER_PRIVATE',notes:'new'},[{...item,title:'new',bookingRef:'new',ticketPrice:{amountMinor:1,currency:'RUB'},place:'new',unknown:'new'}]);assert.equal(await digest(canonical(a)),await digest(canonical(b)))
 assert.notEqual(await digest(canonical(a)),await digest(canonical(project(trip,[{...item,startTime:'11:00'}]))))
})
test('public parser rejects injected keys, wrong fixed labels, ordinal and oversized program',()=>{
 const dto=project(trip,[item]);assert.throws(()=>parsePublicDTO({...dto,ownerName:'PRIVATE'}))
 for(const patch of [{label:'PRIVATE'},{ordinal:44},{category:'__proto__'},{endTime:undefined},{files:[]}]){const copy=structuredClone(dto);Object.assign(copy.days[0].events[0],patch);assert.throws(()=>parsePublicDTO(copy))}
 assert.throws(()=>project(trip,Array(2001).fill(item)))
})
test('keys fail closed, domain separation, tamper rejection and key rotation',async()=>{
 for(const bad of [{},{...settings,PUBLIC_SHARING_ENABLED:'false'},{...settings,PUBLIC_SHARE_HMAC_KEYS:'invalid'},{...settings,PUBLIC_SHARE_HMAC_ACTIVE_KID:'missing'},{...settings,PUBLIC_SHARE_HMAC_KEYS:'{"qa":"short"}'}])assert.equal(await configuration(k=>bad[k]),null)
 const keys=await configuration(get),n=nonce();assert.match(n,/^[\w-]{43}$/)
 const s=await sign(keys,'qa','public-share-v2',[n,'digest']);assert.equal(await verify(keys,'qa',s,'public-share-v2',[n,'digest']),true)
 assert.equal(await verify(keys,'qa',s,'public-preview-v2',[n,'digest']),false);assert.equal(await verify(keys,'qa',s,'public-share-v2',[n,'changed']),false);assert.equal(await verify(keys,'unknown',s,'public-share-v2',[n,'digest']),false)
 const rotated=await configuration(k=>({...settings,PUBLIC_SHARE_HMAC_ACTIVE_KID:'next',PUBLIC_SHARE_HMAC_KEYS:JSON.stringify({qa:secret,next:b64(new Uint8Array(32).fill(38))})})[k]);assert.equal(await verify(rotated,'qa',s,'public-share-v2',[n,'digest']),true)
 const retired=await configuration(k=>({...settings,PUBLIC_SHARE_HMAC_ACTIVE_KID:'next',PUBLIC_SHARE_HMAC_KEYS:JSON.stringify({next:b64(new Uint8Array(32).fill(38))})})[k]);assert.equal(await verify(retired,'qa',s,'public-share-v2',[n,'digest']),false)
})
test('kill switch dominates every action before backend/auth/body access',async()=>{
 for(const action of ['preview','confirm','fetch','list','revoke']){
  const h=createPublicHandler(()=>undefined,()=>{throw new Error('backend must not run')});const req=new Request('https://qa.invalid/share',{method:'POST',body:JSON.stringify({action})});const res=await h(req);assert.equal(res.status,410);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(res.headers.get('referrer-policy'),'no-referrer');assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow')
 }
})
test('request size, rate budget, legacy and raw errors cannot expose secrets',async()=>{
 const api={user:async()=>null,rate:async()=>true,rpc:async()=>{throw new Error('PRIVATE_BACKEND_ERROR')}}
 const h=createPublicHandler(get,()=>api)
 assert.equal((await h(new Request('https://qa.invalid/share',{method:'POST',body:'x'.repeat(4097)}))).status,413)
 assert.equal((await h(new Request('https://qa.invalid/share',{method:'POST',body:JSON.stringify({action:'preview',tripId:'PRIVATE'})}))).status,401)
 for(const token of ['synthetic-legacy-0123456789','v999.anything','v2.bad']){const r=await h(new Request('https://qa.invalid/share',{method:'POST',body:JSON.stringify({action:'fetch',token})}));assert.equal(r.status,410);assert.doesNotMatch(await r.text(),/PRIVATE|stack|Error/)}
 const limited=createPublicHandler(get,()=>({...api,rate:async()=>false}));assert.equal((await limited(new Request('https://qa.invalid/share',{method:'POST',body:JSON.stringify({action:'preview',tripId:'fixture'})}))).status,429)
})
