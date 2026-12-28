// Only our own empty PostgreSQL instance. No TCP, external URI or inherited credentials.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const {Client}=createRequire(import.meta.url)('pg')
const base=mkdtempSync('/tmp/sh43-pg-')
const env={PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:base}
const bin=(name,...args)=>execFileSync(resolve(process.env.PG_BINDIR,name),args,{env,stdio:'pipe',timeout:45000})
const ctl=(...args)=>bin('pg_ctl','-D',base+'/data','-w',...args)
const sql=path=>readFileSync(path,'utf8')
async function connect(){
  const db=new Client({host:base,port:5432,database:'postgres',user:'rehearsal',ssl:false,connectionTimeoutMillis:3000})
  await db.connect()
  return db
}
async function run(){
  bin('initdb','--no-locale','-E','UTF8','-D',base+'/data','-U','rehearsal','--auth-local=trust','--auth-host=reject')
  ctl('start','-l',base+'/log','-o',"-c listen_addresses='' -c unix_socket_directories="+base+" -c unix_socket_permissions=0700")
  try{
    const db=await connect()
    try{
      const info=await db.query('select version(),inet_server_addr() as address')
      assert.equal(info.rows[0].address,null)
      console.log(info.rows[0].version.split(',')[0])
      await db.query(sql('tests/return-bootstrap.sql'))
      const paths=readdirSync('supabase/migrations').filter(p=>p.endsWith('.sql')).sort()
      for(const path of paths)await db.query(sql('supabase/migrations/'+path))
      console.log('PASS repository migrations',paths.length)
      await exercise(db)
    }finally{await db.end()}
  }finally{ctl('stop','-m','fast')}
}
import {scenario} from './return-fixture.mjs'
import {reversePlan,readCopy,projectionHash} from '../server/yandex/return-dry-run.mjs'
import {isDeepStrictEqual} from 'node:util'
import {randomBytes} from 'node:crypto'
import {publish,verifyArchive} from '../server/yandex/readonly/export.mjs'

// Relational mapping is fixed here. No identifiers or SQL supplied by the archive.
function layout({restored:r,files,recovery,manifest},expected){
  const w=r.workspace,byUser=new Map(r.profiles.map(p=>[p.user_id,p.name]))
  const tables=[]
  function table(name,fields,rows,generated=false){
    const columns=fields.split(' ')
    tables.push({name,columns,generated,values:rows.map(row=>columns.map(k=>row[k]))})
  }
  table('auth.users','id email created_at raw_user_meta_data',w.accounts.map(a=>({...a,raw_user_meta_data:{name:byUser.get(a.id)}})))
  table('profiles','user_id name',r.profiles,true) // auth.users trigger
  // Load admins last so the order trigger cannot manufacture notifications.
  table('planning_orders','id customer_id details status planner_id trip_id delivered_at created_at updated_at',w.orders)
  table('planning_comments','id order_id admin_id body created_at',w.comments)
  table('planning_notifications','recipient_id order_id kind read_at created_at',w.notifications)
  table('records','user_id id kind data trip_id deleted updated_at',r.records)
  table('trip_members','owner_id trip_id user_id role joined_at',r.trip_members.map(m=>({...m,joined_at:new Date(m.joined_at??w.cutoff).toISOString()})))
  table('event_members','owner_id item_id user_id',w.events.filter(m=>m.active))
  table('storage.objects','bucket_id name bytes sha256',r.objects.map(o=>({
    bucket_id:'files',name:o.path,bytes:Buffer.from(files.get(o.path),'base64'),sha256:o.sha256
  })))
  table('admins','user_id',w.admins.map(user_id=>({user_id})))
  // Source message IDs are only unique per thread. Retain originals in recovery.workspace.
  table('support_messages','user_id text created_at from_admin read_at',[...w.messages].sort((a,b)=>a.id-b.id))
  table('support_access_log','user_id admin_id at',w.audit.filter(e=>e.kind==='view').map(e=>({...e,admin_id:e.actor})))
  // The older support RPC returns broader data. Consent cannot cross that boundary.
  table('support_grants','user_id',[])
  table('shares','user_id',[])
  table('trip_invites','owner_id',[])
  table('event_invites','owner_id',[])
  table('recovery.workspace','id payload',[{id:true,payload:w}])
  table('recovery.journals','uid device payload digest',recovery.map(({payload,sha256})=>({...payload,payload,digest:sha256})))
  table('recovery.jobs','key uid device seq payload',recovery.flatMap(({payload:p})=>p.jobs.map(j=>({...j,uid:p.uid,device:p.device,payload:j}))))
  table('recovery.receipt','id digest manifest',[{id:true,digest:expected,manifest}])
  return tables
}

