import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createHandler} from '../server/yandex/handler.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {workspace} from '../server/yandex/workspace.mjs'
import {rehearse} from '../server/yandex/rehearsal.mjs'
import {journal,projectionHash} from '../server/yandex/return-dry-run.mjs'

// Exercise actual application endpoints. Mail and object storage never leave this process.
export async function scenario(){
  const owner=randomUUID(),T=randomUUID(),E=randomUUID(),F=randomUUID(),trash=randomUUID()
  const initial={id:owner,email:'owner@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'}
  const profiles=[{user_id:owner,name:null}]
  const baseline={users:[owner],profiles,trip_members:[],objects:[],records:[]}
  const seed=await rehearse([],new Set([owner]),new Map(),{users:[initial],profiles})
  const rows=new Map(seed.rows),objects=new Map(),tokens=new Map(),identities=[]
  const store=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,c,n)=>[...rows.keys()].filter(k=>k.startsWith(s+':')&&k>s+':'+c)
      .sort().slice(0,n).map(k=>[k.slice(s.length+1),rows.get(k)])
  }))
  let now=Date.parse('2026-12-01T12:00:00Z'),link
  const api=createHandler(store,{workspace,clock:()=>++now,limit:()=>true,
    deliver:async e=>{link=e.token},objects:async(m,k,v)=>m==='PUT'?objects.set(k,v):objects.get(k)})
  async function call(uid,route,body){
    const response=await api({path:'/v1/'+route,httpMethod:'POST',
      headers:{authorization:'Bearer '+tokens.get(uid)},body:JSON.stringify(body)})
    assert.equal(response.statusCode,200,body.action??route)
    return JSON.parse(response.body)
  }
  async function register(name){
    const email=name+'@example.invalid',password=randomUUID()
    await call(null,name==='owner'?'recover':'signup',{email})
    await call(null,'confirm',{email,token:link,password})
    const {uid,token}=await call(null,'login',{email,password})
    tokens.set(uid,token)
    identities.push({id:uid,email})
    if(name!=='outsider')await call(uid,'profile',{name})
    return uid
  }
  assert.equal(await register('owner'),owner)
  const admin=await register('planner'),guest=await register('guest'),outsider=await register('outsider')
  rows.set('test-admins:'+admin,{enabled:true})
  const act=(uid,action,b={})=>call(uid,'workspace',{action,...b})
  const write=(tripId,data)=>call(owner,'sync',{tripId,cursor:0,operations:[
    {key:randomUUID(),base:0,id:data.id,kind:data.id===tripId?'trip':'item',deleted:false,data}]})
  await write(T,{id:T,title:'Route',budget:145})
  await write(trash,{id:trash,title:'Bin',trashedAt:now})
  await write(T,{id:E,tripId:T,category:'voucher',title:'Event'})
  await write(T,{id:randomUUID(),tripId:T,category:'voucher',title:'Sibling'})
  const bytes=Buffer.from([0,127,255,8])
  await call(owner,'upload',{tripId:T,itemId:E,fileId:F,content:bytes.toString('base64')})
  const target={tripId:T,itemId:E}
  const invitation=await act(owner,'event-invite',{...target,scope:'event',role:'viewer'})
  await act(guest,'event-join',invitation)
  await act(outsider,'event-join',invitation)
  await act(owner,'event-remove',{...target,userId:outsider,ownerId:owner})
  await act(owner,'event-revoke',target)
  await act(owner,'event-invite',{...target,scope:'trip',role:'editor'})
  await call(owner,'companions',{action:'invite',tripId:T,role:'editor'})
  const order=randomUUID(),draft=randomUUID()
  const details={destination:'Test',origin:'A',duration:2,startDate:'',endDate:'',adults:2,
    children:[],budget:'',currency:'RUB',preferences:[],wishes:''}
  for(const id of [order,draft]){
    await act(owner,'order-submit',{id,details})
    await act(admin,'order-compose',{id,version:1})
  }
  await act(admin,'order-comment',{id:order,key:randomUUID(),body:'Internal'})
  const delivered=await act(admin,'order-deliver',{id:order,version:2})
  await act(owner,'support-open',{note:'test',hours:24})
  await act(admin,'support-view',{userId:owner})
  await act(owner,'support-close')
  await act(guest,'support-open',{note:'test',hours:24})
  await act(owner,'support-send',{text:'test',key:randomUUID()})
  await act(admin,'support-send',{userId:owner,text:'reply',key:randomUUID()})
  await act(owner,'support-read')
  const jobs=[{seq:1,key:randomUUID(),tripId:T,kind:'attachment',deleted:false,
    data:{id:randomUUID(),ownerId:E,ownerType:'item',size:4,blob:Uint8Array.from(bytes).buffer}}]
  const review={identities,admins:[admin],counts:{}}
  for(const key of rows.keys()){
    const type=key.split(/[:/]/)[0]
    review.counts[type]=(review.counts[type]??0)+1
  }
  const args={baseline,sourceHash:projectionHash(baseline),destination:structuredClone(baseline),
    rows,objects,cutoff:now,review,journals:[journal(owner,randomUUID(),jobs)]}
  return {args,owner,admin,guest,outsider,T,E,F,trash,order,draft,delivered,bytes}
}
