import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../server/yandex/handler.mjs'
import { transactional, ydbStore } from '../server/yandex/store.mjs'
import { ApiError, digest } from '../server/yandex/sync.mjs'
import { mailBudget } from '../server/yandex/mail-budget.mjs'
import { postbox } from '../server/yandex/postbox.mjs'

const bearer = actor => actor.padEnd(43, '_')
function setup() {
  const values = new Map()
  const key = (scope, row) => scope + ':' + row
  const put = (scope, row, data) => values.set(key(scope, row), data)
  const store = transactional(run => run({
    get: (scope, row) => values.get(key(scope, row)),
    range(scope, cursor, count) {
      return [...values].filter(([k]) => k.startsWith(scope + ':') && k > key(scope, cursor))
        .map(([k, v]) => [k.slice(scope.length + 1), v]).sort(([a],[b]) => a.localeCompare(b)).slice(0, count)
    },
    write: (scope, row, value) => value === undefined ? values.delete(key(scope, row)) : put(scope, row, value),
  }))
  for (const actor of ['alice', 'bob', 'eve']) {
    put('accounts', actor, { uid: actor, generation: 1 })
    put('sessions', digest(bearer(actor)), { until: 999999999, account: actor, generation: 1 })
  }
  let now = 100000
  const mail = []
  const handler = createHandler(store, {
    clock: () => now, limit: async () => true, deliver: async message => mail.push(message),
  })
  async function call(route, data, token) {
    const res = await handler({
      httpMethod: 'POST', path: '/v1/' + route, headers: { authorization: 'Bearer ' + token },
      body: Buffer.from(JSON.stringify(data)).toString('base64'), isBase64Encoded: true,
    })
    return { status: res.statusCode, ...JSON.parse(res.body) }
  }
  const sync = (actor, operations = [], cursor = 0, other = {}) =>
    call('sync', { tripId: 'trip1', cursor, operations, ...other }, bearer(actor))
  return { sync, call, store, mail, put, advance: ms => { now += ms } }
}

const trip = { id: 'trip1', kind: 'trip', key: 'create', base: 0, deleted: false, data: { id: 'trip1', title: 'Test' } }
const item = id => ({ id, kind: 'item', key: id, base: 0, deleted: false, data: { id, tripId: 'trip1' } })

test('authenticated session determines owner, not user-supplied identity', async () => {
  const { sync } = setup()
  assert.equal((await sync('unknown', [trip])).status, 401)
  const result = await sync('alice', [trip], 0, { owner: 'eve' })
  assert.equal(result.owner, 'alice')
  assert.equal(result.cursor, 1)
  assert.equal((await sync('eve', [], 0, { actor: 'alice', role: 'owner' })).status, 403)
})

test('replay after lost response returns the same receipt and no extra changes', async () => {
  const { sync } = setup()
  const first = await sync('alice', [trip, item('a')])
  const retry = await sync('alice', [trip, item('a')], 2)
  assert.equal(first.status, 200)
  assert.deepEqual(retry.acknowledgements, first.acknowledgements)
  assert.deepEqual(retry.changes, [])
  assert.equal((await sync('alice', [{ ...item('b'), key: 'a' }])).status, 409)
})

test('stale version rolls back the full batch and leaves the cursor unchanged', async () => {
  const { sync } = setup()
  await sync('alice', [trip])
  assert.equal((await sync('alice', [item('a'), { ...trip, key: 'other' }])).status, 409)
  assert.equal((await sync('alice')).cursor, 1)
  assert.equal((await sync('alice', [item('a')])).cursor, 2)
})

test('viewer cannot write, editor cannot trash the trip, revocation blocks even a replay', async () => {
  const { sync, put } = setup()
  await sync('alice', [trip])
  put('members/trip1', 'bob', { role: 'viewer' })
  assert.equal((await sync('bob')).changes.length, 1)
  assert.equal((await sync('bob', [item('a')])).status, 403)
  put('members/trip1', 'bob', { role: 'editor' })
  assert.equal((await sync('bob', [{ ...trip, key: 'trash', base: 1, data: { id: 'trip1', trashedAt: 5 } }])).status, 403)
  assert.equal((await sync('bob', [item('a')])).status, 200)
  put('members/trip1', 'bob', undefined)
  assert.equal((await sync('bob', [item('a')])).status, 403)
  assert.equal((await sync('bob')).status, 403)
})

