-- Isolated review only. No existing columns, RLS or member grants are changed.
create table private.public_program_revisions (
 owner_id uuid not null, trip_id text not null, revision bigint not null default 0 check(revision>=0),
 primary key(owner_id,trip_id)
);
create table private.public_program_control (
 singleton boolean primary key default true check(singleton), enabled boolean not null default false,
 prepared boolean not null default false, generation bigint not null default 0 check(generation>=0)
);
insert into private.public_program_control(singleton) values(true);
create table private.public_program_integrity(singleton boolean primary key check(singleton), fingerprint text not null);
alter table private.public_program_revisions enable row level security;
alter table private.public_program_control enable row level security;
alter table private.public_program_integrity enable row level security;
revoke all on private.public_program_revisions,private.public_program_control,private.public_program_integrity from public,anon,authenticated,service_role;
alter table private.public_share_v2 add column revision bigint not null default 0, add column generation bigint not null default 0;
alter table private.public_share_previews add column revision bigint not null default 0, add column generation bigint not null default 0;
alter table private.public_share_v2 drop constraint public_share_v2_terminal_reason_check;
alter table private.public_share_v2 add constraint public_share_v2_terminal_reason_check
 check(terminal_reason in ('revoked','expired','changed','unavailable','emergency','projection_error','truncated'));
create index public_share_previews_scope on private.public_share_previews(owner_id,trip_id) where terminal_at is null;

-- A record's complete PUBLIC contribution. Identity is used only for private scope.
-- O(1), no DB reads. Both projection and triggers use this same normalizer.
create function private.public_program_fragment(r public.records) returns jsonb
language plpgsql immutable set search_path='' as $$
declare d text; e text; st text; et text; c text; events jsonb; available boolean;
begin
 if r.kind='trip' then
  available:=not coalesce(r.deleted,true) and coalesce(r.data->>'trashedAt','') in ('','0') and coalesce(r.data->>'planningDraft','false')='false';
  return jsonb_build_object('owner',r.user_id,'trip',r.id,'kind','trip','available',available,
   'header',jsonb_build_object('startDate',private.public_share_date(r.data->>'startDate'),'endDate',private.public_share_date(r.data->>'endDate')));
 end if;
 if r.kind is distinct from 'item' or coalesce(r.deleted,true) or r.trip_id is null or r.trip_id is distinct from r.data->>'tripId' then return null; end if;
 d:=private.public_share_date(r.data->>'startDate');e:=private.public_share_date(r.data->>'endDate');
 st:=private.public_share_time(r.data->>'startTime');et:=private.public_share_time(r.data->>'endTime');
 c:=case r.data->>'category' when 'flight' then 'flight' when 'transport' then 'transport' when 'hotel' then 'checkin'
 when 'car' then 'car' when 'route' then 'walk' when 'voucher' then case when r.data->>'eventType'='tour' then 'excursion' else 'event' end else 'other' end;
 events:=jsonb_build_array(jsonb_build_object('date',d,'category',c,'startTime',st,'endTime',case when c='checkin' or (e is not null and e is distinct from d) then null else et end));
 if e is not null and (c='checkin' or e is distinct from d) then
  events:=events||jsonb_build_array(jsonb_build_object('date',e,'category',case when c='checkin' then 'checkout' else c end,'startTime',et,'endTime',null));
 end if;
 return jsonb_build_object('owner',r.user_id,'trip',r.trip_id,'kind','item','events',events);
end $$;
revoke all on function private.public_program_fragment(public.records) from public,anon,authenticated,service_role;

