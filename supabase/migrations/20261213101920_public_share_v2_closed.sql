-- Stage B review artifact. No public.records triggers; readiness is deliberately false.
-- Apply only to an isolated QA database until explicit production approval.
create schema if not exists private;
create table private.public_share_v2 (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, trip_id text not null,
 preview_id uuid not null unique, nonce text not null unique check (nonce ~ '^[A-Za-z0-9_-]{43}$'),
 kid text not null check (kid ~ '^[A-Za-z0-9_-]{1,16}$'), dto_digest text not null check (dto_digest ~ '^[A-Za-z0-9_-]{43}$'),
 source_hash text not null, created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null, terminal_at timestamptz, terminal_reason text,
 check (expires_at = created_at + interval '168 hours'),
 check ((terminal_at is null) = (terminal_reason is null)),
 check (terminal_reason in ('revoked','expired','changed','unavailable'))
);
create index public_share_v2_owner_trip on private.public_share_v2(owner_id,trip_id);
create table private.public_share_previews (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, trip_id text not null,
 nonce text not null unique check (nonce ~ '^[A-Za-z0-9_-]{43}$'), kid text not null,
 dto_digest text not null check (dto_digest ~ '^[A-Za-z0-9_-]{43}$'), source_hash text not null,
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 consumed_at timestamptz, terminal_at timestamptz,
 check (expires_at = created_at + interval '10 minutes')
);
create table private.public_share_rate (
 bucket text primary key, window_start timestamptz not null, hits integer not null check (hits > 0)
);
alter table private.public_share_v2 enable row level security;
alter table private.public_share_previews enable row level security;
alter table private.public_share_rate enable row level security;
revoke all on private.public_share_v2, private.public_share_previews, private.public_share_rate from public, anon, authenticated;
-- Service accesses data through the narrow RPC only, not client table grants.
revoke all on private.public_share_v2, private.public_share_previews, private.public_share_rate from service_role;

create function private.public_share_immutable() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if tg_op = 'DELETE' then raise exception 'immutable'; end if;
 if (to_jsonb(new) - 'terminal_at' - 'terminal_reason') is distinct from (to_jsonb(old) - 'terminal_at' - 'terminal_reason')
    or (old.terminal_at is not null and to_jsonb(new) is distinct from to_jsonb(old)) then raise exception 'immutable'; end if;
 return new;
end $$;
revoke all on function private.public_share_immutable() from public,anon,authenticated,service_role;
create trigger public_share_immutable before update or delete on private.public_share_v2
for each row execute function private.public_share_immutable();

create function private.public_preview_immutable() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if tg_op='DELETE' then raise exception 'immutable'; end if;
 if (to_jsonb(new)-'consumed_at'-'terminal_at') is distinct from (to_jsonb(old)-'consumed_at'-'terminal_at')
 or (old.consumed_at is not null and new.consumed_at is distinct from old.consumed_at)
 or (old.terminal_at is not null and new.terminal_at is distinct from old.terminal_at) then raise exception 'immutable'; end if;
 return new;
end $$;
revoke all on function private.public_preview_immutable() from public,anon,authenticated,service_role;
create trigger public_preview_immutable before update or delete on private.public_share_previews
for each row execute function private.public_preview_immutable();

-- Cannot be switched on by a client or environment flag. Replacement requires
-- the separately approved records-invalidation migration and its verified tests.
create function private.public_share_ready() returns boolean language sql stable set search_path = '' as $$ select false $$;
revoke all on function private.public_share_ready() from public,anon,authenticated,service_role;

create function private.public_share_date(v text) returns text language plpgsql immutable set search_path = '' as $$
begin
 if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v < '1900-01-01' or v > '2199-12-31' then return null; end if;
 if to_char(v::date,'YYYY-MM-DD') = v then return v; end if; return null;
exception when others then return null;
end $$;
create function private.public_share_time(v text) returns text language sql immutable set search_path = '' as $$
 select case when v ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v else null end
$$;
revoke all on function private.public_share_date(text),private.public_share_time(text) from public,anon,authenticated,service_role;

