import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createHandler} from '../server/yandex/handler.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {workspace} from '../server/yandex/workspace.mjs'
import {memberships} from '../server/yandex/legacy-acl.mjs'
import {rehearse} from '../server/yandex/rehearsal.mjs'
import {journal,projectionHash} from '../server/yandex/return-dry-run.mjs'

// Exercise actual application endpoints. Mail and object storage never leave this process.
export async function scenario(){
  const owner=randomUUID(),T=randomUUID(),E=randomUUID(),F=randomUUID(),trash=randomUUID()
  const initial={id:owner,email:'owner@example.invalid',email_confirmed_at:'2026-01-01T00:00:00.000Z'}
  const old=[initial,...['guest','outsider'].map(n=>({...initial,id:randomUUID(),email:n+'@example.invalid'}))]
  const users=old.map(u=>u.id),profiles=users.map(user_id=>({user_id,name:null}))
  const records=[T,trash].map(id=>({user_id:owner,id,trip_id:id,kind:'trip',data:{id,title:'Old'},deleted:false,updated_at:1}))
  const trip_members=[{trip_id:T,user_id:users[2],role:'editor'},{trip_id:trash,user_id:users[1],role:'viewer'}]
    .map(m=>({...m,owner_id:owner,joined_at:initial.email_confirmed_at}))
  const baseline={users,profiles,trip_members,objects:[],records}
  const seed=await rehearse(records,new Set(users),new Map(),{users:old,profiles})
  seed.rows.push(...memberships(records,new Set(users),trip_members))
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
    await call(null,name==='planner'?'signup':'recover',{email})
    await call(null,'confirm',{email,token:link,password})
    const {uid,token}=await call(null,'login',{email,password})
    tokens.set(uid,token)
    identities.push({id:uid,email})
    if(name!=='outsider')await call(uid,'profile',{name})
    return uid
  }
  assert.equal(await register('owner'),owner)
  const admin=await register('planner'),guest=await register('guest'),outsider=await register('outsider')
  rows.set('workspace-role:admin',{uid:admin})
  const act=(uid,action,b={})=>call(uid,'workspace',{action,...b})
  const write=(tripId,data)=>call(owner,'sync',{tripId,cursor:0,operations:[
    {key:randomUUID(),base:tripId===data.id?1:0,id:data.id,kind:data.id===tripId?'trip':'item',deleted:false,data}]})
  await call(owner,'companions',{action:'remove',tripId:T,userId:outsider})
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
  rows.set('support-chat/'+owner+':'+String(Number.MAX_SAFE_INTEGER-17),{
    id:17,origin:'supabase',user_id:owner,from_admin:false,text:'prior',created_at:initial.email_confirmed_at,
    done_at:initial.email_confirmed_at,read_at:initial.email_confirmed_at})
  const visitor=randomUUID()
  rows.set('visits/supabase:2026-01-01/'+visitor,{day:'2026-01-01',visitor})
  rows.set('source-totals:supabase',{messages:1,visits:1,shares_active:0})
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
