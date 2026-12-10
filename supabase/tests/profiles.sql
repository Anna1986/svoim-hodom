-- Synthetic fixtures only. Run as database owner; the transaction always rolls back.
begin;
create function pg_temp.assert_profile(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %', label; end if; end $$;
insert into auth.users(id,email,raw_user_meta_data) values
 ('20000000-0000-0000-0000-000000000001','profile-owner@example.test','{"name":"Анна"}'),
 ('20000000-0000-0000-0000-000000000002','profile-guest@example.test','{}'),
 ('20000000-0000-0000-0000-000000000003','profile-other@example.test','{"name":"Саша"}'),
 ('20000000-0000-0000-0000-000000000004','profile-stranger@example.test','{"name":"Посторонний"}');
select pg_temp.assert_profile((select name='Анна' from public.profiles where user_id='20000000-0000-0000-0000-000000000001'),'signup trigger saves name');
select pg_temp.assert_profile((select name is null from public.profiles where user_id='20000000-0000-0000-0000-000000000002'),'old unnamed account remains valid');
insert into public.records(user_id,id,kind,trip_id,data) values
 ('20000000-0000-0000-0000-000000000001','profile-trip-a','trip','profile-trip-a','{"id":"profile-trip-a","title":"Synthetic trip"}'),
 ('20000000-0000-0000-0000-000000000001','profile-trip-b','trip','profile-trip-b','{"id":"profile-trip-b","title":"Another synthetic trip"}');
insert into public.trip_invites(token,owner_id,trip_id,role) values
 ('profile-fixture-invite-0123456789','20000000-0000-0000-0000-000000000001','profile-trip-a','viewer');
insert into public.trip_members(owner_id,trip_id,user_id,role) values
 ('20000000-0000-0000-0000-000000000001','profile-trip-a','20000000-0000-0000-0000-000000000003','editor'),
 ('20000000-0000-0000-0000-000000000001','profile-trip-b','20000000-0000-0000-0000-000000000002','viewer');
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_profile(public.join_trip('profile-fixture-invite-0123456789')='profile-trip-a','accept trip invitation');
select pg_temp.assert_profile(public.join_trip('profile-fixture-invite-0123456789')='profile-trip-a','repeated acceptance is safe');
select pg_temp.assert_profile((select count(*)=3 from public.profiles),'member sees only self and fellow travellers');
select pg_temp.assert_profile((select name='Попутчик' from public.trip_people('20000000-0000-0000-0000-000000000001','profile-trip-a') where user_id='20000000-0000-0000-0000-000000000002'),'no email fallback');
select pg_temp.assert_profile((select name='Анна' and role='owner' from public.trip_people('20000000-0000-0000-0000-000000000001','profile-trip-a') where user_id='20000000-0000-0000-0000-000000000001'),'organiser name and role');
update public.profiles set name='Маша' where user_id='20000000-0000-0000-0000-000000000002';
select pg_temp.assert_profile((select name='Маша' from public.trip_people('20000000-0000-0000-0000-000000000001','profile-trip-a') where user_id='20000000-0000-0000-0000-000000000002'),'edited name in first trip');
select pg_temp.assert_profile((select name='Маша' from public.trip_people('20000000-0000-0000-0000-000000000001','profile-trip-b') where user_id='20000000-0000-0000-0000-000000000002'),'edited name in second trip');
do $$ declare affected int; begin
  update public.profiles set name='Hacked' where user_id='20000000-0000-0000-0000-000000000001';
  get diagnostics affected = row_count;
  perform pg_temp.assert_profile(affected=0,'cannot edit organiser name');
  begin
    update public.profiles set user_id='20000000-0000-0000-0000-000000000004' where user_id='20000000-0000-0000-0000-000000000002';
    raise exception 'FAILED: can reassign profile';
  exception when insufficient_privilege then null; end;
  begin
    update public.profiles set name=repeat('a',51) where user_id='20000000-0000-0000-0000-000000000002';
    raise exception 'FAILED: accepts overlong name';
  exception when check_violation then null; end;
  begin
    update public.profiles set name='   ' where user_id='20000000-0000-0000-0000-000000000002';
    raise exception 'FAILED: accepts blank name';
  exception when check_violation then null; end;
end $$;
reset role;
-- Old app versions changing auth metadata still update the profile.
update auth.users set raw_user_meta_data='{"name":"Мария"}' where id='20000000-0000-0000-0000-000000000002';
select pg_temp.assert_profile((select name='Мария' from public.profiles where user_id='20000000-0000-0000-0000-000000000002'),'legacy metadata update supported');
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_profile((select count(*)=1 from public.profiles),'stranger sees own profile only');
do $$ begin
  begin
    perform * from public.trip_people('20000000-0000-0000-0000-000000000001','profile-trip-a');
    raise exception 'FAILED: stranger can read trip roster';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin
    perform * from public.profiles;
    raise exception 'FAILED: anonymous profile read allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Revocation immediately removes direct profile visibility.
delete from public.trip_members where user_id='20000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_profile((select count(*)=1 from public.profiles),'removed member loses profile visibility');
reset role;
rollback;