-- Narrow snapshot: never select names, notes, refs, prices, files, raw objects.
create function private.public_share_source(p_owner uuid,p_trip text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t jsonb; items jsonb;
begin
 select jsonb_build_object('startDate',private.public_share_date(data->>'startDate'),'endDate',private.public_share_date(data->>'endDate')) into t
 from public.records where user_id=p_owner and id=p_trip and kind='trip' and not deleted
 and coalesce(data->>'trashedAt','') in ('','0') and coalesce(data->>'planningDraft','false')='false'
 and not exists(select 1 from public.planning_orders o where o.planner_id=p_owner and o.trip_id=p_trip and o.delivered_at is null);
 if t is null then return null; end if;
 select jsonb_agg(x.val order by x.val::text) into items from (
 select jsonb_build_object('category',case when data->>'category' in ('flight','transport','hotel','car','voucher','route') then data->>'category' else 'other' end,
 'eventType',case when data->>'category'='voucher' and data->>'eventType'='tour' then 'tour' else null end,
 'startDate',private.public_share_date(data->>'startDate'),'endDate',private.public_share_date(data->>'endDate'),
 'startTime',private.public_share_time(data->>'startTime'),'endTime',private.public_share_time(data->>'endTime')) val
 from public.records where user_id=p_owner and trip_id=p_trip and data->>'tripId'=p_trip and kind='item' and not deleted limit 2001
 ) x;
 if jsonb_array_length(coalesce(items,'[]'))>2000 then return null; end if;
 return jsonb_build_object('trip',t,'items',coalesce(items,'[]'));
end $$;
revoke all on function private.public_share_source(uuid,text) from public,anon,authenticated,service_role;

-- Rate keys are server HMACs of an opaque uid or trusted platform source;
-- never raw tokens/IP/email. Global bucket fallback bounds anonymous floods.
create function public.public_share_rate_v2(p_bucket text,p_limit integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 if p_bucket !~ '^[A-Za-z0-9_-]{1,80}$' or p_limit not between 1 and 300 then return false; end if;
 insert into private.public_share_rate as r values(p_bucket,clock_timestamp(),1)
 on conflict(bucket) do update set window_start=case when r.window_start<=clock_timestamp()-interval '1 minute' then clock_timestamp() else r.window_start end,
 hits=case when r.window_start<=clock_timestamp()-interval '1 minute' then 1 else least(r.hits+1,301) end returning hits into n;
 return n<=p_limit;
end $$;
revoke all on function public.public_share_rate_v2(text,integer) from public,anon,authenticated;
grant execute on function public.public_share_rate_v2(text,integer) to service_role;

create function public.public_share_v2_rpc(p_action text,p_owner uuid default null,p_trip text default null,p_id uuid default null,
 p_nonce text default null,p_kid text default null,p_digest text default null,p_source_hash text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s jsonb; h text; n timestamptz; p private.public_share_previews; l private.public_share_v2;
begin
 if not private.public_share_ready() or current_setting('transaction_isolation')<>'read committed' then return null; end if;
 perform pg_advisory_xact_lock(19470219,2);
 n:=clock_timestamp();
 if p_action='revoke' then
  update private.public_share_v2 set terminal_at=n,terminal_reason='revoked' where id=p_id and owner_id=p_owner and trip_id=p_trip and terminal_at is null;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='lookup' then
  select * into l from private.public_share_v2 where nonce=p_nonce and kid=p_kid;
  if not found or l.terminal_at is not null then return null; end if;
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
 s:=private.public_share_source(p_owner,p_trip); if s is null then return null; end if; h:=encode(sha256(convert_to(s::text,'UTF8')),'hex');
 if p_action='source' then return jsonb_build_object('source',s,'source_hash',h); end if;
 if p_action='preview' then
  if h is distinct from p_source_hash then return null; end if;
  insert into private.public_share_previews(owner_id,trip_id,nonce,kid,dto_digest,source_hash,created_at,expires_at)
  values(p_owner,p_trip,p_nonce,p_kid,p_digest,h,n,n+interval '10 minutes') returning * into p;
  return to_jsonb(p);
 end if;
 if p_action='preview_lookup' then
  select * into p from private.public_share_previews where nonce=p_nonce and owner_id=p_owner and trip_id=p_trip;
  if not found or p.terminal_at is not null then return null; end if;
  return to_jsonb(p);
 end if;
 if p_action='confirm' then
  select * into p from private.public_share_previews where id=p_id and owner_id=p_owner and trip_id=p_trip for update;
  if not found or p.terminal_at is not null then return null; end if;
  if h<>p.source_hash then update private.public_share_previews set terminal_at=n where id=p.id; return null; end if;
  -- consumed previews never issue again; retry returns the original nonterminal link.
  if p.consumed_at is not null then
   select * into l from private.public_share_v2 where preview_id=p.id and terminal_at is null and expires_at>n;
   if not found then return null; end if; return to_jsonb(l);
  end if;
  if n>=p.expires_at then update private.public_share_previews set terminal_at=n where id=p.id; return null; end if;
  insert into private.public_share_v2(owner_id,trip_id,preview_id,nonce,kid,dto_digest,source_hash,created_at,expires_at)
  values(p_owner,p_trip,p.id,p.nonce,p.kid,p.dto_digest,h,n,n+interval '168 hours') returning * into l;
  update private.public_share_previews set consumed_at=n where id=p.id;
  return to_jsonb(l);
 end if;
 return null;
end $$;
revoke all on function public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text) to service_role;
