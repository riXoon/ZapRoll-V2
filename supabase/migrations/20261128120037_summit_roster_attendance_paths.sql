begin;

create or replace function public.submit_central_student_attendance(p_event uuid, p_student_number text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  student_number text := public.normalize_scheduled_student_number(p_student_number);
  summit public.events%rowtype;
  session_ids uuid[];
  session_day date;
  receipt jsonb;
begin
  if student_number is null then
    raise sqlstate 'PT400' using message = 'Enter a valid student number.';
  end if;
  select * into summit from public.events
    where id = p_event and id = 'dd191aad-6220-4683-96e0-c82e051acb9c' and event_mode = 'scheduled'
    for update;
  if not found then raise sqlstate 'PT404' using message = 'Check-in page not found.'; end if;
  if summit.lifecycle <> 'active' then raise sqlstate 'PT410' using message = 'Event check-in is closed.'; end if;

  session_day := (clock_timestamp() at time zone summit.timezone)::date;
  session_ids := array(
    select s.id from public.event_session_registrations sr
    join public.event_schedule s on s.event_id = sr.event_id and s.id = sr.session_id
    join public.event_participants p on p.event_id = sr.event_id and p.id = sr.participant_id
    join public.event_roles r on r.event_id = p.event_id and r.id = p.role_id
    where sr.event_id = p_event and p.source = 'pre-reg' and lower(btrim(r.name)) = 'student'
      and jsonb_typeof(p.metadata->'student_number') = 'string'
      and public.normalize_scheduled_student_number(p.metadata->>'student_number') = student_number
      and (s.starts_at at time zone summit.timezone)::date = session_day
  );

  if cardinality(session_ids) = 0 then
    raise sqlstate 'PT404' using message = 'Unable to match a registration for today. Ask the check-in desk for help.';
  end if;
  if cardinality(session_ids) > 1 then
    raise sqlstate 'PT409' using message = 'Scan the QR for the session you are attending.';
  end if;

  receipt := public.submit_summit_session_attendance(p_event, session_ids[1],
    jsonb_build_object('student_number', p_student_number));
  return receipt || (
    select jsonb_build_object('session_id', s.id, 'session_title', s.title, 'venue_name', v.name)
    from public.event_schedule s
    join public.event_venues v on v.event_id = s.event_id and v.id = s.venue_id
    where s.event_id = p_event and s.id = session_ids[1]
  );
end $$;

revoke execute on function public.submit_central_student_attendance(uuid, text) from public, anon, authenticated;
grant execute on function public.submit_central_student_attendance(uuid, text) to service_role;

commit;
