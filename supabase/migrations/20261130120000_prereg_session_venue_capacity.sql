begin;

-- Extract distinct session UUIDs from pre-registration payload/metadata across all supported shapes:
-- session_ids (array), session_id (scalar), session_selections (object map), day_*_session_id keys,
-- or the sole session for single-session non-Summit events.
create or replace function public.extract_prereg_session_ids(
  p_event uuid,
  p_session uuid,
  p_data jsonb
) returns uuid[] language plpgsql stable set search_path = '' as $$
declare
  raw_session_ids jsonb;
  selected_session_ids uuid[] := '{}'::uuid[];
  metadata jsonb := coalesce(p_data->'metadata', '{}'::jsonb);
  single_session_id uuid;
  session_count integer;
begin
  if p_data ? 'session_ids' then
    raw_session_ids := p_data->'session_ids';
  elsif metadata ? 'session_ids' then
    raw_session_ids := metadata->'session_ids';
  end if;

  if raw_session_ids is not null then
    if jsonb_typeof(raw_session_ids) <> 'array' or jsonb_array_length(raw_session_ids) = 0 then
      raise sqlstate 'PT400' using message = 'Choose at least one session for this event.';
    end if;
    begin
      select array_agg(distinct nullif(btrim(val), '')::uuid)
        into selected_session_ids
        from jsonb_array_elements_text(raw_session_ids) as t(val);
    exception when invalid_text_representation then
      raise sqlstate 'PT400' using message = 'Choose a valid session for this event.';
    end;
    if selected_session_ids is null or array_position(selected_session_ids, null) is not null or cardinality(selected_session_ids) = 0 then
      raise sqlstate 'PT400' using message = 'Choose a valid session for this event.';
    end if;
    return selected_session_ids;
  end if;

  if p_session is not null then
    return array[p_session];
  end if;

  if nullif(btrim(p_data->>'session_id'), '') is not null then
    begin
      return array[(btrim(p_data->>'session_id'))::uuid];
    exception when invalid_text_representation then
      raise sqlstate 'PT400' using message = 'Choose a valid session for this event.';
    end;
  end if;

  if nullif(btrim(metadata->>'session_id'), '') is not null then
    begin
      return array[(btrim(metadata->>'session_id'))::uuid];
    exception when invalid_text_representation then
      raise sqlstate 'PT400' using message = 'Choose a valid session for this event.';
    end;
  end if;

  -- Support multi-day/multi-slot webform metadata: session_selections object & day_*_session_id keys.
  with raw_ids as (
    select btrim(val) as raw_id
    from jsonb_each_text(case when jsonb_typeof(metadata->'session_selections') = 'object' then metadata->'session_selections' else '{}'::jsonb end) as t(k, val)
    where nullif(btrim(val), '') is not null
    union
    select btrim(val) as raw_id
    from jsonb_each_text(case when jsonb_typeof(metadata) = 'object' then metadata else '{}'::jsonb end) as t(k, val)
    where k ~ '^day_[0-9]+_session_id$' and nullif(btrim(val), '') is not null
  )
  select coalesce(array_agg(distinct raw_id::uuid), '{}'::uuid[])
    into selected_session_ids
    from raw_ids
    where raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

  if cardinality(selected_session_ids) > 0 then
    return selected_session_ids;
  end if;

  -- For single-session general events, automatically reserve that sole session's venue seat.
  if p_event <> 'dd191aad-6220-4683-96e0-c82e051acb9c'::uuid then
    select count(*), (array_agg(id))[1] into session_count, single_session_id
      from public.event_schedule
      where event_id = p_event;
    if session_count = 1 then
      return array[single_session_id];
    end if;
  end if;

  return '{}'::uuid[];
end $$;