async function verify(db,tables){
  const sorted=rows=>rows.map(row=>projectionHash(row)).sort()
  for(const {name,columns,values} of tables){
    const read=await db.query({text:'select '+columns.join(',')+' from '+name,rowMode:'array'})
    const actual=read.rows.map(row=>row.map((value,i)=>{
      if(value instanceof Date)return value.toISOString()
      if(value!==null&&read.fields[i].dataTypeID===20)return Number(value)
      return value
    }))
    if(!isDeepStrictEqual(sorted(actual),sorted(values)))throw Error('DRIFT '+name)
  }
}

// Cover destination-generated IDs, timestamps and defaults as well as mapped fields.
async function fingerprint(db,tables){
  const result=[]
  for(const {name} of tables){
    if(name==='recovery.receipt')continue
    const rows=await db.query("select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') as h from "+name+" t order by h")
    result.push([name,rows.rows.map(r=>r.h)])
  }
  return projectionHash(result)
}

async function restore(db,bytes,expected,interrupt=false){
  const {workspace}=await readCopy(bytes,expected)
  assert(workspace)
  const data=JSON.parse(bytes.toString('utf8'))
  data.files=new Map(data.files)
  const tables=layout(data,expected)
  await db.query('begin isolation level serializable')
  try{
    await db.query('lock table recovery.receipt in access exclusive mode')
    const done=(await db.query('select * from recovery.receipt')).rowCount
    if(!done){
      for(const {name} of tables)if((await db.query('select 1 from '+name+' limit 1')).rowCount)throw Error('NONEMPTY_TARGET')
      for(const {name,columns,values,generated} of tables){
        if(generated)continue
        const args=columns.map((_,i)=>'$'+(i+1)).join(',')
        for(const row of values)await db.query('insert into '+name+' ('+columns.join(',')+') values ('+args+')',row)
        // Inject a real database constraint failure after data, roles, bytes and jobs.
        if(interrupt&&name==='recovery.jobs')await db.query('insert into recovery.jobs select * from recovery.jobs')
      }
    }
    await verify(db,tables)
    const hash=await fingerprint(db,tables)
    if(!done)await db.query('update recovery.receipt set target_hash=$1',[hash])
    else if((await db.query('select target_hash from recovery.receipt')).rows[0].target_hash!==hash)throw Error('TARGET_CHANGED')
    await db.query('commit')
    return done?'unchanged':'restored'
  }catch(e){await db.query('rollback');throw e}
}

