/* Characterization of current endpoint, NOT approval of its disclosure policy.
 * Isolated VM, synthetic data only; no network/database/storage side effects. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import vm from 'node:vm'
async function fixture(details=true){
 let handler,revoked=false
 const calls=[],token='SYNTHETIC_TOKEN_0123456789012345'
 const trip={id:'synthetic-trip',title:'SYNTHETIC_PRIVATE_TITLE',destination:'SYNTHETIC_DESTINATION',notes:'SYNTHETIC_TRIP_NOTES',packingList:['SYNTHETIC_PACKING'],privateFutureField:'SYNTHETIC_TRIP_FUTURE'}
 const item={id:'synthetic-item',tripId:trip.id,category:'flight',title:'SYNTHETIC_PERSON_IN_TITLE',place:'SYNTHETIC_ADDRESS',bookingRef:'SYNTHETIC_PNR',notes:'SYNTHETIC_PASSENGER_IN_NOTES',link:'https://synthetic.invalid/private',ticketPrice:{amountMinor:100,currency:'RUB'},privateFutureField:'SYNTHETIC_ITEM_FUTURE'}
 const admin={from(table){const filters={};const q={select(){return q},eq(k,v){filters[k]=v;calls.push([table,k,v]);return q},in(){return q},async maybeSingle(){if(table==='shares')return {data:filters.token===token?{user_id:'synthetic-owner',trip_id:trip.id,include_details:details,revoked_at:revoked?'synthetic-revoked':null}:null};return {data:{data:trip}}},then(resolve){return Promise.resolve({data:filters.kind==='item'?[{data:item}]:[{data:{id:'synthetic-file',ownerId:item.id,name:'SYNTHETIC_FILENAME.pdf',mime:'application/pdf',size:10}}]}).then(resolve)}};return q},storage:{from(){return {async createSignedUrls(paths,ttl){calls.push(['signed',paths,ttl]);return {data:[{signedUrl:'https://synthetic.invalid/signed-file'}]}}}}},auth:{admin:{async getUserById(){return {data:{user:{user_metadata:{name:'SYNTHETIC_OWNER_NAME'}}}}}}}}
 let source=readFileSync(new URL('../supabase/functions/share/index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,'')
 vm.runInNewContext(stripTypeScriptTypes(source),{createClient:()=>admin,Deno:{env:{get:()=> 'synthetic'},serve:fn=>{handler=fn}},Response})
 return {trip,item,calls,revoke:()=>{revoked=true},request:(body={token})=>handler(new Request('https://synthetic.invalid/share',{method:'POST',body:JSON.stringify(body)})),token}
}
test('AUDIT current full public response contains private fields and two-hour file URLs',async()=>{
 const f=await fixture(),r=await f.request(),data=await r.json();assert.equal(r.status,200);assert.equal(data.items[0].bookingRef,'SYNTHETIC_PNR');assert.equal(data.items[0].notes,'SYNTHETIC_PASSENGER_IN_NOTES');assert.equal(data.ownerName,'SYNTHETIC_OWNER_NAME');assert.equal(data.files[0].name,'SYNTHETIC_FILENAME.pdf');assert.equal(f.calls.find(c=>c[0]==='signed')[2],7200);assert.equal(r.headers.get('cache-control'),null)
})
test('AUDIT current plan removes known fields but returns free-form text, owner and unknown fields',async()=>{
 const f=await fixture(false),data=await(await f.request()).json();assert.equal(data.items[0].bookingRef,'');assert.equal(data.items[0].notes,'');assert.equal(data.items[0].link,'');assert.equal('ticketPrice'in data.items[0],false);assert.equal(data.files.length,0);assert.equal(data.items[0].title,'SYNTHETIC_PERSON_IN_TITLE');assert.equal(data.items[0].privateFutureField,'SYNTHETIC_ITEM_FUTURE');assert.equal(data.trip.privateFutureField,'SYNTHETIC_TRIP_FUTURE');assert.equal(data.ownerName,'SYNTHETIC_OWNER_NAME');assert.equal('packingList'in data.trip,false);assert.equal(f.item.bookingRef,'SYNTHETIC_PNR')
})
test('AUDIT client mode/trip parameters do not upgrade a stored restricted token',async()=>{
 const f=await fixture(false),data=await(await f.request({token:f.token,include_details:true,trip_id:'synthetic-other-trip'})).json();assert.equal(data.details,false);assert.equal(data.items[0].bookingRef,'');assert.ok(f.calls.some(c=>c[0]==='records'&&c[1]==='user_id'&&c[2]==='synthetic-owner'));assert.ok(f.calls.some(c=>c[1]==='data->>tripId'&&c[2]===f.trip.id))
})
test('AUDIT revoked/unknown/invalid tokens are rejected without disclosing records',async()=>{
 const f=await fixture();for(const token of ['short','SYNTHETIC_UNKNOWN_TOKEN_0123456789'])assert.equal((await f.request({token})).status,404);f.revoke();assert.equal((await f.request()).status,404);assert.equal(f.calls.some(c=>c[0]==='records'),false)
})
test('AUDIT current handler ignores soft trash marker',async()=>{
 const f=await fixture();f.trip.trashedAt=1;assert.equal((await f.request()).status,200)
})
