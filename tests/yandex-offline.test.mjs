import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { offlineTrips } from '../src/yandexOffline.ts'
import { tripSync } from '../src/yandexSync.ts'
import { accountClient } from '../src/yandexAuth.ts'
import { createHandler } from '../server/yandex/handler.mjs'
import { transactional } from '../server/yandex/store.mjs'
import { digest } from '../server/yandex/sync.mjs'

const change = title => ({ id: 'trip', kind: 'trip', deleted: false, data: { id: 'trip', title } })
function setup() {
  const values = new Map()
  const origin = 'https://' + crypto.randomUUID() + '.invalid'
  const store = transactional(run => run({
    get: (s, k) => values.get(s + ':' + k),
    range: (s, cursor, count) => [...values].filter(([k]) => k.startsWith(s + ':') && k > s + ':' + cursor)
      .sort(([a],[b]) => a.localeCompare(b)).slice(0, count).map(([k,v]) => [k.split(':')[1], v]),
    write: (s,k,v) => v === undefined ? values.delete(s + ':' + k) : values.set(s + ':' + k, v),
  }))
  const api = createHandler(store)
  let current
  function select(uid) {
    const token = uid.padEnd(43, '_')
    values.set('accounts:' + uid, { uid, generation: 1 })
    values.set('sessions:' + digest(token), { account: uid, generation: 1, until: Date.now() + 60000 })
    current = { uid, token }
  }
  select('alice')
  const send = async (url, init) => {
    const result = await api({ httpMethod: 'POST', path: new URL(url).pathname,
      headers: init.headers, body: init.body })
    return Response.json(JSON.parse(result.body), { status: result.statusCode })
  }
  return { values, select, send, open: (fetcher = send, site = origin) => offlineTrips(site, () => current, tripSync, fetcher) }
}

test('reopen after lost reply keeps operation key, then applies the next edit with its new base', async () => {
  const { open, send } = setup()
  const requests = []
  const broken = open(async (...args) => {
    requests.push(JSON.parse(args[1].body))
    await send(...args)
    throw new Error('offline')
  })
  await broken.save('trip', change('first'))
  await assert.rejects(broken.sync('trip'), /offline/)
  broken.close()
  const restored = open(async (...args) => {
    requests.push(JSON.parse(args[1].body))
    return send(...args)
  })
  await restored.save('trip', change('second'))
  assert.equal(await restored.sync('trip'), true)
  assert.deepEqual(requests[0], requests[1])
  assert.equal((await restored.snapshot('trip')).records[0].data.title, 'second')
  assert.equal(await restored.sync('trip'), false)
  assert.equal(requests[2].operations[0].base, 1)
  assert.equal((await restored.snapshot('trip')).cursor, 2)
  restored.close()
})

test('in-flight account switch cannot acknowledge, read or send another user’s queue', async () => {
  const { open, select, send } = setup()
  const first = open(async (...args) => { const r = await send(...args); select('bob'); return r })
  await first.save('trip', change('private'))
  await assert.rejects(first.sync('trip'), /Session changed/)
  await assert.rejects(first.snapshot('trip'), /Session changed/)
  const second = open()
  assert.equal((await second.snapshot('trip')).records.length, 0)
  select('alice')
  assert.equal((await first.snapshot('trip')).pending, 1)
  const other = open(send, 'https://other.invalid')
  assert.equal((await other.snapshot('trip')).pending, 0)
  for (const client of [first, second, other]) client.close()
})

test('a stale device keeps its own draft and cursor on conflict', async () => {
  const { open, send } = setup()
  const a = open(), b = open(send, 'https://second.invalid')
  await a.save('trip', change('first'))
  await a.sync('trip')
  await b.sync('trip')
  await b.save('trip', change('draft'))
  await a.save('trip', change('other'))
  await a.sync('trip')
  await assert.rejects(b.sync('trip'), { status: 409 })
  const state = await b.snapshot('trip')
  assert.equal(state.pending, 1)
  assert.equal(state.cursor, 1)
  assert.equal(state.records[0].data.title, 'draft')
  a.close(); b.close()
})

