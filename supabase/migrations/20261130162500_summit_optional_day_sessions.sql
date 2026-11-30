begin;

-- Allow CCS Summit pre-registrations to choose any 1 or more listed sessions across Day 1 to Day 3
-- (e.g. Day 1 only), while still rejecting empty selections or invalid values for any provided day.
create or replace function public.save_ccs_summit_session_selections()
returns trigger language plpgsql set search_path = '' as $$
declare
  selections jsonb := public.ccs_summit_session_selections(new.metadata);
  provided_days integer;
  matched_days integer;
begin
  select count(*) into provided_days
  from unnest(array[1, 2, 3]) as d
  where nullif(btrim(new.metadata->>format('day_%s_session_id', d)), '') is not null
     or nullif(btrim(new.metadata->>format('day_%s_session_preference', d)), '') is not null;

  select count(*) into matched_days from jsonb_object_keys(selections);

  if matched_days = 0 or matched_days <> provided_days then
    raise sqlstate 'PT400' using message = 'Choose at least one listed session across Day 1 to Day 3.';
  end if;
  new.metadata := new.metadata || jsonb_build_object('session_selections', selections);
  return new;
end;
$$;

create or replace function public.submit_summit_custom_registration(p_event uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  summit public.events%rowtype;
  participant_role public.event_roles%rowtype;
  metadata jsonb := p_data->'metadata';
  category text := metadata->>'participant_category';
  role_name text;
  selections jsonb;
  provided_days integer;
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
  select count(*) into provided_days
  from unnest(array[1, 2, 3]) as d
  where nullif(btrim(metadata->>format('day_%s_session_id', d)), '') is not null
     or nullif(btrim(metadata->>format('day_%s_session_preference', d)), '') is not null;

  session_ids := array(
    select s.id from jsonb_each_text(selections) choice
    join public.event_schedule s on s.event_id = p_event and s.id::text = choice.value
      and (s.starts_at at time zone summit.timezone)::date = summit.event_date + (choice.key::int - 1)
  );
  if cardinality(session_ids) = 0 or cardinality(session_ids) <> provided_days then
    raise sqlstate 'PT400' using message = 'Choose at least one listed session across Day 1 to Day 3.';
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

revoke execute on function public.submit_summit_custom_registration(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_summit_custom_registration(uuid, jsonb) to service_role;

commit;
