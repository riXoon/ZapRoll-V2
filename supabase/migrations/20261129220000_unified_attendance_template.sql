begin;

alter table public.events
  add column if not exists attendance_template jsonb
    check (jsonb_typeof(attendance_template) = 'object');

commit;
