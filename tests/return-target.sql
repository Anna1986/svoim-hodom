-- Candidate-only additions, never applied to deployed tables.
grant select on public.trip_members, public.support_access_log, public.support_messages,
 public.support_grants, public.admins to authenticated;
grant insert on public.support_messages to authenticated;
grant usage on all sequences in schema public to authenticated;
create trigger records_touch before insert or update on public.records
for each row execute function public.records_touch();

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
