import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceReader} from '../server/yandex/migration-source.mjs'
import {stageSnapshot} from '../server/yandex/stage.mjs'
import {handler} from '../server/yandex/migration-worker.mjs'

const uid='12345678-0000-4000-8000-000000000001'
const key='sb_secret_test-only'
function fixture({changed=false,damaged=false,active=false,extraFile=false}={}){
  const users=[{id:uid,email:'demo@example.invalid',email_confirmed_at:'2026-01-01',encrypted_password:'never-copy'}]
  const records=['trip','item','attachment'].map((kind,i)=>({kind,id:['t','i','f'][i],user_id:uid,deleted:false,trip_id:'t',
    updated_at:1,data:[{title:'Synthetic trip',id:'t',budgetLimit:{currency:'RUB',amountMinor:100}},{tripId:'t',id:'i'},{id:'f',ownerType:'item',ownerId:'i',size:3}][i]}))
  const tables={records,profiles:[{user_id:uid,name:'Test'}],shares:[{revoked_at:null,token:'old-bearer',user_id:uid,trip_id:'t'}],
    visits:Array.from({length:105},(_,i)=>({day:'2026-01-01',visitor:uid.slice(0,-3)+String(i).padStart(3,'0')})),
    trip_members:active?[{owner_id:uid,trip_id:'t',user_id:'other'}]:[]}
  let metaReads=0,fileReads=0
  async function send(url,init){
    assert.equal(url.origin,'https://zemjsdirnhhqnlzyltrv.supabase.co')
    assert.equal(init.headers.apikey,key)
    assert.equal(init.redirect,'error')
    if(url.pathname==='/auth/v1/admin/users'){
      metaReads++
      return Response.json({users})
    }
    if(url.pathname.startsWith('/rest/v1/')){
      const name=url.pathname.split('/').at(-1)
      const rows=structuredClone(tables[name]??[])
      if(changed&&metaReads>1&&name==='records')rows[0].data.title='changed'
      const offset=Number(url.searchParams.get('offset')),limit=Number(url.searchParams.get('limit'))
      return Response.json(rows.slice(offset,offset+limit),{headers:{'content-range':'0-0/'+rows.length}})
    }
    if(url.pathname==='/storage/v1/object/list/files'){
      const {prefix}=JSON.parse(init.body)
      return Response.json(prefix?[{name:'f',id:'object',metadata:{size:3},updated_at:'2026-01-01'},...(extraFile?[{name:'extra',id:'extra',metadata:{size:3}}]:[])]:[{name:uid,id:null}])
    }
    assert.equal(url.pathname,'/storage/v1/object/files/'+uid+'/f')
    fileReads++
    return new Response(damaged&&fileReads>1?'xyz':'abc')
  }
  return send
}
function setup(){
  const rows=new Map(),storage=new Map()
  const db=fn=>fn({get:(s,k)=>rows.get(s+':'+k),put:(s,k,v)=>rows.set(s+':'+k,structuredClone(v))})
  const objects=(method,key,v)=>method==='GET'?storage.get(key):storage.set(key,Buffer.from(v))
  return {db,rows,objects,storage}
}
test('real-copy worker reads only source, archives historical rows and verifies bytes without activation',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const archive=JSON.parse(source.archive)
  assert.equal(archive.history.visits.length,105)
  assert.equal(archive.history.shares[0].token,undefined)
  assert.match(archive.history.shares[0].token_sha256,/^[a-f0-9]{64}$/)
  assert.equal(archive.users[0].encrypted_password,undefined)
  assert.equal(archive.objects[0].size,3)
  const {db,rows,objects,storage}=setup()
  rows.set('trips:t','existing')
  const result=await stageSnapshot(source,db,objects),size=rows.size
  assert.equal(result.summary.archiveVerified,true)
  assert.equal(result.summary.historyCounts.visits,105)
  assert.equal(result.summary.files,1)
  assert.equal(storage.size,2)
  assert.deepEqual(await stageSnapshot(source,db,objects),result)
  assert.equal(rows.size,size)
  assert.equal(rows.get('trips:t'),'existing')
  assert.ok([...rows.keys()].every(k=>k==='trips:t'||k.startsWith('staging/')||k.startsWith('verified-stages:')))
})
for(const [name,opts,code] of [
  ['edited metadata',{changed:true},'SOURCE_CHANGED'],
  ['changed bytes',{damaged:true},'SOURCE_CHANGED'],
  ['active membership',{active:true},'UNSUPPORTED_ACTIVE_DATA'],
  ['unexpected object',{extraFile:true},'SOURCE_FILE_SET_MISMATCH']
])test('abort on '+name,async()=>assert.rejects(sourceReader(key,fixture(opts)).snapshot(),{message:code}))
test('archive corruption leaves no verified marker',async()=>{
  const source=await sourceReader(key,fixture()).snapshot(),{db,rows,objects}=setup()
  await assert.rejects(stageSnapshot(source,db,(method,key,data)=>{
    if(method==='GET'&&objects(method,key).equals(source.archive))return Buffer.alloc(1)
    return objects(method,key,data)
  }),/Object mismatch/)
  assert.equal(rows.size,0)
})
test('worker does not accept HTTP routes or event-supplied credentials',async()=>{
  assert.equal((await handler({check:'stage-real-copy',httpMethod:'POST'})).statusCode,400)
  const r=await handler({check:'stage-real-copy',SUPABASE_SECRET_KEY:key},{})
  assert.equal(JSON.parse(r.body).check,'SERVICE_ACCOUNT_REQUIRED')
})