test('paging, updated rows and tombstones use monotonic revisions', async () => {
  const { sync } = setup()
  await sync('alice', [trip])
  await sync('alice', Array.from({ length: 20 }, (_, i) => item('i' + i)))
  const page = await sync('alice')
  assert.equal(page.more, true)
  assert.equal(page.cursor, 20)
  const last = await sync('alice', [], page.cursor)
  assert.equal(last.changes.length, 1)
  assert.equal(last.cursor, 21)
  const removed = await sync('alice', [{ ...item('i0'), key: 'delete', deleted: true, base: 2, data: null }], 21)
  assert.equal(removed.changes[0].deleted, true)
  assert.equal(removed.cursor, 22)
  assert.equal((await sync('alice')).changes.some(r => r.id === 'i0'), false)
})

test('invalid cross-trip records, oversized batches and private documents fail closed', async () => {
  const { sync } = setup()
  for (const op of [{ ...item('i'), data: { id: 'i', tripId: 'other' } }, { ...item('i'), kind: 'doc' }]) {
    assert.equal((await sync('alice', [trip, op])).status, 400)
  }
  assert.equal((await sync('alice', Array(21).fill(trip))).status, 400)
  assert.equal((await sync('alice')).status, 403)
})

test('registration, one-time confirmation, recovery, UUID continuity, session revocation and logout', async () => {
  const { call, mail, advance } = setup()
  const email = 'a@example.invalid'
  const first = { email, password: 'synthetic-only-123' }
  const second = { email, password: 'synthetic-only-456' }
  assert.equal((await call('signup', { email })).accepted, true)
  assert.equal((await call('login', first)).status, 401)
  const confirm = { ...first, token: mail[0].token }
  assert.equal((await call('confirm', confirm)).status, 200)
  assert.equal((await call('confirm', confirm)).status, 401)
  const user = await call('login', first)
  assert.equal(user.status, 200)
  await call('recover', { email })
  advance(900001)
  assert.equal((await call('confirm', { ...second, token: mail[1].token })).status, 401)
  await call('recover', { email })
  assert.equal((await call('confirm', { ...second, token: mail[2].token })).status, 200)
  assert.equal((await call('logout', {}, user.token)).status, 401)
  assert.equal((await call('login', first)).status, 401)
  const replacement = await call('login', second)
  assert.equal(replacement.uid, user.uid)
  assert.equal((await call('logout', {}, replacement.token)).status, 200)
  assert.equal((await call('logout', {}, replacement.token)).status, 401)
})

