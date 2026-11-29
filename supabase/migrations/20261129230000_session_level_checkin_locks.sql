begin;

-- Use event-level FOR SHARE + session-level FOR UPDATE locks on check-in RPCs
-- so concurrent check-ins across different rooms/sessions run in parallel while
-- still serializing capacity checks within each session and blocking archive/edits.

create or replace function public.submit_summit_session_attendance(p_event uuid, p_session uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  use_student_number boolean := p_data ? 'student_number';
  student_number text := public.normalize_scheduled_student_number(p_data->>'student_number');
  verified_email text := lower(btrim(p_data->>'email'));
  raw_answers jsonb := case when p_data ? 'answers' then p_data->'answers' else null end;
  event_state text;
  session_config public.event_schedule%rowtype;
  matched_participant public.event_participants%rowtype;
  matched_role public.event_roles%rowtype;
  inserted_checkin public.event_checkins%rowtype;
  check_time timestamptz;
  total integer;
  role_total integer;
  priority_total integer;
  reserve_remaining integer;
  priority_eligible boolean;
begin
  if use_student_number then
    if p_data ? 'email' or jsonb_typeof(p_data->'student_number') is distinct from 'string' or student_number is null then
      raise sqlstate 'PT400' using message = 'Enter a valid student number.';
    end if;
  elsif verified_email is null or verified_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise sqlstate 'PT400' using message = 'Enter a valid verified email.';
  end if;
  if raw_answers is not null and jsonb_typeof(raw_answers) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Provide attendance answers as an object.';
  end if;

  -- Lock order: events (FOR SHARE) -> event_schedule (FOR UPDATE)
  select lifecycle into event_state from public.events
    where id = p_event and id = 'dd191aad-6220-4683-96e0-c82e051acb9c'
      and event_mode = 'scheduled' for share;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if event_state <> 'active' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;

  select * into session_config from public.event_schedule
    where event_id = p_event and id = p_session
      and attendance_url is not null and attendance_template is not null
    for update;
  if not found then raise sqlstate 'PT404' using message = 'Session attendance form not found.'; end if;

  check_time := clock_timestamp();
  if not coalesce(session_config.attendance_open_override,
    check_time >= session_config.checkin_opens_at and check_time < session_config.ends_at) then
    raise sqlstate 'PT410' using message = 'Session check-in is closed.';
  end if;

  select p.* into matched_participant
    from public.event_session_registrations sr
    join public.event_participants p on p.event_id = sr.event_id and p.id = sr.participant_id
    join public.event_roles r on r.event_id = p.event_id and r.id = p.role_id
    where sr.event_id = p_event and sr.session_id = p_session and p.source = 'pre-reg'
      and case when use_student_number then
        lower(btrim(r.name)) = 'student'
        and jsonb_typeof(p.metadata->'student_number') = 'string'
        and public.normalize_scheduled_student_number(p.metadata->>'student_number') = student_number
      else p.email = verified_email end
    for share of sr, p;
  if not found then
    raise sqlstate 'PT404' using message = 'Unable to match a registration for this session. Ask the check-in desk for help.';
  end if;

  if exists (
    select 1 from public.event_checkins c
    where c.event_id = p_event and c.session_id = p_session and c.participant_id = matched_participant.id
  ) then
    raise sqlstate 'PT409' using message = 'You have already checked in to this session.';
  end if;

  select * into matched_role from public.event_roles
    where event_id = p_event and id = matched_participant.role_id;
  if not found then raise sqlstate 'PT400' using message = 'Choose a role for this event.'; end if;

  select count(*),
    count(*) filter (where p2.role_id = matched_role.id),
    count(*) filter (where r2.student_priority and p2.source = 'pre-reg')
    into total, role_total, priority_total
    from public.event_checkins c2
    join public.event_participants p2 on p2.event_id = c2.event_id and p2.id = c2.participant_id
    join public.event_roles r2 on r2.event_id = p2.event_id and r2.id = p2.role_id
    where c2.event_id = p_event and c2.session_id = session_config.id;

  reserve_remaining := greatest(session_config.reserved_students - priority_total, 0);
  priority_eligible := matched_role.student_priority and coalesce(matched_participant.source = 'pre-reg', false);

  if total >= session_config.capacity
    or role_total >= coalesce((session_config.role_caps->>matched_role.id::text)::integer, 0)
    or (not priority_eligible and total + reserve_remaining >= session_config.capacity) then
    raise sqlstate 'PT409' using message = 'This session has reached capacity for your role.';
  end if;

  insert into public.event_checkins(event_id, session_id, participant_id, checked_in_at, answers)
    values (p_event, session_config.id, matched_participant.id, check_time, raw_answers)
    returning * into inserted_checkin;

  return jsonb_build_object(
    'checkin_id', inserted_checkin.id,
    'checked_in_at', inserted_checkin.checked_in_at,
    'created', true
  );
end $$;

revoke execute on function public.submit_summit_session_attendance(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_summit_session_attendance(uuid, uuid, jsonb) to service_role;

create or replace function public.submit_scheduled_walkin(p_event uuid, p_session uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  e public.events%rowtype;
  s public.event_schedule%rowtype;
  r public.event_roles%rowtype;
  p public.event_participants%rowtype;
  c public.event_checkins%rowtype;
  verified_email text := lower(btrim(p_data->>'email'));
  raw_name text := btrim(coalesce(p_data->>'full_name', ''));
  raw_metadata jsonb := coalesce(p_data->'metadata', '{}'::jsonb);
  raw_answers jsonb := case when p_data ? 'answers' then p_data->'answers' else null end;
  norm_student_number text;
  check_time timestamptz;
  total integer;
  role_total integer;
  priority_total integer;
  reserve_remaining integer;
  priority_eligible boolean;
begin
  -- Lock order: events (FOR SHARE) -> event_schedule (FOR UPDATE)
  select * into e from public.events where id = p_event and event_mode = 'scheduled' for share;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if e.lifecycle <> 'active' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;
  if not coalesce(e.walkin_open, false) then
    raise sqlstate 'PT410' using message = 'Walk-in check-in is closed.';
  end if;

  select * into s from public.event_schedule where event_id = p_event and id = p_session for update;
  if not found then raise sqlstate 'PT404' using message = 'Session not found for this event.'; end if;

  check_time := clock_timestamp();
  if not coalesce(s.attendance_open_override,
    check_time >= s.checkin_opens_at and check_time < s.ends_at) then
    raise sqlstate 'PT410' using message = 'Session check-in is closed.';
  end if;

  if verified_email is null or length(verified_email) > 254
    or verified_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise sqlstate 'PT400' using message = 'Enter a valid email address.';
  end if;
  if jsonb_typeof(raw_metadata) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Provide participant metadata as an object.';
  end if;
  if raw_answers is not null and jsonb_typeof(raw_answers) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Provide attendance answers as an object.';
  end if;

  select * into p from public.event_participants where event_id = p_event and email = verified_email;
  if p.id is not null then
    if exists (
      select 1 from public.event_checkins ec
      where ec.event_id = p_event and ec.session_id = s.id and ec.participant_id = p.id
    ) then
      raise sqlstate 'PT409' using message = 'You have already checked in to this session.';
    end if;
    select * into r from public.event_roles where event_id = p_event and id = p.role_id;
    if not found then raise sqlstate 'PT400' using message = 'Participant role is missing for this event.'; end if;
  else
    if length(raw_name) < 1 or length(raw_name) > 200 then
      raise sqlstate 'PT400' using message = 'Enter your full name.';
    end if;
    select * into r from public.event_roles
      where event_id = p_event and id = nullif(p_data->>'role_id', '')::uuid;
    if not found then raise sqlstate 'PT400' using message = 'Choose a participant category for this event.'; end if;

    if lower(btrim(r.name)) = 'student' and jsonb_typeof(raw_metadata->'student_number') = 'string' then
      norm_student_number := public.normalize_scheduled_student_number(raw_metadata->>'student_number');
      if norm_student_number is not null and exists (
        select 1 from public.event_participants ep
        where ep.event_id = p_event
          and ep.email <> verified_email
          and jsonb_typeof(ep.metadata->'student_number') = 'string'
          and public.normalize_scheduled_student_number(ep.metadata->>'student_number') = norm_student_number
      ) then
        raise sqlstate 'PT409'
          using message = 'This student number is already registered under a different email. Ask the check-in desk for help.';
      end if;
    end if;
  end if;

  select count(*),
    count(*) filter (where p2.role_id = r.id),
    count(*) filter (where r2.student_priority and p2.source = 'pre-reg')
    into total, role_total, priority_total
    from public.event_checkins c2
    join public.event_participants p2 on p2.event_id = c2.event_id and p2.id = c2.participant_id
    join public.event_roles r2 on r2.event_id = p2.event_id and r2.id = p2.role_id
    where c2.event_id = p_event and c2.session_id = s.id;

  reserve_remaining := greatest(s.reserved_students - priority_total, 0);
  priority_eligible := r.student_priority and coalesce(p.source = 'pre-reg', false);

  if total >= s.capacity then
    raise sqlstate 'PT409' using message = 'This session is at full capacity.';
  end if;
  if role_total >= coalesce((s.role_caps->>r.id::text)::integer, 0) then
    raise sqlstate 'PT409' using message = 'This category has reached capacity for this session.';
  end if;
  if not priority_eligible and total + reserve_remaining >= s.capacity then
    raise sqlstate 'PT409' using message = 'Remaining seats are reserved for pre-registered students.';
  end if;

  if p.id is null then
    insert into public.event_participants(event_id, role_id, email, full_name, source, metadata)
      values (p_event, r.id, verified_email, raw_name, 'walk-in', raw_metadata)
      returning * into p;
  elsif raw_metadata <> '{}'::jsonb then
    update public.event_participants
      set metadata = raw_metadata || metadata
      where event_id = p_event and id = p.id
      returning * into p;
  end if;

  insert into public.event_checkins(event_id, session_id, participant_id, checked_in_at, answers)
    values (p_event, s.id, p.id, check_time, raw_answers)
    returning * into c;

  return jsonb_build_object(
    'checkin_id', c.id,
    'checked_in_at', c.checked_in_at,
    'participant_id', p.id,
    'session_id', s.id,
    'source', p.source,
    'created', true
  );
end $$;

revoke execute on function public.submit_scheduled_walkin(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_scheduled_walkin(uuid, uuid, jsonb) to service_role;

commit;
