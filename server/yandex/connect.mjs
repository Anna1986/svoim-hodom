// Post-COPY only. Never create or repair a Direct resource.
import {isDeepStrictEqual} from 'node:util'
import {randomUUID} from 'node:crypto'
import {provision,destination} from './direct.mjs'
import {ensure,hash,checkDomain} from './windows/cloud.mjs'

const rm='https://resource-manager.api.cloud.yandex.net/resource-manager/v1/folders'
const accounts='https://iam.api.cloud.yandex.net/iam/v1/serviceAccounts'
const functions='https://serverless-functions.api.cloud.yandex.net/functions/v1/functions'
const gateways='https://serverless-apigateway.api.cloud.yandex.net/apigateways/v1/apigateways'
const buckets='https://storage.api.cloud.yandex.net/storage/v1/buckets'
export const name='sh-prod-b27fe249c72b01'
const id=v=>{ensure(typeof v==='string'&&/^[a-z0-9-]{6,64}$/.test(v),'INVALID_ID');return v}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
export function spec(function_id,service_account_id){
  const paths={}
  for(const route of 'workspace profile companions trips sync signup recover confirm login logout files detach upload download'.split(' ')){
    const op={responses:{default:{description:'Application response'}},
      'x-yc-apigateway-integration':{type:'cloud_functions',function_id,service_account_id,payload_format_version:'1.0'}}
    paths['/v1/'+route]={post:op,options:op}
  }
  return {openapi:'3.0.0',info:{title:name,version:'1.0.0'},paths}
}
export function ready(rows){
  ensure(rows.length===1&&/^[a-f0-9]{64}$/.test(rows[0].row_id),'NEED_ONE_COPY_OK')
  const m=JSON.parse(rows[0].payload)
  ensure(m.archiveVerified===true&&m.historyVersion===1&&m.accounts>0&&m.accounts===m.profiles&&m.rows>0,'NOT_READY')
  return rows[0].row_id
}
export async function connect({request,mint,cloud,ledger,state,save,lookup,api,enable,log}){
  ensure(name===destination(cloud)&&ledger.name===name&&ledger.cloud===cloud&&ledger.buckets?.id===name,'WRONG_LEDGER')
  const folderId=id(ledger.folders?.id)
  id(ledger.databases?.id)
  const {endpoint}=await provision({cloud,name,state:structuredClone(ledger),log,save:()=>{},
    request:(url,opts)=>{ensure(!opts?.method,'DIRECT_RESOURCE_MISSING');return request(url,opts)}})
  const snapshot=ready(await lookup(endpoint))
  return prepare({cloud,folderId,ledger,snapshot,endpoint,state,save,request,mint,api,enable,log})
}

