import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {saveView,openView,forgetView} from '../src/yandex/offline-view.ts'

test('offline unlock binds origin, email, expiry and phrase, excludes shared, trash, documents, notes and credentials',async t=>{
  const db=new Dexie(crypto.randomUUID())
  db.version(1).stores({trips:'id',items:'id,tripId',grants:'id'})
  t.after(()=>db.close())
  const entries=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)
  }})
  globalThis.location={origin:'https://sh-test.invalid'}
  await db.table('trips').bulkAdd([{id:'mine',title:'My private route',notes:'secret'},
    {id:'other',title:'shared'},{id:'bin',title:'trashed',trashedAt:1}])
  await db.table('grants').put({id:'other',role:'editor'})
  await db.table('items').bulkAdd([{id:'event',title:'Train',tripId:'mine',bookingRef:'secret'},
    {id:'visa',tripId:'mine',category:'visa',title:'secret'},{id:'hidden',tripId:'other',title:'shared'}])
  const email='a@example.invalid',phrase=crypto.randomUUID()
  await assert.rejects(saveView(db,email,phrase,60000,()=>false))
  assert.equal(entries.size,0)
  await saveView(db,email,phrase,60000,()=>true)
  const [[slot,raw]]=[...entries]
  assert(!raw.includes('Train')&&!raw.includes(email)&&!raw.includes(phrase))
  assert.deepEqual((await openView(email,phrase)).routes,[{title:'My private route',dates:'',events:['Train']}])
  await assert.rejects(openView(email,crypto.randomUUID()))
  await assert.rejects(openView('b@example.invalid',phrase))
  location.origin='https://other.invalid'
  await assert.rejects(openView(email,phrase))
  location.origin='https://sh-test.invalid'
  const tampered=JSON.parse(raw)
  tampered.data[0]^=1
  entries.set(slot,JSON.stringify(tampered))
  await assert.rejects(openView(email,phrase))
  entries.set(slot,raw)
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+61000)
  await assert.rejects(openView(email,phrase))
  forgetView()
  assert.equal(entries.size,0)
})
