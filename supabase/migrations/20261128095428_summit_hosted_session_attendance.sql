begin;

create function public.submit_summit_session_attendance(p_event uuid, p_session uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  use_student_number boolean := p_data ? 'student_number';
  student_number text := public.normalize_scheduled_student_number(p_data->>'student_number');
  verified_email text := lower(btrim(p_data->>'email'));
  event_state text;
  session_config public.event_schedule%rowtype;
  check_time timestamptz;
  participant_email text;
  receipt jsonb;
begin
  if use_student_number then
    if p_data ? 'email' or jsonb_typeof(p_data->'student_number') is distinct from 'string' or student_number is null then
      raise sqlstate 'PT400' using message = 'Enter a valid student number.';
    end if;
  elsif verified_email is null or verified_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise sqlstate 'PT400' using message = 'Enter a valid verified email.';
  end if;

  select lifecycle into event_state from public.events
    where id = p_event and id = 'dd191aad-6220-4683-96e0-c82e051acb9c'
      and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if event_state <> 'active' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;

  select * into session_config from public.event_schedule
    where event_id = p_event and id = p_session
      and attendance_url is not null and attendance_template is not null;
  if not found then raise sqlstate 'PT404' using message = 'Session attendance form not found.'; end if;
  check_time := clock_timestamp();
  if not coalesce(session_config.attendance_open_override,
    check_time >= session_config.checkin_opens_at and check_time < session_config.ends_at) then
    raise sqlstate 'PT410' using message = 'Session check-in is closed.';
  end if;

  select p.email into participant_email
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

  if p_data ? 'answers' then
    receipt := public.submit_scheduled_attendance(p_event, p_session,
      jsonb_build_object('email', participant_email, 'answers', p_data->'answers'));
  else
    receipt := public.submit_scheduled_event(p_event, 'attendance', p_session,
      jsonb_build_object('email', participant_email));
  end if;
  return receipt - 'display_name';
end $$;

revoke execute on function public.submit_summit_session_attendance(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_summit_session_attendance(uuid, uuid, jsonb) to service_role;

commit;
