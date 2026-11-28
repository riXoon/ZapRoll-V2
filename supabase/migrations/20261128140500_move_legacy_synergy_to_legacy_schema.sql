-- Phase 2: Move all 8 archived legacy Synergy tables and 5 Synergy views out of `public` into the `legacy` schema.
-- Zero data is copied or deleted; SET SCHEMA is a lossless metadata-only move.
-- Also updates `guard_legacy_event_write()` and `validate_certificate_claim()` so triggers reference `legacy.*`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS legacy;

GRANT USAGE ON SCHEMA legacy TO authenticated, service_role;

-- 1. Move legacy Synergy tables (all rows, constraints, indexes, RLS policies, and FKs stay intact)
ALTER TABLE public.event_quotas          SET SCHEMA legacy;
ALTER TABLE public.registrations         SET SCHEMA legacy;
ALTER TABLE public.sessions              SET SCHEMA legacy;
ALTER TABLE public.attendance            SET SCHEMA legacy;
ALTER TABLE public.evaluation_templates  SET SCHEMA legacy;
ALTER TABLE public.evaluation_responses  SET SCHEMA legacy;
ALTER TABLE public.certificates          SET SCHEMA legacy;
ALTER TABLE public.post_event_settings   SET SCHEMA legacy;

-- 2. Move legacy Synergy views
ALTER VIEW public.v_event_stats                 SET SCHEMA legacy;
ALTER VIEW public.v_certificate_eligibility     SET SCHEMA legacy;
ALTER VIEW public.v_evaluation_analytics        SET SCHEMA legacy;
ALTER VIEW public.v_poster_clearance_whitelist  SET SCHEMA legacy;
ALTER VIEW public.v_quota_usage                 SET SCHEMA legacy;

-- 3. Update legacy trigger functions so their explicit schema references point to `legacy.*`
CREATE OR REPLACE FUNCTION public.guard_legacy_event_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
declare
  row_data jsonb;
  event_id_found uuid;
  related_id uuid;
  state text;
  mode text;
begin
  for row_data in select value from jsonb_array_elements(
    case tg_op when 'INSERT' then jsonb_build_array(to_jsonb(new))
      when 'DELETE' then jsonb_build_array(to_jsonb(old))
      else jsonb_build_array(to_jsonb(old), to_jsonb(new)) end
  ) loop
    event_id_found := (row_data->>'event_id')::uuid;
    if event_id_found is null then
      related_id := (row_data->>'template_id')::uuid;
      select event_id into event_id_found from legacy.evaluation_templates where id = related_id;
      if event_id_found is null then
        related_id := (row_data->>'registration_id')::uuid;
        select event_id into event_id_found from legacy.registrations where id = related_id;
      end if;
    end if;
    select lifecycle, event_mode into state, mode from public.events where id = event_id_found for share;
    if state = 'archived' or mode = 'scheduled' then
      raise sqlstate 'PT409' using message = 'This event is closed or uses the new event workflow.';
    end if;
    if row_data ? 'registration_id' and not exists (
      select 1 from legacy.registrations where id = (row_data->>'registration_id')::uuid
        and event_id = event_id_found
    ) and row_data->>'registration_id' is not null and tg_op <> 'DELETE' then
      raise sqlstate 'PT409' using message = 'Registration belongs to another event.';
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.validate_certificate_claim()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
begin
  if new.is_claimed = true and old.is_claimed = false then
    if not exists (
      select 1 from legacy.attendance
      where registration_id = new.registration_id
    ) then
      raise exception 'Participant must have at least one attendance record to claim a certificate.';
    end if;
    new.issued_at = now();
  end if;
  return new;
end;
$function$;

-- 4. Grant read-only SELECT on legacy tables & views to authenticated admins (RLS still applies) and full access to service_role
GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO authenticated;
GRANT ALL    ON ALL TABLES IN SCHEMA legacy TO service_role;

COMMIT;
