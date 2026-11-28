begin;

create function public.import_summit_google_forms(
  p_event uuid, p_admin uuid, p_rows jsonb, p_timezone text,
  p_preview_token text default null, p_correction_rows integer[] default '{}'
) returns jsonb language plpgsql set search_path = '' as $$
declare
  summit public.events%rowtype;
  role_config public.event_roles%rowtype;
  participant public.event_participants%rowtype;
  entry jsonb;
  answers jsonb;
  selections jsonb;
  session_ids uuid[];
  prior_sessions uuid[];
  matched_ids uuid[];
  session_titles jsonb;
  seat_session_id uuid;
  quota_used jsonb;
  seats_used jsonb;
  row_number integer;
  student_key text;
  row_fingerprint text;
  reason text;
  decision text;
  decisions jsonb := '[]';
  changes jsonb := '[]';
  change jsonb;
  token text;
  target_participant_id uuid;
  applied integer := 0;
  applied_rows integer[] := '{}';
  applied_at timestamptz;
begin
  if not exists (select 1 from public.admin_profiles where id = p_admin) then
    raise sqlstate 'PT403' using message = 'An admin profile is required.';
  end if;
  if p_preview_token is not null then
    select * into summit from public.events where id = p_event
      and id = 'dd191aad-6220-4683-96e0-c82e051acb9c' and event_mode = 'scheduled' for update;
  else
    select * into summit from public.events where id = p_event
      and id = 'dd191aad-6220-4683-96e0-c82e051acb9c' and event_mode = 'scheduled';
  end if;
  if not found then raise sqlstate 'PT404' using message = 'Summit import event not found.'; end if;
  if summit.lifecycle = 'archived' then raise sqlstate 'PT410' using message = 'This event is archived.'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise sqlstate 'PT400' using message = 'Choose the time zone used by the Google response sheet.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then
    raise sqlstate 'PT400' using message = 'Upload up to 5,000 responses per workbook.';
  end if;

  select coalesce(jsonb_object_agg(t.role_id, t.total), '{}') into quota_used
  from (select p.role_id, count(*) as total from public.event_participants p
    where p.event_id = p_event and p.source = 'pre-reg' group by p.role_id) t;
  select coalesce(jsonb_object_agg(t.session_id, t.total), '{}') into seats_used
  from (
    select seats.session_id, count(*) as total from (
      select r.session_id, r.participant_id from public.event_session_registrations r where r.event_id = p_event
      union
      select c.session_id, c.participant_id from public.event_checkins c where c.event_id = p_event
    ) seats group by seats.session_id
  ) t;

  for entry in select value from jsonb_array_elements(p_rows) loop
    row_number := (entry->>'rowNumber')::integer;
    answers := entry->'metadata';
    selections := public.ccs_summit_session_selections(answers);
    student_key := public.normalize_scheduled_student_number(answers->>'student_number');
    row_fingerprint := md5(jsonb_build_array(entry->>'fullName', entry->>'email', entry->>'role', answers)::text);
    reason := null;
    decision := 'ready';
    prior_sessions := '{}';

    select id, name, registration_capacity into role_config.id, role_config.name, role_config.registration_capacity
      from public.event_roles where event_id = p_event and name = entry->>'role';
    select coalesce(array_agg(s.id order by s.id), '{}'),
           coalesce(jsonb_agg(s.title order by s.starts_at), '[]')
      into session_ids, session_titles
      from jsonb_each_text(selections) choice
      join public.event_schedule s on s.event_id = p_event and s.id::text = choice.value
        and (s.starts_at at time zone summit.timezone)::date = summit.event_date + (choice.key::integer - 1);

    matched_ids := array(select p.id from public.event_participants p where p.event_id = p_event
      and (p.email = entry->>'email' or (student_key is not null
        and jsonb_typeof(p.metadata->'student_number') = 'string'
        and public.normalize_scheduled_student_number(p.metadata->>'student_number') = student_key)));
    select * into participant from public.event_participants where event_id = p_event and id = matched_ids[1];

    if role_config.id is null then
      reason := 'role_unavailable';
    elsif not (selections ?& array['1','2']) or cardinality(session_ids) <>
        (case when nullif(btrim(answers->>'day_3_session_preference'), '') is null then 2 else 3 end) then
      reason := 'invalid_session_choice';
    elsif exists (
      select 1 from public.event_schedule a join public.event_schedule b on a.id < b.id
      where a.id = any(session_ids) and b.id = any(session_ids)
        and a.starts_at < b.ends_at and b.starts_at < a.ends_at
    ) then reason := 'overlapping_sessions';
    elsif cardinality(matched_ids) > 1 or (participant.id is not null and (
      participant.email is distinct from entry->>'email' or participant.role_id <> role_config.id
      or lower(btrim(participant.full_name)) <> lower(btrim(entry->>'fullName'))
      or (role_config.name = 'Student'
        and public.normalize_scheduled_student_number(participant.metadata->>'student_number') is distinct from student_key)
      or (nullif(btrim(participant.metadata->>'participant_category'), '') is not null
        and participant.metadata->>'participant_category' is distinct from answers->>'participant_category')
    )) then reason := 'identity_conflict';
    elsif participant.id is not null then
      select coalesce(array_agg(r.session_id order by r.session_id), '{}') into prior_sessions
        from public.event_session_registrations r where r.event_id = p_event and r.participant_id = participant.id;
      if participant.source <> 'pre-reg' then
        reason := 'existing_walk_in';
      elsif prior_sessions = session_ids and (
          participant.metadata->>'google_forms_import_fingerprint' = row_fingerprint
          or (not (participant.metadata ? 'google_forms_import_fingerprint')
            and participant.metadata->>'participant_category' = answers->>'participant_category')) then
        decision := 'skip';
      elsif not (participant.metadata ? 'google_forms_import_fingerprint') and prior_sessions <> session_ids then
        reason := 'existing_registration_differs';
      elsif exists (select 1 from public.event_checkins c where c.event_id = p_event
          and c.participant_id = participant.id and c.session_id = any(prior_sessions)
          and not (c.session_id = any(session_ids))) then
        reason := 'cannot_remove_checked_in_session';
      else
        decision := 'correction';
      end if;
    elsif coalesce((quota_used->>role_config.id::text)::integer, 0) >= role_config.registration_capacity then
      reason := 'registration_quota_full';
    end if;

    if reason is null and decision in ('ready', 'correction') then
      if exists (select 1 from public.event_schedule s where s.id = any(session_ids)
          and not (s.id = any(prior_sessions))
          and coalesce((seats_used->>s.id::text)::integer, 0) >= s.capacity
          and not exists (select 1 from public.event_checkins c where c.event_id = p_event
            and c.participant_id = participant.id and c.session_id = s.id)) then
        reason := 'session_full';
      end if;
    end if;
    if reason is not null then decision := 'review'; end if;

    decisions := decisions || jsonb_build_array(jsonb_build_object(
      'rowNumber', row_number, 'status', decision, 'sessions', session_titles,
      'notes', case when reason is not null then jsonb_build_array(reason) else '[]'::jsonb end));
    if decision in ('ready', 'correction') then
      changes := changes || jsonb_build_array(jsonb_build_object(
        'rowNumber', row_number, 'kind', decision, 'roleId', role_config.id, 'existingId', participant.id,
        'priorSessions', prior_sessions, 'sessionIds', session_ids, 'selections', selections,
        'entry', entry, 'rowFingerprint', row_fingerprint,
        'priorFingerprint', participant.metadata->>'google_forms_import_fingerprint'));
    end if;
    if decision = 'ready' then
      quota_used := jsonb_set(quota_used, array[role_config.id::text],
        to_jsonb(coalesce((quota_used->>role_config.id::text)::integer, 0) + 1));
      foreach seat_session_id in array session_ids loop
        seats_used := jsonb_set(seats_used, array[seat_session_id::text],
          to_jsonb(coalesce((seats_used->>seat_session_id::text)::integer, 0) + 1));
      end loop;
    end if;
  end loop;

  token := md5(jsonb_build_array(p_event, p_timezone, p_rows, decisions, changes)::text);
  if p_preview_token is not null then
    if p_preview_token <> token and jsonb_array_length(changes) > 0 then
      raise sqlstate 'PT409' using message = 'The workbook or roster has changed. Preview the import again.';
    end if;
    if p_preview_token = token and exists (
      select 1 from unnest(p_correction_rows) approved(row_no) where not exists (
        select 1 from jsonb_array_elements(changes) candidate
          where candidate->>'kind' = 'correction' and (candidate->>'rowNumber')::int = approved.row_no
      )
    ) then raise sqlstate 'PT400' using message = 'Choose corrections from the current preview.'; end if;
    for change in select value from jsonb_array_elements(changes)
      where value->>'kind' = 'ready' or (value->>'kind' = 'correction'
        and (value->>'rowNumber')::int = any(p_correction_rows))
      order by value->>'kind' desc, (value->>'rowNumber')::int
    loop
      entry := change->'entry';
      applied_at := coalesce(applied_at, clock_timestamp());
      answers := entry->'metadata' || jsonb_build_object(
        'session_selections', change->'selections', 'google_forms_import_fingerprint', change->>'rowFingerprint',
        'google_forms_imported_at', applied_at);
      session_ids := array(select value::uuid from jsonb_array_elements_text(change->'sessionIds'));
      target_participant_id := (change->>'existingId')::uuid;
      if target_participant_id is null then
        insert into public.event_participants(event_id, role_id, email, full_name, source, metadata, created_at)
        values (p_event, (change->>'roleId')::uuid, entry->>'email', entry->>'fullName', 'pre-reg', answers,
          (entry->>'submittedLocal')::timestamp at time zone p_timezone)
        returning id into target_participant_id;
      else
        prior_sessions := array(select value::uuid from jsonb_array_elements_text(change->'priorSessions'));
        foreach seat_session_id in array prior_sessions loop
          if not (seat_session_id = any(session_ids)) then
            seats_used := jsonb_set(seats_used, array[seat_session_id::text],
              to_jsonb((seats_used->>seat_session_id::text)::integer - 1));
          end if;
        end loop;
        foreach seat_session_id in array session_ids loop
          if not (seat_session_id = any(prior_sessions)) and not exists (
            select 1 from public.event_checkins c where c.event_id = p_event
              and c.participant_id = target_participant_id
              and c.session_id = seat_session_id
          ) then
            if exists (select 1 from public.event_schedule s where s.id = seat_session_id
                and coalesce((seats_used->>s.id::text)::integer, 0) >= s.capacity) then
              raise sqlstate 'PT409' using message = 'The approved corrections do not fit the remaining seats.';
            end if;
            seats_used := jsonb_set(seats_used, array[seat_session_id::text],
              to_jsonb(coalesce((seats_used->>seat_session_id::text)::integer, 0) + 1));
          end if;
        end loop;
        update public.event_participants p
          set metadata = (p.metadata - 'participant_category_other' - 'google_forms_student_number_answer') || answers
          where p.event_id = p_event and p.id = target_participant_id;
        delete from public.event_session_registrations r where r.event_id = p_event
          and r.participant_id = target_participant_id and not (r.session_id = any(session_ids));
      end if;
      insert into public.event_session_registrations(event_id, session_id, participant_id)
        select p_event, session, target_participant_id from unnest(session_ids) as session
        on conflict on constraint event_session_registrations_pkey do nothing;
      applied := applied + 1;
      applied_rows := array_append(applied_rows, (change->>'rowNumber')::int);
    end loop;
  end if;
  return jsonb_build_object('previewToken', token, 'rows', decisions, 'applied', applied,
    'appliedRows', applied_rows, 'appliedAt', applied_at);
end $$;

revoke execute on function public.import_summit_google_forms(uuid, uuid, jsonb, text, text, integer[]) from public, anon, authenticated;
grant execute on function public.import_summit_google_forms(uuid, uuid, jsonb, text, text, integer[]) to service_role;

commit;