revoke execute on function public.extract_prereg_session_ids(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.extract_prereg_session_ids(uuid, uuid, jsonb) to service_role;

-- Enforce per-session venue capacity & role caps and insert reservations into event_session_registrations.
create or replace function public.reserve_prereg_sessions(
  p_event uuid,
  p_participant uuid,
  p_role uuid,
  p_session_ids uuid[]
) returns void language plpgsql set search_path = '' as $$
declare
  r public.event_roles%rowtype;
  full_session text;
begin
  if p_session_ids is null or cardinality(p_session_ids) = 0 then
    return;
  end if;

  if (select count(*) from public.event_schedule where event_id = p_event and id = any(p_session_ids)) <> cardinality(p_session_ids) then
    raise sqlstate 'PT400' using message = 'Choose a valid session for this event.';
  end if;

  if cardinality(p_session_ids) > 1 and exists (
    select 1 from public.event_schedule a
    join public.event_schedule b on a.id < b.id
    where a.event_id = p_event and b.event_id = p_event
      and a.id = any(p_session_ids) and b.id = any(p_session_ids)
      and a.starts_at < b.ends_at and b.starts_at < a.ends_at
  ) then
    raise sqlstate 'PT400' using message = 'Choose sessions that do not overlap.';
  end if;

  select * into r from public.event_roles where event_id = p_event and id = p_role;
  if not found then
    raise sqlstate 'PT400' using message = 'Choose a role for this event.';
  end if;

  -- Count each occupied seat once per session across reservations and check-ins (excluding this participant).
  with occupied as (
    select sr.session_id, sr.participant_id from public.event_session_registrations sr
      where sr.event_id = p_event and sr.session_id = any(p_session_ids) and sr.participant_id <> p_participant
    union
    select c2.session_id, c2.participant_id from public.event_checkins c2
      where c2.event_id = p_event and c2.session_id = any(p_session_ids) and c2.participant_id <> p_participant
  ), used as (
    select o.session_id,
      count(*) as total,
      count(*) filter (where p2.role_id = r.id) as role_total,
      count(*) filter (where r2.student_priority and p2.source = 'pre-reg') as student_total
    from occupied o
    join public.event_participants p2 on p2.event_id = p_event and p2.id = o.participant_id
    join public.event_roles r2 on r2.event_id = p2.event_id and r2.id = p2.role_id
    group by o.session_id
  )
  select s2.title into full_session
  from public.event_schedule s2
  left join used u on u.session_id = s2.id
  where s2.event_id = p_event and s2.id = any(p_session_ids)
    and (
      coalesce(u.role_total, 0) >= coalesce((s2.role_caps->>r.id::text)::integer, 0)
      or coalesce(u.total, 0) + (
        case when r.student_priority then 0
          else greatest(s2.reserved_students - coalesce(u.student_total, 0), 0)
        end
      ) >= s2.capacity
    )
  order by s2.starts_at limit 1;

  if found then
    raise sqlstate 'PT409' using message = format('No places are available for this role in %s.', full_session);
  end if;

  insert into public.event_session_registrations(event_id, session_id, participant_id)
  select p_event, sid, p_participant from unnest(p_session_ids) as sid
  on conflict (event_id, session_id, participant_id) do nothing;
end $$;

revoke execute on function public.reserve_prereg_sessions(uuid, uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reserve_prereg_sessions(uuid, uuid, uuid, uuid[]) to service_role;

-- Trigger for direct database inserts into event_participants (e.g. direct-Supabase webform)
-- so pre-registrations always deduct from per-session venue capacity and reject when full.
create or replace function public.sync_prereg_session_registrations()
returns trigger language plpgsql set search_path = '' as $$
declare
  selected_session_ids uuid[];
begin
  if current_setting('zaproll.skip_prereg_session_trigger', true) = 'on' then
    return new;
  end if;

  -- Serialize against concurrent registrations and capacity changes for this event.
  perform 1 from public.events where id = new.event_id and event_mode = 'scheduled' for update;
  if not found then
    return new;
  end if;

  selected_session_ids := public.extract_prereg_session_ids(
    new.event_id,
    null,
    jsonb_build_object('metadata', coalesce(new.metadata, '{}'::jsonb))
  );

  if cardinality(selected_session_ids) > 0 then
    perform public.reserve_prereg_sessions(new.event_id, new.id, new.role_id, selected_session_ids);
  end if;

  return new;
end $$;

drop trigger if exists sync_prereg_session_registrations on public.event_participants;
create trigger sync_prereg_session_registrations
  after insert on public.event_participants
  for each row
  when (new.source = 'pre-reg')
  execute function public.sync_prereg_session_registrations();

-- Update submit_scheduled_event so RPC pre-registrations also enforce per-session venue capacity
-- and reserve seats in event_session_registrations.
create or replace function public.submit_scheduled_event(p_event uuid, p_action text, p_session uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  e public.events%rowtype;
  s public.event_schedule%rowtype;
  r public.event_roles%rowtype;
  p public.event_participants%rowtype;
  c public.event_checkins%rowtype;
  verified_email text := lower(btrim(p_data->>'email'));
  check_time timestamptz;
  total integer;
  role_total integer;
  priority_total integer;
  reserve_remaining integer;
  priority_eligible boolean;
  selected_session_ids uuid[] := '{}'::uuid[];
  skip_session_sync boolean := current_setting('zaproll.skip_prereg_session_trigger', true) = 'on';
begin
  select * into e from public.events where id = p_event and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if e.lifecycle <> 'active' and not (e.lifecycle = 'draft' and p_action = 'pre-registration' and e.pre_reg_manual) then
    raise sqlstate 'PT410' using message = 'This event is closed.';
  end if;
  check_time := clock_timestamp();
  if verified_email is null or verified_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise sqlstate 'PT400' using message = 'Enter a valid verified email.';
  end if;
  select * into p from public.event_participants where event_id = p_event and email = verified_email;
  if p_action = 'pre-registration' then
    if e.pre_reg_manual then
      if not coalesce(e.pre_reg_open, false) then raise sqlstate 'PT410' using message = 'Pre-registration is closed.'; end if;
    end if;
    if p.id is not null then
      return jsonb_build_object('registration_id', p.id, 'created', false, 'source', p.source);
    end if;
    if not e.pre_reg_manual and (e.registration_opens_at is null or e.pre_reg_deadline is null or check_time < e.registration_opens_at or check_time >= e.pre_reg_deadline) then
      raise sqlstate 'PT410' using message = 'Pre-registration is closed.';
    end if;
    select * into r from public.event_roles where event_id = p_event and id = (p_data->>'role_id')::uuid;
    if not found then raise sqlstate 'PT400' using message = 'Choose a role for this event.'; end if;
    if (select count(*) from public.event_participants where event_id = p_event and role_id = r.id and source = 'pre-reg') >= r.registration_capacity then
      raise sqlstate 'PT409' using message = 'Pre-registration for this role is full.';
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(r.required_fields) f
      where nullif(btrim(p_data->'metadata'->>f), '') is null
    ) then raise sqlstate 'PT400' using message = 'Complete the required registration fields.'; end if;

    if not skip_session_sync then
      selected_session_ids := public.extract_prereg_session_ids(p_event, p_session, p_data);
      perform set_config('zaproll.skip_prereg_session_trigger', 'on', true);
    end if;

    insert into public.event_participants(event_id, role_id, email, full_name, source, metadata)
    values (p_event, r.id, verified_email, p_data->>'full_name', 'pre-reg', coalesce(p_data->'metadata', '{}'::jsonb))
    returning * into p;

    if not skip_session_sync then
      perform set_config('zaproll.skip_prereg_session_trigger', 'off', true);
      if cardinality(selected_session_ids) > 0 then
        perform public.reserve_prereg_sessions(p_event, p.id, r.id, selected_session_ids);
      end if;
    end if;

    return jsonb_build_object(
      'registration_id', p.id,
      'created', true,
      'source', p.source,
      'session_ids', to_jsonb(selected_session_ids)
    );
  end if;

  select * into s from public.event_schedule where event_id = p_event and id = p_session;
  if not found then raise sqlstate 'PT404' using message = 'Session not found for this event.'; end if;
  if p.id is not null then
    select * into c from public.event_checkins where session_id = s.id and participant_id = p.id;
  end if;
  if p_action = 'feedback' then
    if c.id is null or s.feedback_url is null then raise sqlstate 'PT409' using message = 'Feedback is unavailable.'; end if;
    insert into public.event_session_feedback(event_id, session_id, participant_id, answers)
    values (p_event, s.id, p.id, p_data->'answers') on conflict (session_id, participant_id) do nothing;
    return jsonb_build_object('checkin_id', c.id);
  end if;
  if p_action <> 'attendance' then raise sqlstate 'PT400' using message = 'Unknown submission type.'; end if;
  if s.attendance_open_override is false then
    raise sqlstate 'PT410' using message = 'Session check-in is closed.';
  end if;
  if c.id is not null then
    return jsonb_build_object('checkin_id', c.id, 'checked_in_at', c.checked_in_at, 'display_name', p.full_name, 'created', false);
  end if;
  if s.attendance_open_override is null and (check_time < s.checkin_opens_at or check_time >= s.ends_at) then
    raise sqlstate 'PT410' using message = 'Session check-in is closed.';
  end if;
  if p.source is distinct from 'pre-reg' and check_time < s.walkins_open_at then
    raise sqlstate 'PT409' using message = 'Walk-ins are not open for this session.';
  end if;
  select * into r from public.event_roles where event_id = p_event and
    id = coalesce(p.role_id, (p_data->>'role_id')::uuid);
  if not found then raise sqlstate 'PT400' using message = 'Choose a role for this event.'; end if;
  select count(*), count(*) filter (where p2.role_id = r.id),
    count(*) filter (where r2.student_priority and p2.source = 'pre-reg')
    into total, role_total, priority_total
    from public.event_checkins c2 join public.event_participants p2 on p2.id = c2.participant_id
    join public.event_roles r2 on r2.id = p2.role_id where c2.session_id = s.id;
  reserve_remaining := greatest(s.reserved_students - priority_total, 0);
  priority_eligible := r.student_priority and coalesce(p.source = 'pre-reg', false);
  if total >= s.capacity or role_total >= coalesce((s.role_caps->>r.id::text)::integer, 0)
    or (not priority_eligible and (total + reserve_remaining >= s.capacity
      or (r.student_priority and role_total + reserve_remaining >= (s.role_caps->>r.id::text)::integer))) then
    raise sqlstate 'PT409' using message = 'No places are available for this role.';
  end if;
  if p.id is null then
    if exists (
      select 1 from jsonb_array_elements_text(r.required_fields) f
      where nullif(btrim(p_data->'metadata'->>f), '') is null
    ) then raise sqlstate 'PT400' using message = 'Complete the required registration fields.'; end if;
    insert into public.event_participants(event_id, role_id, email, full_name, source, metadata)
    values (p_event, r.id, verified_email, p_data->>'full_name', 'walk-in', coalesce(p_data->'metadata', '{}'::jsonb)) returning * into p;
  end if;
  insert into public.event_checkins(event_id, session_id, participant_id, checked_in_at)
  values (p_event, s.id, p.id, check_time) returning * into c;
  return jsonb_build_object('checkin_id', c.id, 'checked_in_at', c.checked_in_at, 'display_name', p.full_name, 'created', true);
end $$;

-- Keep submit_summit_custom_registration handling its own Summit session selection rules without double-triggering.
create or replace function public.submit_summit_custom_registration(p_event uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  summit public.events%rowtype;
  participant_role public.event_roles%rowtype;
  metadata jsonb := p_data->'metadata';
  category text := metadata->>'participant_category';
  role_name text;
  selections jsonb;
  session_ids uuid[];
  receipt jsonb;
  full_session text;
begin
  select * into summit from public.events where id = p_event
    and id = 'dd191aad-6220-4683-96e0-c82e051acb9c' and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if summit.student_pre_registration_only then
    raise sqlstate 'PT409' using message = 'All participant categories must be enabled for this form.';
  end if;

  role_name := case
    when lower(btrim(coalesce(category, ''))) in ('information technology student', 'information systems student', 'computer science student') then 'Student'
    when lower(btrim(coalesce(category, ''))) = 'ccs faculty member' then 'CCS Faculty Member'
    when lower(btrim(coalesce(category, ''))) = 'alumni' then 'Alumni'
    when lower(btrim(coalesce(category, ''))) = 'other' then 'Other'
  end;
  if role_name is null then raise sqlstate 'PT400' using message = 'Choose a participant category.'; end if;
  select * into participant_role from public.event_roles r where r.event_id = p_event
    and lower(btrim(r.name)) = lower(role_name)
    and r.registration_url is not null and r.registration_template is not null;
  if not found then raise sqlstate 'PT409' using message = 'This registration category is not available.'; end if;
  if p_data->>'role_id' is not null and lower(p_data->>'role_id') <> participant_role.id::text then
    raise sqlstate 'PT400' using message = 'The participant category does not match this form.';
  end if;
  if role_name = 'Student' and public.normalize_scheduled_student_number(metadata->>'student_number') is null then
    raise sqlstate 'PT400' using message = 'Enter a valid student number.';
  end if;
  if lower(btrim(coalesce(category, ''))) = 'other' and coalesce(length(btrim(metadata->>'participant_category_other')), 0) not between 1 and 200 then
    raise sqlstate 'PT400' using message = 'Describe your participant category.';
  end if;

  selections := public.ccs_summit_session_selections(metadata);
  session_ids := array(
    select s.id from jsonb_each_text(selections) choice
    join public.event_schedule s on s.event_id = p_event and s.id::text = choice.value
      and (s.starts_at at time zone summit.timezone)::date = summit.event_date + (choice.key::int - 1)
  );
  if not (selections ?& array['1','2']) or cardinality(session_ids) <>
      (case when nullif(btrim(metadata->>'day_3_session_id'), '') is not null
        or nullif(btrim(metadata->>'day_3_session_preference'), '') is not null then 3 else 2 end) then
    raise sqlstate 'PT400' using message = 'Choose a listed session for Day 1 and Day 2, and for Day 3 if attending.';
  end if;
  if exists (
    select 1 from public.event_schedule a join public.event_schedule b on a.id < b.id
    where a.id = any(session_ids) and b.id = any(session_ids)
      and a.starts_at < b.ends_at and b.starts_at < a.ends_at
  ) then raise sqlstate 'PT400' using message = 'Choose sessions that do not overlap.'; end if;

  perform set_config('zaproll.skip_prereg_session_trigger', 'on', true);
  receipt := public.submit_scheduled_event(p_event, 'pre-registration', null,
    p_data || jsonb_build_object('role_id', participant_role.id));
  perform set_config('zaproll.skip_prereg_session_trigger', 'off', true);
  if not (receipt->>'created')::boolean then return receipt; end if;

  -- Count each occupied seat once, even when a registration already has attendance.
  with occupied as (
    select sr.session_id, sr.participant_id from public.event_session_registrations sr
      where sr.event_id = p_event and sr.session_id = any(session_ids)
    union
    select c.session_id, c.participant_id from public.event_checkins c
      where c.event_id = p_event and c.session_id = any(session_ids)
  ), used as (
    select o.session_id, count(*) as total,
      count(*) filter (where p.role_id = participant_role.id) as role_total,
      count(*) filter (where r.student_priority and p.source = 'pre-reg') as student_total
    from occupied o
    join public.event_participants p on p.event_id = p_event and p.id = o.participant_id
    join public.event_roles r on r.event_id = p.event_id and r.id = p.role_id
    group by o.session_id
  )
  select s.title into full_session from public.event_schedule s
  left join used u on u.session_id = s.id
  where s.event_id = p_event and s.id = any(session_ids)
    and (coalesce(u.role_total, 0) >= coalesce((s.role_caps->>participant_role.id::text)::int, 0)
      or coalesce(u.total, 0) + (case when participant_role.student_priority then 0
        else greatest(s.reserved_students - coalesce(u.student_total, 0), 0) end) >= s.capacity)
  order by s.starts_at limit 1;
  if found then
    raise sqlstate 'PT409' using message = format('No places are available for this category in %s.', full_session);
  end if;

  insert into public.event_session_registrations(event_id, session_id, participant_id)
    select p_event, session, (receipt->>'registration_id')::uuid from unnest(session_ids) as session
    on conflict (event_id, session_id, participant_id) do nothing;
  return receipt;
end $$;

-- Read-only availability snapshot for pre-registration forms (both API and direct-Supabase webforms).
-- Returns per-role remaining slots and per-session remaining venue seats & role caps.
create or replace function public.get_scheduled_prereg_availability(p_event uuid)
returns jsonb language sql stable set search_path = '' as $$
  with role_counts as (
    select
      r.id,
      r.registration_capacity,
      r.student_priority,
      count(p.id) filter (where p.source = 'pre-reg') as registered_count
    from public.event_roles r
    left join public.event_participants p
      on p.event_id = r.event_id and p.role_id = r.id
    where r.event_id = p_event
    group by r.id, r.registration_capacity, r.student_priority
  ),
  occupied as (
    select sr.session_id, sr.participant_id
    from public.event_session_registrations sr
    where sr.event_id = p_event
    union
    select c.session_id, c.participant_id
    from public.event_checkins c
    where c.event_id = p_event
  ),
  session_totals as (
    select
      o.session_id,
      count(*) as total,
      count(*) filter (where r.student_priority and p.source = 'pre-reg') as student_total
    from occupied o
    join public.event_participants p on p.event_id = p_event and p.id = o.participant_id
    join public.event_roles r on r.event_id = p.event_id and r.id = p.role_id
    group by o.session_id
  ),
  session_role_used as (
    select
      o.session_id,
      p.role_id,
      count(*) as used
    from occupied o
    join public.event_participants p on p.event_id = p_event and p.id = o.participant_id
    group by o.session_id, p.role_id
  ),
  session_availability as (
    select
      s.id,
      s.title,
      v.name as venue,
      s.starts_at,
      s.ends_at,
      s.capacity,
      coalesce(st.total, 0) as reserved,
      greatest(0, s.capacity - coalesce(st.total, 0)) as remaining_seats,
      (s.capacity <= 0 or coalesce(st.total, 0) >= s.capacity) as is_full,
      coalesce((
        select jsonb_object_agg(
          rc.id::text,
          greatest(
            0,
            least(
              coalesce((s.role_caps->>rc.id::text)::integer, 0) - coalesce(sru.used, 0),
              s.capacity - coalesce(st.total, 0) - (
                case when rc.student_priority then 0
                  else greatest(s.reserved_students - coalesce(st.student_total, 0), 0)
                end
              )
            )
          )
        )
        from role_counts rc
        left join session_role_used sru on sru.session_id = s.id and sru.role_id = rc.id
      ), '{}'::jsonb) as role_remaining
    from public.event_schedule s
    left join public.event_venues v on v.event_id = s.event_id and v.id = s.venue_id
    left join session_totals st on st.session_id = s.id
    where s.event_id = p_event
    order by s.starts_at
  )
  select jsonb_build_object(
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rc.id,
        'registration_capacity', rc.registration_capacity,
        'registered_count', rc.registered_count,
        'remaining_slots', greatest(0, rc.registration_capacity - rc.registered_count),
        'full', (rc.registration_capacity <= 0 or rc.registered_count >= rc.registration_capacity)
      ))
      from role_counts rc
    ), '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sa.id,
        'title', sa.title,
        'venue', sa.venue,
        'startsAt', sa.starts_at,
        'endsAt', sa.ends_at,
        'capacity', sa.capacity,
        'reserved', sa.reserved,
        'remainingSeats', sa.remaining_seats,
        'full', sa.is_full,
        'roleRemaining', sa.role_remaining
      ) order by sa.starts_at)
      from session_availability sa
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.get_scheduled_prereg_availability(uuid) from public, anon, authenticated;
grant execute on function public.get_scheduled_prereg_availability(uuid) to service_role;

-- Backfill existing pre-registered participants on non-archived scheduled events into event_session_registrations.
insert into public.event_session_registrations(event_id, session_id, participant_id)
select p.event_id, sid, p.id
from public.event_participants p
join public.events e on e.id = p.event_id
cross join lateral unnest(
  public.extract_prereg_session_ids(p.event_id, null, jsonb_build_object('metadata', coalesce(p.metadata, '{}'::jsonb)))
) as sid
join public.event_schedule s on s.event_id = p.event_id and s.id = sid
where e.event_mode = 'scheduled'
  and e.lifecycle <> 'archived'
  and p.source = 'pre-reg'
on conflict (event_id, session_id, participant_id) do nothing;

commit;
