import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {digest} from '../server/yandex/sync.mjs'
import {projectionHash,reversePlan} from '../server/yandex/return-dry-run.mjs'
import {scenario} from './return-fixture.mjs'
import {compile,inventory,publish,verifyArchive,readObjects,readRows,capture} from '../server/yandex/readonly/export.mjs'
import {stageSnapshot} from '../server/yandex/stage.mjs'
import {prepareCandidate} from '../server/yandex/candidate.mjs'

test('verified legacy snapshot stages both ACL indexes with original UUIDs and refuses conflicting grants',async()=>{
  const {args,guest,trash,owner,T,outsider}=await scenario()
  const {records,profiles,trip_members}=args.baseline
  const users=args.review.identities.filter(u=>args.baseline.users.includes(u.id)).map(u=>({...u,email_confirmed_at:'2026-01-01'}))
  const history={trip_members,admins:[],support_messages:[],visits:[],support_grants:[],support_access_log:[],shares:[]}
  const archive=Buffer.from(JSON.stringify({format:'source-projection-v1',users,profiles,records,objects:[],history}))
  const source={records,profiles,users,trip_members,archive,files:new Map(),historyCounts:Object.fromEntries(Object.entries(history).map(([k,v])=>[k,v.length]))}
  const db=new Map(),files=new Map()
  const store=run=>run({get:(s,k)=>db.get(s+':'+k),put:(s,k,v)=>db.set(s+':'+k,v)})
  const objects=(m,k,v)=>m==='PUT'?files.set(k,v):files.get(k)
  const {id}=await stageSnapshot(source,store,objects)
  await prepareCandidate(id,store,objects)
  for(const m of trip_members){
    const p='candidate/'+id+'/'
    assert.equal(db.get(p+'members/'+m.trip_id+':'+m.user_id).role,m.role)
    assert.equal(db.get(p+'shared/'+m.user_id+':'+m.trip_id).id,m.trip_id)
  }
  const plan=await reversePlan(args)
  assert(!plan.restored.trip_members.some(m=>m.user_id===outsider))
  const change=async fn=>{
    const rows=structuredClone(args.rows)
    fn(rows)
    await assert.rejects(reversePlan({...args,rows}))
  }
  await change(rows=>{rows.get('members/'+trash+':'+guest).role='editor'})
  await change(rows=>rows.delete('withdrawn/'+T+':'+outsider))
  const orig=trip_members[0]
  for(const patch of [{owner_id:guest},{user_id:owner},{role:'admin'},{revoked_at:null},{trip_id:randomUUID()}]){
    await assert.rejects(stageSnapshot({...source,archive:undefined,trip_members:[{...orig,...patch}]},store,objects))
  }
})

test('read-only YDB pages, versioned GET, independent digest and encrypted no-overwrite archive',async t=>{
  const {args}=await scenario()
  const bindings=args.review.identities.map(({id,email})=>({id,emailHash:digest(email)}))
  const opts={...args,bindings,admins:args.review.admins,revision:digest('frozen'),frozen:true,bucket:'test-only'}
  const raw=[...args.rows].map(([key,value])=>{
    const [scope_id,row_id]=key.split(':')
    return {scope_id,row_id,...(scope_id==='accounts'?{uid:value.uid,email:value.email,generation:String(value.generation)}:
      {safe_data:scope_id==='sessions'?null:JSON.stringify(value)})}
  }).sort((a,b)=>a.scope_id===b.scope_id?(a.row_id<b.row_id?-1:1):a.scope_id<b.scope_id?-1:1)
  const sql=async(parts,s,again,k)=>{
    assert.match(parts.join(''),/^SELECT /)
    if(parts[0].includes('COUNT'))return [[{n:BigInt(raw.length)}]]
    return [raw.filter(r=>r.scope_id>s||r.scope_id===s&&r.row_id>k).slice(0,5)]
  }
  const data=await readRows(sql,bindings)
  const [[key,bytes]]=args.objects
  const send=async(url,init)=>{
    assert.equal(init.method,'GET')
    assert.equal(init.redirect,'error')
    if(url.includes('?'))return new Response('<ListBucketResult><Prefix>attachments/</Prefix><KeyCount>1</KeyCount><IsTruncated>false</IsTruncated><Contents><Key>attachments/'+key+'</Key><Size>'+bytes.length+'</Size><ETag>&quot;x&quot;</ETag></Contents></ListBucketResult>')
    return new Response(bytes,{headers:{etag:'"x"','x-amz-version-id':'v1'}})
  }
  const files=await readObjects(opts.bucket,'synthetic',send)
  const approved=projectionHash(inventory(data,files,opts))
  const result=await compile(data,files,opts,approved)
  await assert.rejects(compile(data,{...files,versions:{[key]:'v2'}},opts,approved))
  await assert.rejects(capture({...opts,frozen:false},{token:'invalid'}),/SOURCE_REQUIRED/)
  const dir=await mkdtemp(join(tmpdir(),'sh-return-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'backup'),secret=randomBytes(32)
  const receipt=await publish(path,secret,result)
  await assert.rejects(publish(path,secret,result),{code:'EEXIST'})
  const body=await verifyArchive(path,secret,approved,receipt.plan)
  assert.equal(projectionHash(body.changes),receipt.delta)
  assert(body.changes.some(c=>c.table==='trip_members'&&c.before&&!c.after))
  const json=Buffer.from(body.copy,'base64').toString()
  assert(!/verifier|password|salt|sessionToken|owner@example/.test(json))
  const blob=await readFile(path)
  assert.equal(digest(blob),receipt.sha256)
  await assert.rejects(verifyArchive(path,randomBytes(32),approved,receipt.plan))
  blob[42]^=1
  await writeFile(path,blob)
  await assert.rejects(verifyArchive(path,secret,approved,receipt.plan))
})
