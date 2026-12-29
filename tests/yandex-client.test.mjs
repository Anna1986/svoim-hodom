import 'fake-indexeddb/auto'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import Dexie from 'dexie'
import {replica} from '../src/yandex/queue.ts'
import {readCabinet} from '../src/yandexCabinet.ts'
import {accountClient} from '../src/yandexAuth.ts'
import {tripSync} from '../src/yandexSync.ts'
import {testService,handler} from '../server/yandex/test-service.mjs'
import {createHandler} from '../server/yandex/handler.mjs'
import {sync,digest} from '../server/yandex/sync.mjs'
import {transactional} from '../server/yandex/store.mjs'

if(!navigator.locks) Object.defineProperty(navigator,'locks',{value:{request:(_,fn)=>fn()}})
function memory(){
  const rows=new Map()
  const store=transactional(fn=>fn({
    get:(s,k)=>rows.get(s+':'+k),
    range:(s,k,n)=>[...rows.keys()].filter(i=>i.startsWith(s+':')&&i>s+':'+k).sort().slice(0,n).map(i=>[i.slice(s.length+1),rows.get(i)]),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
  }))
  return {store,rows}
}

test('test service requires explicit config and limits mail recipients before creating challenges',async()=>{
  const {store,rows}=memory()
  const env={TEST_MODE:'synthetic-only',TEST_ORIGIN:'https://sh-test-app.invalid',TEST_BUCKET:'sh-test-files',TEST_SENDER:'mail@example.invalid',TEST_RECIPIENTS:'a@example.invalid,b@example.invalid'}
  assert.equal((await handler({},{})).statusCode,503)
  assert.throws(()=>testService(store,{...env,TEST_MODE:''}))
  assert.throws(()=>testService(store,{...env,TEST_BUCKET:'other'}))
  let sent=0
  const api=testService(store,env,async()=>'synthetic',async(url,init)=>{
    assert.equal(new URL(url).host,'postbox.cloud.yandex.net')
    assert.deepEqual(JSON.parse(init.body).Destination.ToAddresses,['a@example.invalid'])
    sent++
    return new Response()
  })
  const signup=(email,origin=env.TEST_ORIGIN)=>api({httpMethod:'POST',path:'/v1/signup',body:JSON.stringify({email}),headers:{origin}})
  assert.equal((await signup('other@example.invalid')).statusCode,429)
  assert.equal((await signup('a@example.invalid','https://wrong.invalid')).statusCode,429)
  assert.equal(rows.size,0)
  for(let i=0;i<12;i++)assert.equal((await signup('a@example.invalid')).statusCode,200)
  assert.equal((await signup('a@example.invalid')).statusCode,429)
  assert.equal(sent,1)
})

function setup(t){
  const {store,rows}=memory()
  const token='A'.repeat(43)
  const uid='alice',origin='https://test.invalid'
  rows.set('sessions:'+digest(token),{until:Date.now()+600000,account:uid,generation:1})
  rows.set('accounts:'+uid,{uid,generation:1})
  const files=new Map()
  const api=createHandler(store,{limit:()=>true,objects:async(m,k,b)=>m==='GET'?files.get(k):files.set(k,b)})
  const keys=[]
  let failure=0
  const send=async(url,init)=>{
    const path=new URL(url).pathname
    if(path==='/v1/login')return Response.json({token,uid,until:Date.now()+600000})
    if(path==='/v1/sync' && JSON.parse(init.body).operations.length){
      keys.push(JSON.parse(init.body).operations[0].key)
      if(failure>0)return new Response('',{status:failure})
    }
    const r=await api({httpMethod:'POST',path,headers:init.headers,body:init.body})
    if(failure===-1 && path==='/v1/sync')throw Error('Timeout')
    return new Response(r.body,{status:r.statusCode})
  }
  const name=crypto.randomUUID()
  async function open(){
    const auth=accountClient(origin,send)
    await auth.login('a@example.invalid','synthetic')
    const db=new Dexie(name)
    db.version(1).stores({trips:'id',items:'id,tripId',attachments:'id,ownerId',queue:'++seq,tripId,key',versions:'id',grants:'id'})
    const client=replica(db,auth,tripSync(origin,auth.session,send),readCabinet,()=>{})
    await db.open()
    t.after(()=>db.close())
    return {db,client,auth}
  }
  return {open,keys,rows,store,fail:status=>{failure=status}}
}

for (const status of [-1,401,403,409,429,503]){
  test('UI journal keeps edits, stable key and order across restart after '+status,async t=>{
    const ctx=setup(t)
    const {db,client}=await ctx.open()
    await db.trips.add({id:'t',title:'one'})
    ctx.fail(status)
    await assert.rejects(client.sync())
    await db.trips.update('t',{title:'two'})
    assert.equal(await client.count(),2)
    db.close()
    ctx.fail(0)
    const next=await ctx.open()
    await next.client.sync()
    assert.equal(ctx.keys.length,3)
    assert.equal(ctx.keys[0],ctx.keys[1])
    assert.notEqual(ctx.keys[1],ctx.keys[2])
    assert.equal(ctx.rows.get('trips:t').revision,2)
    assert.equal((await next.db.trips.get('t')).title,'two')
    assert.equal(await next.client.count(),0)
  })
}