import {prepareCandidate,candidateStore} from '../server/yandex/candidate.mjs'
import {transactional} from '../server/yandex/store.mjs'
import {createHandler} from '../server/yandex/handler.mjs'
import {readCabinet} from '../src/yandexCabinet.ts'
import {tripSync} from '../src/yandexSync.ts'
import {accountClient} from '../src/yandexAuth.ts'

test('prepare a separately writable candidate from the verified original, then recover without changing backup',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const rows=new Map(),storage=new Map()
  const db=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,k,n)=>[...rows].filter(([key])=>key.startsWith(s+':')&&key>s+':'+k)
      .sort().slice(0,n).map(([key,v])=>[key.slice(s.length+1),v])
  }))
  const objects=(method,key,v)=>method==='GET'?storage.get(key):storage.set(key,Buffer.from(v))
  const {id,summary}=await stageSnapshot(source,db,objects)
  const backup=structuredClone(rows)
  await assert.rejects(candidateStore(db,id)(tx=>tx.get('trips','t')),/CANDIDATE_NOT_READY/)
  assert.deepEqual(await prepareCandidate(id,db,objects),summary)
  const {preview}=await import("../server/yandex/preview.mjs")
  let code,now=1000000
  const pilot=preview(db,id,source.users[0].email,objects,async(to,pin)=>{assert.equal(to,source.users[0].email);code=pin},()=>now)
  await assert.rejects(preview(db,id,"other@example.invalid",objects).identity(),/OWNER/)
  assert.equal(await pilot.issue(),true)
  assert.equal(await pilot.issue(),false)
  assert.equal(await pilot.open("invalid"),null)
  now+=900000
  assert.equal(await pilot.open(code),null)
  assert.equal(await pilot.issue(),true)
  const pilotView=await pilot.open(code)
  assert.equal(pilotView[0].title,"Synthetic trip")
  assert.equal(pilotView[0].items[0].files,1)
  assert.equal(await pilot.open(code),null)
  assert.equal(rows.get("candidate/"+id+"/accounts:"+digest(source.users[0].email)).pendingActivation,true)
  const before=structuredClone(rows)
  const {verifyCabinets}=await import("../server/yandex/cabinet-check.mjs")
  assert.deepEqual(await verifyCabinets(db,id,objects),{accounts:1,trips:1,items:1,trash:0,files:1,trashFiles:0})
  assert.deepEqual(rows,before)
  rows.set("candidate/"+id+"/profiles:"+uid,{name:"changed"})
  await assert.rejects(verifyCabinets(db,id,objects),/MISMATCH/)
  rows.set("candidate/"+id+"/profiles:"+uid,{name:"Test"})
  let mail
  const api=createHandler(candidateStore(db,id),{limit:()=>true,objects,deliver:m=>{mail=m.token}})
  const send=async(url,init)=>{
    const r=await api({path:new URL(url).pathname,headers:init.headers,httpMethod:'POST',body:init.body})
    return Response.json(JSON.parse(r.body),{status:r.statusCode})
  }
  const client=accountClient('https://demo.invalid',send)
  const password='sample-only-123'
  await client.recover(source.users[0].email)
  await client.confirm(source.users[0].email,mail,password)
  await client.login(source.users[0].email,password)
  assert.deepEqual((await client.listTrips()).map(t=>t.id),['t'])
  assert.equal(await (await client.download('t','i','f')).text(),'abc')
  const view=await readCabinet(client,tripSync('https://demo.invalid',client.session,send))
  assert.equal(view.uid,uid)
  assert.equal(view.profile.name,'Test')
  assert.equal(view.records.get('t').row.data.title,'Synthetic trip')
  assert.equal(view.records.get('i').tripId,'t')
  assert.equal(await view.attachments.get('f').blob.text(),'abc')
  const spoof=await api({path:'/v1/profile',httpMethod:'POST',headers:{authorization:'Bearer '+client.session().token},body:'{"uid":"other"}'})
  assert.equal(spoof.statusCode,400)
  assert.deepEqual(await prepareCandidate(id,db,objects),summary)
  assert.equal((await client.listTrips()).length,1)
  for(const [k,v] of backup)assert.deepEqual(rows.get(k),v)
})

