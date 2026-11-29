begin;

alter table public.events
  add column if not exists walkin_open boolean not null default false;

create or replace function public.set_scheduled_walkin_open(p_event uuid, p_open boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  event_state text;
begin
  -- Serialize walk-in toggle changes with check-in and archive transactions.
  select lifecycle into event_state from public.events
    where id = p_event and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if event_state = 'archived' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;

  update public.events set walkin_open = p_open where id = p_event;
  return jsonb_build_object('id', p_event, 'walkin_open', p_open);
end $$;

revoke execute on function public.set_scheduled_walkin_open(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_scheduled_walkin_open(uuid, boolean) to service_role;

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
  select * into e from public.events where id = p_event and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if e.lifecycle <> 'active' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;
  if not coalesce(e.walkin_open, false) then
    raise sqlstate 'PT410' using message = 'Walk-in check-in is closed.';
  end if;

  select * into s from public.event_schedule where event_id = p_event and id = p_session;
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
    select * into c from public.event_checkins
      where event_id = p_event and session_id = s.id and participant_id = p.id;
    if found then
      return jsonb_build_object(
        'checkin_id', c.id,
        'checked_in_at', c.checked_in_at,
        'participant_id', p.id,
        'session_id', s.id,
        'source', p.source,
        'created', false
      );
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
    -- Preserve existing registration fields while filling in any missing metadata keys.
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
