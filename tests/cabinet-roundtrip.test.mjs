import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import test from 'node:test'
import assert from 'node:assert/strict'
import {cabinetSync} from './cabinet-sync.mjs'
import {accountClient} from '../src/yandexAuth.ts'
import {tripSync} from '../src/yandexSync.ts'
import {createHandler} from '../server/yandex/handler.mjs'
import {transactional} from '../server/yandex/store.mjs'

test('fresh cabinet loads bookings, budget and file bytes, restores trash and detaches files',async t=>{
  const rows=new Map(), blobs=new Map()
  const store=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,k,n)=>[...rows].filter(([key])=>key.startsWith(s+':')&&key>s+':'+k).sort().slice(0,n).map(([key,v])=>[key.slice(s.length+1),v])
  }))
  let token
  const api=createHandler(store,{limit:()=>true,deliver:m=>{token=m.token},objects:async(method,key,bytes)=>method==='GET'?blobs.get(key):blobs.set(key,bytes)})
  const send=async(url,init)=>{
    const result=await api({path:new URL(url).pathname,headers:init.headers,httpMethod:'POST',body:init.body})
    return Response.json(JSON.parse(result.body),{status:result.statusCode})
  }
  const origin='https://demo.invalid',auth=accountClient(origin,send)
  const email='test@example.invalid',password='test-password-only'
  await auth.signup(email);await auth.confirm(email,token,password);await auth.login(email,password)
  async function fresh(client=auth){
    const db=new Dexie(crypto.randomUUID())
    db.version(1).stores({trips:'id',items:'id,tripId',attachments:'id,ownerId'})
    t.after(()=>db.delete())
    const session=cabinetSync(db,client,tripSync(origin,client.session,send))
    const shared=await session.load()
    return {db,shared,...session}
  }
  const first=await fresh()
  const trip={id:'trip',title:'Тест',budgetLimit:{amountMinor:400000,currency:'RUB'}}
  const items=['flight','hotel'].map(category=>({category,id:category,tripId:'trip',startDate:'2027-01-03',endDate:'2027-01-09',ticketPrice:{amountMinor:12345,currency:'RUB'}}))
  await first.db.trips.put(trip)
  await first.db.items.bulkPut(items)
  const bytes=Buffer.alloc(1296060,71)
  await first.db.attachments.put({id:'ticket',ownerId:'flight',ownerType:'item',name:'Билет.pdf',mime:'application/pdf',size:bytes.length,createdAt:100,blob:new Blob([bytes])})
  await first.push();await first.push()
  const guest=accountClient(origin,send), address='guest@example.invalid'
  await guest.signup(address);await guest.confirm(address,token,password);await guest.login(address,password)
  const invite=await auth.companions('invite',{tripId:'trip',role:'viewer'})
  await guest.companions('join',{token:invite.token})
  const viewer=await fresh(guest)
  assert.equal(viewer.shared.trip.role,'viewer')
  assert.equal(await viewer.db.attachments.count(),1)
  await viewer.db.trips.update('trip',{title:'Нет доступа'})
  await assert.rejects(viewer.push(),{status:403})
  const {people}=await auth.companions('people',{tripId:'trip'})
  const member={tripId:'trip',userId:people[0].userId}
  await auth.companions('role',{...member,role:'editor'})
  const editor=await fresh(guest)
  assert.equal(editor.shared.trip.role,'editor')
  assert.equal((await editor.db.trips.get('trip')).title,trip.title)
  await editor.db.trips.update('trip',{title:'Вместе'})
  await editor.push()
  trip.title='Вместе'
  await auth.companions('remove',member)
  await assert.rejects(guest.download('trip','flight','ticket'),{status:403})
  const removed=await fresh(guest)
  assert.deepEqual(Object.keys(removed.shared),[])
  for(const table of removed.db.tables)assert.equal(await table.count(),0)
  const second=await fresh()
  assert.deepEqual(await second.db.trips.get('trip'),trip)
  assert.deepEqual(await second.db.items.toArray(),items)
  const file=await second.db.attachments.get('ticket')
  assert.equal(file.name,'Билет.pdf')
  assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()),bytes)
  await second.db.trips.update('trip',{trashedAt:100});await second.push()
  const third=await fresh()
  assert.equal(await third.db.attachments.count(),0)
  await third.db.trips.update('trip',{trashedAt:null});await third.push()
  assert.equal(await third.db.attachments.count(),1)
  await third.db.attachments.delete('ticket');await third.db.items.delete('hotel');await third.push()
  await assert.rejects(auth.download('trip','flight','ticket'),{status:404})
  const last=await fresh()
  assert.equal(await last.db.attachments.count(),0)
  assert.equal(await last.db.items.count(),1)
})

for(const fault of ['network','session','ownership','storage']){
  test('cabinet load remains empty on '+fault+' failure',async t=>{
    const db=new Dexie(crypto.randomUUID())
    db.version(1).stores({trips:'id',items:'id,tripId',attachments:'id,ownerId'})
    t.after(()=>db.delete())
    let token='first'
    const auth={
      session:()=>({uid:'me',token}),profile:async()=>({name:null}),
      listTrips:async()=>[{id:'t',trash:false}],companions:async()=>({trips:[],next:null}),
      files:async()=>({files:[{id:'f',size:3}],next:null}),
      download:async()=>{
        if(fault==='network')throw Error('offline')
        if(fault==='session')token='second'
        return new Blob(['abc'])
      }
    }
    const flush=async(_,commit)=>{
      await commit('me',{owner:fault==='ownership'?'someone':'me',role:'owner',cursor:2,changes:[
        {kind:'trip',id:'t',data:{id:'t'}},{kind:'item',id:'i',data:{id:'i',tripId:'t'}}
      ]})
      return false
    }
    if(fault==='storage')db.attachments.hook('creating',()=>{throw Error('disk full')})
    await assert.rejects(cabinetSync(db,auth,flush).load(),new RegExp({network:'offline',session:'Session changed',ownership:'Trip access changed',storage:'disk full'}[fault]))
    for(const table of db.tables)assert.equal(await table.count(),0)
  })
}
