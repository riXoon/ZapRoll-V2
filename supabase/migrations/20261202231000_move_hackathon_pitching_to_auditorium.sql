begin;

-- Move Day 2 Hackathon Pitching from Gymnasium to Auditorium and sync its
-- session capacity & role_caps with Auditorium's limits without touching any
-- participant, pre-registration roster, or check-in rows.
do $$
declare
  summit_id constant uuid := 'dd191aad-6220-4683-96e0-c82e051acb9c';
  pitching_session_id constant uuid := '042663dd-87a7-4adf-91a3-21e2b4752a37';
  auditorium_id constant uuid := 'ed39985f-acb6-438c-99e2-c7d72cc1dcc0';
  auditorium_row public.event_venues%rowtype;
  session_row public.event_schedule%rowtype;
  occupied_total integer;
  over_cap_role text;
begin
  -- Lock event and session rows to prevent concurrent registration/check-in races
  perform 1 from public.events where id = summit_id for update;
  if not found then
    return;
  end if;

  select * into session_row
  from public.event_schedule
  where event_id = summit_id and id = pitching_session_id
  for update;
  if not found then
    raise exception 'Hackathon Pitching session (%) not found.', pitching_session_id;
  end if;

  select * into auditorium_row
  from public.event_venues
  where event_id = summit_id and id = auditorium_id;
  if not found then
    raise exception 'Auditorium venue (%) not found.', auditorium_id;
  end if;

  -- Safety check 1: ensure no overlapping session already occupies the Auditorium
  if exists (
    select 1
    from public.event_schedule other
    where other.event_id = summit_id
      and other.id <> pitching_session_id
      and other.venue_id = auditorium_row.id
      and other.starts_at < session_row.ends_at
      and session_row.starts_at < other.ends_at
  ) then
    raise exception 'Another session overlaps Hackathon Pitching in the Auditorium.';
  end if;

  -- Safety check 2: ensure existing pre-registrations & check-ins fit Auditorium total and per-role caps
  with occupied as (
    select sr.participant_id
    from public.event_session_registrations sr
    where sr.event_id = summit_id and sr.session_id = pitching_session_id
    union
    select ec.participant_id
    from public.event_checkins ec
    where ec.event_id = summit_id and ec.session_id = pitching_session_id
  )
  select count(*) into occupied_total from occupied;

  if occupied_total > auditorium_row.capacity then
    raise exception 'Cannot move to Auditorium: % occupied seats exceed Auditorium capacity (%).',
      occupied_total, auditorium_row.capacity;
  end if;

  with occupied as (
    select sr.participant_id
    from public.event_session_registrations sr
    where sr.event_id = summit_id and sr.session_id = pitching_session_id
    union
    select ec.participant_id
    from public.event_checkins ec
    where ec.event_id = summit_id and ec.session_id = pitching_session_id
  ), per_role as (
    select p.role_id, r.name as role_name, count(*) as used
    from occupied o
    join public.event_participants p on p.event_id = summit_id and p.id = o.participant_id
    join public.event_roles r on r.event_id = summit_id and r.id = p.role_id
    group by p.role_id, r.name
  )
  select format('%s (%s used > %s cap)', pr.role_name, pr.used, coalesce((auditorium_row.role_caps->>pr.role_id::text)::integer, 0))
    into over_cap_role
  from per_role pr
  where pr.used > coalesce((auditorium_row.role_caps->>pr.role_id::text)::integer, 0)
  limit 1;

  if over_cap_role is not null then
    raise exception 'Cannot move to Auditorium: role cap exceeded for %.', over_cap_role;
  end if;

  -- Update session venue, capacity, role_caps, and attendance_template text
  update public.event_schedule
  set venue_id = auditorium_row.id,
      capacity = auditorium_row.capacity,
      role_caps = auditorium_row.role_caps,
      attendance_template = case
        when attendance_template is not null then
          replace(attendance_template::text, 'Venue: Gymnasium', 'Venue: Auditorium')::jsonb
        else null
      end
  where event_id = summit_id
    and id = pitching_session_id;

  -- Keep pre-registration template text in sync
  update public.event_roles
  set registration_template = replace(
        registration_template::text,
        'Hackathon Pitching (3:00–5:00 PM, Gymnasium)',
        'Hackathon Pitching (3:00–5:00 PM, Auditorium)'
      )::jsonb
  where event_id = summit_id
    and registration_template is not null;
end $$;

-- Update hosted session choice label for Day 2 Hackathon Pitching while keeping all UUIDs and aliases intact
create or replace function public.ccs_summit_session_choices()
returns table (day_number integer, sort_order integer, session_id uuid, label text, names text[])
language sql immutable set search_path = '' as $$
  select * from (values
    (1, 1, 'bde8d1a2-b528-483b-9542-d15fabff3cd5'::uuid,
      'CCS Summit Opening Morning Session (8:30 AM–12 NN, Gymnasium)',
      array['ccs summit opening morning session']),
    (1, 2, '9754bb37-ac85-46ab-8261-3ce97e6c488f',
      'CCS Summit Opening Afternoon Session (1:00–5:15 PM, Gymnasium)',
      array['ccs summit opening afternoon session']),
    (1, 3, 'b3f7362b-4d89-4c5c-af50-22de08101db1',
      'CCS Summit Quiz Bee (10:15 AM–5:00 PM, Korphil Oval)',
      array['ccs summit quiz bee']),
    (1, 4, 'dc855a41-613b-485e-80db-3934bfab6bb2',
      'CCS Summit Technical Competition (10:15 AM–5:00 PM, Computer Laboratory)',
      array['ccs summit technical competition']),
    (2, 1, 'f1723961-1aeb-4f1b-acca-27ef582a1cc8',
      'CCS Summit Hackathon / Innovation Challenge (8:00 AM–3:00 PM, Computer Laboratory)',
      array['ccs summit hackathon innovation challenge']),
    (2, 2, '042663dd-87a7-4adf-91a3-21e2b4752a37',
      'Hackathon Pitching (3:00–5:00 PM, Auditorium)',
      array[
        'ccs summit final presentation day 1 2 recognition and announcements and day 2 synthesis',
        'ccs summit final presentation day 1 day 2 recognition and announcements and day 2 synthesis',
        'hackathon pitching',
        'synthesis hackathon pitching',
        'synthesis'
      ]),
    (2, 3, '695d4ab8-13bf-4b69-a98f-c71546cbc8ab',
      'CCS Summit Esport (8:00–10:30 AM, Student Resource Center, New Academic Bldg Lobby)',
      array['ccs summit esport']),
    (3, 1, 'c289789d-2cbf-47f9-9b03-b9594f6e9f74',
      'SYVSIS – Seminar focusing on Emerging Trends in Information Systems',
      array['syvsis']),
    (3, 2, 'a7a9c8fa-1f40-4ffa-baab-fffbe259d408',
      'JPCS CyberSecureU 2026: Break. Defend. Secure.',
      array['jpcs cybersecureu 2026', 'cybersecureu']),
    (3, 3, 'c7a935ee-5282-4e0a-b28b-4b7b4cbf73ca',
      'LESIT – Seminar focusing on Artificial Intelligence (AI)',
      array['lesit'])
  ) as choices(day_number, sort_order, session_id, label, names);
$$;

commit;
