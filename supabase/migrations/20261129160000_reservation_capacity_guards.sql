begin;

-- Enforce that session capacity and per-role caps cannot drop below the union
-- of existing session reservations (event_session_registrations) and check-ins
-- (event_checkins), counting each participant once per session.
create or replace function public.check_session_reservation_limits(
  p_event uuid,
  p_session uuid,
  p_capacity integer,
  p_caps jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  occupied_total integer;
begin
  if p_session is null then return; end if;

  with occupied as (
    select r.participant_id
    from public.event_session_registrations r
    where r.event_id = p_event and r.session_id = p_session
    union
    select c.participant_id
    from public.event_checkins c
    where c.event_id = p_event and c.session_id = p_session
  )
  select count(*) into occupied_total from occupied;

  if occupied_total > p_capacity then
    raise sqlstate 'PT409'
      using message = 'The capacity is below existing reservations or check-ins for a session.';
  end if;

  if exists (
    with occupied as (
      select r.participant_id
      from public.event_session_registrations r
      where r.event_id = p_event and r.session_id = p_session
      union
      select c.participant_id
      from public.event_checkins c
      where c.event_id = p_event and c.session_id = p_session
    )
    select 1
    from occupied o
    join public.event_participants p
      on p.event_id = p_event and p.id = o.participant_id
    group by p.role_id
    having count(*) > coalesce((p_caps->>p.role_id::text)::integer, 0)
  ) then
    raise sqlstate 'PT409'
      using message = 'A role cap is below existing reservations or check-ins for a session.';
  end if;
end;
$$;

revoke execute on function public.check_session_reservation_limits(uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.check_session_reservation_limits(uuid,uuid,integer,jsonb) to service_role;

-- Update manage_scheduled_event to:
-- 1. Enforce reservation-aware capacity checks on both shared and per-session edits.
-- 2. Enforce optimistic concurrency via optional expected_venue on shared venue edits.
create or replace function public.manage_scheduled_event(p_event uuid, p_admin uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  event_row public.events%rowtype;
  venue_row public.event_venues%rowtype;
  session_row public.event_schedule%rowtype;
  selected_venue uuid;
  saved_session jsonb;
  target_session uuid;
begin
  if p_action not in ('venue', 'session') then
    return public.manage_scheduled_event_with_session_limits(p_event, p_admin, p_action, p_data);
  end if;
  if not exists (select 1 from public.admin_profiles where id = p_admin) then
    raise sqlstate 'PT403' using message = 'An admin profile is required.';
  end if;
  select * into event_row from public.events where id = p_event for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if event_row.event_mode <> 'scheduled' or event_row.lifecycle = 'archived' then
    raise sqlstate 'PT409' using message = 'This event cannot be edited here.';
  end if;

  if not event_row.shared_venue_capacity then
    if p_action = 'session' then
      target_session := nullif(p_data->>'id', '')::uuid;
      perform public.check_session_reservation_limits(
        p_event,
        target_session,
        (p_data->>'capacity')::integer,
        p_data->'role_caps'
      );
    end if;
    return public.manage_scheduled_event_with_session_limits(p_event, p_admin, p_action, p_data);
  end if;

  if p_action = 'session' then
    selected_venue := nullif(p_data->>'venue_id', '')::uuid;
    select * into venue_row from public.event_venues v where v.event_id = p_event and v.id = selected_venue;
    if not found then raise sqlstate 'PT400' using message = 'Select a venue belonging to this event.'; end if;
    target_session := nullif(p_data->>'id', '')::uuid;
    perform public.check_session_reservation_limits(p_event, target_session, venue_row.capacity, venue_row.role_caps);
    saved_session := public.manage_scheduled_event_with_session_limits(p_event, p_admin, p_action,
      p_data || jsonb_build_object('capacity', venue_row.capacity, 'role_caps', venue_row.role_caps));
    return saved_session;
  end if;

  selected_venue := nullif(p_data->>'id', '')::uuid;
  select * into venue_row from public.event_venues v where v.event_id = p_event and v.id = selected_venue;
  if not found then
    return public.manage_scheduled_event_with_session_limits(p_event, p_admin, p_action, p_data);
  end if;

  -- Optimistic concurrency check when the caller supplies the venue state it edited from.
  if p_data ? 'expected_venue' and jsonb_typeof(p_data->'expected_venue') = 'object' and (
    venue_row.name is distinct from p_data->'expected_venue'->>'name'
    or venue_row.capacity is distinct from (p_data->'expected_venue'->>'capacity')::integer
    or venue_row.role_caps is distinct from p_data->'expected_venue'->'role_caps'
  ) then
    raise sqlstate 'PT409'
      using message = 'This venue was updated by another admin. Refresh and review the latest limits before saving.';
  end if;

  perform public.check_event_caps(p_event, (p_data->>'capacity')::integer, p_data->'role_caps');
  update public.event_venues v
    set name = p_data->>'name', capacity = (p_data->>'capacity')::integer, role_caps = p_data->'role_caps'
    where v.event_id = p_event and v.id = selected_venue
    returning * into venue_row;

  -- Each session uses the saved room limits. Enforce both reservation counts
  -- and existing check-in / protected-seat validation; any failure rolls back the venue save.
  for session_row in select s.* from public.event_schedule s
    where s.event_id = p_event and s.venue_id = selected_venue
    order by s.id
  loop
    perform public.check_session_reservation_limits(p_event, session_row.id, venue_row.capacity, venue_row.role_caps);
    if session_row.capacity <> venue_row.capacity or session_row.role_caps <> venue_row.role_caps then
      perform public.manage_scheduled_event_with_session_limits(p_event, p_admin, 'session',
        to_jsonb(session_row) || jsonb_build_object('capacity', venue_row.capacity, 'role_caps', venue_row.role_caps));
    end if;
  end loop;
  return to_jsonb(venue_row);
end;
$$;

revoke execute on function public.manage_scheduled_event(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.manage_scheduled_event(uuid,uuid,text,jsonb) to service_role;

commit;
