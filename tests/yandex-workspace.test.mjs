import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createHandler} from '../server/yandex/handler.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {digest} from '../server/yandex/sync.mjs'
import {workspace} from '../server/yandex/workspace.mjs'

const customer='customer',other='other',admin='planner'
function fixture(){
  const rows=new Map(),tokens=new Map(),bytes=new Map()
  let now=1000000,onRead
  for(const uid of [customer,other,admin]){
    const token=uid.padEnd(43,'a')
    tokens.set(uid,token)
    rows.set('sessions:'+digest(token),{account:uid,generation:1,until:now+864000000})
    rows.set('accounts:'+uid,{uid,generation:1})
    rows.set('directory:'+uid,{id:uid,email:uid+'@example.invalid'})
  }
  rows.set('workspace-role:admin',{uid:admin})
  const store=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,c,n)=>[...rows.keys()].filter(k=>k.startsWith(s+':')&&k>s+':'+c)
      .sort().slice(0,n).map(k=>[k.slice(s.length+1),rows.get(k)])
  }))
  const api=createHandler(store,{workspace,clock:()=>now,limit:()=>true,objects:async(m,k,v)=>{
    if(m==='PUT')return bytes.set(k,v)
    if(onRead)await onRead()
    return bytes.get(k)
  }})
  async function call(user,route,body,status=200){
    const r=await api({path:'/v1/'+route,httpMethod:'POST',headers:{authorization:'Bearer '+tokens.get(user)},body:JSON.stringify(body)})
    assert.equal(r.statusCode,status,body.action??route)
    return JSON.parse(r.body)
  }
  const act=(user,action,b={},status)=>call(user,'workspace',{action,...b},status)
  const write=(user,tripId,data,base=0,status)=>call(user,'sync',{tripId,cursor:0,operations:[
    {key:randomUUID(),base,id:data.id,kind:tripId===data.id?'trip':'item',deleted:false,data}]},status)
  async function trip(){
    await write(customer,'trip',{id:'trip',title:'private'})
    for(const id of ['ticket','sibling']){
      await write(customer,'trip',{id,tripId:'trip',category:'voucher',title:id,placeLL:[1,2]})
      await call(customer,'upload',{tripId:'trip',itemId:id,fileId:id+'-file',content:Buffer.from(id).toString('base64')})
    }
  }
  return {act,write,call,rows,trip,advance:n=>{now+=n},intercept:f=>{onRead=f}}
}

