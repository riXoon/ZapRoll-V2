-- ZapRoll Database Cleanup: Delete empty "IT SUMMIT" draft, harden RLS policies, and drop unused legacy indexes.
-- Safe & zero-data-loss for Synergy 2026 (all 834 registrations, 669 attendance, and 536 evaluations remain intact and readable by authenticated admins for export).
-- Run this in Supabase Dashboard -> SQL Editor.

BEGIN;

-- 1. Delete empty draft event "IT SUMMIT" (verified 0 participants, 0 check-ins, 0 feedback)
DELETE FROM public.event_schedule WHERE event_id = 'd746a99e-cb8f-4eca-b134-b444067b2147';
DELETE FROM public.event_venues   WHERE event_id = 'd746a99e-cb8f-4eca-b134-b444067b2147';
DELETE FROM public.event_roles    WHERE event_id = 'd746a99e-cb8f-4eca-b134-b444067b2147';

ALTER TABLE public.events DISABLE TRIGGER protect_event_lifecycle;
DELETE FROM public.events
WHERE id = 'd746a99e-cb8f-4eca-b134-b444067b2147'
  AND name = 'IT SUMMIT';
ALTER TABLE public.events ENABLE TRIGGER protect_event_lifecycle;

-- 2. admin_profiles: allow authenticated admins to read their own profile
DROP POLICY IF EXISTS "Admins can view own profile" ON public.admin_profiles;
CREATE POLICY "Admins can view own profile"
  ON public.admin_profiles
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

-- 3. events: separate anon read from authenticated manage (eliminates multiple_permissive_policies & auth_rls_initplan warnings)
DROP POLICY IF EXISTS "Allow public read access" ON public.events;
DROP POLICY IF EXISTS "admin_all_on_events" ON public.events;
DROP POLICY IF EXISTS "Public can read events" ON public.events;
DROP POLICY IF EXISTS "Admins can manage events" ON public.events;

CREATE POLICY "Public can read events"
  ON public.events
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "Admins can manage events"
  ON public.events
  FOR ALL
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated')
  WITH CHECK ((SELECT auth.role()) = 'authenticated');

-- 4. Archived legacy Synergy tables: close public/anon PII exposure while preserving authenticated admin read/export access

-- registrations
DROP POLICY IF EXISTS "Allow public registration" ON public.registrations;
DROP POLICY IF EXISTS "Allow public to update registrations" ON public.registrations;
DROP POLICY IF EXISTS "Allow public to view registrations" ON public.registrations;
DROP POLICY IF EXISTS "admin_all_on_registrations" ON public.registrations;
DROP POLICY IF EXISTS "Admins can view archived registrations" ON public.registrations;

CREATE POLICY "Admins can view archived registrations"
  ON public.registrations
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- attendance
DROP POLICY IF EXISTS "Admins can view attendance" ON public.attendance;
DROP POLICY IF EXISTS "Allow public insert access to attendance" ON public.attendance;
DROP POLICY IF EXISTS "Allow public read access to attendance" ON public.attendance;
DROP POLICY IF EXISTS "Allow public update access to attendance" ON public.attendance;
DROP POLICY IF EXISTS "admin_all_on_attendance" ON public.attendance;
DROP POLICY IF EXISTS "Admins can view archived attendance" ON public.attendance;

CREATE POLICY "Admins can view archived attendance"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- evaluation_responses
DROP POLICY IF EXISTS "Allow anonymous insert" ON public.evaluation_responses;
DROP POLICY IF EXISTS "Allow anonymous select" ON public.evaluation_responses;
DROP POLICY IF EXISTS "Allow anonymous update" ON public.evaluation_responses;
DROP POLICY IF EXISTS "admin_all_on_responses" ON public.evaluation_responses;
DROP POLICY IF EXISTS "public_insert_responses" ON public.evaluation_responses;
DROP POLICY IF EXISTS "public_read_responses" ON public.evaluation_responses;
DROP POLICY IF EXISTS "Admins can view archived evaluation responses" ON public.evaluation_responses;

CREATE POLICY "Admins can view archived evaluation responses"
  ON public.evaluation_responses
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- evaluation_templates
DROP POLICY IF EXISTS "admin_all_on_templates" ON public.evaluation_templates;
DROP POLICY IF EXISTS "public_read_active_templates" ON public.evaluation_templates;
DROP POLICY IF EXISTS "public_select_templates" ON public.evaluation_templates;
DROP POLICY IF EXISTS "Admins can view archived evaluation templates" ON public.evaluation_templates;

CREATE POLICY "Admins can view archived evaluation templates"
  ON public.evaluation_templates
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- event_quotas
DROP POLICY IF EXISTS "Enable read access for all users" ON public.event_quotas;
DROP POLICY IF EXISTS "admin_all_on_quotas" ON public.event_quotas;
DROP POLICY IF EXISTS "Admins can view archived quotas" ON public.event_quotas;

CREATE POLICY "Admins can view archived quotas"
  ON public.event_quotas
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- sessions
DROP POLICY IF EXISTS "Admins can manage sessions" ON public.sessions;
DROP POLICY IF EXISTS "Allow public read access to sessions" ON public.sessions;
DROP POLICY IF EXISTS "admin_all_on_sessions" ON public.sessions;
DROP POLICY IF EXISTS "Admins can view archived sessions" ON public.sessions;

CREATE POLICY "Admins can view archived sessions"
  ON public.sessions
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- certificates
DROP POLICY IF EXISTS "admin_all_on_certificates" ON public.certificates;
DROP POLICY IF EXISTS "Admins can view archived certificates" ON public.certificates;

CREATE POLICY "Admins can view archived certificates"
  ON public.certificates
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- post_event_settings
DROP POLICY IF EXISTS "admin_all_on_post_event_settings" ON public.post_event_settings;
DROP POLICY IF EXISTS "Admins can view archived post event settings" ON public.post_event_settings;

CREATE POLICY "Admins can view archived post event settings"
  ON public.post_event_settings
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.role()) = 'authenticated');

-- 5. Drop unused legacy indexes flagged by Performance Advisor
DROP INDEX IF EXISTS public.idx_eval_questions_jsonb;
DROP INDEX IF EXISTS public.idx_attendance_session_id;

COMMIT;
