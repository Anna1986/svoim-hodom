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