export async function prepare({cloud,folderId,ledger,snapshot,endpoint,state,save,request,mint,api,enable,log,send}){
  const folders=await request(rm+'?cloudId='+cloud+'&pageSize=100')
  const defaults=folders.folders.filter(f=>f.name==='default'&&f.cloudId===cloud&&f.status==='ACTIVE')
  ensure(!folders.nextPageToken&&defaults.length===1,'DEFAULT_NOT_FOUND')
  const home=id(defaults[0].id)
  const binding=hash(JSON.stringify([ledger.folders,ledger.databases,ledger.buckets,home,snapshot,hash(api)]))
  if(!state.binding){
    ensure(!enable,'PREPARE_FIRST')
    Object.assign(state,{binding,mark:randomUUID(),ops:{}})
    save()
  }
  ensure(binding===state.binding&&(!enable||state.prepared),'COPY_OR_KIT_CHANGED')
  async function operation(label,url,body,method='POST'){
    log(label)
    const digest=hash(JSON.stringify([url,body,method]))
    let op=state.ops[label]
    if(!op){
      ensure(enable===(label==='invoke'),'UNEXPECTED_WRITE')
      op=state.ops[label]={digest,key:randomUUID(),time:Date.now()};save()
    }
    ensure(op.digest===digest,'CHANGED_OPERATION')
    if(op.done)return op.resource
    if(!op.id){
      ensure(Date.now()-op.time<300000,'UNCERTAIN_OPERATION')
      op.id=id((await request(url,{method,body,key:op.key})).id);save()
    }
    for(let i=0;i<150;i++){
      const result=await request('https://operation.api.cloud.yandex.net/operations/'+id(op.id))
      ensure(result.id===op.id&&!result.error,'OPERATION_FAILED')
      if(result.done){
        op.resource=result.response?.id
        op.done=true;save()
        return op.resource
      }
      await wait(2000)
    }
    ensure(false,'PENDING')
  }
  async function resource(label,url,parent,title,extra={}){
    const body={folderId:parent,name:title,labels:{shprod:state.mark},...extra}
    const key=id(await operation(label,url,body))
    const found=await request(url+'/'+key)
    ensure(found.id===key&&found.name===title&&found.folderId===parent&&found.labels?.shprod===state.mark,'FOREIGN_RESOURCE')
    return key
  }
  async function access(url){
    const a=await request(url+':listAccessBindings')
    ensure(!a.nextPageToken&&!(a.accessBindings??[]).some(x=>x.subject?.type==='system'||['allUsers','allAuthenticatedUsers'].includes(x.subject?.id)),'PUBLIC_ACCESS')
    return a.accessBindings??[]
  }
  async function grant(label,url,sa,roles,method='POST'){
    const matches=async()=>{
      const found=(await access(url)).filter(r=>r.subject?.id===sa)
      ensure(found.every(r=>roles.includes(r.roleId)&&r.subject.type==='serviceAccount'),'EXCESS_ACCESS')
      return roles.every(role=>found.some(r=>r.roleId===role))
    }
    if(!await matches()){
      await operation(label,url+':updateAccessBindings',{accessBindingDeltas:roles.map(roleId=>({
        action:'ADD',accessBinding:{roleId,subject:{type:'serviceAccount',id:sa}}}))},method)
      for(let n=0;n<12;n++){if(await matches())return;await wait(1500)}
      ensure(false,'IAM_PENDING')
    }
  }
  await access(rm+'/'+home)
  const sender='robot@svoimhodom.online'
  const runtime=await resource('runtime',accounts,home,name+'-app')
  await grant('mail',rm+'/'+home,runtime,['postbox.auditor','postbox.sender'])
  log('postbox')
  await checkDomain(runtime,sender,mint,send)
  const invoker=await resource('invoker',accounts,folderId,name+'-gw')
  await grant('database',rm+'/'+folderId,runtime,['ydb.editor'])
  const bucket=await request(buckets+'/'+name+'?view=VIEW_FULL')
  await grant('objects',buckets+'/'+id(bucket.resourceId),runtime,['storage.uploader'],'PATCH')
  const fn=await resource('function',functions,folderId,name)
  const target=functions+'/'+fn
  const acl=await access(target)
  ensure(acl.every(r=>state.ops.invoke&&r.subject.id===invoker&&r.roleId==='functions.functionInvoker'),'FUNCTION_ACL')
  const versions=functions+'/versions'
  const version=id(await operation('version',versions,{functionId:fn,description:state.mark,runtime:'nodejs22',
    entrypoint:'index.handler',resources:{memory:'536870912'},executionTimeout:'30s',concurrency:'1',
    serviceAccountId:runtime,logOptions:{disabled:true},content:api.toString('base64'),
    environment:{PROD_SENDER:sender,PROD_BUCKET:name,PROD_YDB:endpoint,PROD_SNAPSHOT:snapshot}}))
  const v=await request(versions+'/'+version)
  ensure(v.functionId===fn&&v.description===state.mark&&v.serviceAccountId===runtime&&v.status==='ACTIVE'&&
    v.logOptions?.disabled===true&&v.tags?.includes('$latest'),'WRONG_VERSION')
  const definition=spec(fn,invoker)
  const gw=await resource('gateway',gateways,folderId,name,{openapiSpec:JSON.stringify(definition),logOptions:{disabled:true}})
  const info=await request(gateways+'/'+gw)
  ensure(info.status==='ACTIVE'&&info.logOptions?.disabled===true&&/^[a-z0-9-]+\.apigw\.yandexcloud\.net$/.test(info.domain),'GATEWAY_DOMAIN')
  const config=await request(gateways+'/'+gw+':spec?format=JSON')
  ensure(isDeepStrictEqual(JSON.parse(config.openapiSpec),definition),'GATEWAY_SPEC')
  const origin='https://'+info.domain
  ensure(!state.prepared||state.prepared===origin,'GATEWAY_CHANGED')
  if(enable)await grant('invoke',target,invoker,['functions.functionInvoker'])
  else ensure(!state.ops.invoke,'ALREADY_ENABLED')
  state.prepared=origin;save()
  return origin
}
