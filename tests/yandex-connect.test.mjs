import test from 'node:test'
import assert from 'node:assert/strict'
import {repairedVersion,prepare,ready,connect,checkRole,verifyPins} from '../server/yandex/connect.mjs'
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
  assert.equal(link,origin+'/#/account/confirm?token=synthetic&reset=1')
})

test('only one verified Direct snapshot, prepare without invoke, repeat, explicit enable',async()=>{
  assert.throws(()=>ready([]))
  assert.throws(()=>ready([{},{}]))
  await assert.rejects(connect({cloud:'synthetic',ledger:{},request:assert.fail}),/WRONG_LEDGER/)
  const chosen='a'.repeat(64)
  const marker={row_id:chosen,payload:JSON.stringify({historyVersion:1,archiveVerified:true,accounts:6,profiles:6,rows:35,
    trips:8,trash:2,items:15,files:7,tombstones:20,historyCounts:{admins:1,support_messages:3,visits:390}})}
  const snapshot=ready([{row_id:'b'.repeat(64)},marker],chosen)
  assert.throws(()=>ready([marker,marker],chosen))
  assert.throws(()=>ready([{...marker,payload:marker.payload.replace('390','391')}],chosen))
  assert.throws(()=>verifyPins(Buffer.from('{}'),'other',chosen),/LEDGER_HASH/)
  const uid='00000000-1111-4222-8333-444444444444'
  const data={'pending-role':{uid},'import-owners':chosen,accounts:{uid},directory:{id:uid}}
  const tx={get:s=>data[s]}
  await checkRole(tx)
  await assert.rejects(checkRole(tx,chosen),/ADMIN_PIN/)
  data['workspace-role']={uid}
  await assert.rejects(checkRole(tx),/ROLE_DRIFT/)
  const state={},acl={},resources={},ops={}
  let writes=0
  async function request(url,opt={}){
    assert.ok(!url.includes('/functions/v1/functions/versions'))
    if(opt.body?.runtime)assert.ok(url.endsWith('/functions/v1/versions'))
    if(url.includes('/operations/'))return ops[url.split('/').at(-1)]
    if(url.endsWith(':listAccessBindings'))return {accessBindings:acl[url.split(':list')[0]]??[]}
    if(url.includes('folders?cloudId='))return {folders:[{id:'default123',name:'default',cloudId:'synthetic',status:'ACTIVE'}]}
    if(url.includes('?view=VIEW_FULL'))return {resourceId:'bucket123'}
    if(url.includes(':spec?'))return resources[url.split(':spec')[0]]
    if(!opt.method)return resources[url]
    const id='resource'+(++writes),op='operation'+writes
    if(url.endsWith(':updateAccessBindings')){
      acl[url.split(':update')[0]]=opt.body.accessBindingDeltas.map(x=>x.accessBinding)
    }else resources[url+'/'+id]={...opt.body,id,status:'ACTIVE',tags:['$latest'],domain:'d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'}
    ops[op]={id:op,done:true,response:{id}}
    return {id:op}
  }
  const config={cloud:'synthetic',folderId:'prod123',ledger:{},endpoint:'fake',state,request,
    api:Buffer.from('api'),snapshot,save:()=>{},log:()=>{},enable:false,mint:()=>'x'.repeat(30),
    send:async()=>Response.json({IdentityType:'DOMAIN',VerificationStatus:'SUCCESS',VerifiedForSendingStatus:true,
      DkimAttributes:{SigningEnabled:true,Status:'SUCCESS'}})}
  assert.equal(await prepare(config),'https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net')
  const n=writes
  await prepare(config)
  assert.equal(writes,n)
  assert.equal(state.ops.invoke,undefined)
  await assert.rejects(prepare({...config,snapshot:'b'.repeat(64),enable:true}),/COPY_OR_KIT_CHANGED/)
  await prepare({...config,enable:true})
  assert.equal(writes,n+1)
  assert.ok(state.ops.invoke.done)
})

import {verify} from '../server/yandex/pages.mjs'
test('Pages cannot publish a placeholder or gateway without an auth boundary',async()=>{
  await assert.rejects(verify('https://sh43placeholder.apigw.yandexcloud.net',assert.fail),/match/)
  const url='https://d5d7pj2ge2m2c8ok1avn.c9rejyzt.apigw.yandexcloud.net'
  await assert.rejects(verify(url+'/bad',assert.fail),/mismatch/)
  const send=async(_,init)=>{const r=await gateway({...init,httpMethod:init.method},()=>({statusCode:401}))
    return new Response(null,{status:r.statusCode,headers:r.headers})}
  await verify(url,send)
  await assert.rejects(verify(url,()=>new Response(null,{status:200})))
})

import {hash} from '../server/yandex/windows/cloud.mjs'
test('legacy digest only resumes the confirmed completed version',()=>{
  const body={functionId:'d4esv64p9c9jf8hahsac',content:'synthetic'}
  const op={done:true,id:'d4egis1smo4udaan7ee0',resource:'d4emains0gccgm58frc6',
    digest:hash(JSON.stringify(['https://serverless-functions.api.cloud.yandex.net/functions/v1/functions/versions',body,'POST']))}
  assert.ok(repairedVersion(op,body))
  for(const patch of [{done:false},{id:'other'},{resource:'other'},{digest:'other'}])
    assert.equal(repairedVersion({...op,...patch},body),false)
  assert.equal(repairedVersion(op,{...body,content:'changed'}),false)
})
