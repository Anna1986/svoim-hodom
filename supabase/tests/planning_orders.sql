-- Run as the database owner. All synthetic accounts, files and orders roll back.
begin;
create function pg_temp.assert_order(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
insert into auth.users(id,email,raw_user_meta_data) values
 ('40000000-0000-0000-0000-000000000001','planner@example.test','{"name":"Администратор"}'),
 ('40000000-0000-0000-0000-000000000002','customer@example.test','{"name":"Заказчик"}'),
 ('40000000-0000-0000-0000-000000000003','second-planner@example.test','{"name":"Другой администратор"}'),
 ('40000000-0000-0000-0000-000000000004','stranger@example.test','{"name":"Посторонний","role":"admin","is_admin":true}');
insert into public.admins(user_id) values ('40000000-0000-0000-0000-000000000001'),('40000000-0000-0000-0000-000000000003');
set local role authenticated;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_order(not public.is_admin(),'editable metadata cannot grant administrator role');
do $$ begin
  begin insert into public.admins(user_id) values('40000000-0000-0000-0000-000000000004');raise exception 'FAILED: can self assign admin';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000002',true);
insert into public.planning_orders(id,details) values ('41000000-0000-0000-0000-000000000001',
 '{"destination":"Париж","origin":"Самара","startDate":"2027-05-01","endDate":"2027-05-07","duration":7,"adults":2,"children":[5,12],"budget":"200000.50","currency":"RUB","preferences":["culture","family"],"wishes":"Искусственные тестовые данные"}');
select pg_temp.assert_order((select count(*)=1 from public.planning_orders),'customer sees own order');
select pg_temp.assert_order((select count(*)=0 from public.planning_notifications),'admin notification hidden from customer');
do $$ declare n int;begin
 update public.planning_orders set status='working' where id='41000000-0000-0000-0000-000000000001';get diagnostics n=row_count;perform pg_temp.assert_order(n=0,'customer cannot change status');
 begin update public.planning_orders set planner_id='40000000-0000-0000-0000-000000000002' where id='41000000-0000-0000-0000-000000000001';raise exception 'FAILED: can assign planner';exception when insufficient_privilege then null;end;
 begin insert into public.planning_orders(id,customer_id,details) select gen_random_uuid(),'40000000-0000-0000-0000-000000000004',details from public.planning_orders;raise exception 'FAILED: can impersonate customer';exception when insufficient_privilege then null;end;
 begin perform public.compose_planning_order('41000000-0000-0000-0000-000000000001');raise exception 'FAILED: customer can compose';exception when raise_exception then if sqlerrm<>'forbidden' then raise;end if;end;
end $$;
select pg_temp.assert_order(not private.valid_planning_details('{"destination":"X"}'),'invalid request rejected');
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000001',true);
select pg_temp.assert_order(public.is_admin(),'server admin registry');
select pg_temp.assert_order((select count(*)=1 from public.planning_notifications where kind='new_order'),'new order notifies administrator');
select pg_temp.assert_order((select name='Заказчик' and email='customer@example.test' from public.planning_customers() where user_id='40000000-0000-0000-0000-000000000002'),'customer contact available to administrator');
select set_config('test.planning_trip',public.compose_planning_order('41000000-0000-0000-0000-000000000001'),true);
select pg_temp.assert_order(public.compose_planning_order('41000000-0000-0000-0000-000000000001')=current_setting('test.planning_trip'),'compose retries reuse the same entity');
select pg_temp.assert_order((select count(*)=1 from public.records where kind='trip'),'one draft trip');
insert into public.records(id,kind,data) values
 ('planning-flight','item',jsonb_build_object('id','planning-flight','tripId',current_setting('test.planning_trip'),'category','flight','title','Тестовый перелёт')),
 ('planning-hotel','item',jsonb_build_object('id','planning-hotel','tripId',current_setting('test.planning_trip'),'category','hotel','title','Тестовый отель')),
 ('planning-event','item',jsonb_build_object('id','planning-event','tripId',current_setting('test.planning_trip'),'category','voucher','title','Тестовая экскурсия')),
 ('planning-file','attachment',jsonb_build_object('id','planning-file','ownerType','item','ownerId','planning-flight','name','Билет.pdf'));
insert into storage.objects(bucket_id,name) values('files','40000000-0000-0000-0000-000000000001/planning-file');
insert into public.planning_comments(order_id,body) values('41000000-0000-0000-0000-000000000001','Внутренняя заметка, не для заказчика');
update public.planning_orders set status='clarify' where id='41000000-0000-0000-0000-000000000001';
do $$ begin
 begin insert into public.shares(token,trip_id) values('planning-share-fixture-0123456789',current_setting('test.planning_trip'));raise exception 'FAILED: draft can be shared';exception when raise_exception then if sqlerrm<>'planning draft is private' then raise;end if;end;
 begin insert into public.trip_invites(token,trip_id,role) values('planning-invite-fixture-01234567',current_setting('test.planning_trip'),'editor');raise exception 'FAILED: can invite before handoff';exception when raise_exception then if sqlerrm<>'planning draft is private' then raise;end if;end;
 begin update public.planning_orders set status='ready' where id='41000000-0000-0000-0000-000000000001';raise exception 'FAILED: ready before handoff';exception when check_violation then null;end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_order((select count(*)=0 from public.records),'customer cannot read draft records');
select pg_temp.assert_order((select count(*)=0 from storage.objects),'customer cannot read draft tickets');
select pg_temp.assert_order((select count(*)=0 from public.planning_comments),'internal comments hidden from customer');
do $$ begin
 begin insert into public.planning_comments(order_id,body) values('41000000-0000-0000-0000-000000000001','Unapproved');raise exception 'FAILED: customer can write internal notes';exception when insufficient_privilege then null;end;
 begin perform * from public.planning_customers();raise exception 'FAILED: customer can list contacts';exception when raise_exception then if sqlerrm<>'forbidden' then raise;end if;end;
 begin perform public.deliver_planning_order('41000000-0000-0000-0000-000000000001');raise exception 'FAILED: customer can hand off';exception when raise_exception then if sqlerrm<>'forbidden' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_order((select count(*)=1 from public.planning_orders where id='41000000-0000-0000-0000-000000000001'),'other administrator sees order');
do $$ begin
 begin perform public.deliver_planning_order('41000000-0000-0000-0000-000000000001');raise exception 'FAILED: other planner can deliver';exception when raise_exception then if sqlerrm<>'another planner' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000001',true);
select pg_temp.assert_order(public.deliver_planning_order('41000000-0000-0000-0000-000000000001')=current_setting('test.planning_trip'),'handoff returns original trip');
select pg_temp.assert_order(public.deliver_planning_order('41000000-0000-0000-0000-000000000001')=current_setting('test.planning_trip'),'handoff is idempotent');
select pg_temp.assert_order((select count(*)=1 from public.records where kind='trip'),'handoff does not clone trip');
select pg_temp.assert_order((select status='ready' and delivered_at is not null from public.planning_orders where id='41000000-0000-0000-0000-000000000001'),'handoff sets ready status atomically');
select pg_temp.assert_order((select count(*)=1 from public.trip_members where user_id='40000000-0000-0000-0000-000000000002' and role='editor'),'single editor membership');
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_order((select count(*)=5 from public.records),'customer receives full original plan');
select pg_temp.assert_order((select count(*)=1 from storage.objects),'customer receives original ticket access');
select pg_temp.assert_order((select count(*)=1 from public.planning_notifications where kind='delivered'),'customer receives exactly one handoff notification');
update public.planning_notifications set read_at=now();
select pg_temp.assert_order((select count(*)=0 from public.planning_notifications where read_at is null),'customer marks own notification read');
update public.records set data=jsonb_set(data,'{title}','"Изменено заказчиком"') where kind='trip';
insert into public.records(user_id,id,kind,data) values('40000000-0000-0000-0000-000000000001','planning-customer-event','item',jsonb_build_object('id','planning-customer-event','tripId',current_setting('test.planning_trip'),'category','voucher','title','Добавлено заказчиком'));
select pg_temp.assert_order((select count(*)=1 from public.records where id='planning-customer-event'),'customer can add shared events');
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000001',true);
select pg_temp.assert_order((select data->>'title'='Изменено заказчиком' from public.records where kind='trip'),'administrator retains access to same edited trip');
select pg_temp.assert_order(public.deliver_planning_order('41000000-0000-0000-0000-000000000001')=current_setting('test.planning_trip'),'handoff retry after customer edit remains safe');
select pg_temp.assert_order((select data->>'title'='Изменено заказчиком' from public.records where kind='trip'),'retry preserves customer edits');
select set_config('request.jwt.claim.sub','40000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_order((select count(*)=0 from public.planning_orders),'stranger cannot read orders through API');
select pg_temp.assert_order((select count(*)=0 from public.records),'stranger cannot read commissioned trip');
select pg_temp.assert_order((select count(*)=0 from public.planning_comments),'stranger cannot read internal notes');
select pg_temp.assert_order((select count(*)=0 from public.planning_notifications),'stranger cannot read notifications');
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin perform * from public.planning_orders;raise exception 'FAILED: anonymous order read';exception when insufficient_privilege then null;end;
 begin perform public.compose_planning_order('41000000-0000-0000-0000-000000000001');raise exception 'FAILED: anonymous compose';exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
