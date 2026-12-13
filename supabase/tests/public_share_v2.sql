-- Isolated QA only; no real users or tokens. Every mutation rolls back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.check_v2(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
select pg_temp.check_v2(not private.public_share_ready(),'readiness closed by default');
select pg_temp.check_v2(public.public_share_v2_rpc('source','70000000-0000-0000-0000-000000000001','qa-trip') is null,'v2 guard cannot be bypassed');
select pg_temp.check_v2((select bool_and(relrowsecurity) from pg_class where oid in ('private.public_share_v2'::regclass,'private.public_share_previews'::regclass,'private.public_share_rate'::regclass)),'new tables RLS');
select pg_temp.check_v2(not has_table_privilege('anon','private.public_share_v2','SELECT') and not has_table_privilege('authenticated','private.public_share_v2','UPDATE'),'no ordinary table privileges');
select pg_temp.check_v2(not has_function_privilege('anon','public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text,bigint,bigint)','EXECUTE') and not has_function_privilege('authenticated','public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text,bigint,bigint)','EXECUTE') and has_function_privilege('service_role','public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text,bigint,bigint)','EXECUTE'),'RPC only service');
select pg_temp.check_v2((select bool_and(proconfig=array['search_path=""']) from pg_proc where proname in ('public_share_v2_rpc','public_share_rate_v2')),'fixed search_path');
-- Demonstrate direct SELECT/UPDATE failure, not only absence of a client button.
set local role authenticated;
do $$begin
 begin perform * from private.public_share_v2; raise exception 'unexpected access'; exception when insufficient_privilege then null; end;
 begin update private.public_share_v2 set terminal_at=null; raise exception 'unexpected access'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$begin
 begin perform public.public_share_v2_rpc('lookup'); raise exception 'unexpected access'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Use the real, service-only operational activation, never replace readiness.
select pg_temp.check_v2(public.public_share_emergency_v2('prepare_enable'),'prepare');
select pg_temp.check_v2(public.public_share_emergency_v2('enable'),'enable');
insert into public.records(user_id,id,kind,trip_id,data) values
 ('70000000-0000-0000-0000-000000000001','qa-trip','trip','qa-trip','{"title":"PRIVATE_TRIP","notes":"PRIVATE_NOTES","startDate":"2030-06-01"}'),
 ('70000000-0000-0000-0000-000000000001','qa-item','item','qa-trip','{"tripId":"qa-trip","category":"flight","title":"PRIVATE_EVENT","bookingRef":"PRIVATE_PNR","startDate":"2030-06-01","startTime":"10:00","files":["PRIVATE_FILE"]}');
select pg_temp.check_v2(private.public_share_source('70000000-0000-0000-0000-000000000001','qa-trip')::text !~ 'PRIVATE|bookingRef|files|notes','SQL snapshot never returns free text');
select pg_temp.check_v2(private.public_share_source('70000000-0000-0000-0000-000000000002','qa-trip') is null,'stranger cannot get owner snapshot');
do $$declare s jsonb;p jsonb;l jsonb;r jsonb;begin
 s:=public.public_share_v2_rpc('source','70000000-0000-0000-0000-000000000001','qa-trip');
 p:=public.public_share_v2_rpc('preview','70000000-0000-0000-0000-000000000001','qa-trip',null,repeat('a',43),'qa',repeat('b',43),s->>'source_hash',(s->>'revision')::bigint,(s->>'generation')::bigint);
 l:=public.public_share_v2_rpc('confirm','70000000-0000-0000-0000-000000000001','qa-trip',(p->>'id')::uuid);
 perform pg_temp.check_v2((l->>'expires_at')::timestamptz-(l->>'created_at')::timestamptz=interval '168 hours','exact 168h');
 r:=public.public_share_v2_rpc('confirm','70000000-0000-0000-0000-000000000001','qa-trip',(p->>'id')::uuid);
 perform pg_temp.check_v2(r->>'id'=l->>'id','repeat confirm same issue');
 perform public.public_share_v2_rpc('revoke','70000000-0000-0000-0000-000000000001','qa-trip',(l->>'id')::uuid);
 perform pg_temp.check_v2(public.public_share_v2_rpc('confirm','70000000-0000-0000-0000-000000000001','qa-trip',(p->>'id')::uuid) is null,'revoked issue cannot reissue');
 begin update private.public_share_v2 set terminal_at=null,terminal_reason=null where id=(l->>'id')::uuid;raise exception 'unexpected resurrection';exception when raise_exception then if sqlerrm<>'immutable' then raise;end if;end;
 begin update private.public_share_v2 set expires_at=expires_at+interval '1 hour' where id=(l->>'id')::uuid;raise exception 'unexpected extension';exception when raise_exception then if sqlerrm<>'immutable' then raise;end if;end;
end $$;
-- Expired rows are created in the past; no changing time or resetting tombstones.
insert into private.public_share_v2(owner_id,trip_id,preview_id,nonce,kid,dto_digest,source_hash,created_at,expires_at,generation,revision) select '70000000-0000-0000-0000-000000000001','qa-trip',gen_random_uuid(),repeat('c',43),'qa',repeat('d',43),'old',t,t+interval '168 hours',(select generation from private.public_program_control),(select revision from private.public_program_revisions where trip_id='qa-trip') from (select clock_timestamp()-interval '169 hours' t) x;
select pg_temp.check_v2(public.public_share_v2_rpc('lookup',null,null,null,repeat('c',43),'qa') is null,'expired fetch refused');
select pg_temp.check_v2((select terminal_reason='expired' from private.public_share_v2 where nonce=repeat('c',43)),'expiry terminalized');
select pg_temp.check_v2(public.public_share_rate_v2('qa-budget',1) and not public.public_share_rate_v2('qa-budget',1),'durable rate budget');
-- clock_timestamp calls differ, so use a single timestamp for exact CHECK below.
rollback;
