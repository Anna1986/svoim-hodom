-- Operator-reviewed fragment for an isolated return transaction, never auto-applied.
-- Only for the reviewed application schema. Preserve owners and EXECUTE ACLs.
-- Scope excludes legacy item sharing, active links and transferred support grants.
do $$
begin
  if exists(select from public.support_grants)
    or exists(select from public.shares where revoked_at is null)
    or exists(select from public.event_invites where revoked_at is null)
    or exists(select from public.trip_invites where revoked_at is null)
  then raise exception 'RETURN_CAPABILITIES_ACTIVE'; end if;
  if to_regclass('public.item_members') is not null then
    if exists(select from public.item_members) or exists(select from public.item_invites where revoked_at is null)
    then raise exception 'RETURN_ITEM_ACCESS'; end if;
  end if;
end $$;

create or replace function private.trip_role(p_owner uuid,p_trip text) returns text
language sql stable security definer set search_path='' as $$
  select m.role from public.trip_members m
  join public.records t on t.user_id=m.owner_id and t.id=m.trip_id and t.kind='trip'
  where m.owner_id=p_owner and m.trip_id=p_trip and m.user_id=auth.uid()
    and not t.deleted and t.data->>'trashedAt' is null
$$;

create or replace function private.event_access(p_owner uuid,p_item text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.event_members m
    join public.records e on e.user_id=m.owner_id and e.id=m.item_id and e.kind='item'
    join public.records t on t.user_id=e.user_id and t.id=e.trip_id and t.kind='trip'
    where m.owner_id=p_owner and m.item_id=p_item and m.user_id=auth.uid()
      and not e.deleted and e.data->>'category'='voucher'
      and not t.deleted and t.data->>'trashedAt' is null)
$$;

-- SECURITY DEFINER bypasses table RLS, so also filter the RPC itself.
create or replace function public.my_events() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('owner_id',m.owner_id,'item',e.data)
    order by e.data->>'startDate',e.data->>'startTime'),'[]'::jsonb)
  from public.event_members m join public.records e on e.user_id=m.owner_id and e.id=m.item_id
  where m.user_id=auth.uid() and private.event_access(m.owner_id,m.item_id)
$$;

-- Do not allow an editor to trash a trip or to restore it by writing a new payload.
create policy return_records on public.records as restrictive for all to authenticated
using (user_id=auth.uid() or private.trip_role(user_id,trip_id) is not null or
  (kind='item' and private.event_access(user_id,id)) or
  (kind='attachment' and data->>'ownerType'='item' and private.event_access(user_id,data->>'ownerId')))
with check (user_id=auth.uid() or (private.trip_role(user_id,trip_id)='editor'
  and (kind<>'trip' or (not deleted and data->>'trashedAt' is null))));

create policy return_files on storage.objects as restrictive for all to authenticated
using (bucket_id<>'files' or split_part(name,'/',1)=auth.uid()::text or exists (
  select from public.records r where r.kind='attachment' and not r.deleted
    and name=r.user_id::text||'/'||r.id))
with check (bucket_id<>'files' or split_part(name,'/',1)=auth.uid()::text or exists (
  select from public.records r where r.kind='attachment' and not r.deleted
    and name=r.user_id::text||'/'||r.id and private.trip_role(r.user_id,r.trip_id)='editor'));

-- Keep unsupported legacy item grants and bearer links closed during recovery.
do $$
declare f regprocedure;
begin
  foreach f in array array[to_regprocedure('public.my_item_access()'),
      to_regprocedure('public.invite_info(text)'),to_regprocedure('public.event_invite_info(text)'),
      to_regprocedure('public.join_event(text)'),to_regprocedure('public.join_trip(text)')]
  loop
    if f is not null then execute format('revoke execute on function %s from public,anon,authenticated',f); end if;
  end loop;
end $$;