async function rights(db,s){
  const {owner,admin,guest,outsider,T,E,F,order,delivered,bytes,trash}=s
  const select=async(sql,args=[])=>(await db.query(sql,args)).rows
  async function as(uid,fn){
    await db.query('begin')
    try{
      await db.query('set local role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,true)",[uid])
      const [who]=await select('select current_user as role, auth.uid() as uid')
      assert.equal(who.role,'authenticated')
      assert.equal(who.uid,uid)
      await fn()
    }finally{await db.query('rollback')}
  }
  await as(guest,async()=>{
    const [membership]=await select('select * from trip_members')
    assert.equal(membership.trip_id,trash)
    assert.equal(membership.role,'viewer')
    assert.equal(membership.joined_at.toISOString(),'2026-01-01T00:00:00.000Z')
    assert.deepEqual((await select('select id from records')).map(r=>r.id).sort(),[E,F].sort())
    const files=await select('select bytes from storage.objects')
    assert.equal(files.length,1)
    assert(files[0].bytes.equals(bytes))
    assert.equal((await db.query('update records set updated_at=9')).rowCount,0)
    assert.equal((await select('select * from planning_orders')).length,0)
    assert.equal((await select('select * from support_messages')).length,0)
  })
  await as(outsider,async()=>{
    for(const name of ['records','storage.objects','event_members','trip_members','planning_orders',
      'planning_comments','planning_notifications','support_grants','support_messages','support_access_log','admins']){
      assert.equal((await select('select * from '+name)).length,0)
    }
    assert.equal((await select('select is_admin() as allowed'))[0].allowed,false)
  })
  for(const q of ['select * from recovery.journals','select * from recovery.workspace',
    'insert into admins values(auth.uid())',"insert into support_messages(text,from_admin) values('test',true)"]){
    await assert.rejects(as(outsider,()=>select(q)),{code:'42501'})
  }
  await as(owner,async()=>{
    assert.equal((await select('select * from support_messages')).length,2)
    assert.equal((await select('select * from support_access_log')).length,1)
    assert.equal((await select('select * from planning_comments')).length,0)
    assert.equal((await select('select * from planning_notifications')).length,1)
    assert.equal((await select('select id from planning_orders')).length,2)
    const linked=await select('select trip_id from planning_orders where id=$1',[order])
    assert.equal(linked[0].trip_id,delivered)
    const trips=await select("select id,data from records where kind='trip'")
    assert.deepEqual(trips.map(t=>t.id).sort(),[T,trash,delivered].sort())
    assert(trips.find(t=>t.id===trash).data.trashedAt)
    assert.equal(trips.find(t=>t.id===T).data.budget,145)
    assert.equal((await db.query('update records set updated_at=9 where id=$1',[delivered])).rowCount,1)
  })
  await as(admin,async()=>{
    assert.equal((await select('select is_admin() as yes'))[0].yes,true)
    assert.equal((await select('select * from planning_comments')).length,1)
    assert.equal((await select('select * from planning_notifications')).length,2)
    assert.equal((await select('select * from records where user_id=$1',[owner])).length,0)
  })
  for(const uid of [owner,guest])await assert.rejects(as(admin,()=>select('select * from admin_user_records($1)',[uid])),/no access/)
  console.log('PASS legacy viewer, removed editor, RLS four identities, event file, revoked guest, private draft, delivered editor, support and closed journals')
}

async function exercise(db){
  await db.query(sql('tests/return-target.sql'))
  const s=await scenario()
  const plan=await reversePlan(s.args)
  const archive=base+'/synthetic.aead',secret=randomBytes(32),expected=plan.sha256
  await publish(archive,secret,{plan,manifest:plan.manifest})
  const checked=await verifyArchive(archive,secret,projectionHash(plan.manifest),expected)
  const bytes=Buffer.from(checked.copy,'base64')
  console.log('PASS authenticated archive readback before PostgreSQL transaction')
  const bad=JSON.parse(bytes)
  bad.files[0][1]='AAAAAA=='
  await assert.rejects(restore(db,Buffer.from(JSON.stringify(bad)),expected),/FILE_MISMATCH/)
  await assert.rejects(restore(db,bytes,'incorrect'),/HASH_MISMATCH/)
  await assert.rejects(restore(db,bytes,expected,true),{code:'23505'})
  for(const t of layout({...bad,files:new Map(bad.files)},expected)){
    assert.equal((await db.query('select * from '+t.name)).rowCount,0)
  }
  console.log('PASS bad bytes, wrong digest, late unique violation and empty destination after rollback')
  assert.equal(await restore(db,bytes,expected),'restored')
  const reader=await connect()
  try{
    assert.equal(await restore(reader,bytes,expected),'unchanged')
    console.log('PASS independent readback and repeat without duplicates, 4 users, 2 orders, 1 object, 1 job')
    await rights(reader,s)
    await reader.query("update trip_members set role='viewer'")
    await assert.rejects(restore(reader,bytes,expected),/DRIFT trip_members/)
    assert.equal((await reader.query('select role from trip_members')).rows[0].role,'viewer')
    await reader.query("update trip_members set role='editor',joined_at='2000-01-01'")
    await assert.rejects(restore(reader,bytes,expected),/DRIFT trip_members/)
    console.log('PASS divergent target rejected without overwrite')
  }finally{await reader.end()}
}

try{await run()}catch(e){
  if(e.stderr)console.error(String(e.stderr).slice(-480))
  console.error('Synthetic PostgreSQL check failed',e.code,e.position,e.stack?.match(/return-[\w-]+\.mjs:\d+/)?.[0])
  if(/^DRIFT [a-z._]+$/.test(e.message))console.error(e.message)
  process.exitCode=1
}finally{rmSync(base,{recursive:true,force:true})}