test('candidate rejects altered source row and does not create ready marker',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const {db,rows,objects}=setup()
  const {id}=await stageSnapshot(source,db,objects)
  rows.get('staging/'+id+'/records/t:t').data.title='tampered'
  await assert.rejects(prepareCandidate(id,db,objects),/SNAPSHOT_INCONSISTENT/)
  assert.equal(rows.has('ready-candidates:'+id),false)
})

test('candidate rejects altered receipt even if the revision is unchanged',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const {db,rows,objects}=setup()
  const {id}=await stageSnapshot(source,db,objects)
  const receipt=[...rows.keys()].find(k=>k.startsWith('staging/'+id+'/receipts/'))
  rows.get(receipt).fingerprint='0'.repeat(64)
  await assert.rejects(prepareCandidate(id,db,objects),/SNAPSHOT_INCONSISTENT/)
  assert.equal(rows.has('ready-candidates:'+id),false)
})
test('candidate restart resumes partial staging and leaves the verified snapshot unchanged',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const {db,rows,objects}=setup()
  const {id,summary}=await stageSnapshot(source,db,objects)
  const backup=structuredClone(rows)
  let interrupted=false
  await assert.rejects(prepareCandidate(id,fn=>db(tx=>fn({
    ...tx,
    put:(scope,k,v)=>{
      if(scope.startsWith('candidate/')&&interrupted)throw Error('interrupted')
      if(scope.startsWith('candidate/'))interrupted=true
      return tx.put(scope,k,v)
    }
  })),objects),/interrupted/)
  assert.equal(rows.has('ready-candidates:'+id),false)
  assert.deepEqual(await prepareCandidate(id,db,objects),summary)
  for(const [k,v] of backup)assert.deepEqual(rows.get(k),v)
})

test('private cabinet check rejects HTTP and invalid snapshots before opening YDB',async()=>{
  const {handler}=await import('../server/yandex/cabinet-worker.mjs')
  const request={check:'check-cabinets',snapshot:'1'.repeat(64)}
  for(const args of [{httpMethod:'POST'},{requestContext:{}},{snapshot:'bad'}]){
    assert.equal(JSON.parse((await handler({...request,...args})).body).check,'PRIVATE_SNAPSHOT_REQUIRED')
  }
})
import {digest} from '../server/yandex/sync.mjs'

import {workspace} from '../server/yandex/workspace.mjs'
import {historyRows} from '../server/yandex/history.mjs'
import {randomUUID} from 'node:crypto'

