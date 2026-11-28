begin;

create table public.event_session_registrations (
  event_id uuid not null,
  session_id uuid not null,
  participant_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (event_id, session_id, participant_id),
  foreign key (event_id, session_id) references public.event_schedule(event_id, id),
  foreign key (event_id, participant_id) references public.event_participants(event_id, id)
);

create index event_session_registrations_participant_idx
  on public.event_session_registrations(event_id, participant_id);

alter table public.event_session_registrations enable row level security;
revoke all on public.event_session_registrations from public, anon, authenticated;
grant select, insert, update, delete on public.event_session_registrations to service_role;

create trigger protect_scheduled_event_write
  before insert or update or delete on public.event_session_registrations
  for each row execute function public.guard_scheduled_event_write();

-- Recover known categories without guessing a program for older Student records.
with categories as (
  select p.id,
    case lower(btrim(r.name))
      when 'student' then
        case lower(btrim(p.metadata->>'student_program'))
          when 'information technology' then 'Information Technology Student'
          when 'information systems' then 'Information Systems Student'
          when 'computer science' then 'Computer Science Student'
        end
      when 'ccs faculty member' then 'CCS Faculty Member'
      when 'alumni' then 'Alumni'
      when 'other' then 'Other'
    end as category
  from public.event_participants p
  join public.events e on e.id = p.event_id
  join public.event_roles r on r.event_id = p.event_id and r.id = p.role_id
  where e.id = 'dd191aad-6220-4683-96e0-c82e051acb9c'
    and e.event_mode = 'scheduled' and e.lifecycle <> 'archived'
    and nullif(btrim(p.metadata->>'participant_category'), '') is null
)
update public.event_participants p
  set metadata = p.metadata || jsonb_build_object('participant_category', c.category)
  from categories c
  where p.id = c.id and c.category is not null;

-- Match only the Summit's known sessions and keep the recorded day. Join on
-- text so a malformed UUID in old metadata cannot abort the migration.
with summit_sessions as (
  select e.id as event_id, s.id as session_id, c.day_number::text as day_number
  from public.events e
  join public.event_schedule s on s.event_id = e.id
  join public.ccs_summit_session_choices() c on c.session_id = s.id
    and (s.starts_at at time zone e.timezone)::date = e.event_date + (c.day_number - 1)
  where e.id = 'dd191aad-6220-4683-96e0-c82e051acb9c'
    and e.event_mode = 'scheduled' and e.lifecycle <> 'archived'
), candidates as (
  select p.event_id, p.id as participant_id,
    p.metadata->'session_selections' as saved,
    public.ccs_summit_session_selections(p.metadata) as resolved
  from public.event_participants p
  where p.event_id = 'dd191aad-6220-4683-96e0-c82e051acb9c' and p.source = 'pre-reg'
)
insert into public.event_session_registrations (event_id, session_id, participant_id)
select p.event_id, coalesce(saved.session_id, resolved.session_id), p.participant_id
from candidates p
cross join (values ('1'), ('2'), ('3')) as day(number)
left join summit_sessions saved on saved.event_id = p.event_id and saved.day_number = day.number
  and saved.session_id::text = lower(p.saved->>day.number)
left join summit_sessions resolved on resolved.event_id = p.event_id and resolved.day_number = day.number
  and resolved.session_id::text = p.resolved->>day.number
where coalesce(saved.session_id, resolved.session_id) is not null
on conflict (event_id, session_id, participant_id) do nothing;

commit;
