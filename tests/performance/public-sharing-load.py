#!/usr/bin/env python3
"""Disposable DB-only before/after benchmark. Never accepts production DSNs.
Official postgres container public-v2-qa only; baseline disables guards ONLY in
benchmark_baseline, not in application/release paths. No readiness test seam in app.
"""
import subprocess,pathlib,json,re,time,threading,statistics,math,os
ROOT=pathlib.Path(__file__).resolve().parents[2]
CONTAINER='public-v2-qa'
OUT=ROOT/'docs/performance/public-sharing-load.json'
def run(args,**kw):return subprocess.run(args,capture_output=True,text=True,check=True,**kw).stdout

def sql(q,db='postgres'):
 return run(['docker','exec','-i',CONTAINER,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],input=q).strip()
def file_sql(p,db):sql(pathlib.Path(p).read_text(),db)
def cpu():
 s=run(['docker','exec',CONTAINER,'cat','/sys/fs/cgroup/cpu.stat'])
 return int(re.search(r'usage_usec (\d+)',s)[1])
for db in ['benchmark_baseline','benchmark_protected']:
 sql(f'drop database if exists {db};create database {db};')
 file_sql(ROOT/'tests/fixtures/public-share-baseline.sql',db)
 file_sql(ROOT/'tests/fixtures/public-share-event-baseline.sql',db)
 file_sql(ROOT/'supabase/migrations/20261116_event_members.sql',db)
 s=(ROOT/'supabase/migrations/20261210054809_participant_profiles.sql').read_text();sql(s[s.index('-- Update existing guarded RPCs'):],db)
 for name in ['20261213101920_public_share_v2_closed','20261213102008_neutral_invitation_previews','20261213110846_irreversible_public_programs']:
  file_sql(ROOT/f'supabase/migrations/{name}.sql',db)
 # Representative indexes are identical in both benchmark databases, not migrations.
 sql('create unique index bench_records_pk on public.records(user_id,id);create index bench_records_scope on public.records(user_id,trip_id,kind);',db)
 if db=='benchmark_baseline':
  sql("""do $$begin if current_database()<>'benchmark_baseline' then raise exception 'not a benchmark DB';end if;end$$;
  alter table public.records disable trigger public_program_records_lock;
  alter table public.records disable trigger public_program_records_change;
  alter table public.records disable trigger public_program_records_truncate;
  alter table public.planning_orders disable trigger public_program_orders_lock;
  alter table public.planning_orders disable trigger public_program_orders_change;
  alter table public.planning_orders disable trigger public_program_orders_truncate;
  create or replace function private.public_share_ready() returns boolean language sql stable set search_path='' as $$select enabled from private.public_program_control where singleton$$;
  update private.public_program_control set enabled=true;
  """,db)
 else:sql("select public.public_share_emergency_v2('prepare_enable');select public.public_share_emergency_v2('enable');",db)
 sql("""insert into public.records(user_id,id,trip_id,kind,data)
 select ('80000000-0000-0000-0000-'||lpad(u::text,12,'0'))::uuid,'bench-'||u,'bench-'||u,'trip',jsonb_build_object('startDate','2030-06-01') from generate_series(1,51) u;
 insert into public.records(user_id,id,trip_id,kind,data)
 select ('80000000-0000-0000-0000-'||lpad(u::text,12,'0'))::uuid,'event-'||e,'bench-'||u,'item',jsonb_build_object('tripId','bench-'||u,'category','flight','startDate','2030-06-01','startTime','10:00')
 from generate_series(1,51) u cross join generate_series(1,100) e;
 insert into public.records(user_id,id,trip_id,kind,data)
 select '80000000-0000-0000-0000-000000000051','event-'||e,'bench-51','item',jsonb_build_object('tripId','bench-51','category','flight','startDate','2030-06-01','startTime','10:00') from generate_series(101,2000)e;
 insert into private.public_program_revisions select ('80000000-0000-0000-0000-'||lpad(u::text,12,'0'))::uuid,'bench-'||u,0 from generate_series(1,51)u;
 create function public.bench_link_cycle(u integer) returns void language plpgsql as $$
 declare own uuid:=('80000000-0000-0000-0000-'||lpad(u::text,12,'0'))::uuid;tr text:='bench-'||u;s jsonb;p jsonb;l jsonb;n text;
 begin
  s:=public.public_share_v2_rpc('source',own,tr);
  n:=rtrim(translate(encode(sha256(gen_random_uuid()::text::bytea),'base64'),'+/','-_'),'=');
  p:=public.public_share_v2_rpc('preview',own,tr,null,n,'bench',repeat('b',43),s->>'source_hash',(s->>'revision')::bigint,(s->>'generation')::bigint);
  l:=public.public_share_v2_rpc('confirm',own,tr,(p->>'id')::uuid);
  if l is null then raise exception 'benchmark issuance failed';end if;
  perform public.public_share_v2_rpc('revoke',own,tr,(l->>'id')::uuid);
 end$$;
 """,db)
