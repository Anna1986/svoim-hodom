// Local only. DDL is executable code. Accept exactly the independently reviewed inventory.
import {readFileSync} from "node:fs"
import {createRequire} from "node:module"
import {createHash} from 'node:crypto'
import {scenario} from './return-fixture.mjs'
import {layout} from './return-layout.mjs'
import {reversePlan,restoreCopy} from '../server/yandex/return-dry-run.mjs'

const pin='fd475a37b04c5743b8490993ba73e3bf7fc4cc3d63169ada51a8f36efc41b223'
const quote=s=>'"'+s.replaceAll('"','""')+'"'
const literal=s=>"'"+s.replaceAll("'","''")+"'"
const roles=['authenticated','anon','service_role','supabase_auth_admin','supabase_storage_admin','supabase_admin','dashboard_user']
const check=(expr,label)=>"do $$begin if ("+expr+") is not true then raise exception 'CHECK_"+label+"'; end if; end$$;"
function privileges(type,target,acl,letters){
  const sql=['revoke all on '+type+' '+target+' from public;']
  for(const item of acl.slice(1,-1).split(',').filter(Boolean)){
    const match=/^(\w*)=([a-zA-Z*]*)\/\w+$/.exec(item)
    if(!match)throw Error('ACL_FORMAT')
    for(const [,key,opt] of match[2].matchAll(/([a-zA-Z])(\*?)/g)){
      if(!letters[key])throw Error('ACL_KIND')
      sql.push('grant '+letters[key]+' on '+type+' '+target+' to '+(match[1]?quote(match[1]):'public')+(opt?' with grant option':'')+';')
    }
  }
  return sql
}

function schema(d){
  const sql=['set check_function_bodies=off;',...roles.map(r=>'create role '+quote(r)+' nologin;')]
  for(const s of d.schemas){
    const name=quote(s.nspname)
    sql.push((s.nspname==='public'?'alter schema '+name+' owner to ':'create schema '+name+' authorization ')+quote(s.owner)+';',
      ...privileges('schema',name,s.acl,{U:'usage',C:'create'}))
  }
  // Managed helpers and keys outside the application inventory are simulated.
  sql.push(`create type storage.buckettype as enum ('STANDARD');
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function storage.foldername(text) returns text[] language sql immutable as
    $$ select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
    create function storage.filename(text) returns text language sql immutable as
    $$ select split_part($1,'/',-1) $$;`)
  const tables=new Map()
  for(const c of d.columns){
    const name=quote(c.schema_name)+'.'+quote(c.relname)
    if(!tables.has(name))tables.set(name,[])
    let field=quote(c.attname)+' '+c.type
    if(c.identity_kind){
      const seq=d.sequences.find(s=>s.sequencename===c.relname+'_'+c.attname+'_seq')
      if(c.identity_kind!=='a'||seq.cycle||seq.sequenceowner!=='postgres')throw Error('IDENTITY')
      field+=' generated always as identity (start '+seq.start_value+' increment '+seq.increment_by+
        ' minvalue '+seq.min_value+' maxvalue '+seq.max_value+' cache '+seq.cache_size+')'
    }else if(c.generated_kind)field+=' generated always as ('+c.default_or_generated+') stored'
    else if(c.default_or_generated!=null)field+=' default '+c.default_or_generated
    tables.get(name).push(field+(c.not_null?' not null':''))
  }
  for(const [name,fields] of tables)sql.push('create table '+name+' ('+fields.join(',')+');')
  sql.push('alter table auth.users add primary key(id); alter table storage.objects enable row level security;')
  for(const r of d.relations){
    const name=quote(r.schema_name)+'.'+quote(r.relname)
    if(r.relkind==='S'){
      sql.push(...privileges('sequence',name,r.acl,{r:'select',w:'update',U:'usage'}))
      continue
    }
    sql.push('alter table '+name+' owner to '+quote(r.owner)+';')
    if(r.relrowsecurity)sql.push('alter table '+name+' enable row level security;')
    if(r.relforcerowsecurity)sql.push('alter table '+name+' force row level security;')
  }
  for(const f of d.functions){
    const name=quote(f.schema)+'.'+quote(f.proname)+'('+f.args+')'
    sql.push(f.ddl+';','alter function '+name+' owner to postgres;',...privileges('function',name,f.acl,{X:'execute'}))
  }
  sql.push('set check_function_bodies=on;')
  for(const c of [...d.constraints].sort((a,b)=>Number(a.type==='f')-Number(b.type==='f')))
    sql.push('alter table '+quote(c.schema_name)+'.'+quote(c.relation)+' add constraint '+quote(c.name)+' '+c.definition+';')
  for(const i of d.indexes){
    if(!i.indisvalid)throw Error('INDEX')
    if(!d.constraints.some(c=>['p','u'].includes(c.type)&&c.name===i.index_name&&c.relation===i.relation))sql.push(i.ddl+';')
  }
  for(const t of d.triggers){
    if(t.tgenabled!=='O')throw Error('TRIGGER')
    sql.push(t.ddl+';')
  }
  for(const p of d.policies)sql.push('create policy '+quote(p.policyname)+' on '+quote(p.schemaname)+'.'+quote(p.tablename)+
    ' as '+p.permissive+' for '+p.cmd+' to '+p.roles.slice(1,-1).split(',').map(quote).join(',')+
    (p.qual?' using ('+p.qual+')':'')+(p.with_check?' with check ('+p.with_check+')':'')+';')
  for(const g of d.table_grants)sql.push('grant '+g.privilege_type+' on '+quote(g.table_schema)+'.'+quote(g.table_name)+
    ' to '+quote(g.grantee)+(g.is_grantable==='YES'?' with grant option':'')+';')
  return sql
}

