import test from 'node:test'
import assert from 'node:assert/strict'
import {prepare,ready,connect} from '../server/yandex/connect.mjs'
import {gateway} from '../server/yandex/production.mjs'
import {postbox} from '../server/yandex/postbox.mjs'

test('Pages preflight, session isolation and recovery on root',async()=>{
  const origin='https://svoimhodom.online'
  const headers={Origin:origin,'Access-Control-Request-Method':'POST'}
  const pre=await gateway({headers,httpMethod:'OPTIONS'},assert.fail)
  assert.equal(pre.statusCode,204)
  assert.equal(pre.headers['Access-Control-Allow-Origin'],origin)
  assert.equal((await gateway({headers:{origin:'https://other.invalid'},httpMethod:'POST'},assert.fail)).statusCode,403)
  await gateway({httpMethod:'POST',headers:{...headers,Authorization:'IAM','X-SH-Session':'Bearer synthetic'}},e=>{
    assert.equal(e.headers.authorization,'Bearer synthetic')
    return {statusCode:200}
  })
  let link
  const mail=postbox({origin,sender:'robot@svoimhodom.online',iamToken:async()=>'fake',
    store:fn=>fn({get:()=>undefined,put:()=>{}}),send:async(_,opts)=>{
      link=JSON.parse(opts.body).Content.Simple.Body.Text.Data.split('\n').at(-1)
      return {ok:true}
    }})
  await mail({email:'test@example.invalid',route:'recover',token:'synthetic'})
  assert.equal(link,origin+'/#/account/confirm?token=synthetic')
})

test('only one verified Direct snapshot, prepare without invoke, repeat, explicit enable',async()=>{
  assert.throws(()=>ready([]))
  assert.throws(()=>ready([{},{}]))
  await assert.rejects(connect({cloud:'synthetic',ledger:{},request:assert.fail}),/WRONG_LEDGER/)
  const snapshot=ready([{row_id:'a'.repeat(64),payload:JSON.stringify({historyVersion:1,archiveVerified:true,accounts:6,profiles:6,rows:35})}])
  const state={},acl={},resources={},ops={}
  let writes=0
  async function request(url,opt={}){
    if(url.includes('/operations/'))return ops[url.split('/').at(-1)]
    if(url.endsWith(':listAccessBindings'))return {accessBindings:acl[url.split(':list')[0]]??[]}
    if(url.includes('folders?cloudId='))return {folders:[{id:'default123',name:'default',cloudId:'synthetic',status:'ACTIVE'}]}
    if(url.includes('?view=VIEW_FULL'))return {resourceId:'bucket123'}
    if(url.includes(':spec?'))return resources[url.split(':spec')[0]]
    if(!opt.method)return resources[url]
    const id='resource'+(++writes),op='operation'+writes
    if(url.endsWith(':updateAccessBindings')){
      acl[url.split(':update')[0]]=opt.body.accessBindingDeltas.map(x=>x.accessBinding)
    }else resources[url+'/'+id]={...opt.body,id,status:'ACTIVE',tags:['$latest'],domain:'example.apigw.yandexcloud.net'}
    ops[op]={id:op,done:true,response:{id}}
    return {id:op}
  }
  const config={cloud:'synthetic',folderId:'prod123',ledger:{},endpoint:'fake',state,request,
    api:Buffer.from('api'),snapshot,save:()=>{},log:()=>{},enable:false,mint:()=>'x'.repeat(30),
    send:async()=>Response.json({IdentityType:'DOMAIN',VerificationStatus:'SUCCESS',VerifiedForSendingStatus:true,
      DkimAttributes:{SigningEnabled:true,Status:'SUCCESS'}})}
  assert.equal(await prepare(config),'https://example.apigw.yandexcloud.net')
  const n=writes
  await prepare(config)
  assert.equal(writes,n)
  assert.equal(state.ops.invoke,undefined)
  await assert.rejects(prepare({...config,snapshot:'b'.repeat(64),enable:true}),/COPY_OR_KIT_CHANGED/)
  await prepare({...config,enable:true})
  assert.equal(writes,n+1)
  assert.ok(state.ops.invoke.done)
})
