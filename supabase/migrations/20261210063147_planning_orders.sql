-- Planning orders reuse the existing admin registry and shared-trip permissions.
-- No customer trips are copied or existing records rewritten.
create function private.valid_planning_details(d jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare age jsonb; pref jsonb; field text; start_day date; end_day date;
begin
  if jsonb_typeof(d) <> 'object' or octet_length(d::text)>16000 then return false; end if;
  foreach field in array array['destination','origin','startDate','endDate','budget','currency','wishes'] loop
    if jsonb_typeof(d->field) is distinct from 'string' then return false; end if;
  end loop;
  if jsonb_typeof(d->'adults') is distinct from 'number' or jsonb_typeof(d->'duration') is distinct from 'number' then return false; end if;
  if coalesce(char_length(btrim(d->>'destination')),0) not between 1 and 200
    or coalesce(char_length(btrim(d->>'origin')),0) not between 1 and 120
    or coalesce((d->>'adults')::int,0) not between 1 and 20
    or coalesce((d->>'duration')::int,0) not between 1 and 365
    or coalesce(d->>'currency','') not in ('RUB','USD','EUR','KZT','BYN','GEL','AED','CNY')
    or coalesce(char_length(d->>'wishes'),0)>4000 then return false; end if;
  if coalesce(d->>'budget','')<>'' and ((d->>'budget') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' or (d->>'budget')::numeric<0) then return false; end if;
  if jsonb_typeof(d->'children') is distinct from 'array' or jsonb_array_length(d->'children')>20
    or jsonb_typeof(d->'preferences') is distinct from 'array' or jsonb_array_length(d->'preferences')>7 then return false; end if;
  for age in select value from jsonb_array_elements(d->'children') loop
    if age::text !~ '^[0-9]{1,2}$' or (age::text)::int not between 0 and 17 then return false; end if;
  end loop;
  for pref in select value from jsonb_array_elements(d->'preferences') loop
    if coalesce(pref #>> '{}','') not in ('beach','culture','nature','active','family','food','relax') then return false; end if;
  end loop;
  if coalesce(d->>'startDate','')<>'' then
    if d->>'startDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    start_day := (d->>'startDate')::date;
    if to_char(start_day,'YYYY-MM-DD')<>d->>'startDate' then return false; end if;
  end if;
  if coalesce(d->>'endDate','')<>'' then
    if d->>'endDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    end_day := (d->>'endDate')::date;
    if start_day is null or end_day<start_day or end_day-start_day+1<> (d->>'duration')::int
      or to_char(end_day,'YYYY-MM-DD')<>d->>'endDate' then return false; end if;
  end if;
  return true;
exception when others then return false;
end $$;
revoke all on function private.valid_planning_details(jsonb) from public, anon;
grant execute on function private.valid_planning_details(jsonb) to authenticated;

create table public.planning_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null default auth.uid() references auth.users(id),
  details jsonb not null check (private.valid_planning_details(details)),
  status text not null default 'new' check (status in ('new','working','clarify','ready','cancelled')),
  planner_id uuid references auth.users(id),
  trip_id text unique,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((trip_id is null) = (planner_id is null)),
  check (delivered_at is null or trip_id is not null),
  check (status <> 'ready' or delivered_at is not null)
);
create index planning_orders_customer on public.planning_orders(customer_id, created_at desc);
create index planning_orders_planner on public.planning_orders(planner_id);
create index planning_orders_status on public.planning_orders(status, created_at desc);
alter table public.planning_orders enable row level security;
revoke all on public.planning_orders from anon, authenticated;
grant select on public.planning_orders to authenticated;
grant insert(id,details) on public.planning_orders to authenticated;
grant update(status) on public.planning_orders to authenticated;
create policy "own orders or admin" on public.planning_orders for select to authenticated
using (customer_id=(select auth.uid()) or (select public.is_admin()));
create policy "submit own order" on public.planning_orders for insert to authenticated
with check (customer_id=(select auth.uid()) and status='new' and planner_id is null and trip_id is null and delivered_at is null);
create policy "admin order status" on public.planning_orders for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

create table public.planning_comments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.planning_orders(id),
  admin_id uuid not null default auth.uid() references auth.users(id),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index planning_comments_admin on public.planning_comments(admin_id);
create index planning_comments_order on public.planning_comments(order_id,created_at);
alter table public.planning_comments enable row level security;
revoke all on public.planning_comments from anon, authenticated;
grant select on public.planning_comments to authenticated;
grant insert(order_id,body) on public.planning_comments to authenticated;
create policy "admin reads internal comments" on public.planning_comments for select to authenticated using ((select public.is_admin()));
create policy "admin writes internal comments" on public.planning_comments for insert to authenticated
with check ((select public.is_admin()) and admin_id=(select auth.uid()));

create table public.planning_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id),
  order_id uuid not null references public.planning_orders(id),
  kind text not null check (kind in ('new_order','delivered')),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique(recipient_id,order_id,kind)
);
create index planning_notifications_order on public.planning_notifications(order_id);
create index planning_notifications_recipient on public.planning_notifications(recipient_id,created_at desc);
alter table public.planning_notifications enable row level security;
revoke all on public.planning_notifications from anon, authenticated;
grant select on public.planning_notifications to authenticated;
grant update(read_at) on public.planning_notifications to authenticated;
create policy "read own order notifications" on public.planning_notifications for select to authenticated using (recipient_id=(select auth.uid()));
create policy "mark own order notifications" on public.planning_notifications for update to authenticated
using (recipient_id=(select auth.uid())) with check (recipient_id=(select auth.uid()));