test('verified history to workspace, explicit admin pin, Samara closed day, retry without overwrites',async()=>{
  const source=await sourceReader(key,fixture()).snapshot()
  const data=JSON.parse(source.archive),h=data.history
  const stamp='2026-01-01T08:00:00Z',admin=randomUUID()
  for(const id of [admin,...Array.from({length:4},()=>randomUUID())]){
    data.users.push({id,email:id+'@example.invalid',email_confirmed_at:stamp})
    data.profiles.push({user_id:id,name:null})
  }
  const add=(kind,id,fields={},deleted=false)=>data.records.push({user_id:uid,trip_id:'t',id,kind,updated_at:2,deleted,data:{id,...fields}})
  for(let i=0;i<9;i++){
    const id=randomUUID()
    data.records.push({user_id:uid,trip_id:id,id,kind:'trip',updated_at:2,deleted:false,data:{id,...(i?{}:{trashedAt:1})}})
  }
  for(let i=0;i<14;i++)add('item',randomUUID(),{tripId:'t'})
  for(let i=0;i<6;i++){
    const id=randomUUID(),path=uid+'/'+id,bytes=Buffer.from('data-'+i)
    add('attachment',id,{ownerType:'item',ownerId:'i',size:bytes.length})
    source.files.set(path,bytes)
    data.objects.push({path,size:bytes.length,sha256:digest(bytes)})
  }
  for(const [kind,n] of [['trip',1],['item',14],['attachment',5]])for(let i=0;i<n;i++)add(kind,randomUUID(),{},true)
  assert.equal(data.records.length,52)
  h.admins=[{user_id:admin}]
  h.support_messages=[2,9,17].map(id=>({id,user_id:uid,text:'synthetic '+id,created_at:stamp,
    read_at:id===2?stamp:null,done_at:id===2?stamp:null,from_admin:id===17}))
  const visitors=Array.from({length:194},()=>randomUUID())
  h.visits=['2026-01-01','2026-01-02'].flatMap(day=>visitors.map(visitor=>({day,visitor})))
  const historyCounts=Object.fromEntries(Object.entries(h).map(([k,v])=>[k,v.length]))
  const {rows,objects}=setup()
  const db=transactional(run=>run({
    get:(s,k)=>rows.get(s+':'+k),
    write:(s,k,v)=>v===undefined?rows.delete(s+':'+k):rows.set(s+':'+k,v),
    range:(s,k,n)=>[...rows.keys()].filter(x=>x.startsWith(s+':')&&x>s+':'+k).sort().slice(0,n).map(x=>[x.slice(s.length+1),rows.get(x)])
  }))
  const {id}=await stageSnapshot({...source,...data,archive:Buffer.from(JSON.stringify(data)),historyCounts},db,objects)
  const approval={snapshot:id,uid:admin}
  for(const bad of [undefined,{...approval,uid},{...approval,snapshot:'a'.repeat(64)}])
    await assert.rejects(prepareCandidate(id,db,objects,bad),/ADMIN_MISMATCH/)
  for(const corrupt of [x=>x.admins.push({user_id:uid}),x=>x.support_messages.push(x.support_messages[0]),
    x=>x.visits.push(x.visits[0]),x=>x.support_messages[0].user_id=randomUUID(),x=>x.visits[0].day='2026-02-30']){
    const copy=structuredClone(data)
    corrupt(copy.history)
    assert.throws(()=>historyRows(copy,id,approval))
  }
  assert(!rows.has('ready-candidates:'+id))
  await prepareCandidate(id,db,objects,approval)
  const store=candidateStore(db,id)
  const now=Date.parse('2026-01-02T20:00:00Z')
  const api=createHandler(store,{workspace,objects,clock:()=>now,limit:()=>true})
  async function act(user,action,fields={},status=200){
    const token=user.padEnd(43,'x'),account=digest(data.users.find(u=>u.id===user).email)
    await store(async tx=>{
      await tx.put('accounts',account,{...await tx.get('accounts',account),pendingActivation:false})
      await tx.put('sessions',digest(token),{account,generation:0,until:now+1})
    })
    const res=await api({path:'/v1/workspace',headers:{authorization:'Bearer '+token},httpMethod:'POST',body:JSON.stringify({action,...fields})})
    assert.equal(res.statusCode,status,action)
    return JSON.parse(res.body)
  }
  await store(tx=>tx.put('test-admins',uid,{enabled:true}))
  await act(uid,'admin-stats',{},403)
  await act(admin,'support-view',{userId:uid},403)
  const stats=await act(admin,'admin-stats')
  assert.deepEqual([stats.users_total,stats.trips_total,stats.items_total,stats.files_total],[6,10,15,7])
  assert.equal(stats.closed_day,'2026-01-02')
  assert.equal(stats.by_source.supabase.visitors_7d,194)
  assert.equal(stats.by_source.supabase.visits_by_day.length,2)
  assert.equal(stats.by_source.yandex,null)
  assert.equal(stats.shares_at_snapshot,1)
  assert.equal(stats.shares_active,null)
  await act(admin,'admin-stats',{day:'2026-01-03'},400)
  assert.deepEqual(await act(uid,'support-messages'),h.support_messages.map(m=>({...m,origin:'supabase'})))
  await act(uid,'support-read')
  await act(admin,'support-send',{userId:uid,key:randomUUID(),text:'after'})
  await prepareCandidate(id,db,objects,approval)
  const messages=await act(uid,'support-messages')
  assert.equal(messages.length,4)
  assert.equal(messages[2].read_at,new Date(now).toISOString())
  assert.equal(messages[0].done_at,stamp)
  await store(tx=>tx.remove('visits/supabase',h.visits[0].day+'/'+visitors[0]))
  await act(admin,'admin-stats',{},409)
})

