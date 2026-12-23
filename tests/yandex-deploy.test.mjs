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
      perms.set(path.split(':')[0],body.accessBindingDeltas.map(x=>x.accessBinding))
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
  const run=(mode,overrides={})=>deploy({cloud,mode,mail,state,budget:5,now:()=>opts.now,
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
  await assert.rejects(f.run('Prepare'),/offline/)
  const saved=structuredClone(f.state)
  assert.ok(saved.ops.folders.id)
  await f.run('Prepare',{state:saved})
  await f.run('Prepare',{state:saved})
  await f.run('Plan',{state:saved})
  assert.deepEqual([...f.perms.values()].flat().map(r=>r.roleId),['ydb.editor','postbox.sender','storage.uploader'])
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
  await assert.rejects(bad.run('Prepare'),/OPERATION_FAILED_folders/)
  assert.equal(bad.writes.length,1)
  const f=fixture()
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

test('missing bucket IAM resource ID fails closed',async()=>{const f=fixture();await f.run('Prepare');delete f.rows.buckets[0].resourceId;const before=f.writes.length;await assert.rejects(f.run('Prepare'),/INVALID_RESOURCE_ID/);assert.equal(f.writes.length,before)})
