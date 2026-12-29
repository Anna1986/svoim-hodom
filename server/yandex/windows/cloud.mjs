import {createHash,randomUUID} from 'node:crypto'

export const hash=data=>createHash('sha256').update(data).digest('hex')
export function ensure(condition,code){if(!condition)throw new Stop(code)}
export class Stop extends Error {}
const rm='https://resource-manager.api.cloud.yandex.net/resource-manager/v1'
const funcs='https://serverless-functions.api.cloud.yandex.net/functions/v1'
const storage='https://storage.api.cloud.yandex.net/storage/v1/buckets'
const urls={folders:rm+'/folders',serviceAccounts:'https://iam.api.cloud.yandex.net/iam/v1/serviceAccounts',
  databases:'https://ydb.api.cloud.yandex.net/ydb/v1/databases',functions:funcs+'/functions',
  versions:funcs+'/versions',buckets:storage}
const id=value=>{ensure(typeof value==='string'&&/^[a-z0-9-]{6,64}$/.test(value),'INVALID_RESOURCE_ID');return value}
// One fixed operation, not a timestamp or a user-selectable run ID.
export const operation='sh43-20261228'
export const nameFor=cloud=>'sh-test-261228-'+hash('sh43-'+id(cloud)).slice(0,14)
export const originFor=cloud=>'https://'+nameFor(cloud)+'.localhost:5443'
export function emailSettings(sender,recipients){
  const valid=email=>typeof email==='string' && /^[a-z0-9._+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,30}$/i.test(email) && email.length<=254
  ensure(valid(sender)&&sender.split('@')[1].startsWith('sh-test.')&&recipients.length===2&&
    recipients.every(valid)&&new Set([sender,...recipients].map(e=>e.toLowerCase())).size===3,'TEST_ADDRESSES_REQUIRED')
  return {TEST_SENDER:sender,TEST_RECIPIENTS:recipients.join(',')}
}

// All remote calls use fixed HTTPS service origins. Never print a request,
// credential, URL query, operation payload or provider error to the terminal.
export function apiClient(token,send=fetch){
  return async function request(url,{method='GET',body,key,optional=false,binary=false,anonymous=false}={}){
    const headers=anonymous?{}:{Authorization:'Bearer '+token()}
    if(key)headers['Idempotency-Key']=key
    if(Buffer.isBuffer(body)){
      headers['If-None-Match']='*'
      headers['Content-Type']='application/zip'
    }else if(body!==undefined){
      headers['Content-Type']='application/json'
      body=JSON.stringify(body)
    }
    let r
    try{r=await send(url,{method,headers,body,signal:AbortSignal.timeout(45000),redirect:'error'})}
    catch{throw new Stop('NETWORK_OR_TIMEOUT')}
    if(anonymous){await r.body?.cancel();return r.status}
    if(optional&&r.status===404)return null
    ensure(r.ok,'HTTP_'+r.status)
    if(binary){
      ensure(Number(r.headers.get('content-length'))<=20000000,'STATIC_TOO_LARGE')
      return Buffer.from(await r.arrayBuffer())
    }
    if(Buffer.isBuffer(body))return true
    return r.json()
  }
}

// Postbox selects the folder from the calling service account, not from yc config.
export async function checkDomain(sa,sender,mint,send=fetch){
  const domain=sender.split('@')[1].toLowerCase()
  const stop='POSTBOX_CHECK_FAILED: verify the dedicated domain and DKIM in the prepared folder and read access for its service account. See WINDOWS.md.'
  try{
    const token=mint(id(sa))
    ensure(typeof token==='string'&&token.length>20&&!/\s/.test(token),stop)
    const response=await send('https://postbox.cloud.yandex.net/v2/email/identities/'+encodeURIComponent(domain),{
      method:'GET',headers:{'X-YaCloud-SubjectToken':token},redirect:'error',signal:AbortSignal.timeout(15000)})
    ensure(response.ok,stop)
    const data=await response.json()
    ensure(data.IdentityType==='DOMAIN'&&data.VerificationStatus==='SUCCESS'&&data.VerifiedForSendingStatus===true&&
      data.DkimAttributes?.SigningEnabled===true&&data.DkimAttributes.Status==='SUCCESS'&&!data.ConfigurationSetName,stop)
  }catch{throw new Stop(stop)}
}

