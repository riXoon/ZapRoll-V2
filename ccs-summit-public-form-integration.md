# CCS Summit public pre-registration integration guide (Direct Supabase)

CCS Summit organizers can publish a unified ZapRoll pre-registration form, import a Google Forms Excel workbook, or use both during a transition. In **Settings → Pre-Reg → ZapRoll pre-registration form**, use **Design Pre-Registration Form** to edit the unified template (saved across all 4 roles). **ZapRoll registration status** (`events.pre_reg_open`) controls the hosted pre-registration form independently of Google Forms.

The hosted webform app (`synergy-zaproll.vercel.app`) connects **directly to the shared ZapRoll Supabase database** from server-side code using `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (never expose the service role key to the browser). Always fetch fresh data (`Cache-Control: no-store`).

---

## 1. Load the public pre-registration form (`/forms/{eventId}?type=pre-registration`)

The CCS Summit event ID is `dd191aad-6220-4683-96e0-c82e051acb9c`.

```ts
const SUMMIT_EVENT_ID = 'dd191aad-6220-4683-96e0-c82e051acb9c';
const SUMMIT_CATEGORIES = [
  'Information Technology Student',
  'Information Systems Student',
  'Computer Science Student',
  'CCS Faculty Member',
  'Alumni',
  'Other',
];

const { data: event } = await supabaseAdmin
  .from('events')
  .select('id, name, event_date, event_mode, lifecycle, timezone, registration_opens_at, pre_reg_deadline, pre_reg_manual, pre_reg_open, student_pre_registration_only')
  .eq('id', eventId)
  .maybeSingle();
```

Check whether pre-registration is open:

```ts
const now = Date.now();
const isPreRegOpen =
  event &&
  event.event_mode === 'scheduled' &&
  event.lifecycle !== 'archived' &&
  (event.pre_reg_manual
    ? Boolean(event.pre_reg_open)
    : event.lifecycle === 'active' &&
      now >= Date.parse(event.registration_opens_at) &&
      now < Date.parse(event.pre_reg_deadline));
```

If `!isPreRegOpen`, show the closed state (`410`). Otherwise, load the roles, unified template, and Summit session choices:

```ts
const [{ data: roleRows }, { data: choices }, { data: schedule }] = await Promise.all([
  supabaseAdmin
    .from('event_roles')
    .select('id, name, student_priority, registration_capacity, registration_url, registration_template, required_fields')
    .eq('event_id', event.id)
    .order('name'),
  supabaseAdmin.rpc('ccs_summit_session_choices'),
  supabaseAdmin
    .from('event_schedule')
    .select('id, title, starts_at, ends_at, venue:event_venues(name)')
    .eq('event_id', event.id),
]);
```

1. **Unified template:** Read `registration_template` (`{ title, questions }`) from the first configured role in `roleRows` (ZapRoll syncs the unified form across all roles). Render each page's `title`, `description`, and `questions` in order, honoring any `showIf` conditional visibility rules.
2. **Participant categories:** Map `SUMMIT_CATEGORIES` to `roleRows`:
   - `Information Technology Student`, `Information Systems Student`, `Computer Science Student` → `Student` role (require `metadata.student_number` as a string and set `metadata.student_program` to the program name).
   - `CCS Faculty Member`, `Alumni`, `Other` → matching role by name (`Other` also requires `metadata.participant_category_other`; omit `student_number` for non-students).
3. **Session choices:** Join `choices` (`session_id`, `day_number`, `sort_order`, `label`) with `schedule` and group by `day_number`. Require at least one session choice across Day 1 to Day 3 (each individual day is optional, so participants may attend Day 1 only or any subset of days). Pass the chosen session UUIDs as `metadata.day_1_session_id`, `metadata.day_2_session_id`, and/or `metadata.day_3_session_id`.

---

## 2. Submit pre-registration via Supabase RPC

For **CCS Summit** (with all categories enabled, `student_pre_registration_only = false`), call `public.submit_summit_custom_registration` from your server handler:

```ts
const { data, error } = await supabaseAdmin.rpc('submit_summit_custom_registration', {
  p_event: eventId,
  p_data: {
    email: email.trim(),
    full_name: fullName.trim(),
    role_id: resolvedRoleId,
    metadata: {
      participant_category: 'Computer Science Student',
      student_program: 'Computer Science',
      student_number: '26-0042', // keep as string to preserve leading zeros
      year_and_section: 'BSCS 3A',
      contact_number: '09171234567',
      ...(day1SessionUuid ? { day_1_session_id: day1SessionUuid } : {}),
      ...(day2SessionUuid ? { day_2_session_id: day2SessionUuid } : {}),
      ...(day3SessionUuid ? { day_3_session_id: day3SessionUuid } : {}),
      // plus any custom question answers keyed by question.id
    },
  },
});
```

- For **other (non-Summit) scheduled events**, load live per-session venue capacity via `supabaseAdmin.rpc('get_scheduled_prereg_availability', { p_event: eventId })` (or `GET /api/event-workspace/:eventId/config?form=pre-registration`), which returns `roles` (`registered_count`, `remaining_slots`, `full`) and `sessions` (`id`, `title`, `venue`, `startsAt`, `endsAt`, `capacity`, `reserved`, `remainingSeats`, `full`, `roleRemaining`). On submission, pass the participant's chosen session UUID(s) as `session_ids` (or `session_id` / `p_session`) to `supabaseAdmin.rpc('submit_scheduled_event', { p_event: eventId, p_action: 'pre-registration', p_session: null, p_data: { email, full_name, role_id, session_ids, metadata } })`. Each pre-registration atomically verifies role quota + per-session venue capacity & role caps and reserves seats in `event_session_registrations` (single-session events auto-reserve their sole session even if `session_ids` is omitted).
- `data.created === true` (`201`): Participant created and chosen sessions reserved atomically in `event_session_registrations`.
- `data.created === false` (`200`): Participant already registered; returns the existing `registration_id`.
- **Error codes (`error.code`):**
  - `PT400` → Validation error (show `error.message`).
  - `PT409` → Role quota or chosen session capacity is full (show `error.message`).
  - `PT410` → Pre-registration closed after the page loaded.

Schema reference: [Custom Summit registration migration](supabase/migrations/20261128132435_summit_custom_preregistration_rosters.sql).

---

## 3. Session attendance & single Walk-in QR

- **Per-session attendance QR (`/forms/{sessionId}?type=attendance`):** Uses `event_schedule` + `submit_summit_session_attendance` (requiring a roster entry in `event_session_registrations`).
- **Single event-wide Walk-in QR (`/forms/{eventId}?type=walk-in`):** Uses `events.walkin_open`, currently open `event_schedule` rows, and `submit_scheduled_walkin` (creates/reuses a `walk-in` participant and checks them in atomically).
- **Single event-wide Evaluation QR (`/forms/{eventId}?type=event-evaluation`):** Uses `events.evaluation_open`, `events.evaluation_template`, and `submit_event_evaluation`. See [CCS Summit evaluation form integration guide](ccs-summit-evaluation-form-integration.md).

See the full direct-Supabase queries, RPC payloads, and error tables in [CCS Summit attendance & walk-in integration guide](ccs-summit-attendance-form-integration.md).
