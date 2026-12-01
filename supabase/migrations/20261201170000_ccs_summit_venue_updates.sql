begin;

-- 1. Add Korphil Oval venue (capacity 50: 35 Student, 5 Faculty, 5 Alumni, 5 Other)
--    and update Day 1 & Day 2 CCS Summit venues without touching any participant,
--    roster (event_session_registrations), or check-in (event_checkins) rows.
do $$
declare
  summit_id constant uuid := 'dd191aad-6220-4683-96e0-c82e051acb9c';
  gym_id constant uuid := 'e33bde79-1c38-42d4-a4d7-d24c00f84db4';
  korphil_id uuid;
  korphil_caps constant jsonb := jsonb_build_object(
    '7ebc334e-cbb8-4864-ae9a-df5547eca39c', 35,
    '62f94567-d4a6-475f-869f-9134f19ceebe', 5,
    'ab16c8c5-622a-403a-b581-372837eefefa', 5,
    '55a51d66-3860-4679-999f-967e6980ddc1', 5
  );
begin
  if not exists (select 1 from public.events where id = summit_id) then
    return;
  end if;

  select id into korphil_id
  from public.event_venues
  where event_id = summit_id and lower(btrim(name)) = 'korphil oval'
  limit 1;

  if korphil_id is null then
    korphil_id := '8c4a1d2e-9b3f-4e5a-8a7b-6c5d4e3f2a10'::uuid;
    insert into public.event_venues (id, event_id, name, capacity, role_caps)
    values (korphil_id, summit_id, 'Korphil Oval', 50, korphil_caps)
    on conflict (id) do update
      set name = excluded.name,
          capacity = excluded.capacity,
          role_caps = excluded.role_caps;
  else
    update public.event_venues
    set capacity = 50,
        role_caps = korphil_caps
    where id = korphil_id and event_id = summit_id;
  end if;

  -- Move Quiz Bee (Day 1) out of Gymnasium into Korphil Oval (capacity 50) first
  update public.event_schedule
  set venue_id = korphil_id,
      capacity = 50,
      role_caps = korphil_caps,
      attendance_template = case
        when attendance_template is not null then
          replace(attendance_template::text, 'Venue: Gymnasium', 'Venue: Korphil Oval')::jsonb
        else null
      end
  where event_id = summit_id
    and id = 'b3f7362b-4d89-4c5c-af50-22de08101db1';

  -- Move Opening Morning & Opening Afternoon (Day 1) to Gymnasium
  update public.event_schedule
  set venue_id = gym_id,
      attendance_template = case
        when attendance_template is not null then
          replace(attendance_template::text, 'Venue: Auditorium', 'Venue: Gymnasium')::jsonb
        else null
      end
  where event_id = summit_id
    and id in (
      'bde8d1a2-b528-483b-9542-d15fabff3cd5',
      '9754bb37-ac85-46ab-8261-3ce97e6c488f'
    );

  -- Rename Day 2 Final Presentation / Synthesis to Hackathon Pitching and move to Gymnasium
  update public.event_schedule
  set title = 'Hackathon Pitching',
      venue_id = gym_id,
      attendance_template = case
        when attendance_template is not null then
          replace(
            jsonb_set(attendance_template, '{title}', to_jsonb('Hackathon Pitching – Attendance'::text), true)::text,
            'Venue: Auditorium',
            'Venue: Gymnasium'
          )::jsonb
        else null
      end
  where event_id = summit_id
    and id = '042663dd-87a7-4adf-91a3-21e2b4752a37';

  -- Update pre-registration form template text across all Summit roles
  update public.event_roles
  set registration_template = replace(
        replace(
          replace(
            replace(
              registration_template::text,
              'CCS Summit Opening Morning Session (8:30 AM–12 NN, Auditorium)',
              'CCS Summit Opening Morning Session (8:30 AM–12 NN, Gymnasium)'
            ),
            'CCS Summit Opening Afternoon Session (1:00–5:15 PM, Auditorium)',
            'CCS Summit Opening Afternoon Session (1:00–5:15 PM, Gymnasium)'
          ),
          'CCS Summit Quiz Bee (10:15 AM–5:00 PM, Gymnasium)',
          'CCS Summit Quiz Bee (10:15 AM–5:00 PM, Korphil Oval)'
        ),
        ' Synthesis (Hackathon Pitching) (3:00–5:00 PM, Auditorium)',
        'Hackathon Pitching (3:00–5:00 PM, Gymnasium)'
      )::jsonb
  where event_id = summit_id
    and registration_template is not null;
end $$;

-- 2. Update hosted session choice labels while keeping all UUIDs and backward-compatible name aliases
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
      'Hackathon Pitching (3:00–5:00 PM, Gymnasium)',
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
