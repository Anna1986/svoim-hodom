import {test} from 'node:test'
import assert from 'node:assert/strict'
import {apiClient,deploy,nameFor,originFor,emailSettings} from '../server/yandex/windows/cloud.mjs'
import {invoke} from '../server/yandex/private-entry.mjs'
import {maxBytes} from '../server/yandex/files.mjs'

const cloud='synthetic1234',origin=originFor(cloud),name=nameFor(cloud)
const mail={sender:'robot@sh-test.example.invalid',recipients:['one@example.invalid','two@example.invalid']}
function fixture(){
  const rows={folders:[],serviceAccounts:[],databases:[],functions:[],versions:[],buckets:[]}
  const perms=new Map(),ops=new Map(),writes=[],inputs=[],state={}
  const opts={deny:403,cloudACL:[],now:1000}
  let site
  async function request(url,{method='GET',body,key,anonymous}={}){
    const {pathname:path,hostname}=new URL(url)
    if(anonymous)return hostname==='functions.yandexcloud.net'?opts.deny:403
    if(hostname==='functions.yandexcloud.net'){
      inputs.push(body)
      return {statusCode:body.path==='/v1/health'?200:401,body:'{}'}
    }
    if(hostname==='storage.yandexcloud.net'){
      if(method==='GET')return site
      assert.equal(method,'PUT')
      assert.equal(site,undefined)
      writes.push('put')
      site=body
      return true
    }
    const tail=path.split('/').at(-1)
    if(hostname==='operation.api.cloud.yandex.net'){
      if(opts.disconnect){opts.disconnect=false;throw Error('offline')}
      return ops.get(tail)
    }
    if(path.includes('/buckets/')&&(path.endsWith(':listAccessBindings')||path.endsWith(':updateAccessBindings')))assert.match(path,/\/buckets\/realbucketid123:/)
    if(path.endsWith(':listAccessBindings'))return {accessBindings:path.includes('/clouds/')?opts.cloudACL:perms.get(path.split(':')[0])??[]}
    if(method==='GET'){
      if(tail in rows)return {[tail]:rows[tail]}
      return rows[path.split('/').at(-2)].find(r=>r.id===tail||r.name===tail)
    }
    assert.match(key,/^[0-9a-f-]{36}$/)
    let response={}
    if(path.endsWith(':updateAccessBindings')){
      assert.equal(method,path.includes('/buckets/')?'PATCH':'POST')
      const link=path.split(':')[0]
      perms.set(link,[...(perms.get(link)??[]),...body.accessBindingDeltas.map(x=>x.accessBinding)])
    }else{
      assert.equal(method,'POST')
      const id=tail.toLowerCase()+'123456'
      response={...body,id,status:tail==='databases'?'RUNNING':'ACTIVE'}
      if(tail==='databases')response.endpoint='grpcs://ydb.serverless.yandexcloud.net:2135/?database=/ru-central1/project/'+id
      if(tail==='buckets')response.resourceId='realbucketid123'
      rows[tail].push(response)
    }
    writes.push(tail)
    const id='operation'+writes.length
    ops.set(id,{id,done:true,response,error:opts.error})
    return {id}
  }
  const mint=sa=>{assert.equal(sa,state.ids?.serviceAccounts??rows.serviceAccounts[0].id);return 'x'.repeat(43)}
  const postboxFetch=async(url,options)=>{
    assert.equal(url,'https://postbox.cloud.yandex.net/v2/email/identities/sh-test.example.invalid')
    assert.equal(options.redirect,'error')
    assert.deepEqual(options.headers,{'X-YaCloud-SubjectToken':'x'.repeat(43)})
    return {ok:true,json:async()=>({IdentityType:'DOMAIN',VerifiedForSendingStatus:true,VerificationStatus:'SUCCESS',
      DkimAttributes:{SigningEnabled:true,Status:'SUCCESS'},...opts.domain})}
  }
  const run=(mode,overrides={})=>deploy({cloud,mode,mail,mint,postboxFetch,state,budget:5,now:()=>opts.now,
    sleep:async()=>{},save:()=>{},request,site:Buffer.from('site'),api:Buffer.from('app'),...overrides})
  return {run,rows,opts,writes,inputs,state,perms}
}

