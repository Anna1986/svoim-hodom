import test from 'node:test'
import assert from 'node:assert/strict'
import {bindLocalAccount,localAccountOwners,LOCAL_ACCOUNT_KEY} from '../src/syncIdentity.ts'
function storage(values={}){const data=new Map(Object.entries(values));return {get length(){return data.size},key:n=>[...data.keys()][n]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}}
test('guest data binds to its first account without removing data',()=>{const s=storage({unrelated:'kept'});assert.equal(bindLocalAccount(s,'a'),true);assert.equal(s.getItem('unrelated'),'kept');assert.deepEqual(localAccountOwners(s),['a'])})
test('returning owner is allowed; another account cannot adopt occupied storage or pending deletions',()=>{const s=storage({[LOCAL_ACCOUNT_KEY]:'a'});assert.equal(bindLocalAccount(s,'a'),true);assert.equal(bindLocalAccount(s,'b'),false);assert.equal(s.getItem(LOCAL_ACCOUNT_KEY),'a')})
test('legacy single-account cache is recognized before seeding',()=>{const s=storage({'sync:seeded:a':'1'});assert.equal(bindLocalAccount(s,'b'),false);assert.equal(bindLocalAccount(s,'a'),true)})
test('ambiguous legacy data fails closed; no arbitrary owner chosen',()=>{const s=storage({'sync:seeded:a':'1','sync:seeded:b':'1'});assert.equal(bindLocalAccount(s,'a'),false);assert.equal(s.getItem(LOCAL_ACCOUNT_KEY),null)})
test('binding remains after emptying data, preventing a delayed old sync from entering a new account',()=>{const s=storage({'sync:seeded:a':'1','sync:seeded:b':'1',[LOCAL_ACCOUNT_KEY]:'a'});assert.equal(bindLocalAccount(s,'b'),false);assert.equal(bindLocalAccount(s,'a'),true);assert.equal(s.getItem(LOCAL_ACCOUNT_KEY),'a')})