async function exercise(){
  const s=await scenario(),plan=await reversePlan(s.args)
  await restoreCopy(plan,plan.sha256)
  const sql=["set timezone='UTC';","insert into storage.buckets(id,name) values('files','files');"]
  const recovery=readFileSync(new URL('return-target.sql',import.meta.url),'utf8')
  sql.push(recovery.slice(recovery.indexOf('create schema recovery;')))
  const checks=[]
  for(const {name,columns,values,generated} of layout(plan,plan.sha256)){
    const fields=name==='storage.objects'?['bucket_id','name']:columns
    const rows=values.map(row=>Object.fromEntries(fields.map((k,i)=>[k,row[i]])))
    const cols=fields.map(quote).join(',')
    const expected='select '+cols+' from jsonb_populate_recordset(null::'+name+','+literal(JSON.stringify(rows))+'::jsonb)'
    if(!generated)sql.push('insert into '+name+'('+cols+') '+expected+';')
    const actual='select '+cols+' from '+name
    checks.push(check('not exists (('+expected+' except all '+actual+') union all ('+actual+' except all '+expected+'))',name.replaceAll('.','_')))
  }
  sql.push(...checks,check("not exists(select from item_invites)",'links'),
    check("(select count(*) from pg_indexes where schemaname='public')=45",'indexes'),
    check("(select count(*) from pg_policies where schemaname in ('public','storage'))=53",'policies'))
  // Same transaction, two distinct observations. Never grant extra privileges.
  sql.push(check("(select count(*) from pg_constraint where connamespace='public'::regnamespace and contype in ('p','u','c','f'))=66",'constraints'),
    check("(select count(*) from pg_trigger where not tgisinternal)=11",'triggers'),
    check("(select count(*) from pg_proc where pronamespace in ('public'::regnamespace,'private'::regnamespace) and proowner='postgres'::regrole)=44",'functions'))
  const access=[]
  for(const [role,uid] of Object.entries({outsider:s.outsider,guest:s.guest,owner:s.owner,admin:s.admin})){
    access.push('set local role authenticated;', "set local request.jwt.claim.sub="+literal(uid)+';',
      ...["current_user='authenticated'","auth.uid()="+literal(uid),"row_security_active('records')","row_security_active('storage.objects')"].map((expr,i)=>check(expr,role+i)))
    if(role==='outsider'){
      for(const name of ['records','storage.objects','trip_members','support_messages','planning_orders','admins'])
        access.push(check('not exists(select from '+name+')','deny_'+name.replaceAll('.','_')))
      access.push(check("not has_schema_privilege(current_user,'recovery','usage')",'journal'))
    }
    if(role==='guest'){
      access.push(check('exists(select from records where id='+literal(s.E)+')','event'),
        check('exists(select from records where id='+literal(s.F)+')','attachment'),
        check('(select count(*) from storage.objects)=1','file'),
        check('not exists(select from records where id not in ('+[s.E,s.F,s.trash].map(literal).join(',')+'))','scope'),
        "select exists(select from records where id="+literal(s.trash)+") as block_trash;")
    }
    if(role==='owner')access.push(check('(select count(*) from support_messages)=2','thread'),
      check('exists(select from planning_orders where trip_id='+literal(s.delivered)+')','delivery'))
    if(role==='admin')access.push(check('is_admin() and not exists(select from records where user_id='+literal(s.owner)+')','support'))
    access.push('reset role;')
  }
  const start=recovery.indexOf('create function private.return_visible')
  const end=recovery.indexOf('-- Extra source')
  if(start<0||end<=start)throw Error('POLICY_MISSING')
  sql.push(...access,recovery.slice(start,end),...access.map(q=>q.replace('as block_trash','as candidate_leak')))
  // Preserve pre-existing history on a retained target. Never replay a thread-local id as a global key.
  sql.push("savepoint history;",
    "insert into support_messages(id,user_id,text,done_at) overriding system value values(1001,"+literal(s.owner)+",'prior',now());",
    "insert into visits(visitor) values(gen_random_uuid());",
    "select setval(pg_get_serial_sequence('support_messages','id'),(select max(id) from support_messages));",
    "insert into support_messages(user_id,text) values("+literal(s.owner)+",'next');",
    check("exists(select from support_messages where id=1001 and done_at is not null) and exists(select from support_messages where id=1002) and (select count(*) from visits)=1",'history'),
    "rollback to history;")
  sql.push("delete from event_members where user_id="+literal(s.guest)+";",
    "set local role authenticated;", "set local request.jwt.claim.sub="+literal(s.guest)+";",
    check("not exists(select from storage.objects) and not exists(select from records)",'revocation'),
    "reset role;")
  return sql
}

