import test from 'node:test'
import assert from 'node:assert/strict'
import {createHandler} from '../server/yandex/handler.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {candidateStore} from '../server/yandex/candidate.mjs'

test('production namespace: fixed horizon, rotation, replay, logout and password reset',async()=>{
  const id='a'.repeat(64)
  const rows=new Map([['ready-candidates:'+id,{archiveVerified:true,historyVersion:1}]])
  let tail=Promise.resolve(),now=Date.now(),link
  const store=transactional(work=>{
    const result=tail.then(()=>work({
      get:(s,k)=>rows.get(s+':'+k),
      write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    }))
    tail=result.catch(()=>{})
    return result
  })
  const api=createHandler(candidateStore(store,id),{limit:()=>true,clock:()=>now,deliver:m=>{link=m.token}})
  async function request(route,body={},token,status=200){
    const res=await api({httpMethod:'POST',path:'/v1/'+route,body:JSON.stringify(body),headers:{authorization:'Bearer '+token}})
    assert.equal(res.statusCode,status,route)
    return JSON.parse(res.body)
  }
  const email='demo@example.invalid',password='demo-only-pass'
  const login=()=>request('login',{email,password,remember:true})
  const rotate=(s,status)=>request('login',{refresh:s.refresh},undefined,status)
  const check=(s,status)=>request('profile',{},s.token,status)
  await request('signup',{email})
  await request('confirm',{email,password,token:link})
  const legacy=await request('login',{email,password})
  assert.equal(legacy.refresh,undefined)
  await check(legacy)
  const first=await login()
  assert.equal(first.deadline,now+30*86400000)
  assert.equal(first.until,now+3600000)
  assert.ok(!JSON.stringify([...rows]).includes(first.refresh))
  await check({token:first.refresh},401)
  now=first.until
  await check(first,401)
  await check(legacy,401)
  const next=await rotate(first)
  assert.equal(first.uid,next.uid)
  assert.notEqual(first.refresh,next.refresh)
  await check(next)
  now=first.deadline-1000
  const last=await rotate(next)
  assert.equal(last.until,first.deadline)
  now=first.deadline
  await check(last,401)
  await rotate(last,401)
  const race=await login()
  const [winner]=await Promise.all([rotate(race),rotate(race,401)])
  await check(winner,401)
  await rotate(winner,401)
  const tab=await login()
  now=tab.until
  const renewed=await rotate(tab)
  await request('logout',{},tab.token)
  await check(renewed,401)
  await rotate(renewed,401)
  const before=await login()
  await request('recover',{email})
  await request('confirm',{email,password:'new-test-pass',token:link})
  await check(before,401)
  await rotate(before,401)
})
