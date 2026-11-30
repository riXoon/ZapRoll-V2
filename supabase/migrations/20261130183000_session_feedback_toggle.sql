-- Allow organizers to open or close evaluation/feedback forms per session
alter table public.event_schedule
  add column if not exists feedback_open boolean not null default true;