test('Plan never writes, unknown resources or public inheritance stop before creation',async()=>{
  const f=fixture()
  assert.equal((await f.run('Plan')).origin,origin)
  await assert.rejects(f.run('Prepare',{budget:0}),/BUDGET/)
  await assert.rejects(f.run('Apply'),/PREPARE/)
  await assert.rejects(f.run('Start'),/APPLY/)
  f.opts.cloudACL=[{subject:{type:'system',id:'allUsers'}}]
  await assert.rejects(f.run('Prepare'),/PUBLIC_BINDING/)
  f.opts.cloudACL=[]
  f.rows.buckets.push({name})
  await assert.rejects(f.run('Prepare'),/FOREIGN/)
  f.rows.buckets=[]
  f.rows.folders.push({name})
  await assert.rejects(f.run('Plan'),/FOREIGN/)
  assert.deepEqual(f.writes,[])
})
test('lost polling response resumes persisted operation, repeat stages create no duplicates',async()=>{
  const f=fixture()
  f.opts.disconnect=true
  await assert.rejects(f.run('Postbox'),/offline/)
  const saved=structuredClone(f.state)
  assert.ok(saved.ops.folders.id)
  await f.run('Postbox',{state:saved})
  await f.run('Prepare',{state:saved})
  await f.run('Prepare',{state:saved})
  await f.run('Plan',{state:saved})
  assert.deepEqual([...f.perms.values()].flat().map(r=>r.roleId),['postbox.auditor','ydb.editor','postbox.sender','storage.uploader'])
  assert.equal(f.rows.versions.length,0)
  await f.run('Apply',{state:saved})
  const before=f.writes.length
  await f.run('Apply',{state:saved})
  await f.run('Start',{state:saved})
  assert.equal(f.writes.length,before)
  for(const rows of Object.values(f.rows))assert.equal(rows.length,1)
  const version=f.rows.versions[0]
  assert.equal(version.logOptions.disabled,true)
  assert.equal(version.environment.TEST_ORIGIN,origin)
  assert.deepEqual(f.inputs.map(i=>i.path),Array(3).fill(['/v1/health','/v1/sync']).flat())
  f.opts.deny=200
  await assert.rejects(f.run('Start',{state:saved}),/PUBLIC_INVOKE/)
  assert.equal(f.inputs.length,6)
  f.opts.now=saved.end
  await assert.rejects(f.run('Start',{state:saved}),/EXPIRED/)
})
test('operation errors, changed settings, public bucket, existing data and unexpected version fail closed',async()=>{
  const bad=fixture()
  bad.opts.error={message:'synthetic'}
  await assert.rejects(bad.run('Postbox'),/OPERATION_FAILED_folders/)
  assert.equal(bad.writes.length,1)
  const f=fixture()
  await f.run('Postbox')
  await f.run('Prepare')
  await assert.rejects(f.run('Apply',{site:Buffer.from('changed')}),/MISMATCH/)
  await assert.rejects(f.run('Apply',{budget:6}),/CHANGED/)
  const flags=f.rows.buckets[0].anonymousAccessFlags
  flags.read=true
  await assert.rejects(f.run('Apply'),/BUCKET_UNSAFE/)
  flags.read=false
  f.rows.databases.push({})
  await assert.rejects(f.run('Apply'),/UNEXPECTED/)
  f.rows.databases.pop()
  f.rows.versions.push({id:'other'})
  await assert.rejects(f.run('Apply'),/FOREIGN_VERSION/)
})
test('private raw envelope rejects mail, ordinary HTTP events, oversized bodies, IAM absence and expired tests',async()=>{
  const env={TEST_END:'2000',TEST_ORIGIN:origin}
  const ctx={token:{access_token:'synthetic'}}
  const event={format:'sh-private-v1',origin,path:'/v1/sync',session:'a'.repeat(43),body:'{}'}
  let calls=0
  const app=async({headers})=>{
    calls++
    assert.deepEqual(headers,{origin,authorization:'Bearer '+event.session})
    return {statusCode:401,body:'{}'}
  }
  for(const change of [{path:'/mail'},{httpMethod:'POST'},{origin:'https://example.invalid'},{body:' '.repeat(2500001)},{session:'bad'}])
    assert.equal((await invoke({...event,...change},ctx,env,app,1000)).statusCode,400)
  assert.equal((await invoke(event,{},env,app,1000)).statusCode,403)
  assert.equal((await invoke(event,ctx,env,app,2000)).statusCode,403)
  assert.equal((await invoke(JSON.stringify(event),ctx,env,app,1000)).statusCode,401)
  assert.equal(calls,1)
  const upload=JSON.stringify({...event,path:'/v1/upload',body:JSON.stringify({content:Buffer.alloc(maxBytes).toString('base64')})})
  assert.ok(Buffer.byteLength(upload)+4096<2500000)
})
test('no token on anonymous probes, no redirect, no overwrite, provider detail stays private',async()=>{
  const client=apiClient(()=>'synthetic',async(url,init)=>{
    assert.equal(init.redirect,'error')
    if(init.method==='PUT'){
      assert.equal(init.headers['If-None-Match'],'*')
      assert.equal(init.headers.Authorization,'Bearer synthetic')
    }else assert.equal(init.headers.Authorization,undefined)
    return new Response('private detail',{status:403})
  })
  assert.equal(await client('https://test.invalid',{anonymous:true}),403)
  await assert.rejects(client('https://test.invalid',{method:'PUT',body:Buffer.from('data')}),{message:'HTTP_403'})
  for(const recipients of [[...mail.recipients,'third@example.invalid'],['a@example.invalid','A@example.invalid'],[mail.sender,mail.recipients[0]]])
    assert.throws(()=>emailSettings(mail.sender,recipients))
  assert.throws(()=>emailSettings('sender@example.invalid',mail.recipients))
})

