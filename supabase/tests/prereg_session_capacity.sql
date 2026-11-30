begin;

do $$
declare
  admin_id uuid := gen_random_uuid();
  multi_event uuid := gen_random_uuid();
  single_event uuid := gen_random_uuid();
  student_role uuid := gen_random_uuid();
  guest_role uuid := gen_random_uuid();
  single_role uuid := gen_random_uuid();
  auditorium uuid := gen_random_uuid();
  hall uuid := gen_random_uuid();
  morning_session uuid := gen_random_uuid();
  afternoon_session uuid := gen_random_uuid();
  overlap_session uuid := gen_random_uuid();
  only_session uuid := gen_random_uuid();
  receipt jsonb;
  avail jsonb;
begin
  insert into auth.users(id, email) values (admin_id, 'prereg-cap-admin@example.org');
  insert into public.admin_profiles(id, full_name, role) values (admin_id, 'Capacity Admin', 'admin');

  -- 1. Multi-session event (Auditorium Morning & Afternoon)
  perform public.manage_scheduled_event(multi_event, admin_id, 'create', jsonb_build_object(
    'name', 'Tech Symposium', 'event_date', current_date + 7, 'timezone', 'Asia/Manila'
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'role', jsonb_build_object(
    'id', student_role, 'name', 'Student', 'student_priority', true,
    'registration_capacity', 10, 'registration_url', 'https://forms.example.org/pre', 'required_fields', '[]'::jsonb
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'role', jsonb_build_object(
    'id', guest_role, 'name', 'Guest', 'student_priority', false,
    'registration_capacity', 10, 'registration_url', 'https://forms.example.org/pre', 'required_fields', '[]'::jsonb
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'venue', jsonb_build_object(
    'id', auditorium, 'name', 'Auditorium', 'capacity', 2,
    'role_caps', jsonb_build_object(student_role::text, 2, guest_role::text, 1)
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'session', jsonb_build_object(
    'id', morning_session, 'venue_id', auditorium, 'title', 'Morning Session',
    'starts_at', now() + interval '7 days 1 hour', 'ends_at', now() + interval '7 days 4 hours',
    'checkin_opens_at', now() + interval '7 days', 'walkins_open_at', now() + interval '7 days 1 hour',
    'capacity', 2, 'role_caps', jsonb_build_object(student_role::text, 2, guest_role::text, 1), 'reserved_students', 0
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'session', jsonb_build_object(
    'id', afternoon_session, 'venue_id', auditorium, 'title', 'Afternoon Session',
    'starts_at', now() + interval '7 days 5 hours', 'ends_at', now() + interval '7 days 8 hours',
    'checkin_opens_at', now() + interval '7 days 4 hours', 'walkins_open_at', now() + interval '7 days 5 hours',
    'capacity', 2, 'role_caps', jsonb_build_object(student_role::text, 2, guest_role::text, 1), 'reserved_students', 0
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'session', jsonb_build_object(
    'id', overlap_session, 'venue_id', auditorium, 'title', 'Overlapping Session',
    'starts_at', now() + interval '7 days 2 hours', 'ends_at', now() + interval '7 days 3 hours',
    'checkin_opens_at', now() + interval '7 days 1 hour', 'walkins_open_at', now() + interval '7 days 2 hours',
    'capacity', 2, 'role_caps', jsonb_build_object(student_role::text, 2, guest_role::text, 1), 'reserved_students', 0
  ));
  perform public.manage_scheduled_event(multi_event, admin_id, 'publish', '{}'::jsonb);
  perform public.manage_scheduled_event(multi_event, admin_id, 'pre-reg-status', jsonb_build_object('open', true));

  -- Pre-registering for overlapping sessions must fail (PT400)
  begin
    perform public.submit_scheduled_event(multi_event, 'pre-registration', null, jsonb_build_object(
      'email', 'overlap@example.org', 'full_name', 'Overlap User', 'role_id', student_role,
      'session_ids', jsonb_build_array(morning_session, overlap_session)
    ));
    raise exception 'Accepted overlapping sessions in pre-registration';
  exception when sqlstate 'PT400' then null;
  end;

  -- Pre-register 1st participant for Morning only
  receipt := public.submit_scheduled_event(multi_event, 'pre-registration', null, jsonb_build_object(
    'email', 's1@example.org', 'full_name', 'Student One', 'role_id', student_role,
    'session_ids', jsonb_build_array(morning_session)
  ));
  assert (receipt->>'created')::boolean = true;
  assert (select count(*) from public.event_session_registrations where event_id = multi_event and session_id = morning_session) = 1;
  assert (select count(*) from public.event_session_registrations where event_id = multi_event and session_id = afternoon_session) = 0;

  -- Pre-register 2nd participant (Guest) for both Morning & Afternoon (fills Morning capacity = 2 and Morning guest cap = 1)
  receipt := public.submit_scheduled_event(multi_event, 'pre-registration', null, jsonb_build_object(
    'email', 'g1@example.org', 'full_name', 'Guest One', 'role_id', guest_role,
    'session_ids', jsonb_build_array(morning_session, afternoon_session)
  ));
  assert (receipt->>'created')::boolean = true;
  assert (select count(*) from public.event_session_registrations where event_id = multi_event and session_id = morning_session) = 2;
  assert (select count(*) from public.event_session_registrations where event_id = multi_event and session_id = afternoon_session) = 1;

  -- 3rd participant trying to pre-register for Morning must be rejected (PT409)
  begin
    perform public.submit_scheduled_event(multi_event, 'pre-registration', null, jsonb_build_object(
      'email', 's2@example.org', 'full_name', 'Student Two', 'role_id', student_role,
      'session_ids', jsonb_build_array(morning_session)
    ));
    raise exception 'Accepted pre-registration beyond Morning venue capacity';
  exception when sqlstate 'PT409' then null;
  end;
  -- Ensure rejected participant was rolled back
  assert not exists (select 1 from public.event_participants where event_id = multi_event and email = 's2@example.org');

  -- Same 3rd participant can still pre-register for Afternoon (1 seat remaining)
  receipt := public.submit_scheduled_event(multi_event, 'pre-registration', null, jsonb_build_object(
    'email', 's2@example.org', 'full_name', 'Student Two', 'role_id', student_role,
    'session_ids', jsonb_build_array(afternoon_session)
  ));
  assert (receipt->>'created')::boolean = true;

  -- Check availability RPC reports Morning & Afternoon full (remainingSeats = 0, full = true)
  avail := public.get_scheduled_prereg_availability(multi_event);
  assert exists (
    select 1 from jsonb_array_elements(avail->'sessions') s
    where s->>'id' = morning_session::text and (s->>'reserved')::int = 2 and (s->>'remainingSeats')::int = 0 and (s->>'full')::boolean = true
  );
  assert exists (
    select 1 from jsonb_array_elements(avail->'sessions') s
    where s->>'id' = afternoon_session::text and (s->>'reserved')::int = 2 and (s->>'remainingSeats')::int = 0 and (s->>'full')::boolean = true
  );

  -- 2. Single-session event auto-reserves the sole session even without session_ids
  perform public.manage_scheduled_event(single_event, admin_id, 'create', jsonb_build_object(
    'name', 'Single Track', 'event_date', current_date + 8, 'timezone', 'Asia/Manila'
  ));
  perform public.manage_scheduled_event(single_event, admin_id, 'role', jsonb_build_object(
    'id', single_role, 'name', 'Attendee', 'student_priority', false,
    'registration_capacity', 10, 'registration_url', 'https://forms.example.org/single', 'required_fields', '[]'::jsonb
  ));
  perform public.manage_scheduled_event(single_event, admin_id, 'venue', jsonb_build_object(
    'id', hall, 'name', 'Main Hall', 'capacity', 1,
    'role_caps', jsonb_build_object(single_role::text, 1)
  ));
  perform public.manage_scheduled_event(single_event, admin_id, 'session', jsonb_build_object(
    'id', only_session, 'venue_id', hall, 'title', 'Keynote',
    'starts_at', now() + interval '8 days 1 hour', 'ends_at', now() + interval '8 days 3 hours',
    'checkin_opens_at', now() + interval '8 days', 'walkins_open_at', now() + interval '8 days 1 hour',
    'capacity', 1, 'role_caps', jsonb_build_object(single_role::text, 1), 'reserved_students', 0
  ));
  perform public.manage_scheduled_event(single_event, admin_id, 'publish', '{}'::jsonb);
  perform public.manage_scheduled_event(single_event, admin_id, 'pre-reg-status', jsonb_build_object('open', true));

  receipt := public.submit_scheduled_event(single_event, 'pre-registration', null, jsonb_build_object(
    'email', 'only1@example.org', 'full_name', 'First Attendee', 'role_id', single_role
  ));
  assert (receipt->>'created')::boolean = true;
  assert (select count(*) from public.event_session_registrations where event_id = single_event and session_id = only_session) = 1;

  -- Second attendee must be rejected because venue capacity (1) is full
  begin
    perform public.submit_scheduled_event(single_event, 'pre-registration', null, jsonb_build_object(
      'email', 'only2@example.org', 'full_name', 'Second Attendee', 'role_id', single_role
    ));
    raise exception 'Accepted second attendee beyond single-session venue capacity';
  exception when sqlstate 'PT409' then null;
  end;

  -- Direct INSERT into event_participants (direct-DB webform) must also be rejected once full
  begin
    insert into public.event_participants(event_id, role_id, email, full_name, source, metadata)
    values (
      multi_event, student_role, 'direct-full@example.org', 'Direct Full', 'pre-reg',
      jsonb_build_object('session_selections', jsonb_build_object('1', morning_session::text))
    );
    raise exception 'Accepted direct INSERT beyond Morning venue capacity';
  exception when sqlstate 'PT409' then null;
  end;
end $$;

rollback;