import {operator} from '../server/yandex/operator.mjs'
import {restoreCandidate} from '../server/yandex/candidate-import.mjs'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

test('source console requires approval and refuses incomplete Auth inventory',async()=>{
  const never=()=>assert.fail('unexpected input or network')
  assert.equal((await operator([],{send:never,consoleInput:never})).status,'OFFLINE')
  await assert.rejects(operator(['Export'],{send:never,consoleInput:never}),/INVALID_MODE/)
  await assert.rejects(operator(['Export','--read-only'],{send:never,
    consoleInput:()=>({ask:()=>'',close(){}})}),/CANCELLED/)
  await assert.rejects(sourceReader(key,()=>Response.json({total:1,users:[]})).snapshot(),/SOURCE_AUTH_FAILED/)
})

test('read-only export, offline verification, delta, interrupted closed restore and no replay drift',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'source-test-'))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  const password=randomUUID()
  function consoleInput(){
    const answers=['READ',password,password,key]
    return {ask:()=>answers.shift(),close(){}}
  }
  const offline={directory,consoleInput:()=>({ask:()=>password,close(){}}),send:()=>assert.fail('offline')}
  async function capture(revision){
    const read=fixture()
    const send=async(url,init)=>{
      assert.equal(init.method,url.pathname==='/storage/v1/object/list/files'?'POST':'GET')
      if(url.pathname.endsWith('/admins'))return Response.json([{user_id:uid}],{headers:{'content-range':'0-0/1'}})
      if(url.pathname.endsWith('/records')){
        const records=await (await read(url,init)).json()
        records.push({id:'removed',user_id:uid,kind:'item',deleted:true,updated_at:revision,data:{}})
        return Response.json(records,{headers:{'content-range':'0-3/4'}})
      }
      return read(url,init)
    }
    return operator(['Export','--read-only'],{consoleInput,directory,send})
  }
  const a=await capture(1),b=await capture(2)
  assert.equal(a.counts.tombstones,1)
  assert.equal(a.counts.history.visits,105)
  const verify=['Verify',a.file,a.sha256]
  assert.equal((await operator(verify,offline)).snapshot,a.snapshot)
  const {delta}=await operator(['Delta',a.file,a.sha256,b.file,b.sha256],offline)
  assert.deepEqual(delta.records,{added:0,changed:1,removed:0})
  assert.equal(delta.objects.changed,0)
  assert(!JSON.stringify(a).includes(uid))
  const path=join(directory,a.file),blob=await readFile(path)
  assert(!blob.includes('Synthetic trip')&&!blob.includes(uid))
  const {rows,storage,db}=setup()
  const binding=digest('synthetic destination')
  let interrupt=true
  const target={store:db,get:k=>storage.get(k),create(k,v){
    assert(!storage.has(k))
    storage.set(k,v)
    if(interrupt)throw Error('INTERRUPTED')
  },inventory:()=>({binding,purpose:'production-candidate',private:true,exclusive:true,
    rows:[...rows.keys()],objects:[...storage.keys()]})}
  const {file,status,sha256,...receipt}=a
  const approval={action:'RESTORE_CLOSED_CANDIDATE',sha256,receipt,binding,admin:uid}
  const restore=(extra={})=>restoreCandidate({path,password,approval:{...approval,...extra}},target)
  await assert.rejects(restore({admin:randomUUID()}),/ADMIN_MISMATCH/)
  await assert.rejects(restore({binding:digest('other')}),/CLOSED_TARGET/)
  assert.equal(rows.size+storage.size,0)
  await assert.rejects(restore(),/INTERRUPTED/)
  assert.equal(rows.size,0)
  interrupt=false
  assert.equal((await restore()).status,'closed')
  assert.equal((await restore()).status,'unchanged')
  const p='candidate/'+a.snapshot+'/'
  assert.equal(rows.get(p+'workspace-role:admin').uid,uid)
  assert.equal(rows.get(p+'migration-deletions/'+uid+':removed').updated_at,1)
  assert.equal(rows.get(p+'accounts:'+digest('demo@example.invalid')).pendingActivation,true)
  rows.set(p+'profiles:'+uid,{name:'new'})
  await assert.rejects(restore(),/CLOSED_TARGET/)
  assert.equal(rows.get(p+'profiles:'+uid).name,'new')
  blob[60]^=1
  await writeFile(path,blob)
  await assert.rejects(operator(verify,offline),/ARCHIVE_MISMATCH/)
  await assert.rejects(operator(['Verify',a.file,digest(blob)],offline))
})