async function run(){
  const bytes=readFileSync(process.argv[2])
  if(createHash('sha256').update(bytes).digest('hex')!==pin)throw Error('UNTRUSTED_CATALOG')
  const ddl=schema(JSON.parse(bytes))
  const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite')
  const db=new PGlite('memory://')
  let blocked=false
  const batch=['begin;',...ddl,...await exercise(),'rollback;']
  let index=0
  try{
    for(const sql of batch){
      const results=await db.exec(sql)
      if(results.some(r=>r.rows.some(row=>row.block_trash===true)))blocked=true
      if(results.some(r=>r.rows.some(row=>row.candidate_leak===true)))throw Error('CHECK_candidate')
      index++
    }
  }catch(e){
    console.error('Failed statement',index,e.code,e.message.match(/CHECK_\w+/)?.[0])
    throw Error('REPLAY_FAILED')
  }finally{await db.close()}
  console.log('PASS isolated catalog, synthetic projection and four SQL identities')
  console.log('PASS candidate restrictions and event revocation')
  if(blocked)throw Error('BLOCK_TRASH')
}
run().catch(e=>{
  console.error(['UNTRUSTED_CATALOG','REPLAY_FAILED','BLOCK_TRASH'].includes(e.message)?e.message:'CATALOG_CHECK_FAILED')
  process.exitCode=1
})
