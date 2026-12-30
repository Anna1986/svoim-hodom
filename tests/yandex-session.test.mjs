import 'fake-indexeddb/auto'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import Dexie from 'dexie'
import {remember,restore,forget,current} from '../src/yandex/session.ts'
import {accountClient} from '../src/yandexAuth.ts'

const saved={uid:'alice',email:'alice@example.invalid',token:'a'.repeat(43),until:Date.now()+60000}

test('encrypted login expires, rejects tampering and survives a stale tab logout',async()=>{
  const id=await remember(saved)
  assert.deepEqual(await restore(),{id,value:saved})
  const db=new Dexie('svoimhodom-yandex-session-v1')
  await db.open()
  try{
    const login=db.table('login')
    const row=await login.get('current')
    assert.equal(row.key.extractable,false)
    assert.equal(Buffer.from(row.ciphertext).includes(saved.token),false)
    await login.put({...row,id:'changed'},'current')
    assert.equal(await restore(),null)
    const next=await remember({...saved,uid:'bob',email:'bob@example.invalid',token:'b'.repeat(43)})
    await forget(id)
    assert.equal(await current(next),true)
    assert.equal((await restore()).value.uid,'bob')
    const expired=await remember({...saved,until:Date.now()-1})
    assert.equal(await restore(),null)
    assert.equal(await current(expired),false)
  }finally{db.close()}
})

test('resume requires server validation without extending the login',async()=>{
  let status=200,calls=0
  const account=accountClient('https://api.example.invalid',async(url,init)=>{
    calls++
    assert.equal(url,'https://api.example.invalid/v1/profile')
    assert.equal(init.headers.Authorization,'Bearer '+saved.token)
    return Response.json({name:null},{status})
  })
  await account.resume(saved)
  assert.deepEqual(account.snapshot(saved.email),saved)
  status=401
  await assert.rejects(account.resume(saved),{status:401})
  assert.equal(account.session(),null)
  await assert.rejects(account.resume({...saved,until:Date.now()-1}))
  assert.equal(calls,2)
})
