-- Ephemeral cluster only. Minimal prerequisites missing from the migration history.
create role authenticated nologin;
create role anon nologin;
create schema auth;
create schema storage;
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table auth.users(
  id uuid primary key, email text unique not null check(email like '%@example.invalid'),
  raw_user_meta_data jsonb not null, created_at timestamptz
);
create function storage.foldername(text) returns text[] language sql immutable as
$$ select (string_to_array($1,'/'))[1:1] $$;
create function storage.filename(text) returns text language sql immutable as
$$ select split_part($1,'/',2) $$;
create table storage.objects(
  bucket_id text not null, name text primary key, bytes bytea not null, sha256 text not null,
  check(encode(sha256(bytes),'hex')=sha256)
);
create table public.records(
  user_id uuid references auth.users, id text, kind text not null, data jsonb not null,
  deleted boolean not null default false, updated_at bigint not null,
  server_updated_at timestamptz default now(), primary key(user_id,id)
);
create table public.shares(user_id uuid, trip_id text, revoked_at timestamptz);
alter table public.records enable row level security;
alter table storage.objects enable row level security;
alter table public.shares enable row level security;
grant usage on schema auth,storage to authenticated;
grant select,update on public.records to authenticated;
grant select on storage.objects to authenticated;
create policy owner on public.records to authenticated using(user_id=auth.uid());
create policy owner on storage.objects for select to authenticated
using(bucket_id='files' and split_part(name,'/',1)=auth.uid()::text);