test('rollback leaves no phantom edit and attachment removal precedes item deletion',async t=>{
  const ctx=setup(t)
  const {db,client}=await ctx.open()
  await assert.rejects(db.transaction('rw',db.trips,async()=>{
    await db.trips.add({id:'phantom'})
    throw Error('rollback')
  }))
  assert.equal(await client.count(),0)
  await db.trips.add({id:'t',title:'trip'})
  await db.items.add({id:'i',tripId:'t',category:'voucher'})
  await db.attachments.add({id:'f',ownerId:'i',ownerType:'item',name:'a.txt',size:3,mime:'text/plain',createdAt:123,blob:new Blob(['abc'])})
  await client.sync()
  assert.equal(await (await db.attachments.get('f')).blob.text(),'abc')
  await db.transaction('rw',db.items,db.attachments,async()=>{
    await db.attachments.where('ownerId').equals('i').delete()
    await db.items.delete('i')
  })
  await client.sync()
  assert.equal(ctx.rows.has('files/t/i:f'),false)
  assert.equal(ctx.rows.get('records/t:i').deleted,true)
  assert.equal(await client.count(),0)
})

async function divergence(t){
  const ctx=setup(t)
  const {db,client}=await ctx.open()
  await db.trips.add({id:'t',title:'original'})
  await client.sync()
  const remote=(base,title)=>ctx.store(tx=>sync(tx,'alice',{tripId:'t',cursor:0,operations:[
    {key:crypto.randomUUID(),id:'t',base,kind:'trip',deleted:false,data:{id:'t',title}}]}))
  await remote(1,'remote')
  await db.trips.update('t',{title:'first'})
  await db.trips.update('t',{title:'last'})
  await assert.rejects(client.sync(),{status:409})
  return {ctx,db,client,remote}
}
test('409 review survives restart and refuses stale local or remote selections',async t=>{
  const {ctx,db,remote}=await divergence(t)
  db.close()
  const next=await ctx.open()
  const review=await next.client.review()
  assert.equal(review.server.title,'remote')
  assert.equal(review.local.title,'last')
  await remote(2,'newer')
  await assert.rejects(next.client.resolve(review,'local'),{status:409})
  const second=await next.client.review()
  await next.db.trips.update('t',{title:'later'})
  await assert.rejects(next.client.resolve(second,'server'),{status:409})
  const last=await next.client.review()
  await next.client.resolve(last,'local')
  assert.equal(await next.client.count(),3)
  assert.notEqual((await next.db.table('queue').toArray())[0].key,last.keys[0])
  await next.client.sync()
  assert.equal(ctx.rows.get('records/t:t').data.title,'later')
  assert.equal(await next.client.count(),0)
})
test('server selection archives every superseded edit without touching another trip',async t=>{
  const {client,db,ctx}=await divergence(t)
  await db.trips.add({id:'u',title:'unrelated'})
  const review=await client.review()
  await client.resolve(review,'server')
  assert.equal((await db.trips.get('t')).title,'remote')
  assert.equal(await client.count(),1)
  const saved=await db.table('versions').get('archive:'+review.keys[0])
  assert.deepEqual(saved.archive.map(j=>j.data.title),['first','last'])
  await client.sync()
  assert.equal(ctx.rows.get('trips:t').revision,2)
  assert.equal(ctx.rows.get('trips:u').revision,1)
})
test('session expiry or revoked editor cannot view, replay or publish isolated edits',async t=>{
  const {client,db,ctx}=await divergence(t)
  const review=await client.review()
  const head=ctx.rows.get('trips:t')
  ctx.rows.set('trips:t',{...head,owner:'other'})
  ctx.rows.delete('owned/alice:t')
  await db.table('grants').put({id:'t',owner:'other',role:'editor'})
  await assert.rejects(client.resolve(review,'local'),{status:403})
  await assert.rejects(client.sync(),{status:403})
  assert.equal(await client.review(),null)
  assert.equal(await db.trips.get('t'),undefined)
  assert.equal(await client.count(),2)
  ctx.rows.set('shared/alice:t',{id:'t'})
  ctx.rows.set('members/t:alice',{role:'editor',userId:'alice'})
  await assert.rejects(client.sync(),{status:403})
  assert.equal(ctx.rows.get('trips:t').revision,2)
  assert.equal(await client.count(),2)
  assert.equal((await db.trips.get('t')).title,'remote')
  await db.trips.update('t',{title:'explicit new edit'})
  await assert.rejects(client.sync(),{status:403})
  assert.equal(ctx.rows.get('records/t:t').data.title,'explicit new edit')
  assert.equal(await client.count(),2)
  ctx.rows.delete('sessions:'+digest('A'.repeat(43)))
  await assert.rejects(client.sync(),{status:401})
})
