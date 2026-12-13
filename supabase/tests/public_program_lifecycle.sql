-- Synthetic local DB only. Tests the real installed guards; no readiness override.
\set ON_ERROR_STOP on
begin;
create function pg_temp.check_program(ok boolean,label text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'FAILED: %',label;end if;end$$;
select public.public_share_emergency_v2('prepare_enable');select public.public_share_emergency_v2('enable');
create function pg_temp.issue_program(o uuid,t text) returns jsonb language plpgsql as $$
declare s jsonb;p jsonb;l jsonb;n text;begin
 s:=public.public_share_v2_rpc('source',o,t);n:=rtrim(translate(encode(sha256(gen_random_uuid()::text::bytea),'base64'),'+/','-_'),'=');
 p:=public.public_share_v2_rpc('preview',o,t,null,n,'qa',repeat('b',43),s->>'source_hash',(s->>'revision')::bigint,(s->>'generation')::bigint);
 l:=public.public_share_v2_rpc('confirm',o,t,(p->>'id')::uuid);
 if l is null then raise exception 'fixture issuance failed';end if;return l;
end$$;
create function pg_temp.program_active(l jsonb) returns boolean language sql as $$select public.public_share_v2_rpc('lookup',null,null,null,l->>'nonce',l->>'kid') is not null$$;
insert into auth.users(id,email) values('73000000-0000-0000-0000-000000000001','lifecycle@example.test');
insert into public.records(user_id,id,trip_id,kind,data) values
 ('73000000-0000-0000-0000-000000000001','lifecycle-a','lifecycle-a','trip','{"startDate":"2030-01-01"}'),
 ('73000000-0000-0000-0000-000000000001','lifecycle-b','lifecycle-b','trip','{"startDate":"2030-01-01"}'),
 ('73000000-0000-0000-0000-000000000001','lifecycle-item','lifecycle-a','item','{"tripId":"lifecycle-a","category":"hotel","startDate":"2030-01-01","startTime":"14:00"}');
do $$declare l jsonb; other jsonb;r bigint;o uuid:='73000000-0000-0000-0000-000000000001';begin
 l:=pg_temp.issue_program(o,'lifecycle-a');select revision into r from private.public_program_revisions where owner_id=o and trip_id='lifecycle-a';
 update public.records set data=data||'{"notes":"PRIVATE_NOTE","bookingRef":"PRIVATE_PNR","ownerName":"PRIVATE_NAME","place":"PRIVATE_PLACE","future":{"secret":"PRIVATE_FUTURE"},"ticketPrice":{"amountMinor":12345,"currency":"USD"},"endTime":"15:00"}' where user_id=o and id='lifecycle-item';
 -- endTime of a hotel without checkout date contributes nothing to the DTO.
 perform pg_temp.check_program(pg_temp.program_active(l),'private and unused fields preserve link');
 perform pg_temp.check_program((select revision=r from private.public_program_revisions where owner_id=o and trip_id='lifecycle-a'),'private fields preserve revision');
 begin
  update public.records set data=jsonb_set(data,'{startTime}','"16:00"') where user_id=o and id='lifecycle-item';
  raise exception 'expected rollback';
 exception when raise_exception then if sqlerrm<>'expected rollback' then raise;end if;end;
 perform pg_temp.check_program(pg_temp.program_active(l),'rollback restores record and link flags');
 update public.records set data=jsonb_set(data,'{startTime}','"16:00"') where user_id=o and id='lifecycle-item';
 update public.records set data=jsonb_set(data,'{startTime}','"14:00"') where user_id=o and id='lifecycle-item';
 perform pg_temp.check_program(not pg_temp.program_active(l),'A-B-A no fetch same transaction irreversibly closes');
 l:=pg_temp.issue_program(o,'lifecycle-a');other:=pg_temp.issue_program(o,'lifecycle-b');
 update public.records set trip_id='lifecycle-b',data=jsonb_set(data,'{tripId}','"lifecycle-b"') where user_id=o and id='lifecycle-item';
 perform pg_temp.check_program(not pg_temp.program_active(l) and not pg_temp.program_active(other),'moving event closes both scopes');
 l:=pg_temp.issue_program(o,'lifecycle-b');
 delete from public.records where user_id=o and id='lifecycle-item';
 insert into public.records(user_id,id,trip_id,kind,data) values(o,'lifecycle-item','lifecycle-b','item','{"tripId":"lifecycle-b","category":"hotel","startDate":"2030-01-01","startTime":"14:00"}');
 perform pg_temp.check_program(not pg_temp.program_active(l),'delete-reinsert same id never resurrects');
 l:=pg_temp.issue_program(o,'lifecycle-b');
 update public.records set data=data||'{"trashedAt":123}' where user_id=o and id='lifecycle-b';
 update public.records set data=data-'trashedAt' where user_id=o and id='lifecycle-b';
 perform pg_temp.check_program(not pg_temp.program_active(l),'trash-restore without fetch never resurrects');
 l:=pg_temp.issue_program(o,'lifecycle-b');
 update public.records set deleted=true where user_id=o and id='lifecycle-b';
 update public.records set deleted=false where user_id=o and id='lifecycle-b';
 perform pg_temp.check_program(not pg_temp.program_active(l),'soft delete restore never resurrects');
 l:=pg_temp.issue_program(o,'lifecycle-a');
 perform public.public_share_emergency_v2('disable');perform pg_temp.check_program(not private.public_share_ready(),'kill disables DB contract');
 perform pg_temp.check_program(not public.public_share_emergency_v2('enable'),'cannot re-enable without terminalization preparation');
 perform public.public_share_emergency_v2('prepare_enable');perform public.public_share_emergency_v2('enable');
 perform pg_temp.check_program(not pg_temp.program_active(l),'emergency restart burns previous generation');
end$$;
-- Missing/disabled guards make readiness fail closed, without changing its code.
alter table public.records disable trigger public_program_records_change;
select pg_temp.check_program(not private.public_share_ready(),'disabled trigger detected');
alter table public.records enable trigger public_program_records_change;
select pg_temp.check_program(private.public_share_ready(),'unchanged installed guard ready again');
-- Projection fault: user edit survives, all public links close. Roll back fixture only.
create function pg_temp.break_fragment(r public.records) returns jsonb language plpgsql as $$begin raise exception 'synthetic projection fault';end$$;
do $$declare original text;l jsonb;begin
 l:=pg_temp.issue_program('73000000-0000-0000-0000-000000000001','lifecycle-b');
 select pg_get_functiondef('private.public_program_fragment(public.records)'::regprocedure) into original;
 execute 'create or replace function private.public_program_fragment(r public.records) returns jsonb language plpgsql immutable set search_path='''' as $fault$begin raise exception ''synthetic projection fault'';end$fault$';
 update public.records set data=data||'{"notes":"SAVED_DURING_FAULT"}' where id='lifecycle-b' and user_id='73000000-0000-0000-0000-000000000001';
 perform pg_temp.check_program((select data->>'notes'='SAVED_DURING_FAULT' from public.records where id='lifecycle-b' and user_id='73000000-0000-0000-0000-000000000001'),'projection error preserves user edit');
 perform pg_temp.check_program((select terminal_at is not null from private.public_share_v2 where id=(l->>'id')::uuid),'projection error closes access');
 execute original;
 perform public.public_share_emergency_v2('prepare_enable');perform public.public_share_emergency_v2('enable');
 perform pg_temp.check_program(not pg_temp.program_active(l),'repair cannot restore link burned during error');
end$$;
-- If closing access fails, the whole record update must roll back.
create function pg_temp.fail_terminalization() returns trigger language plpgsql as $$begin raise exception 'synthetic close failure';end$$;
create trigger qa_close_failure before update on private.public_share_v2 for each row execute function pg_temp.fail_terminalization();
do $$declare before_data jsonb;begin
 select data into before_data from public.records where id='lifecycle-item' and user_id='73000000-0000-0000-0000-000000000001';
 -- Add an active stub without bypassing readiness; issuance before extra test trigger
 -- would be blocked by its metadata guard only if private trigger metadata is checked.
 insert into private.public_share_v2(owner_id,trip_id,preview_id,nonce,kid,dto_digest,source_hash,created_at,expires_at)
 select '73000000-0000-0000-0000-000000000001','lifecycle-b',gen_random_uuid(),repeat('x',43),'qa',repeat('b',43),'stub',t,t+interval '168 hours' from(select clock_timestamp()t)q;
 begin
  update public.records set data=jsonb_set(data,'{startTime}','"18:00"') where id='lifecycle-item' and user_id='73000000-0000-0000-0000-000000000001';
  raise exception 'unexpected successful write';
 exception when raise_exception then if sqlerrm='unexpected successful write' then raise;end if;end;
 perform pg_temp.check_program((select data=before_data from public.records where id='lifecycle-item' and user_id='73000000-0000-0000-0000-000000000001'),'closure failure rolls back whole edit');
end$$;
drop trigger qa_close_failure on private.public_share_v2;
-- Truncating records closes all old links without deleting the private tombstones.
do $$declare l jsonb;begin
 l:=pg_temp.issue_program('73000000-0000-0000-0000-000000000001','lifecycle-a');
 truncate public.records;
 perform pg_temp.check_program((select terminal_reason='truncated' from private.public_share_v2 where id=(l->>'id')::uuid),'TRUNCATE closes links');
end$$;
rollback;