test('email adapter uses the configured origin, with no external requests in tests', async () => {
  const send = postbox({ sender: 'from@example.invalid', origin: 'https://test.invalid',
    iamToken: async () => 'synthetic', store: setup().store,
    send: async (url, init) => {
      assert.equal(new URL(url).hostname, 'postbox.cloud.yandex.net')
      const body = JSON.parse(init.body)
      assert.deepEqual(body.Destination.ToAddresses, ['a@example.invalid'])
      assert.match(body.Content.Simple.Body.Text.Data, /https:\/\/test\.invalid\/account\/confirm#token=test/)
      return { ok: true }
    },
  })
  await send({ email: 'a@example.invalid', token: 'test', route: 'signup' })
})

test('cloud defaults disable unaudited signups; errors do not leak storage details', async () => {
  const handler = createHandler(() => { throw new Error('private data') })
  const event = { httpMethod: 'POST', path: '/v1/signup', body: '{}' }
  assert.equal((await handler(event)).statusCode, 503)
  const result = await handler({ ...event, path: '/v1/sync' })
  assert.deepEqual(JSON.parse(result.body), { error: 'unavailable' })
})

test('private attachment uses server keys, no overwrite and no read after revocation', async () => {
  const { store, sync, put } = setup()
  const { objectStorage } = await import('../server/yandex/files.mjs')
  const requests = []
  const objects = objectStorage({
    bucket: 'test-bucket', iamToken: async () => 'synthetic',
    send: async (url, init) => {
      requests.push(init.method)
      assert.match(url, /^https:\/\/storage\.yandexcloud\.net\/test-bucket\/attachments\/[a-f0-9]{64}$/)
      if (init.method === 'PUT') assert.equal(init.body.toString(), 'test')
      return new Response('test', { headers: { 'content-length': '4' } })
    },
  })
  const handler = createHandler(store, { objects, limit: async () => true, clock: () => 100000 })
  const file = (actor, route, content) => handler({
    httpMethod: 'POST', path: '/v1/' + route, headers: { Authorization: 'Bearer ' + bearer(actor) },
    body: JSON.stringify({ tripId: 'trip1', itemId: 'item', fileId: 'file', content, key: 'ignored' }),
  })
  await sync('alice', [trip, item('item')])
  const content = Buffer.from('test').toString('base64')
  assert.equal((await file('alice', 'upload', content)).statusCode, 200)
  assert.equal((await file('alice', 'upload', content)).statusCode, 200)
  assert.equal((await file('alice', 'upload', 'YWJj')).statusCode, 409)
  assert.equal((await file('eve', 'download')).statusCode, 403)
  put('members/trip1', 'bob', { role: 'viewer' })
  assert.equal((await file('bob', 'upload', content)).statusCode, 403)
  assert.equal(JSON.parse((await file('bob', 'download')).body).content, content)
  put('members/trip1', 'bob', undefined)
  assert.equal((await file('bob', 'download')).statusCode, 403)
  assert.deepEqual(requests, ['PUT', 'GET'])
})

test('browser transport retries a lost reply, commits once, and rejects account changes', async () => {
  const { tripSync } = await import('../src/yandexSync.ts')
  const { store } = setup()
  const handler = createHandler(store, { clock: () => 100000 })
  let identity = { uid: 'alice', token: bearer('alice') }
  let requests = 0
  const send = async (url, init) => {
    const res = await handler({ httpMethod: init.method, path: new URL(url).pathname, headers: init.headers, body: init.body })
    requests++
    if (requests === 1) throw new Error('lost reply')
    if (requests === 3) identity = null
    return new Response(res.body, { status: res.statusCode })
  }
  const flush = tripSync('https://api.invalid', () => identity, send)
  const commits = []
  const commit = async (actor, result) => commits.push([actor, result.cursor])
  const batch = { tripId: 'trip1', cursor: 0, operations: [trip] }
  await assert.rejects(flush(batch, commit), /lost reply/)
  await flush(batch, commit)
  await assert.rejects(flush(batch, commit), { status: 401 })
  assert.deepEqual(commits, [['alice', 1]])
})

test('conflicts and a wrong trip response cannot commit a cursor', async () => {
  const { tripSync } = await import('../src/yandexSync.ts')
  const identity = () => ({ uid: 'a', token: 'test' })
  const batch = { tripId: 'trip1', cursor: 0, operations: [] }
  let writes = 0
  const commit = async () => { writes++ }
  for (const status of [409, 200]) {
    const flush = tripSync('https://api.invalid', identity, async () => Response.json({ tripId: 'other' }, { status }))
    await assert.rejects(flush(batch, commit))
  }
  assert.equal(writes, 0)
})

test('idle polling skips the feed on an up-to-date device', async () => {
  const { sync, store } = setup()
  await sync('alice', [trip])
  const counts = { reads: 0, scans: 0, writes: 0 }
  const handler = createHandler(work => store(tx => work({
    get(...args) { counts.reads++; return tx.get(...args) },
    after(...args) { counts.scans++; return tx.after(...args) },
    put(...args) { counts.writes++; return tx.put(...args) },
  })), { clock: () => 100000 })
  for (let i = 0; i < 60; i++) {
    const res = await handler({
      httpMethod: 'POST', path: '/v1/sync', headers: { authorization: 'Bearer ' + bearer('alice') },
      body: JSON.stringify({ tripId: 'trip1', cursor: 1, operations: [] }),
    })
    assert.equal(res.statusCode, 200)
    assert.equal(JSON.parse(res.body).more, false)
  }
  assert.deepEqual(counts, { reads: 180, scans: 0, writes: 0 })
})

test('limiter blocks requests before database or email access', async () => {
  const handler = createHandler(() => assert.fail('storage'), {
    deliver: () => assert.fail('mail'), limit: () => false,
  })
  for (const path of ['/v1/recover', '/v1/upload', '/v1/sync']) {
    assert.equal((await handler({ path, httpMethod: 'POST', body: '{}' })).statusCode, 429)
  }
})

test('YDB preserves API refusals after rollback without trusting database errors', async () => {
  const store = ydbStore({
    async begin(_, callback) {
      try { return await callback() }
      catch (cause) { throw new Error('Transaction failed.', { cause }) }
    },
  })
  for (const status of [401, 403, 409]) {
    const refusal = new ApiError(status, 'refusal')
    await assert.rejects(store(async () => { throw refusal }), e => e === refusal)
  }
  const databaseError = Object.assign(new Error('private'), { status: 403 })
  await assert.rejects(store(async () => { throw databaseError }),
    e => !(e instanceof ApiError) && e.cause === databaseError)
})

test('mail budget persists across instances and conservatively covers calendar boundaries', async () => {
  const { store } = setup()
  const day = 86400000
  let now = 40 * day
  const options = { clock: () => now, daily: 2, monthly: 3 }
  await mailBudget(store, options)()
  await mailBudget(store, options)()
  await assert.rejects(mailBudget(store, options)(), { status: 429 })
  now += day
  await assert.rejects(mailBudget(store, options)(), { status: 429 })
  now += day
  await mailBudget(store, options)()
  await assert.rejects(mailBudget(store, options)(), { status: 429 })
  now += 30 * day
  await mailBudget(store, options)()
  now -= day
  await assert.rejects(mailBudget(store, options)(), /Invalid mail budget state/)
})

test('mail budget failure prevents network; ambiguous delivery consumes reservation', async () => {
  const { store } = setup()
  const now = 41 * 86400000
  const options = { sender: 'from@example.invalid', origin: 'https://test.invalid',
    iamToken: async () => 'synthetic', clock: () => now }
  assert.throws(() => postbox(options), /storage required/)
  let calls = 0
  const send = async () => { calls++; throw Error('lost reply') }
  const msg = { email: 'a@example.invalid', token: 'test', route: 'signup' }
  for (let i=0; i<149; i++) await mailBudget(store, { clock: () => now })()
  await assert.rejects(postbox({ ...options, store, send })(msg), /lost reply/)
  await assert.rejects(postbox({ ...options, store, send })(msg), { status: 429 })
  await assert.rejects(postbox({ ...options, store: () => { throw Error('offline') }, send })(msg), /offline/)
  assert.equal(calls, 1)
})

test('file transport covers largest existing attachment and bounds double base64', async () => {
  const { store, sync } = setup()
  const { maxBytes } = await import('../server/yandex/files.mjs')
  const stored = new Map()
  await sync('alice', [trip, item('item')])
  const handler = createHandler(store, { limit: async () => true, clock: () => 100000,
    objects: async (method, key, bytes) => {
      if (method === 'PUT') stored.set(key, bytes)
      else return stored.get(key)
    }
  })
  const file = (route, fileId, content) => {
    const body = Buffer.from(JSON.stringify({ tripId:'trip1',itemId:'item',fileId,content })).toString('base64')
    return handler({ httpMethod:'POST',path:'/v1/'+route,headers:{Authorization:'Bearer '+bearer('alice')},
      isBase64Encoded:true,body })
  }
  for (const [fileId,size] of [['existing',1296060],['limit',maxBytes]]) {
    const data = Buffer.alloc(size, 65).toString('base64')
    assert.ok(Buffer.byteLength(JSON.stringify({ body:Buffer.from(JSON.stringify({content:data})).toString('base64') })) < 3500000)
    assert.equal((await file('upload',fileId,data)).statusCode,200)
    assert.equal(JSON.parse((await file('download',fileId)).body).content,data)
  }
  assert.equal((await file('upload','oversize',Buffer.alloc(maxBytes+1).toString('base64'))).statusCode,400)
  assert.equal(stored.size,2)
})

test('file download checks revocation during storage read and rejects incorrect object lengths', async () => {
  const { store, sync, put } = setup()
  const { objectStorage } = await import('../server/yandex/files.mjs')
  const objects = objectStorage({bucket:'test-bucket',iamToken:async()=> 'synthetic',
    send:async()=>new Response('extra',{headers:{'content-length':'1'}})})
  await assert.rejects(objects('GET','a'.repeat(64)),/Invalid object size/)
  await sync('alice',[trip,item('item')])
  put('members/trip1','bob',{role:'viewer'})
  const bytes=Buffer.from('test')
  const api=createHandler(store,{clock:()=>100000,limit:async()=>true,
    objects:async method=>{
      if(method==='GET'){put('members/trip1','bob',undefined);return bytes}
    }})
  const call=(actor,route,content)=>api({httpMethod:'POST',path:'/v1/'+route,
    headers:{Authorization:'Bearer '+bearer(actor)},
    body:JSON.stringify({tripId:'trip1',itemId:'item',fileId:'file',content})})
  assert.equal((await call('alice','upload',bytes.toString('base64'))).statusCode,200)
  const denied=await call('bob','download')
  assert.equal(denied.statusCode,403)
  assert.equal(JSON.parse(denied.body).content,undefined)
})

test('owned list isolates accounts, paginates and follows trash and restore',async()=>{
 const {sync,call}=setup()
 for(let n=0;n<21;n++){
   const id='t'+String(n).padStart(2,'0')
   await sync('alice',[{...trip,id,data:{id,title:id,notes:'private'}}],0,{tripId:id})
 }
 assert.equal((await call('trips',{},'bad')).status,401)
 assert.deepEqual((await call('trips',{uid:'alice'},bearer('bob'))).trips,[])
 const list=cursor=>call('trips',{cursor},bearer('alice'))
 const page=await list('')
 assert.equal(page.trips.length,20)
 assert.equal(page.next,'t19')
 assert.deepEqual((await list(page.next)).trips,[{id:'t20',title:'t20',trash:false}])
 for(const [base,trashedAt] of [[1,123],[2,null]]){
   await sync('alice',[{...trip,id:'t00',key:'change'+base,base,data:{id:'t00',title:'Updated',trashedAt}}],0,{tripId:'t00'})
   assert.equal((await list('')).trips[0].trash,trashedAt!==null)
 }
})

test('invite revocation blocks new joins, removal blocks sync and files',async()=>{
 const {store,sync,advance}=setup()
 const files=new Map()
 const api=createHandler(store,{clock:()=>100000,limit:()=>true,objects:async(method,key,bytes)=>method==='PUT'?files.set(key,bytes):files.get(key)})
 async function call(uid,action,fields={},path='companions'){
   const res=await api({path:'/v1/'+path,httpMethod:'POST',headers:{authorization:'Bearer '+bearer(uid)},body:JSON.stringify({tripId:'trip1',action,...fields})})
   return {status:res.statusCode,...JSON.parse(res.body)}
 }
 await sync('alice',[trip,item('i')])
 const f={itemId:'i',fileId:'f'}
 assert.equal((await call('alice','',{...f,content:'YQ=='},'upload')).status,200)
 const {token}=await call('alice','invite',{role:'viewer'})
 assert.equal((await call('bob','join',{token,role:'editor'})).role,'viewer')
 assert.equal((await call('bob','shared')).trips[0].id,'trip1')
 assert.equal((await call('alice','people')).people[0].userId,'bob')
 assert.equal((await call('bob','role',{role:'editor',userId:'bob'})).status,403)
 assert.equal((await call('bob','',{...f,content:'YQ=='},'upload')).status,403)
 await call('alice','revoke')
 assert.equal((await call('eve','join',{token})).status,403)
 assert.equal((await call('bob','',f,'download')).content,'YQ==')
 await call('alice','remove',{userId:'bob'})
 assert.equal((await call('bob','',f,'download')).status,403)
 assert.equal((await sync('bob',[])).status,403)
 assert.deepEqual((await call('bob','shared')).trips,[])
})

test('profile writes are self-only and invitation preview never grants access',async()=>{
  const {sync,call}=setup()
  const profile=(uid,body)=>call('profile',body,bearer(uid))
  assert.equal((await profile('alice',{name:'  Тест  '})).name,'Тест')
  assert.equal((await profile('bob',{uid:'alice',name:'B'})).status,400)
  assert.equal((await profile('bob',{})).name,null)
  assert.equal((await profile('alice',{name:' '.repeat(3)})).status,400)
  assert.equal((await profile('alice',{name:'a'.repeat(51)})).status,400)
  await sync('alice',[trip])
  const act=(uid,action,fields={})=>call('companions',{action,tripId:'trip1',...fields},bearer(uid))
  const {token}=await act('alice','invite',{role:'editor'})
  assert.equal((await act('alice','active')).active,true)
  assert.equal((await act('bob','info',{token})).owner_name,'Тест')
  assert.equal((await act('bob','people')).status,403)
  assert.equal((await sync('bob')).status,403)
  await act('bob','join',{token})
  assert.equal((await act('bob','people')).owner.name,'Тест')
  await act('alice','remove',{userId:'bob'})
  assert.equal((await act('bob','people')).status,403)
  assert.equal((await act('bob','join',{token})).status,403)
  const replacement=await act('alice','invite',{role:'viewer'})
  assert.equal((await act('bob','join',{token:replacement.token})).role,'viewer')
  await act('alice','revoke')
  assert.equal((await act('alice','active')).active,false)
  assert.equal((await act('eve','info',{token:replacement.token})).status,403)
})

test('recovery index is single use, account-bound, expiring and transactional', async () => {
  const {call,put,store,mail,advance}=setup()
  const email='one@example.invalid',other='two@example.invalid',password='test-only-password'
  const account=digest(email)
  for(const address of [email,other])put('accounts',digest(address),{
    email:address,uid:address===email?'one':'two',generation:3,pendingActivation:true
  })
  const request=()=>call('recover',{email})
  const confirm=(token,extra={})=>call('confirm',{token,password,...extra})
  const key=token=>'reset:'+digest(token)
  const get=k=>store(tx=>tx.get('links',k))
  assert.deepEqual(await call('recover',{email:'absent@example.invalid'}),await request())
  assert.equal(mail.length,1)
  const first=mail[0].token
  assert.equal((await confirm('X'.repeat(43))).status,401)
  advance(60001)
  await request()
  assert.equal(await get(key(first)),undefined)
  assert.equal((await confirm(first)).status,401)
  const expired=mail[1].token
  advance(900000)
  assert.equal((await confirm(expired)).status,401)
  await request()
  const token=mail[2].token
  assert.equal((await confirm(token,{email:other})).status,401)
  const broken=createHandler(fn=>store(tx=>fn({...tx,remove:async(s,k)=>{
    if(k===key(token))throw Error('rollback')
    await tx.remove(s,k)
  }})),{limit:()=>true,deliver:()=>{},clock:()=>1060001})
  assert.equal((await broken({httpMethod:'POST',path:'/v1/confirm',body:JSON.stringify({token,password})})).statusCode,503)
  assert.equal((await store(tx=>tx.get('accounts',account))).generation,3)
  assert.equal((await get(key(token))).account,account)
  const result=await confirm(token)
  assert.deepEqual(result,{status:200,confirmed:true,sessionTag:digest(token+':one')})
  assert.equal(await get(key(token)),undefined)
  assert.equal(await get(account),undefined)
  assert.equal((await confirm(token)).status,401)
  assert.equal((await call('login',{email,password})).uid,'one')
  assert.equal((await store(tx=>tx.get('accounts',digest(other)))).generation,3)
  // Pre-upgrade mail had only the forward row.
  put('links',account,{hash:digest(first),issued:1060001,route:'recover'})
  assert.equal((await confirm(first)).status,401)
  assert.equal((await confirm(first,{email})).status,200)
})