test('missing bucket IAM resource ID fails closed',async()=>{const f=fixture();await f.run('Postbox');await f.run('Prepare');delete f.rows.buckets[0].resourceId;const before=f.writes.length;await assert.rejects(f.run('Prepare'),/INVALID_RESOURCE_ID/);assert.equal(f.writes.length,before)})

test('Apply cannot create a version without scoped sender proof, private ACL and verified DKIM',async()=>{
  const f=fixture()
  await f.run('Postbox')
  await f.run('Prepare')
  const before=f.writes.length
  for(const domain of [{VerificationStatus:'PENDING'},{VerifiedForSendingStatus:false},{DkimAttributes:{}},
    {DkimAttributes:{SigningEnabled:true,Status:'FAILED'}},{ConfigurationSetName:'foreign'}]){
    f.opts.domain=domain
    await assert.rejects(f.run('Apply'),/POSTBOX_CHECK_FAILED/)
  }
  f.opts.domain={}
  await assert.rejects(f.run('Apply',{mint:()=>{throw Error('unavailable')}}),/POSTBOX_CHECK_FAILED/)
  await assert.rejects(f.run('Apply',{postboxFetch:async()=>({ok:false,status:404})}),/POSTBOX_CHECK_FAILED/)
  f.rows.serviceAccounts[0].folderId='default'
  await assert.rejects(f.run('Apply'),/FOREIGN/)
  f.rows.serviceAccounts[0].folderId=f.state.ids.folders
  ;[...f.perms.values()][0].push({roleId:'admin',subject:{type:'userAccount',id:'extra'}})
  await assert.rejects(f.run('Apply'),/POSTBOX_FOLDER_ACCESS/)
  assert.equal(f.writes.length,before)
  assert.equal(f.rows.versions.length,0)
})

