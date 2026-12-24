import test from 'node:test'
import assert from 'node:assert/strict'
import { importAccounts } from '../server/yandex/import-accounts.mjs'
import { auth,session } from '../server/yandex/auth.mjs'
import { sync } from '../server/yandex/sync.mjs'
import { transactional } from '../server/yandex/store.mjs'
const user={id:'12345678-0000-4000-8000-000000000001',email:'Demo@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'}
const other={...user,id:user.id.slice(0,-1)+'2',email:'other@example.invalid',email_confirmed_at:null}
function setup(){
 const db=new Map(), mail=[]
 const store=transactional(run=>run({
 get:(s,k)=>db.get(s+':'+k),
 write:(s,k,v)=>v===undefined?db.delete(s+':'+k):db.set(s+':'+k,v),
 range:(s,k,n)=>[...db].filter(([a])=>a.startsWith(s+':')&&a>s+':'+k).map(([a,v])=>[a.slice(s.length+1),v]).slice(0,n)
 }))
 const call=(route,body={},now=1)=>auth(store,route,{email:user.email.toLowerCase(),...body},{now,deliver:async m=>mail.push(m)})
 return {store,call,mail}
}
test('first recovery keeps original owner, retry preserves password and session',async()=>{
 const {store,call,mail}=setup()
 const password='previous-demo-password'
 await store(tx=>sync(tx,user.id,{tripId:'trip',cursor:0,operations:[{id:'trip',key:'create',kind:'trip',base:0,deleted:false,data:{id:'trip'}}]}))
 assert.deepEqual(await importAccounts(store,[user,other]),{created:1,deferred:1,unchanged:0})
 await assert.rejects(call('login',{password}),{status:401})
 await call('signup');await call('recover',{email:other.email});assert.equal(mail.length,0)
 await call('recover');assert.equal(mail.length,1)
 const token=mail[0].token
 await assert.rejects(call('confirm',{password:'short',token}),{status:400})
 await call('confirm',{password,token})
 await assert.rejects(call('confirm',{password,token}),{status:401})
 const login=await call('login',{password})
 assert.equal(login.uid,user.id)
 assert.equal((await importAccounts(store,[user])).unchanged,1)
 const actor=await store(tx=>session(tx,'Bearer '+login.token,2))
 const result=await store(tx=>sync(tx,actor.uid,{tripId:'trip',cursor:0,operations:[]}))
 assert.equal(result.role,'owner');assert.equal(result.changes[0].id,'trip')
 assert.equal((await call('login',{password})).uid,user.id)
})
test('identity collisions and expired links are rejected',async()=>{
 const {store,call,mail}=setup()
 await assert.rejects(importAccounts(store,[user,{...other,email:user.email.toLowerCase()}]))
 await importAccounts(store,[user])
 await assert.rejects(importAccounts(store,[{...user,email:other.email}]))
 await assert.rejects(importAccounts(store,[{...user,id:other.id}]))
 await call('recover')
 await assert.rejects(call('confirm',{password:'previous-demo-password',token:mail[0].token},900001),{status:401})
})
