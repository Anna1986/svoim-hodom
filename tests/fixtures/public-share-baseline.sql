
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
grant usage on schema public, private, auth to anon,authenticated;
grant execute on function auth.uid() to anon,authenticated;
create table public.event_invites (token pg_catalog.text, owner_id pg_catalog.uuid default auth.uid(), item_id pg_catalog.text, scope pg_catalog.text, role pg_catalog.text, created_at pg_catalog.timestamptz default now(), revoked_at pg_catalog.timestamptz);
create table public.event_members (owner_id pg_catalog.uuid, item_id pg_catalog.text, user_id pg_catalog.uuid, joined_at pg_catalog.timestamptz default now());
create table public.item_comment_votes (comment_id pg_catalog.uuid, user_id pg_catalog.uuid default auth.uid(), created_at pg_catalog.timestamptz default now());
create table public.item_comments (id pg_catalog.uuid default gen_random_uuid(), owner_id pg_catalog.uuid, item_id pg_catalog.text, trip_id pg_catalog.text, user_id pg_catalog.uuid default auth.uid(), kind pg_catalog.text default 'comment'::text, body pg_catalog.text, created_at pg_catalog.timestamptz default now(), edited_at pg_catalog.timestamptz);
create table public.item_invites (token pg_catalog.text, owner_id pg_catalog.uuid default auth.uid(), trip_id pg_catalog.text, item_id pg_catalog.text, created_at pg_catalog.timestamptz default now(), revoked_at pg_catalog.timestamptz);
create table public.item_members (owner_id pg_catalog.uuid, trip_id pg_catalog.text, item_id pg_catalog.text, user_id pg_catalog.uuid, joined_at pg_catalog.timestamptz default now());
create table public.records (user_id pg_catalog.uuid default auth.uid(), id pg_catalog.text, kind pg_catalog.text, data pg_catalog.jsonb default '{}'::jsonb, updated_at pg_catalog.int8 default 0, deleted pg_catalog.bool default false, server_updated_at pg_catalog.timestamptz default clock_timestamp(), trip_id pg_catalog.text, item_id pg_catalog.text);
create table public.trip_invites (token pg_catalog.text, owner_id pg_catalog.uuid default auth.uid(), trip_id pg_catalog.text, role pg_catalog.text, created_at pg_catalog.timestamptz default now(), revoked_at pg_catalog.timestamptz);
create table public.trip_members (owner_id pg_catalog.uuid, trip_id pg_catalog.text, user_id pg_catalog.uuid, role pg_catalog.text, joined_at pg_catalog.timestamptz default now());
alter table public.trip_members add primary key(owner_id,trip_id,user_id);
alter table public.item_members add primary key(owner_id,item_id,user_id);
CREATE OR REPLACE FUNCTION private.trip_role(p_owner uuid, p_trip text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.role from public.trip_members m
  where m.owner_id = p_owner and m.trip_id = p_trip and m.user_id = (select auth.uid());
$function$
;
CREATE OR REPLACE FUNCTION private.item_role(p_owner uuid, p_item text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'viewer'::text from public.item_members m
  where m.owner_id = p_owner and m.item_id = p_item and m.user_id = (select auth.uid());
$function$
;
CREATE OR REPLACE FUNCTION private.can_discuss(p_owner uuid, p_item text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and (
    p_owner = (select auth.uid())
    or private.item_role(p_owner, p_item) is not null
    or exists(select 1 from public.records r
      where r.user_id = p_owner and r.id = p_item and r.kind = 'item' and not r.deleted
        and private.trip_role(p_owner, r.trip_id) is not null));
$function$
;
CREATE OR REPLACE FUNCTION public.invite_info(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare inv public.trip_invites; ii public.item_invites; uid uuid := (select auth.uid());
begin
  select * into inv from public.trip_invites where token = p_token and revoked_at is null;
  if found then
    return jsonb_build_object(
      'kind', 'trip',
      'trip_id', inv.trip_id,
      'role', inv.role,
      'title', (select r.data->>'title' from public.records r where r.user_id = inv.owner_id and r.id = inv.trip_id and r.kind = 'trip' and not r.deleted),
      'owner_name', (select coalesce(nullif(u.raw_user_meta_data->>'name', ''), split_part(u.email, '@', 1)) from auth.users u where u.id = inv.owner_id),
      'own', uid is not null and uid = inv.owner_id,
      'joined', uid is not null and exists(select 1 from public.trip_members m where m.owner_id = inv.owner_id and m.trip_id = inv.trip_id and m.user_id = uid)
    );
  end if;
  select * into ii from public.item_invites where token = p_token and revoked_at is null;
  if not found then return null; end if;
  return jsonb_build_object(
    'kind', 'item',
    'trip_id', ii.trip_id,
    'item_id', ii.item_id,
    'role', 'viewer',
    'title', (select r.data->>'title' from public.records r where r.user_id = ii.owner_id and r.id = ii.item_id and r.kind = 'item' and not r.deleted),
    'trip_title', (select r.data->>'title' from public.records r where r.user_id = ii.owner_id and r.id = ii.trip_id and r.kind = 'trip' and not r.deleted),
    'owner_name', (select coalesce(nullif(u.raw_user_meta_data->>'name', ''), split_part(u.email, '@', 1)) from auth.users u where u.id = ii.owner_id),
    'own', uid is not null and uid = ii.owner_id,
    'joined', uid is not null and (
      exists(select 1 from public.item_members m where m.owner_id = ii.owner_id and m.item_id = ii.item_id and m.user_id = uid)
      or exists(select 1 from public.trip_members m where m.owner_id = ii.owner_id and m.trip_id = ii.trip_id and m.user_id = uid))
  );
end $function$
;
CREATE OR REPLACE FUNCTION public.item_people(p_owner uuid, p_item text)
 RETURNS TABLE(user_id uuid, name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid()); v_trip text;
begin
  select r.trip_id into v_trip from public.records r where r.user_id = p_owner and r.id = p_item and r.kind = 'item';
  if uid is null or not (uid = p_owner or private.trip_role(p_owner, v_trip) is not null or private.item_role(p_owner, p_item) is not null) then
    raise exception 'forbidden';
  end if;
  return query
    select u.id, coalesce(nullif(u.raw_user_meta_data->>'name', ''), u.email)::text
      from public.item_members m join auth.users u on u.id = m.user_id
      where m.owner_id = p_owner and m.item_id = p_item
      order by m.joined_at;
end $function$
;
CREATE OR REPLACE FUNCTION public.join_trip(p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare inv public.trip_invites; ii public.item_invites; uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into inv from public.trip_invites where token = p_token and revoked_at is null;
  if found then
    if inv.owner_id = uid then return inv.trip_id; end if;
    if not exists(select 1 from public.records r where r.user_id = inv.owner_id and r.id = inv.trip_id and r.kind = 'trip' and not r.deleted) then
      raise exception 'invite not found';
    end if;
    insert into public.trip_members as tm (owner_id, trip_id, user_id, role) values (inv.owner_id, inv.trip_id, uid, inv.role)
      on conflict (owner_id, trip_id, user_id) do update set role = case when excluded.role = 'editor' then 'editor' else tm.role end;
    return inv.trip_id;
  end if;
  select * into ii from public.item_invites where token = p_token and revoked_at is null;
  if not found then raise exception 'invite not found'; end if;
  if ii.owner_id = uid then return ii.trip_id; end if;
  if not exists(select 1 from public.records r where r.user_id = ii.owner_id and r.id = ii.item_id and r.kind = 'item' and not r.deleted) then
    raise exception 'invite not found';
  end if;
  insert into public.item_members (owner_id, trip_id, item_id, user_id) values (ii.owner_id, ii.trip_id, ii.item_id, uid)
    on conflict (owner_id, item_id, user_id) do nothing;
  return ii.trip_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.trip_people(p_owner uuid, p_trip text)
 RETURNS TABLE(user_id uuid, name text, role text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid());
begin
  if uid is null or not (uid = p_owner or private.trip_role(p_owner, p_trip) is not null) then
    raise exception 'forbidden';
  end if;
  return query
    select u.id, coalesce(nullif(u.raw_user_meta_data->>'name', ''), u.email)::text, 'owner'::text
      from auth.users u where u.id = p_owner
    union all
    select u.id, coalesce(nullif(u.raw_user_meta_data->>'name', ''), u.email)::text, m.role
      from public.trip_members m join auth.users u on u.id = m.user_id
      where m.owner_id = p_owner and m.trip_id = p_trip;
end $function$
;
CREATE OR REPLACE FUNCTION public.event_invite_info(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare inv public.event_invites; ev public.records; uid uuid := (select auth.uid());
begin
  select * into inv from public.event_invites where token = p_token and revoked_at is null;
  if not found then return null; end if;
  select * into ev from public.records where user_id = inv.owner_id and id = inv.item_id
    and kind = 'item' and data->>'category' = 'voucher' and not deleted;
  if not found or not exists (select 1 from public.records t
    where t.user_id = inv.owner_id and t.id = ev.trip_id and t.kind = 'trip' and not t.deleted)
    then return null; end if;
  return jsonb_build_object(
    'item_id', inv.item_id, 'trip_id', case when inv.scope = 'trip' or uid = inv.owner_id then ev.trip_id else null end,
    'scope', inv.scope, 'role', inv.role, 'title', ev.data->>'title',
    'owner_name', (select coalesce(nullif(u.raw_user_meta_data->>'name', ''), split_part(u.email, '@', 1)) from auth.users u where u.id = inv.owner_id),
    'own', coalesce(uid = inv.owner_id, false),
    'joined', uid is not null and exists (select 1 from public.event_members m
      where m.owner_id = inv.owner_id and m.item_id = inv.item_id and m.user_id = uid)
      and (inv.scope = 'event' or private.trip_role(inv.owner_id, ev.trip_id) is not null)
  );
end $function$
;
CREATE OR REPLACE FUNCTION public.item_discussion(p_owner uuid, p_item text)
 RETURNS TABLE(id uuid, user_id uuid, name text, kind text, body text, created_at timestamp with time zone, edited_at timestamp with time zone, voters jsonb, voted boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid());
begin
  if not private.can_discuss(p_owner, p_item) then raise exception 'forbidden'; end if;
  return query
    select c.id, c.user_id, coalesce(nullif(u.raw_user_meta_data->>'name', ''), split_part(u.email, '@', 1))::text,
      c.kind, c.body, c.created_at, c.edited_at,
      coalesce((select jsonb_agg(coalesce(nullif(vu.raw_user_meta_data->>'name', ''), split_part(vu.email, '@', 1)) order by v.created_at)
        from public.item_comment_votes v join auth.users vu on vu.id = v.user_id where v.comment_id = c.id), '[]'::jsonb),
      exists(select 1 from public.item_comment_votes v where v.comment_id = c.id and v.user_id = uid)
    from public.item_comments c left join auth.users u on u.id = c.user_id
    where c.owner_id = p_owner and c.item_id = p_item
    order by c.created_at;
end $function$
;
CREATE OR REPLACE FUNCTION public.event_people(p_item text)
 RETURNS TABLE(user_id uuid, name text, scope text, role text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid()); ev public.records;
begin
  select * into ev from public.records r where r.user_id = uid and r.id = p_item and r.kind = 'item' and not r.deleted;
  if uid is null or not found then raise exception 'forbidden'; end if;
  return query select u.id, coalesce(nullif(u.raw_user_meta_data->>'name', ''), u.email)::text,
    case when tm.role is null then 'event' else 'trip' end, coalesce(tm.role, 'viewer')
    from public.event_members m join auth.users u on u.id = m.user_id
    left join public.trip_members tm on tm.owner_id = m.owner_id and tm.trip_id = ev.trip_id and tm.user_id = m.user_id
    where m.owner_id = uid and m.item_id = p_item order by m.joined_at;
end $function$
;

-- One canonical display name per account. No email is copied into profiles.
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text check (name is null or (name = btrim(name) and char_length(name) between 1 and 50 and name !~ '^[[:space:]]*$'))
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name) on public.profiles to authenticated;

-- Internal lookup avoids recursive membership policies. No public RPC endpoint.
create function private.can_read_profile(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (
    p_user = (select auth.uid()) or exists (
      select 1 from public.records r
      where r.kind = 'trip' and not r.deleted and (
        r.user_id = (select auth.uid()) or exists (
          select 1 from public.trip_members mine where mine.owner_id = r.user_id
          and mine.trip_id = r.id and mine.user_id = (select auth.uid())
        )
      ) and (p_user = r.user_id or exists (
        select 1 from public.trip_members other where other.owner_id = r.user_id
        and other.trip_id = r.id and other.user_id = p_user
      ))
    )
  );
$$;
revoke all on function private.can_read_profile(uuid) from public, anon;
grant execute on function private.can_read_profile(uuid) to authenticated;
create policy "own and fellow traveller names" on public.profiles for select to authenticated
using (private.can_read_profile(user_id));
create policy "edit own name" on public.profiles for update to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Keep auth metadata compatible with old app versions. It is display data only,
-- never used to decide membership or permissions. Empty legacy names remain null.
create function private.sync_profile_name() returns trigger
language plpgsql security definer set search_path = '' as $$
declare value text := btrim(new.raw_user_meta_data->>'name');
begin
  if value is null or char_length(value) not between 1 and 50 or value ~ '^[[:space:]]*$' then value := null; end if;
  if tg_op = 'INSERT' then
    insert into public.profiles(user_id, name) values (new.id, value);
  elsif new.raw_user_meta_data->>'name' is distinct from old.raw_user_meta_data->>'name' then
    insert into public.profiles(user_id, name) values (new.id, value)
    on conflict (user_id) do update set name = excluded.name;
  end if;
  return new;
end $$;
revoke all on function private.sync_profile_name() from public, anon, authenticated;
create trigger sync_profile_name after insert or update of raw_user_meta_data on auth.users
for each row execute function private.sync_profile_name();
insert into public.profiles(user_id, name)
select id, case when char_length(btrim(raw_user_meta_data->>'name')) between 1 and 50
  and btrim(raw_user_meta_data->>'name') !~ '^[[:space:]]*$' then btrim(raw_user_meta_data->>'name') end
from auth.users;

-- Update existing guarded RPCs without losing deployed support for older item
-- invitations. Return shapes, permission checks and grants stay unchanged.
-- Each function reads the canonical profile, with a privacy-safe fallback.
do $migration$
declare fn record; definition text; updated text; alias text;
begin
  for fn in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in
      ('trip_people','event_people','item_people','invite_info','event_invite_info','item_discussion')
  loop
    definition := pg_get_functiondef(fn.oid);
    updated := definition;
    foreach alias in array array['u', 'vu'] loop
      updated := replace(updated,
        format('coalesce(nullif(%s.raw_user_meta_data->>''name'', ''''), %s.email)', alias, alias),
        format('coalesce((select p.name from public.profiles p where p.user_id = %s.id), ''Попутчик'')', alias));
      updated := replace(updated,
        format('coalesce(nullif(%s.raw_user_meta_data->>''name'', ''''), split_part(%s.email, ''@'', 1))', alias, alias),
        format('coalesce((select p.name from public.profiles p where p.user_id = %s.id), ''Попутчик'')', alias));
    end loop;
    if updated like '%raw_user_meta_data%' then raise exception 'Unrecognised name lookup in %', fn.oid::regprocedure; end if;
    if updated <> definition then execute updated; end if;
  end loop;
end $migration$;

create table public.admins(user_id uuid primary key references auth.users(id));
alter table public.admins enable row level security;
grant select,insert,update,delete on public.admins to authenticated;
create table public.shares(token text primary key,user_id uuid default auth.uid(),trip_id text,include_details boolean default false,revoked_at timestamptz,created_at timestamptz default now());
alter table public.shares enable row level security;
grant all on public.shares to authenticated;
create policy own on public.shares for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
alter table public.records add primary key(user_id,id);
alter table public.records enable row level security;
grant all on public.records to authenticated;
create policy own on public.records for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy members_read on public.records for select to authenticated using(private.trip_role(user_id,trip_id) is not null);
create policy members_write on public.records for update to authenticated using(kind in ('trip','item','attachment') and private.trip_role(user_id,trip_id)='editor') with check(private.trip_role(user_id,trip_id)='editor' and not(kind='trip' and deleted));
create policy members_insert on public.records for insert to authenticated with check(kind in ('item','attachment') and private.trip_role(user_id,trip_id)='editor');
alter table public.trip_members enable row level security;
grant all on public.trip_members to authenticated;
create policy members on public.trip_members for select to authenticated using(owner_id=auth.uid() or user_id=auth.uid());
alter table public.trip_invites enable row level security;
grant all on public.trip_invites to authenticated;
create policy own on public.trip_invites for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create schema storage;
create function storage.foldername(text) returns text[] language sql as $$ select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
create function storage.filename(text) returns text language sql as $$ select (string_to_array($1,'/'))[array_length(string_to_array($1,'/'),1)] $$;
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
grant usage on schema storage to authenticated;
grant all on storage.objects to authenticated;
alter table storage.objects enable row level security;

CREATE OR REPLACE FUNCTION public.records_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.server_updated_at := clock_timestamp();
  if new.kind = 'trip' then
    new.trip_id := new.id;
    new.item_id := null;
  elsif new.kind = 'item' then
    if new.data ? 'tripId' then new.trip_id := new.data->>'tripId';
    elsif tg_op = 'UPDATE' then new.trip_id := old.trip_id; end if;
    new.item_id := new.id;
  elsif new.kind = 'attachment' then
    if new.data->>'ownerType' = 'doc' then
      new.trip_id := null;
      new.item_id := null;
    elsif new.data->>'ownerType' = 'item' then
      new.item_id := new.data->>'ownerId';
      new.trip_id := coalesce(
        (select r.trip_id from public.records r where r.user_id = new.user_id and r.id = new.data->>'ownerId' and r.kind = 'item'),
        new.trip_id);
    elsif tg_op = 'UPDATE' then
      new.trip_id := old.trip_id;
      new.item_id := old.item_id;
    end if;
  else
    new.trip_id := null;
    new.item_id := null;
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists(select 1 from public.admins where user_id = auth.uid());
$function$
;
CREATE OR REPLACE FUNCTION private.event_access(p_owner uuid, p_item text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.event_members m join public.records r
      on r.user_id = m.owner_id and r.id = m.item_id and r.kind = 'item'
    where m.owner_id = p_owner and m.item_id = p_item and m.user_id = (select auth.uid())
      and not r.deleted and r.data->>'category' = 'voucher'
  );
$function$
;
CREATE OR REPLACE FUNCTION private.file_role(p_name text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(private.trip_role(r.user_id, r.trip_id), private.item_role(r.user_id, r.item_id)) from public.records r
  where r.kind = 'attachment' and (r.trip_id is not null or r.item_id is not null)
    and r.user_id::text = (storage.foldername(p_name))[1] and r.id = storage.filename(p_name);
$function$
;
create trigger records_touch before insert or update on public.records for each row execute function public.records_touch();
create policy files_read on storage.objects for select to authenticated using(bucket_id='files' and (split_part(name,'/',1)=auth.uid()::text or private.file_role(name) is not null));
create policy files_insert on storage.objects for insert to authenticated with check(bucket_id='files' and (split_part(name,'/',1)=auth.uid()::text or private.file_role(name)='editor'));
create policy files_update on storage.objects for update to authenticated using(bucket_id='files' and (split_part(name,'/',1)=auth.uid()::text or private.file_role(name)='editor')) with check(bucket_id='files' and (split_part(name,'/',1)=auth.uid()::text or private.file_role(name)='editor'));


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