# Sampling uses actual timestamps, not an assumed timer period. Approximate wait.
results=[]
workloads={
 'different_trips':"\\set u :client_id + 1\nupdate public.records set data=jsonb_set(data,'{startTime}',to_jsonb(case when data->>'startTime'='10:00' then '11:00' else '10:00' end)) where user_id=('80000000-0000-0000-0000-'||lpad(:u::text,12,'0'))::uuid and id='event-1';",
 'same_trip':"update public.records set data=jsonb_set(data,'{startTime}',to_jsonb(case when data->>'startTime'='10:00' then '11:00' else '10:00' end)) where user_id='80000000-0000-0000-0000-000000000001' and id='event-1';",
 'offline_batch_20':"\\set u :client_id + 1\nupdate public.records set data=jsonb_set(data,'{startTime}',to_jsonb(case when data->>'startTime'='10:00' then '11:00' else '10:00' end)) where user_id=('80000000-0000-0000-0000-'||lpad(:u::text,12,'0'))::uuid and id in (select 'event-'||generate_series(1,20));",
 'add_delete_20':"\\set u :client_id + 1\nbegin;\ninsert into public.records(user_id,id,trip_id,kind,data) select ('80000000-0000-0000-0000-'||lpad(:u::text,12,'0'))::uuid,'temp-'||e,'bench-'||:u,'item',jsonb_build_object('tripId','bench-'||:u,'category','voucher') from generate_series(1,20)e;\ndelete from public.records where user_id=('80000000-0000-0000-0000-'||lpad(:u::text,12,'0'))::uuid and id like 'temp-%';\ncommit;",
 'link_cycle_100':"\\set u :client_id + 1\nselect public.bench_link_cycle(:u);",
 'large_trip_2000_write':"update public.records set data=jsonb_set(data,'{startTime}',to_jsonb(case when data->>'startTime'='10:00' then '11:00' else '10:00' end)) where user_id='80000000-0000-0000-0000-000000000051' and id='event-1';",
 'large_trip_2000_link_cycle':"select public.bench_link_cycle(51);",
}
def percentile(xs,p):return sorted(xs)[max(0,math.ceil(p*len(xs))-1)]
for mode in ['baseline','protected']:
 db='benchmark_'+mode
 for label,script in workloads.items():
  path='/tmp/v2-bench.sql';run(['docker','exec','-i',CONTAINER,'sh','-c','cat > /tmp/v2-bench.sql'],input=script+'\n')
  for clients in [1,5,10,25,50]:
   sql('select pg_stat_reset();',db)
   startcpu=cpu();samples=[];stop=threading.Event()
   def sampler():
    while not stop.is_set():
     started=time.monotonic()
     try:
      data=json.loads(sql("select jsonb_build_object('advisory',count(*) filter(where wait_event='advisory'),'all_locks',count(*) filter(where wait_event_type='Lock')) from pg_stat_activity where datname=current_database() and state='active';",db));samples.append((time.monotonic(),data))
     except Exception:pass
     stop.wait(max(0,.1-(time.monotonic()-started)))
   thread=threading.Thread(target=sampler);thread.start();start=time.monotonic()
   command=['docker','exec',CONTAINER,'pgbench','-h','127.0.0.1','-U','postgres','-d',db,'-n','-c',str(clients),'-j',str(min(clients,4)),'-T',os.environ.get('BENCH_SECONDS','3'),'-l','--log-prefix=/tmp/v2_bench','-f',path]
   p=subprocess.run(command,capture_output=True,text=True);elapsed=time.monotonic()-start;stop.set();thread.join();used=cpu()-startcpu
   log=run(['docker','exec',CONTAINER,'sh','-c','cat /tmp/v2_bench.*; rm /tmp/v2_bench.*'])
   lat=[float(line.split()[2])/1000 for line in log.splitlines() if len(line.split())>=6 and float(line.split()[2])>=0]
   failed=int(re.search(r'number of failed transactions:\s+(\d+)',p.stdout)[1]) if re.search(r'number of failed transactions:\s+(\d+)',p.stdout) else int(p.returncode!=0)
   stat=json.loads(sql("select jsonb_build_object('deadlocks',deadlocks,'block_reads',blks_read,'block_hits',blks_hit,'temp_bytes',temp_bytes,'transactions_rolled_back',xact_rollback) from pg_stat_database where datname=current_database();",db))
   def wait(kind):return sum((samples[i][0]-samples[i-1][0])*samples[i-1][1][kind] for i in range(1,len(samples)))*1000/max(1,len(lat))
   row={'mode':mode,'workload':label,'clients':clients,'transactions':len(lat),'elapsed_s':round(elapsed,4),'mean_ms':round(statistics.mean(lat),3) if lat else None,'p50_ms':round(percentile(lat,.5),3) if lat else None,'p95_ms':round(percentile(lat,.95),3) if lat else None,'p99_ms':round(percentile(lat,.99),3) if lat else None,'tps':round(len(lat)/elapsed,2),'approx_advisory_wait_ms_per_tx':round(wait('advisory'),3),'approx_all_lock_wait_ms_per_tx':round(wait('all_locks'),3),'cpu_ms_per_tx':round(used/1000/max(1,len(lat)),3),'cpu_percent_one_core':round(used/elapsed/10000,2),'failed':failed,'timeouts':len(re.findall('timeout',p.stderr,re.I)),'db':stat,'sampler_intervals':len(samples)}
   results.append(row);OUT.write_text(json.dumps({'method':'DB-only pgbench, nearest-rank percentiles, sampled lock wait, before/after same indexes/projection/RPC; baseline without invalidation guards in disposable benchmark DB only','postgres':run(['docker','exec',CONTAINER,'postgres','--version']).strip(),'seconds_per_case':int(os.environ.get('BENCH_SECONDS','3')),'results':results},indent=2)+'\n')
   print(mode,label,clients,'transactions',len(lat),'p95_ms',row['p95_ms'],'failed',failed,flush=True)
   if p.returncode:print('benchmark subprocess failed',flush=True)