test('revocation hides cached content and quarantines edits without purging unrelated data', async () => {
  const { open, select, values } = setup()
  const owner = open()
  await owner.save('trip', change('shared'))
  await owner.sync('trip')
  select('bob')
  values.set('members/trip:bob', { role: 'editor' })
  const guest = open()
  await guest.sync('trip')
  await guest.save('trip', change('offline'))
  values.set('members/trip:bob', { role: 'viewer' })
  await assert.rejects(guest.sync('trip'), /Read-only/)
  assert.equal((await guest.snapshot('trip')).blocked, false)
  values.delete('members/trip:bob')
  await assert.rejects(guest.sync('trip'), { status: 403 })
  assert.deepEqual(await guest.snapshot('trip'), { records: [], pending: 1, blocked: true, cursor: 0 })
  owner.close(); guest.close()
})

test('logout invalidates a delayed login, and expiry clears the in-memory token', async () => {
  let reply
  const auth = accountClient('https://test.invalid', () => new Promise(resolve => { reply = resolve }))
  const login = auth.login('a@example.invalid','synthetic')
  await auth.logout()
  reply(Response.json({ uid: 'a', token: 't'.repeat(43), until: Date.now() + 10000 }))
  await assert.rejects(login)
  assert.equal(auth.session(), null)
  const expired = auth.login('a@example.invalid','synthetic')
  reply(Response.json({ uid: 'a', token: 't'.repeat(43), until: Date.now() - 1 }))
  await assert.rejects(expired)
  assert.equal(auth.session(), null)
})

test('editing during the request preserves the unsent successor in the same transaction', async () => {
  const { open, send } = setup()
  let edited = false
  const local = open(async (...args) => {
    const response = await send(...args)
    if (!edited) {
      edited = true
      await local.save('trip', change('newer'))
    }
    return response
  })
  await local.save('trip', change('old'))
  assert.equal(await local.sync('trip'), true)
  const state = await local.snapshot('trip')
  assert.equal(state.records[0].data.title, 'newer')
  assert.equal(state.pending, 1)
  assert.equal(await local.sync('trip'), false)
  assert.equal((await local.snapshot('trip')).cursor, 2)
  local.close()
})

test('list client discards in-flight page after logout',async()=>{
 let release
 const client=accountClient('https://test.invalid',async url=>{
   if(url.endsWith('/login')) return Response.json({uid:'alice',token:'a'.repeat(43),until:Date.now()+60000})
   if(url.endsWith('/logout')) return Response.json({signedOut:true})
   return new Promise(resolve=>{release=resolve})
 })
 await client.login('alice@example.invalid','synthetic-only')
 const pending=client.listTrips()
 await client.logout()
 release(Response.json({trips:[{id:'a',title:'Private',trash:false}],next:null}))
 await assert.rejects(pending,/Session changed/)
})

test('two account clients join and exchange an attachment, then lose access on removal',async()=>{
 const rows=new Map(),files=new Map(),mail=new Map()
 const store=transactional(run=>run({
  get:(s,k)=>rows.get(s+':'+k),
  write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
  range:(s,c,n)=>[...rows].filter(([k])=>k.startsWith(s+':')&&k>s+':'+c).map(([k,v])=>[k.slice(s.length+1),v]).slice(0,n)
 }))
 const api=createHandler(store,{limit:()=>true,deliver:async m=>mail.set(m.email,m.token),
   objects:async(method,key,bytes)=>method==='GET'?files.get(key):files.set(key,bytes)})
 const origin='https://demo.invalid'
 const send=async(url,init)=>{
   const r=await api({path:new URL(url).pathname,httpMethod:'POST',headers:init.headers,body:init.body})
   return Response.json(JSON.parse(r.body),{status:r.statusCode})
 }
 async function login(email){
   const client=accountClient(origin,send)
   await client.signup(email)
   await client.confirm(email,mail.get(email),'example-demo-password')
   await client.login(email,'example-demo-password')
   return client
 }
 const a=await login('a@example.invalid'), b=await login('b@example.invalid')
 const tripId='trip'
 await tripSync(origin,a.session,send)({tripId,cursor:0,operations:[
   {...change('Sample'),base:0,key:'t'},
   {kind:'item',id:'item',data:{id:'item',tripId},deleted:false,base:0,key:'i'}
 ]},async()=>{})
 const {token}=await a.companions('invite',{tripId,role:'editor'})
 await b.companions('join',{token})
 assert.equal((await b.companions('shared')).trips[0].title,'Sample')
 await b.upload(tripId,'item','file',new Blob(['Привет']))
 assert.equal(await (await a.download(tripId,'item','file')).text(),'Привет')
 await a.companions('remove',{tripId,userId:b.session().uid})
 await assert.rejects(b.download(tripId,'item','file'),{status:403})
})