import {projection,copy,provision} from '../server/yandex/direct.mjs'
test('direct copy keeps identity, defers privilege, verifies bytes and reuses only identical rows',async()=>{
  const send=fixture()
  const plan=await projection(key,(url,init)=>url.pathname.endsWith('/admins')
    ?Response.json([{user_id:uid}],{headers:{'content-range':'0-0/1'}}):send(url,init))
  const {db,rows,storage}=setup(),log=()=>{}
  const target={store:db,read:k=>storage.get(k)??null,create:(k,b)=>storage.set(k,b),
    count:s=>[...rows.keys()].filter(k=>k.startsWith('candidate/'+s+'/')).length}
  const result=await copy(plan,target,log)
  assert.deepEqual(await copy(plan,target,log),result)
  assert.equal(result.accounts,1)
  assert.equal(result.records,3)
  assert.equal(storage.size,1)
  const prefix='candidate/'+plan.snapshot+'/'
  assert.equal(rows.get(prefix+'pending-role:admin').uid,uid)
  assert.equal(rows.has(prefix+'workspace-role:admin'),false)
  assert.equal(rows.has(prefix+'migration-archive:source'),false)
  const {production}=await import('../server/yandex/production.mjs')
  const handle=production(db,{PROD_SNAPSHOT:plan.snapshot,PROD_BUCKET:'sh-prod-00000000000000',
    PROD_SENDER:'noreply@svoimhodom.online'},()=>assert.fail('unexpected external call'))
  const event={path:'/v1/trips',httpMethod:'POST',body:'{}'}
  assert.equal((await handle(event)).statusCode,429)
  assert.equal((await handle({...event,headers:{origin:'https://svoimhodom.online'}})).statusCode,401)
  storage.set([...storage.keys()][0],Buffer.from('bad'))
  await assert.rejects(copy(plan,target,log),/FILE_MISMATCH/)
  await assert.rejects(provision({cloud:'synthetic1234',name:'sh-test-old'}),/WRONG_CLOUD/)
})