-- Single public DTO projection: no raw JSON spread, names, prices, files or ids.
create function private.public_program_v2(p_owner uuid,p_trip text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare t jsonb; result jsonb; amount integer;
begin
 select private.public_program_fragment(r) into t from public.records r where user_id=p_owner and id=p_trip and kind='trip';
 if t is null or not (t->>'available')::boolean or exists(select 1 from public.planning_orders o
  where o.planner_id=p_owner and o.trip_id=p_trip and (o.delivered_at is null or o.status<>'ready')) then return null; end if;
 select count(*) into amount from (select 1 from public.records where user_id=p_owner and trip_id=p_trip and kind='item' and not deleted and data->>'tripId'=p_trip limit 2001) q;
 if amount>2000 then return null; end if;
 with fragments as (
  select private.public_program_fragment(r) f from public.records r
  where user_id=p_owner and trip_id=p_trip and kind='item' and not deleted and data->>'tripId'=p_trip
 ), events as (
  select x.e from fragments f cross join lateral jsonb_array_elements(f.f->'events') x(e)
 ), ordered as (
  select e, row_number() over(order by (e->>'date') collate "C" nulls last,(e->>'startTime') collate "C" nulls last,(e->>'category') collate "C",(e->>'endTime') collate "C" nulls last) n from events
 ), public_events as (
  select e->>'date' d,n,jsonb_build_object('ordinal',n,'category',e->>'category','label',case e->>'category'
   when 'flight' then 'Перелёт' when 'transport' then 'Поезд или автобус' when 'checkin' then 'Заселение' when 'checkout' then 'Выезд'
   when 'car' then 'Аренда автомобиля' when 'walk' then 'Прогулка' when 'excursion' then 'Экскурсия' when 'event' then 'Мероприятие' else 'Другое' end,
   'startTime',e->'startTime','endTime',e->'endTime') value from ordered
 ), days as (
  select d,jsonb_agg(value order by n) ev from public_events where d is not null group by d
 ) select jsonb_build_object('version',2,'title','Программа путешествия','startDate',t->'header'->'startDate','endDate',t->'header'->'endDate',
  'days',coalesce((select jsonb_agg(jsonb_build_object('date',d,'events',ev) order by d collate "C") from days),'[]'::jsonb),
  'undated',coalesce((select jsonb_agg(value order by n) from public_events where d is null),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function private.public_program_v2(uuid,text) from public,anon,authenticated,service_role;
create or replace function private.public_share_source(p_owner uuid,p_trip text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin return private.public_program_v2(p_owner,p_trip);
exception when others then perform private.public_program_close_scope(p_owner,p_trip);return null;end $$;

create function private.public_program_write_lock() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(19470219,2); return null;
end $$;
create function private.public_program_close_scope(p_owner uuid,p_trip text) returns void
language plpgsql security definer set search_path='' as $$
declare n timestamptz:=clock_timestamp();
begin
 -- Unshared trips need no revision/projection work. The statement lock still applies.
 if not exists(select 1 from private.public_program_revisions where owner_id=p_owner and trip_id=p_trip)
 and not exists(select 1 from private.public_share_previews where owner_id=p_owner and trip_id=p_trip and terminal_at is null)
 and not exists(select 1 from private.public_share_v2 where owner_id=p_owner and trip_id=p_trip and terminal_at is null) then return; end if;
 insert into private.public_program_revisions as r values(p_owner,p_trip,1) on conflict(owner_id,trip_id) do update set revision=r.revision+1;
 update private.public_share_v2 set terminal_at=n,terminal_reason='changed' where owner_id=p_owner and trip_id=p_trip and terminal_at is null;
 update private.public_share_previews set terminal_at=n where owner_id=p_owner and trip_id=p_trip and terminal_at is null;
end $$;
create function private.public_program_close_all(p_reason text,p_disable boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare n timestamptz:=clock_timestamp();
begin
 update private.public_share_v2 set terminal_at=n,terminal_reason=p_reason where terminal_at is null;
 update private.public_share_previews set terminal_at=n where terminal_at is null;
 update private.public_program_revisions set revision=revision+1;
 if p_disable then update private.public_program_control set enabled=false,prepared=false,generation=generation+1 where singleton; end if;
end $$;
create function private.public_program_record_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare a jsonb; b jsonb; scope record; failed boolean:=false;
begin
 begin
  if tg_op<>'INSERT' then a:=private.public_program_fragment(old); end if;
  if tg_op<>'DELETE' then b:=private.public_program_fragment(new); end if;
 exception when others then failed:=true;
 end;
 -- Only projection failure is caught. Failure to close access aborts the entire write.
 if failed then perform private.public_program_close_all('projection_error',true); return null; end if;
 if a is not distinct from b then return null; end if;
 for scope in select distinct x->>'owner' owner,x->>'trip' trip from jsonb_array_elements(jsonb_build_array(a,b)) x
 where x->>'owner' is not null and x->>'trip' is not null loop
  perform private.public_program_close_scope(scope.owner::uuid,scope.trip);
 end loop;
 return null;
exception when others then raise exception using errcode=sqlstate,message='Public access guard failed; transaction rolled back';
end $$;
create function private.public_program_order_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare ao uuid; bo uuid; at text; bt text; ab boolean; bb boolean;
begin
 if tg_op<>'INSERT' then ao:=old.planner_id;at:=old.trip_id;ab:=old.delivered_at is null or old.status<>'ready'; end if;
 if tg_op<>'DELETE' then bo:=new.planner_id;bt:=new.trip_id;bb:=new.delivered_at is null or new.status<>'ready'; end if;
 if row(ao,at,ab) is not distinct from row(bo,bt,bb) then return null; end if;
 if ao is not null and at is not null then perform private.public_program_close_scope(ao,at);end if;
 if bo is not null and bt is not null and row(bo,bt) is distinct from row(ao,at) then perform private.public_program_close_scope(bo,bt);end if;
 return null;
exception when others then raise exception using errcode=sqlstate,message='Public access guard failed; transaction rolled back';
end $$;
create function private.public_program_truncated() returns trigger
language plpgsql security definer set search_path='' as $$
begin perform private.public_program_close_all('truncated');return null;
exception when others then raise exception using errcode=sqlstate,message='Public access guard failed; transaction rolled back';end $$;
create function private.public_program_revision_immutable() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'immutable';end if;
 if row(new.owner_id,new.trip_id) is distinct from row(old.owner_id,old.trip_id) or new.revision<=old.revision then raise exception 'immutable';end if;
 return new;
end $$;
create trigger public_program_revision_immutable before update or delete on private.public_program_revisions for each row execute function private.public_program_revision_immutable();
create trigger public_program_records_lock before insert or update or delete or truncate on public.records for each statement execute function private.public_program_write_lock();
create trigger public_program_records_change after insert or update or delete on public.records for each row execute function private.public_program_record_changed();
create trigger public_program_records_truncate after truncate on public.records for each statement execute function private.public_program_truncated();
create trigger public_program_orders_lock before insert or update or delete or truncate on public.planning_orders for each statement execute function private.public_program_write_lock();
create trigger public_program_orders_change after insert or update or delete on public.planning_orders for each row execute function private.public_program_order_changed();
create trigger public_program_orders_truncate after truncate on public.planning_orders for each statement execute function private.public_program_truncated();

-- Stored manifest detects removed/disabled/changed guards, RPCs and privileges.
create function private.public_program_manifest_hash() returns text
language sql stable security definer set search_path='' as $$
 select encode(sha256(convert_to(concat(
  (select string_agg(p.oid::regprocedure::text||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,''),'|' order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('private','public') and (p.proname like 'public_program_%' or p.proname like 'public_share_%' or p.proname='public_preview_immutable')),
  (select string_agg(t.oid::text||t.tgenabled::text||pg_get_triggerdef(t.oid),'|' order by t.oid) from pg_trigger t where not t.tgisinternal and (t.tgname like 'public_program_%' or t.tgrelid in ('private.public_share_v2'::regclass,'private.public_share_previews'::regclass,'private.public_program_revisions'::regclass,'private.public_program_control'::regclass))),
  (select string_agg(c.oid::text||c.relrowsecurity::text||coalesce(c.relacl::text,''),'|' order by c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname in ('public_program_revisions','public_program_control','public_program_integrity','public_share_v2','public_share_previews','public_share_rate'))
 ),'UTF8')),'hex')
$$;
create function private.public_program_integrity_ok() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.public_program_manifest_hash() from private.public_program_integrity where singleton),false)
 and (select count(*)=6 from pg_trigger where not tgisinternal and tgenabled='O' and
 ((tgrelid='public.records'::regclass and tgname in ('public_program_records_lock','public_program_records_change','public_program_records_truncate'))
 or(tgrelid='public.planning_orders'::regclass and tgname in ('public_program_orders_lock','public_program_orders_change','public_program_orders_truncate'))))
$$;
create or replace function private.public_share_ready() returns boolean language sql stable security definer set search_path='' as $$
 select private.public_program_integrity_ok() and coalesce((select enabled from private.public_program_control where singleton),false)
$$;
create function public.public_share_emergency_v2(p_action text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(19470219,2);
 if p_action in ('disable','prepare_enable') then
  perform private.public_program_close_all('emergency',true);
  update private.public_program_control set prepared=(p_action='prepare_enable') where singleton;return true;
 elsif p_action='enable' then
  if not private.public_program_integrity_ok() or not exists(select 1 from private.public_program_control where singleton and not enabled and prepared)
   or exists(select 1 from private.public_share_v2 where terminal_at is null) or exists(select 1 from private.public_share_previews where terminal_at is null) then return false;end if;
  update private.public_program_control set enabled=true,prepared=false where singleton;return true;
 end if;return false;
end $$;
revoke all on function public.public_share_emergency_v2(text) from public,anon,authenticated;
grant execute on function public.public_share_emergency_v2(text) to service_role;
-- Every private helper is internal, including the metadata checker.
do $$declare r record;begin
 for r in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'public_program_%'
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',r.sig);end loop;
end $$;

drop function public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text);
create function public.public_share_v2_rpc(p_action text,p_owner uuid default null,p_trip text default null,p_id uuid default null,
 p_nonce text default null,p_kid text default null,p_digest text default null,p_source_hash text default null,p_revision bigint default null,p_generation bigint default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s jsonb; h text; n timestamptz; v bigint; g bigint; p private.public_share_previews; l private.public_share_v2;
begin
 perform pg_advisory_xact_lock(19470219,2);
 if not private.public_share_ready() or current_setting('transaction_isolation')<>'read committed' then return null; end if;
 select generation into g from private.public_program_control where singleton;
 n:=clock_timestamp();
 if p_action='revoke' then
  update private.public_share_v2 set terminal_at=n,terminal_reason='revoked' where id=p_id and owner_id=p_owner and trip_id=p_trip and terminal_at is null;
  update private.public_share_previews set terminal_at=clock_timestamp() where id in(select preview_id from private.public_share_v2 where id=p_id and owner_id=p_owner and trip_id=p_trip) and terminal_at is null;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='lookup' then
  select * into l from private.public_share_v2 where nonce=p_nonce and kid=p_kid;
  if not found or l.terminal_at is not null then return null; end if;
  select revision into v from private.public_program_revisions where owner_id=l.owner_id and trip_id=l.trip_id;
  if v is distinct from l.revision or g<>l.generation then
   update private.public_share_v2 set terminal_at=n,terminal_reason='changed' where id=l.id;return null;end if;
  if n>=l.expires_at then
   update private.public_share_v2 set terminal_at=n,terminal_reason='expired' where id=l.id; return null;
  end if;
  s:=private.public_share_source(l.owner_id,l.trip_id);
  if s is null or encode(sha256(convert_to(s::text,'UTF8')),'hex')<>l.source_hash then
   update private.public_share_v2 set terminal_at=n,terminal_reason=case when s is null then 'unavailable' else 'changed' end where id=l.id; return null;
  end if;
  return jsonb_build_object('link',to_jsonb(l),'source',s);
 end if;
 if p_owner is null or p_trip is null then return null; end if;
 if p_action='list' then
  update private.public_share_v2 set terminal_at=n,terminal_reason='expired' where owner_id=p_owner and trip_id=p_trip and terminal_at is null and expires_at<=n;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select * from private.public_share_v2 where owner_id=p_owner and trip_id=p_trip order by created_at desc limit 100) x),'[]');
 end if;
 s:=private.public_share_source(p_owner,p_trip); if s is null then return null; end if;
 insert into private.public_program_revisions values(p_owner,p_trip,0) on conflict do nothing;
 select revision into v from private.public_program_revisions where owner_id=p_owner and trip_id=p_trip;
 h:=encode(sha256(convert_to(s::text,'UTF8')),'hex');
 if p_action='source' then return jsonb_build_object('dto',s,'source_hash',h,'revision',v,'generation',g); end if;
 if p_action='preview' then
  if h is distinct from p_source_hash or v is distinct from p_revision or g is distinct from p_generation then return null; end if;
  insert into private.public_share_previews(owner_id,trip_id,nonce,kid,dto_digest,source_hash,created_at,expires_at,revision,generation)
  values(p_owner,p_trip,p_nonce,p_kid,p_digest,h,n,n+interval '10 minutes',v,g) returning * into p;
  return to_jsonb(p);
 end if;
 if p_action='preview_lookup' then
  select * into p from private.public_share_previews where nonce=p_nonce and owner_id=p_owner and trip_id=p_trip;
  if not found or p.terminal_at is not null then return null; end if;
  if p.revision<>v or p.generation<>g or (p.consumed_at is null and n>=p.expires_at) then
   update private.public_share_previews set terminal_at=n where id=p.id;return null;end if;
  return to_jsonb(p);
 end if;
 if p_action='confirm' then
  select * into p from private.public_share_previews where id=p_id and owner_id=p_owner and trip_id=p_trip for update;
  if not found or p.terminal_at is not null then return null; end if;
  if p.revision<>v or p.generation<>g or (p.consumed_at is null and n>=p.expires_at) then
   update private.public_share_previews set terminal_at=n where id=p.id;return null;end if;
  if h<>p.source_hash then update private.public_share_previews set terminal_at=n where id=p.id; return null; end if;
  -- consumed previews never issue again; retry returns the original nonterminal link.
  if p.consumed_at is not null then
   select * into l from private.public_share_v2 where preview_id=p.id and terminal_at is null and expires_at>n;
   if not found then return null; end if; return to_jsonb(l);
  end if;
  if n>=p.expires_at then update private.public_share_previews set terminal_at=n where id=p.id; return null; end if;
  insert into private.public_share_v2(owner_id,trip_id,preview_id,nonce,kid,dto_digest,source_hash,created_at,expires_at,revision,generation)
  values(p_owner,p_trip,p.id,p.nonce,p.kid,p.dto_digest,h,n,n+interval '168 hours',v,g) returning * into l;
  update private.public_share_previews set consumed_at=n where id=p.id;
  return to_jsonb(l);
 end if;
 return null;
end $$;
revoke all on function public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text,bigint,bigint) to service_role;
insert into private.public_program_integrity values(true,private.public_program_manifest_hash());