test('event-only invite cannot grant edit, list trip, fetch sibling or keep access during file read',async()=>{
  const {trip,act,call,intercept}=fixture()
  await trip()
  const target={tripId:'trip',itemId:'ticket'},view={ownerId:customer,itemId:'ticket'}
  const {token}=await act(customer,'event-invite',{...target,scope:'event',role:'editor'})
  await act(other,'event-invite',{...target,scope:'trip',role:'editor'},403)
  const access=await act(other,'event-join',{token})
  assert.equal(access.trip_id,null)
  assert.equal(access.role,'viewer')
  assert.equal((await act(other,'event-list')).length,1)
  const result=await act(other,'event-open',view)
  assert.equal(result.item.tripId,undefined)
  assert.equal(result.item.placeLL,undefined)
  assert.deepEqual(result.files.map(f=>f.id),['ticket-file'])
  await call(other,'sync',{tripId:'trip',cursor:0,operations:[]},403)
  await call(other,'download',{...target,fileId:'ticket-file'},403)
  await act(other,'event-open',{...view,itemId:'sibling'},403)
  await act(other,'event-file',{...view,fileId:'sibling-file'},403)
  const file={...view,fileId:'ticket-file'}
  assert.equal((await act(other,'event-file',file)).content,Buffer.from('ticket').toString('base64'))
  intercept(()=>act(customer,'event-remove',{...target,...view,userId:other}))
  await act(other,'event-file',file,403)
  await act(other,'event-join',{token},403)
  assert.deepEqual(await act(other,'event-list'),[])
})
test('trip invitation from an event respects role downgrade, revocation and expiry',async()=>{
  const {trip,act,call,write,advance}=fixture()
  await trip()
  const invite=()=>act(customer,'event-invite',{tripId:'trip',itemId:'ticket',scope:'trip',role:'editor'})
  const link=await invite()
  await act(other,'event-join',link)
  await call(customer,'companions',{action:'role',tripId:'trip',userId:other,role:'viewer'})
  await act(other,'event-join',link,403)
  await write(other,'trip',{id:'trip'},1,403)
  await call(customer,'companions',{action:'remove',tripId:'trip',userId:other})
  await call(other,'sync',{tripId:'trip',cursor:0,operations:[]},403)
  const fresh=await invite()
  advance(604800001)
  await act(other,'event-info',fresh,403)
})
test('handoff keeps one trip, fenced versions, planner ownership and editor ACL on retry',async()=>{
  const {act,call,rows,write}=fixture()
  const id=randomUUID(),details={destination:'Test',origin:'A',duration:2,startDate:'',endDate:'',adults:2,children:[],budget:'',currency:'RUB',preferences:[],wishes:''}
  const saved=await act(customer,'order-submit',{id,details})
  assert.deepEqual(await act(customer,'order-submit',{id,details}),saved)
  await act(customer,'order-submit',{id,details:{...details,adults:1}},409)
  await act(other,'order-get',{id},403)
  await act(customer,'order-compose',{id,version:1},403)
  await act(admin,'order-deliver',{id,version:1},403)
  await act(admin,'order-status',{id,status:'ready',version:1},400)
  await act(admin,'order-status',{id,status:'clarify',version:1})
  await act(admin,'order-status',{id,status:'cancelled',version:1},409)
  const tripId=await act(admin,'order-compose',{id,version:2})
  assert.equal(await act(admin,'order-compose',{id,version:2}),tripId)
  assert.equal((await act(customer,'order-get',{id})).trip_id,null)
  await act(customer,'order-comments',{id},403)
  await call(customer,'sync',{tripId,cursor:0,operations:[]},403)
  await call(admin,'companions',{action:'invite',role:'viewer',tripId},403)
  const initial=rows.get('records/'+tripId+':'+tripId).data
  await write(admin,tripId,{...initial,planningDraft:false},1,400)
  await write(admin,tripId,{...initial,budgetLimit:{currency:'RUB',amount:14}},1)
  await act(admin,'order-deliver',{id,version:2},409)
  assert.equal(await act(admin,'order-deliver',{id,version:3}),tripId)
  assert.equal(await act(admin,'order-deliver',{id,version:3}),tripId)
  assert.equal((await act(customer,'order-alerts')).length,1)
  assert.equal((await act(customer,'order-get',{id})).status,'ready')
  const read=await call(customer,'sync',{tripId,cursor:0,operations:[]})
  assert.equal(read.owner,admin)
  assert.equal(read.role,'editor')
  assert.equal(read.changes[0].data.budgetLimit.amount,14)
  await write(customer,tripId,{id:'allowed',tripId,title:'edit'})
  await write(other,tripId,{id:'denied',tripId},0,403)
  await act(admin,'order-status',{id,status:'cancelled',version:4},409)
  assert.equal([...rows.keys()].filter(k=>k.startsWith('trips:')).length,1)
})
test('support needs independent role and live explicit consent, excludes files, checks expiry and records reads',async()=>{
  const {trip,rows,act,advance,call}=fixture()
  await trip()
  const target={userId:customer}
  await act('anonymous','admin-users',{},401)
  await act(other,'admin-users',{admin:true},400)
  await act(other,'admin-users',{role:'admin'},403)
  await act(other,'support-open',{...target,note:'',hours:24},403)
  await act(admin,'support-view',target,403)
  await act(customer,'support-open',{note:'',hours:25},400)
  const open=()=>act(customer,'support-open',{note:'issue',hours:24})
  await open()
  await act(other,'support-view',target,403)
  const view=await act(admin,'support-view',target)
  assert.equal(view.items.length,2)
  assert(!JSON.stringify(view).includes('ticket-file'))
  await call(admin,'download',{tripId:'trip',itemId:'ticket',fileId:'ticket-file'},403)
  assert.equal((await act(customer,'support-log')).length,1)
  await act(customer,'support-close')
  await act(admin,'support-view',target,403)
  await open()
  advance(86400001)
  await act(admin,'support-view',target,403)
  await open()
  rows.delete('workspace-role:admin')
  await act(admin,'support-view',target,403)
  assert.equal((await act(customer,'support-log')).length,1)
})
test('support conversations cannot impersonate admin, read another thread or double-send a retried request',async()=>{
  const {act}=fixture(),msg={text:'hello',key:randomUUID()}
  await act(customer,'support-send',{...msg,from_admin:true},400)
  await act(customer,'support-send',msg)
  await act(customer,'support-send',msg)
  await act(other,'support-messages',{userId:customer},403)
  assert.equal((await act(admin,'support-messages',{userId:customer})).length,1)
  await act(admin,'support-send',{userId:customer,text:'reply',key:randomUUID()})
  assert.equal(await act(customer,'support-unread'),1)
  await act(customer,'support-read')
  assert.equal(await act(customer,'support-unread'),0)
})

test('leaving an event blocks earlier links for that guest only, revoking links preserves joined members',async()=>{
  const {trip,act}=fixture()
  await trip()
  const target={tripId:'trip',itemId:'ticket'}
  const invite=()=>act(customer,'event-invite',{...target,scope:'event',role:'viewer'})
  const first=await invite(),second=await invite()
  await act(other,'event-join',first)
  await act(other,'event-remove',{itemId:'ticket',ownerId:customer,userId:other})
  await act(other,'event-join',second,403)
  await act(admin,'event-join',second)
  await act(customer,'event-revoke',target)
  await act(admin,'event-join',first,403)
  assert.equal((await act(admin,'event-list')).length,1)
  await act(other,'event-join',await invite())
  assert.equal((await act(other,'event-list')).length,1)
})
