-- Minimize only preview output; do not change join_trip/join_event, grants or RLS.
create or replace function public.invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare inv public.trip_invites; legacy public.item_invites;
begin
 if p_token is null or length(p_token) not between 20 and 200 then return null; end if;
 select * into inv from public.trip_invites where token=p_token and revoked_at is null;
 if found then
  if not exists(select 1 from public.records where user_id=inv.owner_id and id=inv.trip_id and kind='trip' and not deleted
   and coalesce(data->>'trashedAt','') in ('','0') and coalesce(data->>'planningDraft','false')='false') then return null; end if;
  return jsonb_build_object('type','trip','scope','trip','role',case when inv.role='editor' then 'editor' else 'viewer' end);
 end if;
 -- Existing older single-item invitations remain joinable through unchanged join_trip.
 select * into legacy from public.item_invites where token=p_token and revoked_at is null;
 if found and exists(select 1 from public.records where user_id=legacy.owner_id and id=legacy.item_id and kind='item' and not deleted)
 and exists(select 1 from public.records where user_id=legacy.owner_id and id=legacy.trip_id and kind='trip' and not deleted
 and coalesce(data->>'trashedAt','') in ('','0') and coalesce(data->>'planningDraft','false')='false') then
  return jsonb_build_object('type','event','scope','event','role','viewer');
 end if;
 return null;
end $$;
create or replace function public.event_invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare inv public.event_invites; ev public.records;
begin
 if p_token is null or length(p_token) not between 20 and 200 then return null; end if;
 select * into inv from public.event_invites where token=p_token and revoked_at is null;
 if not found then return null; end if;
 select * into ev from public.records where user_id=inv.owner_id and id=inv.item_id and kind='item' and data->>'category'='voucher' and not deleted;
 if not found or not exists(select 1 from public.records where user_id=inv.owner_id and id=ev.trip_id and kind='trip' and not deleted
 and coalesce(data->>'trashedAt','') in ('','0') and coalesce(data->>'planningDraft','false')='false') then return null; end if;
 return jsonb_build_object('type','event','scope',case when inv.scope='trip' then 'trip' else 'event' end,
 'role',case when inv.scope='trip' and inv.role='editor' then 'editor' else 'viewer' end);
end $$;
-- CREATE OR REPLACE preserves the existing preview EXECUTE grants.
-- No new grants and no changes to join RPC definitions.