test('private seed survives first recovery, login, original attachment and second signup isolation',async()=>{
  const {seed,owner,trip,item,file}=await import('../server/yandex/seed.mjs')
  const {testService}=await import('../server/yandex/test-service.mjs')
  const {transactional}=await import('../server/yandex/store.mjs')
  const {randomUUID}=await import('node:crypto')
  const rows=new Map(),files=new Map(),letters=[]
  const store=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,c,n)=>[...rows.keys()].filter(k=>k.startsWith(s+':')&&k>s+':'+c).sort().slice(0,n).map(k=>[k.slice(s.length+1),rows.get(k)])
  }))
  const blobs=async(m,k,v)=>m==='PUT'?files.set(k,v):files.get(k)
  const [a,b]=mail.recipients
  await seed(store,blobs,a)
  await assert.rejects(seed(store,blobs,b))
  let clock=Date.now()
  const app=testService(store,{TEST_MODE:'synthetic-only',TEST_BUCKET:name,TEST_ORIGIN:origin,
    TEST_SENDER:mail.sender,TEST_RECIPIENTS:mail.recipients.join(',')},async()=>'test',async(url,opt)=>{
    if(url.startsWith('https://postbox.cloud.yandex.net/')){
      const msg=JSON.parse(opt.body)
      letters.push(new URLSearchParams(msg.Content.Simple.Body.Text.Data.split('#')[1]).get('token'))
      return new Response('')
    }
    const data=files.get(url.split('/').at(-1))
    return new Response(data,{headers:{'content-length':String(data.length)}})
  },()=>clock+=2000)
  const call=async(route,body,session,status=200)=>{
    const r=await app({path:'/v1/'+route,httpMethod:'POST',headers:{origin,authorization:'Bearer '+session},body:JSON.stringify(body)})
    assert.equal(r.statusCode,status,route)
    return JSON.parse(r.body)
  }
  async function login(email,route){
    const password=randomUUID()
    await call(route,{email})
    await call('confirm',{email,token:letters.pop(),password})
    return call('login',{email,password})
  }
  const first=await login(a,'recover')
  assert.equal(first.uid,owner)
  await seed(store,blobs,a)
  const body={tripId:trip,itemId:item,fileId:file}
  assert.equal((await call('sync',{tripId:trip,cursor:0,operations:[]},first.token)).role,'owner')
  assert.equal(Buffer.from((await call('download',body,first.token)).content,'base64').toString(),'SH-43 synthetic legacy attachment\n')
  const second=await login(b,'signup')
  assert.notEqual(second.uid,owner)
  await call('download',body,second.token,403)
  await call('sync',{tripId:trip,cursor:0,operations:[]},second.token,403)
})