export async function deploy({cloud,mode,budget,mail,mint,postboxFetch,state,save,request,site,api,
  now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),progress=()=>{}}){
  const name=nameFor(cloud),origin=originFor(cloud)
  ensure(['Plan','Postbox','Verify','Prepare','Apply','Start'].includes(mode),'ACTION')
  ensure(api.length>0&&Math.ceil(api.length/3)*4<3400000&&site.length>0&&site.length<=20000000,'PACKAGE_SIZE')
  const write=['Postbox','Prepare','Apply'].includes(mode)
  const folderUrl=urls.folders
  const page=async(url,field)=>{
    const result=[]
    let cursor=''
    for(let i=0;i<100;i++){
      const out=await request(url+(url.includes('?')?'&':'?')+'pageSize=100'+(cursor?'&pageToken='+encodeURIComponent(cursor):''))
      ensure(Array.isArray(out[field]??[]),'INVALID_LIST')
      result.push(...(out[field]??[]))
      if(!out.nextPageToken)return result
      ensure(cursor!==out.nextPageToken,'INVALID_PAGE_TOKEN')
      cursor=out.nextPageToken
    }
    throw new Stop('TOO_MANY_PAGES')
  }
  const bindings=async url=>{
    const rows=await page(url+':listAccessBindings','accessBindings')
    ensure(!rows.some(r=>r.subject?.type==='system'||['allUsers','allAuthenticatedUsers'].includes(r.subject?.id)),'PUBLIC_BINDING')
    return rows
  }
  if(Object.keys(state).length)ensure(state.operation===operation&&state.cloud===cloud&&state.name===name&&state.site===hash(site)&&state.api===hash(api),'STATE_OR_KIT_MISMATCH')
  if(write||mode==='Start'){
    ensure(Number.isSafeInteger(budget)&&budget>0&&budget<=10000,'EXPLICIT_BUDGET_REQUIRED')
    if(state.cloud)ensure(state.budget===budget&&(state.end===undefined||state.end>now()),'APPROVAL_EXPIRED_OR_CHANGED')
    if(mode==='Apply')ensure(state.prepared && mail,'RUN_PREPARE_AND_VERIFY_DNS_FIRST')
  }
  if(mode==='Start')ensure(state.prepared&&state.ids?.version,'APPLY_FIRST')
  if(mode==='Apply'){
    emailSettings(mail.sender,mail.recipients)
    for(const k of ['folders','serviceAccounts','databases','functions','buckets','data','objects'])
      ensure(state.ops?.[k]?.done&&(['data','objects'].includes(k)||state.ids[k]),'INCOMPLETE_PREPARE')
  }
  const early=mode==='Postbox'||mode==='Verify'
  if(early||mode==='Prepare'||mode==='Apply'){
    ensure(mail?.sender?.split('@')[1]!=='sh-test.svoimhodom.online'&&/^[-a-z0-9._+]{1,64}@sh-test\.(?:[a-z0-9-]+\.)+[a-z]{2,30}$/.test(mail?.sender),'TEST_SENDER_REQUIRED')
    if(state.cloud)ensure(state.senderHash===hash(mail.sender),'SENDER_MISMATCH')
    if(early)ensure(state.end===undefined&&!state.prepared,'WINDOW_ALREADY_STARTED')
  }
  await bindings(rm+'/clouds/'+cloud)
  const existing=(await page(folderUrl+'?cloudId='+cloud,'folders')).filter(r=>r.name===name)
  const bucketUrl=storage+'/'+name
  const bucket=await request(bucketUrl+'?view=VIEW_FULL',{optional:true})
  const checkOwner=(obj,k)=>ensure(state.ops?.[k] &&
    (k==='buckets'?obj.tags?.some(t=>t.key==='sh43'&&t.value===state.mark):obj.labels?.sh43===state.mark)
    && obj.name===name && (k==='folders'?obj.cloudId===cloud:obj.folderId===state.ids.folders)
    && (!state.ids[k]||state.ids[k]===(k==='buckets'?obj.name:obj.id)),'FOREIGN_OR_CHANGED_'+k)
  if(existing.length){ensure(existing.length===1,'AMBIGUOUS_FOLDER');checkOwner(existing[0],'folders')}
  if(bucket)checkOwner(bucket,'buckets')
  if(['Prepare','Verify'].includes(mode))ensure(state.postbox&&state.ids?.folders&&state.ids.serviceAccounts&&state.ops?.folders?.done&&state.ops.serviceAccounts?.done,'POSTBOX_FIRST')
  if(mode==='Plan'&&!existing.length){ensure(!state.cloud,'MISSING_FOLDER');return {name,origin}}
  if(!state.cloud){
    ensure(mode==='Postbox','POSTBOX_FIRST')
    Object.assign(state,{operation,cloud,name,mark:randomUUID(),budget,senderHash:hash(mail.sender),site:hash(site),api:hash(api),ops:{},ids:{}})
    save()
  }
  async function perform(label,url,body,method='POST'){
    const setup=state.end===undefined&&(
      (mode==='Postbox'&&['folders','serviceAccounts','audit'].includes(label))||
      (mode==='Prepare'&&label==='data'))
    ensure(write&&(setup||now()<state.end),'READ_ONLY_OR_EXPIRED')
    let op=state.ops[label]
    const fingerprint=hash(JSON.stringify([url,body,method]))
    if(!op){
      op=state.ops[label]={key:randomUUID(),fingerprint}
      save()
    }
    ensure(op.fingerprint===fingerprint,'CHANGED_INPUT_'+label)
    let value
    if(!op.id){
      ensure(!op.submitted||now()-op.submitted<300000,'UNCERTAIN_OPERATION_'+label)
      if(!op.submitted){op.submitted=now();save()}
      value=await request(url,{method,body,key:op.key})
      op.id=id(value.id)
      save()
    }
    for(let i=0;i<=150;i++){
      if(value?.done){
        ensure(!value.error&&value.response,'OPERATION_FAILED_'+label)
        op.done=true
        save()
        return value.response
      }
      if(i===150)break
      await sleep(2000)
      value=await request('https://operation.api.cloud.yandex.net/operations/'+op.id)
      ensure(value.id===op.id,'OPERATION_MISMATCH')
    }
    throw new Stop('OPERATION_PENDING_'+label)
  }
  async function resource(k,rows,fields){
    progress(k)
    ensure(rows.length<=1,'UNEXPECTED_RESOURCES_'+k)
    let row=rows[0]
    if(!row){
      ensure(!state.ids[k]&&!state.ops[k]?.done,'MISSING_'+k)
      if(!write)return null
    }
    if(row){
      checkOwner(row,k)
      ensure(state.ops[k]?.id,'UNCERTAIN_OPERATION_'+k)
    }
    if(!row||!state.ops[k]?.done){
      ensure(write,'PENDING_'+k)
      const marker=k==='buckets'?{tags:[{key:'sh43',value:state.mark}]}:{labels:{sh43:state.mark}}
      const result=await perform(k,urls[k],{name,...fields,...marker})
      const path=k==='buckets'?bucketUrl+'?view=VIEW_FULL':urls[k]+'/'+id(result.id)
      row=await request(path)
      checkOwner(row,k)
    }
    if(write){state.ids[k]=id(k==='buckets'?name:row.id);save()}
    return row
  }
  const folder=await resource('folders',existing,{cloudId:cloud})
  ensure(folder?.status==='ACTIVE','FOLDER_INACTIVE')
  const folderId=id(folder.id)
  const target=folderUrl+'/'+folderId
  const folderRoles=await bindings(target)
  const listed={}
  for(const k of ['serviceAccounts','databases','functions']){
    listed[k]=await page(urls[k]+'?folderId='+folderId,k)
    ensure(listed[k].length<=1,'UNEXPECTED_RESOURCES_'+k)
    for(const row of listed[k])checkOwner(row,k)
  }
  const buckets=await page(storage+'?folderId='+folderId,'buckets')
  ensure(buckets.length<=1&&buckets.every(r=>r.name===name&&bucket),'UNEXPECTED_BUCKET')
  const sa=await resource('serviceAccounts',listed.serviceAccounts,{folderId})
  const roles=async(label,url,rows,expected,method)=>{
    const current=rows.filter(r=>r.subject?.id===sa.id&&!(label==='data'&&r.roleId==='postbox.auditor')).map(r=>r.roleId)
    ensure(current.every(role=>expected.includes(role)),'UNEXPECTED_ROLE')
    if(expected.every(role=>current.includes(role))&&(!state.ops[label]||state.ops[label].done))return
    ensure(!state.ops[label]?.done,'REMOVED_ROLE')
    await perform(label,url+':updateAccessBindings',{accessBindingDeltas:expected.map(roleId=>({
      action:'ADD',accessBinding:{roleId,subject:{type:'serviceAccount',id:id(sa.id)}}}))},method)
  }
  const exact=(rows,roles)=>rows.length===roles.length&&roles.every(role=>rows.some(r=>
    r.subject?.type==='serviceAccount'&&r.subject.id===sa.id&&r.roleId===role))
  const audit=['postbox.auditor'],full=[...audit,'postbox.sender','ydb.editor']
  if(state.end===undefined){
    ensure(!state.prepared&&!bucket&&!buckets.length&&!listed.databases.length&&!listed.functions.length&&
      !['databases','functions','buckets','objects','version'].some(k=>state.ops[k]||state.ids[k]),'UNEXPECTED_PREWINDOW_RESOURCES')
  }
  if(early||mode==='Prepare'||mode==='Apply'){
    ensure(sa&&sa.folderId===folderId&&sa.id===state.ids.serviceAccounts,'POSTBOX_FOLDER')
    ensure(!(await bindings(urls.serviceAccounts+'/'+id(sa.id))).length,'UNEXPECTED_SA_ACCESS')
    if(mode==='Postbox'){
      ensure(!state.ops.data&&(!folderRoles.length||state.ops.audit&&exact(folderRoles,audit)),'POSTBOX_FOLDER_ACCESS')
      await roles('audit',target,folderRoles,audit,'POST')
      ensure(exact(await bindings(target),audit),'POSTBOX_FOLDER_ACCESS')
      state.postbox=true;save()
      return {name,origin,folderId}
    }
    ensure(state.postbox&&state.ops.audit?.done,'POSTBOX_FIRST')
    ensure(exact(folderRoles,audit)&&!state.ops.data?.done||
      exact(folderRoles,full)&&state.ops.data,'POSTBOX_FOLDER_ACCESS')
    progress('postbox-preflight')
    await checkDomain(sa.id,mail.sender,mint,postboxFetch)
    if(mode==='Verify')return {name,origin,folderId}
    if(mode==='Prepare'){
      await roles('data',target,folderRoles,['ydb.editor','postbox.sender'],'POST')
      ensure(exact(await bindings(target),full),'POSTBOX_FOLDER_ACCESS')
      if(state.end===undefined){state.end=now()+86400000;save()}
    }
    ensure(now()<state.end,'EXPIRED')
  }
  const db=await resource('databases',listed.databases,{folderId,locationId:'ru-central1',
    serverlessDatabase:{enableThrottlingRcuLimit:true,throttlingRcuLimit:'50',provisionedRcuLimit:'0',storageSizeLimit:'1073741824'}})
  const b=await resource('buckets',bucket?[bucket]:[],{folderId,defaultStorageClass:'STANDARD',maxSize:'1073741824',
    anonymousAccessFlags:{read:false,list:false,configRead:false}})
  const fn=await resource('functions',listed.functions,{folderId})
  if(fn){progress('function-access');await bindings(urls.functions+'/'+id(fn.id))}
  let bucketRoles=[],bucketIamUrl
  if(b){
    ensure(['list','read','configRead'].every(k=>b.anonymousAccessFlags?.[k]===false)&&
      !b.acl?.grants?.some(g=>g.grantType!=='GRANT_TYPE_ACCOUNT')&&Number(b.maxSize)===1073741824,'BUCKET_UNSAFE')
    // IAM methods address the provider resourceId, not the S3 bucket name.
    bucketIamUrl=storage+'/'+id(b.resourceId)
    progress('bucket-access')
    bucketRoles=await bindings(bucketIamUrl)
  }
  if(db){
    const limits=db.serverlessDatabase
    ensure(db.status==='RUNNING'&&limits?.enableThrottlingRcuLimit&&Number(limits.throttlingRcuLimit)===50&&
      Number(limits.provisionedRcuLimit??0)===0&&Number(limits.storageSizeLimit)===1073741824,'YDB_LIMITS_OR_STATUS')
    const endpoint=new URL(db.endpoint)
    ensure(endpoint.protocol==='grpcs:'&&endpoint.hostname.endsWith('.yandexcloud.net')&&
      !endpoint.username&&!endpoint.password&&new RegExp('^/ru-central1/[a-z0-9-]+/'+id(db.id)+'$').test(endpoint.searchParams.get('database')),'YDB_ENDPOINT')
  }
  progress('function-versions')
  const versions=fn?await page(urls.versions+'?functionId='+id(fn.id),'versions'):[]
  ensure(versions.length<=1&&versions.every(v=>v.id===state.ids.version ||
    (state.ops.version&&!state.ids.version&&v.description===state.mark)),'FOREIGN_VERSION')
  if(mode==='Plan')return {name,origin,folderId}
  ensure(sa&&db&&b&&fn,'INCOMPLETE')
  if(mode==='Apply'){
    ensure(exact(bucketRoles,['storage.uploader']),'POSTBOX_BUCKET_ACCESS')
    ensure(!(await bindings(urls.functions+'/'+id(fn.id))).length,'POSTBOX_FUNCTION_ACCESS')
    ensure(now()<state.end,'EXPIRED')
  }
  progress('bucket-role')
  await roles('objects',bucketIamUrl,bucketRoles,['storage.uploader'],'PATCH')
  const object='https://storage.yandexcloud.net/'+name+'/release/'+state.site+'.zip'
  progress('static-object')
  let remote=await request(object,{binary:true,optional:true})
  if(!remote){
    ensure(write&&!state.prepared&&now()<state.end,'STATIC_MISSING')
    await request(object,{method:'PUT',body:site})
    remote=await request(object,{binary:true})
  }
  ensure(hash(remote)===state.site,'STATIC_MISMATCH')
  ensure([401,403].includes(await request(object,{anonymous:true})),'PUBLIC_OBJECT')
  if(mode==='Prepare'){state.prepared=true;save();return {name,origin,folderId}}
  ensure(now()<state.end,'EXPIRED')
  if(mode==='Apply'){
    const environment={TEST_MODE:'synthetic-only',TEST_ORIGIN:origin,TEST_END:String(state.end),
      TEST_SEED:'sh43-recovery-v1',TEST_BUCKET:name,TEST_YDB:db.endpoint,...emailSettings(mail.sender,mail.recipients)}
    ensure(Buffer.byteLength(JSON.stringify(environment))<4000,'ENVIRONMENT_TOO_LARGE')
    const versionBody={functionId:fn.id,description:state.mark,runtime:'nodejs22',entrypoint:'index.handler',
      resources:{memory:'536870912'},executionTimeout:'30s',serviceAccountId:sa.id,concurrency:'1',
      logOptions:{disabled:true},environment,content:api.toString('base64')}
    if(!state.ids.version){
      ensure(!versions.length||state.ops.version?.id,'UNCERTAIN_VERSION')
      const v=await perform('version',urls.versions,versionBody)
      state.ids.version=id(v.id);save()
    }else ensure(state.ops.version.fingerprint===hash(JSON.stringify([urls.versions,versionBody,'POST'])),'CHANGED_VERSION')
  }
  if(versions.length===0&&mode==='Start')throw new Stop('MISSING_VERSION')
  const v=await request(urls.versions+'/'+id(state.ids.version))
  ensure(v.status==='ACTIVE'&&v.functionId===fn.id&&v.description===state.mark&&v.serviceAccountId===sa.id&&v.logOptions?.disabled===true,'VERSION_NOT_READY')
  ensure(now()<state.end,'EXPIRED')
  const url='https://functions.yandexcloud.net/'+fn.id+'?integration=raw'
  const invoke=(path,body,session='')=>request(url,{method:'POST',body:{format:'sh-private-v1',origin,path,body,session}})
  const denied=await request(url,{method:'POST',anonymous:true,body:{}})
  ensure([401,403].includes(denied),'PUBLIC_INVOKE')
  ensure((await invoke('/v1/health','{}')).statusCode===200,'DATABASE_CHECK_FAILED')
  ensure((await invoke('/v1/sync','{}')).statusCode===401,'SESSION_CHECK_FAILED')
  return {origin,folderId,invoke}
}