create function private.planning_order_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.planning_notifications(recipient_id,order_id,kind)
    select user_id,new.id,'new_order' from public.admins on conflict do nothing;
  return new;
end $$;
revoke all on function private.planning_order_created() from public,anon,authenticated;
create trigger planning_order_created after insert on public.planning_orders
for each row execute function private.planning_order_created();
create function private.planning_order_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  if old.delivered_at is not null and new.status <> 'ready' then raise exception 'already delivered'; end if;
  return new;
end $$;
revoke all on function private.planning_order_touch() from public,anon,authenticated;
create trigger planning_order_touch before update on public.planning_orders for each row execute function private.planning_order_touch();

-- All privileged operations check the current server-side admin registry.
create function private.compose_planning_order(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.planning_orders; uid uuid := (select auth.uid()); tid text; ms bigint;
begin
  if uid is null or not public.is_admin() then raise exception 'forbidden'; end if;
  select * into o from public.planning_orders where id=p_id for update;
  if not found then raise exception 'not found'; end if;
  if o.trip_id is not null then
    if o.planner_id <> uid then raise exception 'another planner'; end if;
    return o.trip_id;
  end if;
  if o.status='cancelled' then raise exception 'cancelled'; end if;
  tid := gen_random_uuid()::text; ms := (extract(epoch from clock_timestamp())*1000)::bigint;
  -- Establish the relation before writing the record; all writes are atomic.
  update public.planning_orders set planner_id=uid,trip_id=tid,status='working' where id=p_id;
  insert into public.records(user_id,id,kind,trip_id,updated_at,data) values (uid,tid,'trip',tid,ms,
    jsonb_build_object('id',tid,'title',o.details->>'destination','destination',o.details->>'destination',
      'startDate',coalesce(o.details->>'startDate',''),'endDate',coalesce(o.details->>'endDate',''),
      'notes','','createdAt',ms,'updatedAt',ms,'planningOrderId',p_id,'planningDraft',true));
  return tid;
end $$;
revoke all on function private.compose_planning_order(uuid) from public,anon;
grant execute on function private.compose_planning_order(uuid) to authenticated;
create function public.compose_planning_order(p_id uuid) returns text
language sql security invoker set search_path = '' as $$ select private.compose_planning_order(p_id); $$;
revoke all on function public.compose_planning_order(uuid) from public,anon;
grant execute on function public.compose_planning_order(uuid) to authenticated;

create function private.deliver_planning_order(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare o public.planning_orders; uid uuid := (select auth.uid()); ms bigint;
begin
  if uid is null or not public.is_admin() then raise exception 'forbidden'; end if;
  select * into o from public.planning_orders where id=p_id for update;
  if not found then raise exception 'not found'; end if;
  if o.planner_id is distinct from uid then raise exception 'another planner'; end if;
  if o.delivered_at is not null then return o.trip_id; end if;
  if o.trip_id is null or o.status='cancelled' then raise exception 'not deliverable'; end if;
  if not exists(select 1 from public.records where user_id=uid and id=o.trip_id and kind='trip' and not deleted
    and coalesce(data->>'trashedAt','') in ('','0')) then raise exception 'trip unavailable'; end if;
  ms := (extract(epoch from clock_timestamp())*1000)::bigint;
  update public.planning_orders set status='ready',delivered_at=clock_timestamp() where id=p_id;
  if o.customer_id <> uid then
    insert into public.trip_members as m(owner_id,trip_id,user_id,role) values(uid,o.trip_id,o.customer_id,'editor')
      on conflict(owner_id,trip_id,user_id) do update set role='editor';
  end if;
  update public.records set data=jsonb_set(jsonb_set(data,'{planningDraft}','false'),'{updatedAt}',to_jsonb(ms)),updated_at=ms
    where user_id=uid and id=o.trip_id and kind='trip';
  insert into public.planning_notifications(recipient_id,order_id,kind) values(o.customer_id,p_id,'delivered') on conflict do nothing;
  return o.trip_id;
end $$;
revoke all on function private.deliver_planning_order(uuid) from public,anon;
grant execute on function private.deliver_planning_order(uuid) to authenticated;
create function public.deliver_planning_order(p_id uuid) returns text
language sql security invoker set search_path = '' as $$ select private.deliver_planning_order(p_id); $$;
revoke all on function public.deliver_planning_order(uuid) from public,anon;
grant execute on function public.deliver_planning_order(uuid) to authenticated;

create function private.planning_customers() returns table(user_id uuid,name text,email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then raise exception 'forbidden'; end if;
  return query select u.id,coalesce(p.name,'Попутчик'),u.email::text from auth.users u
    left join public.profiles p on p.user_id=u.id
    where exists(select 1 from public.planning_orders o where o.customer_id=u.id);
end $$;
revoke all on function private.planning_customers() from public,anon;
grant execute on function private.planning_customers() to authenticated;
create function public.planning_customers() returns table(user_id uuid,name text,email text)
language sql security invoker set search_path = '' as $$ select * from private.planning_customers(); $$;
revoke all on function public.planning_customers() from public,anon;
grant execute on function public.planning_customers() to authenticated;

-- Drafts cannot be shared or joined before the atomic handoff, even via direct API.
create function private.guard_planning_link() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tid text; owner uuid;
begin
  if tg_table_name='shares' then tid:=new.trip_id; owner:=new.user_id;
  elsif tg_table_name='trip_invites' then tid:=new.trip_id; owner:=new.owner_id;
  else
    owner:=new.owner_id;
    select trip_id into tid from public.records where user_id=owner and id=new.item_id and kind='item';
  end if;
  if exists(select 1 from public.planning_orders where trip_id=tid and planner_id=owner and delivered_at is null) then raise exception 'planning draft is private'; end if;
  return new;
end $$;
revoke all on function private.guard_planning_link() from public,anon,authenticated;
create trigger planning_private_share before insert or update on public.shares for each row execute function private.guard_planning_link();
create trigger planning_private_invite before insert or update on public.trip_invites for each row execute function private.guard_planning_link();
create trigger planning_private_event_invite before insert or update on public.event_invites for each row execute function private.guard_planning_link();
-- item_invites exists in the deployed schema; keep migrations compatible with older installs.
do $$ begin if to_regclass('public.item_invites') is not null then
execute 'create trigger planning_private_item_invite before insert or update on public.item_invites for each row execute function private.guard_planning_link()';
end if; end $$;

create function private.planning_record_allowed(p_owner uuid,p_trip text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (not exists (
    select 1 from public.planning_orders where planner_id=p_owner and trip_id=p_trip and delivered_at is null
  ) or public.is_admin());
$$;
revoke all on function private.planning_record_allowed(uuid,text) from public,anon;
grant execute on function private.planning_record_allowed(uuid,text) to authenticated;
create policy "planning drafts require admin" on public.records as restrictive for all to authenticated
using (private.planning_record_allowed(user_id,trip_id)) with check (private.planning_record_allowed(user_id,trip_id));