test('Postbox waits for DKIM across restarts without billing resources or consuming the window',async()=>{
  const f=fixture()
  const existing={id:'default',name:'default',status:'ACTIVE'}
  f.rows.folders.push({...existing})
  for(const mode of ['Postbox','Prepare','Apply'])await assert.rejects(f.run(mode,{budget:0}),/BUDGET/)
  await assert.rejects(f.run('Prepare'),/POSTBOX_FIRST/)
  assert.equal(f.writes.length,0)
  await f.run('Postbox')
  const state=JSON.parse(JSON.stringify(f.state))
  const before=f.writes.length
  assert.equal(before,3)
  assert.deepEqual([...f.perms.values()].flat().map(v=>v.roleId),['postbox.auditor'])
  assert(![...f.perms.keys()].some(k=>k.includes('default')))
  f.opts.now+=4*86400000
  await f.run('Postbox',{state})
  f.opts.domain={DkimAttributes:{SigningEnabled:true,Status:'PENDING'}}
  for(const mode of ['Verify','Prepare'])await assert.rejects(f.run(mode,{state}),/POSTBOX_CHECK_FAILED/)
  await assert.rejects(f.run('Prepare',{state,mint:()=>{throw Error('denied')}}),/POSTBOX_CHECK_FAILED/)
  await assert.rejects(f.run('Prepare',{state,mail:{sender:'other@sh-test.example.invalid'}}),/SENDER_MISMATCH/)
  await assert.rejects(f.run('Prepare',{state:{}}),/FOREIGN/)
  for(const key of ['folders','serviceAccounts']){
    const changed=structuredClone(state)
    changed.ids[key]='default'
    await assert.rejects(f.run('Prepare',{state:changed}),/FOREIGN/)
  }
  f.opts.domain={}
  await f.run('Verify',{state})
  f.opts.domain={VerifiedForSendingStatus:false}
  await assert.rejects(f.run('Prepare',{state}),/POSTBOX_CHECK_FAILED/)
  assert.equal(f.writes.length,before)
  assert(!('end' in state))
  for(const k of ['buckets','databases','functions','versions'])assert.equal(f.rows[k].length,0)
  f.opts.domain={}
  f.opts.disconnect=true
  await assert.rejects(f.run('Prepare',{state}),/offline/)
  assert(!('end' in state))
  await f.run('Prepare',{state})
  const end=f.opts.now+86400000
  assert.equal(state.end,end)
  f.opts.now+=60000
  await f.run('Prepare',{state})
  assert.equal(state.end,end)
  await assert.rejects(f.run('Postbox',{state}),/WINDOW_ALREADY_STARTED/)
  for(const k of ['buckets','databases','functions','serviceAccounts'])assert.equal(f.rows[k].length,1)
  assert.deepEqual(f.rows.folders[0],existing)
  assert.equal(f.rows.folders.length,2)
})

test('single fixed final namespace isolates pending deletion, mark, sender and ledger across retries',async()=>{
  const {hash,operation}=await import('../server/yandex/windows/cloud.mjs')
  const suffix=hash('sh43-'+cloud).slice(0,14)
  const oldName='sh-test-'+suffix
  const pending={name:oldName,id:'previous123',status:'PENDING_DELETION',labels:{sh43:'oldmark'}}
  const previous={name:oldName,cloud,mark:'oldmark',ids:{folders:pending.id}}
  const f=fixture()
  f.rows.folders.push(structuredClone(pending))
  assert.equal(name,'sh-test-261228-'+suffix)
  assert.equal(origin,'https://'+name+'.localhost:5443')
  assert.deepEqual(await f.run('Plan'),{name,origin})
  await assert.rejects(f.run('Postbox',{state:previous}),/STATE_OR_KIT_MISMATCH/)
  await assert.rejects(f.run('Postbox',{mail:{sender:'robot@sh-test.svoimhodom.online'}}),/TEST_SENDER_REQUIRED/)
  assert.equal(f.writes.length,0)
  const mail={sender:'robot@sh-test.sh43-20261228.svoimhodom.online'}
  f.opts.disconnect=true
  await assert.rejects(f.run('Postbox',{mail}),/offline/)
  const resumed=structuredClone(f.state)
  const mark=resumed.mark
  assert.equal(resumed.operation,operation)
  assert.notEqual(mark,previous.mark)
  await f.run('Postbox',{state:resumed,mail})
  assert.equal(resumed.mark,mark)
  assert.equal(resumed.name,name)
  assert.notEqual(resumed.ids.folders,pending.id)
  assert.deepEqual(f.rows.folders[0],pending)
  assert.equal(f.rows.folders.length,2)
  assert(![...f.perms.keys()].some(k=>k.includes(pending.id)))
  assert.deepEqual(previous,{name:oldName,cloud,mark:'oldmark',ids:{folders:pending.id}})
})
