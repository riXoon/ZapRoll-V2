-- Store customizable walk-in check-in form template on scheduled events
alter table public.events
  add column if not exists walkin_template jsonb;
