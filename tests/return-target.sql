-- Candidate-only additions, never applied to deployed tables.
grant select on public.trip_members, public.support_access_log, public.support_messages,
 public.support_grants, public.admins to authenticated;
grant insert on public.support_messages to authenticated;
grant usage on all sequences in schema public to authenticated;
create trigger records_touch before insert or update on public.records
for each row execute function public.records_touch();

-- The existing member policies do not exclude soft-deleted trips.
-- Narrow them on the rehearsal target, including access by file path.
create function private.return_visible(owner_id uuid, tid text) returns boolean
language sql stable security definer set search_path='' as $$
  select owner_id=auth.uid() or exists (
    select from public.records t where t.user_id=owner_id and t.id=tid and t.kind='trip'
      and not t.deleted and t.data->>'trashedAt' is null)
$$;
create policy return_trash on public.records as restrictive for select to authenticated
using (private.return_visible(user_id,trip_id));
create policy return_files on storage.objects as restrictive for select to authenticated
using (exists (select from public.records r where r.kind='attachment' and not r.deleted
  and name=r.user_id::text||'/'||r.id));

-- Extra source relationships have no lossless equivalent in public tables.
-- Store the full verified projection in a closed schema. No app grants.
create schema recovery;
revoke all on schema recovery from public,anon,authenticated;
create table recovery.workspace(id boolean primary key check(id), payload jsonb not null);
create table recovery.journals(uid uuid references auth.users, device uuid, payload jsonb not null,
  digest text not null, primary key(uid,device));
create table recovery.jobs(key uuid primary key,uid uuid,device uuid,seq bigint,payload jsonb not null,
  unique(uid,device,seq),foreign key(uid,device) references recovery.journals);
create table recovery.receipt(id boolean primary key check(id), digest text not null,manifest jsonb not null);
alter table recovery.workspace enable row level security;
alter table recovery.journals enable row level security;
alter table recovery.jobs enable row level security;
alter table recovery.receipt enable row level security;
alter table recovery.receipt add column target_hash text;
