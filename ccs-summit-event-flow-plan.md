# CCS Summit event registration and attendance plan

Track implementation in the [CCS Summit task checklist](ccs-summit-tasks.md).

CCS Summit organizers can build and publish their own ZapRoll pre-registration form. Google Forms Excel import is available for responses already collected there. Both channels feed the same participant records and session rosters, which power session QR check-in and evaluations. Organizers control the two registration links independently.

## Summit setup verification

Read-only production audit on November 28, 2026. All ten Google Form choices have a matching production session for the event `dd191aad-6220-4683-96e0-c82e051acb9c`. All times below are in Asia/Manila. The capacities and check-in windows are the values saved in ZapRoll and still need organizer sign-off. The organizer confirmed that all six Google Form participant categories are in scope and deferred the exact Day 3 seminar rooms. Use the sixth-floor location and the three existing session IDs for setup.

| Date | Google Form choice mapped to ZapRoll | Production session ID | Venue and configured capacity | Saved session / check-in opens |
| --- | --- | --- | --- | --- |
| Dec 2 | Opening Morning | `bde8d1a2-b528-483b-9542-d15fabff3cd5` | Auditorium · 500 | 8:30 AM–noon / 7:30 AM, forced open |
| Dec 2 | Opening Afternoon | `9754bb37-ac85-46ab-8261-3ce97e6c488f` | Auditorium · 500 | 1:00–5:15 PM / 1:00 PM |
| Dec 2 | Quiz Bee | `b3f7362b-4d89-4c5c-af50-22de08101db1` | Gymnasium · 500 | 10:15 AM–5:00 PM / 10:15 AM |
| Dec 2 | Technical Competition | `dc855a41-613b-485e-80db-3934bfab6bb2` | Computer Laboratory · 100 | 10:15 AM–5:00 PM / 10:15 AM |
| Dec 3 | Hackathon / Innovation Challenge | `f1723961-1aeb-4f1b-acca-27ef582a1cc8` | Computer Laboratory · 100 | 8:00 AM–3:00 PM / 8:00 AM |
| Dec 3 | Finale, recognition, and synthesis | `042663dd-87a7-4adf-91a3-21e2b4752a37` | Auditorium · 500 | 3:00–5:00 PM / 3:00 PM |
| Dec 3 | Esports | `695d4ab8-13bf-4b69-a98f-c71546cbc8ab` | Student Resource Center, New Academic Building Lobby · 100 | 8:00–10:30 AM / 8:00 AM |
| Dec 4 | SYVSIS | `c289789d-2cbf-47f9-9b03-b9594f6e9f74` | New Academic Building, sixth floor, room TBD · 100 | 9:00–10:30 AM / 8:00 AM |
| Dec 4 | CyberSecureU | `a7a9c8fa-1f40-4ffa-baab-fffbe259d408` | New Academic Building, sixth floor, room TBD · 100 | 9:00–10:30 AM / 8:00 AM |
| Dec 4 | LESIT | `c7a935ee-5282-4e0a-b28b-4b7b4cbf73ca` | New Academic Building, sixth floor, room TBD · 100 | 9:00–10:30 AM / 8:00 AM |

- **Schedule differences.** The technical requirements workbook lists Day 3 registration at 8:30 AM and the parallel workshops at 9:00 AM. ZapRoll opens check-in at 8:00 AM. The workbook uses TBD rooms for the Technical Competition and Hackathon. It breaks the competition and esports blocks into registration, briefings, and activities that the Google Form presents as one selectable block. The workbook lists a Day 3 fellowship separately, outside the ten registration choices. Confirm the staffed windows, competition venues, and whether fellowship needs a roster or evaluation. [Technical requirements workbook](<C:/Users/adm1n/Downloads/CCS Summit Technical Requirements.xlsx>)
- **Live records and forms.** ZapRoll shows zero participants, check-ins, and evaluations. In the production audit, six sessions had attendance links and templates while Quiz Bee, Technical Competition, Hackathon, and Esports had neither, and no session had an evaluation link or template. Local setup configured hosted attendance forms for all ten sessions, so production must be verified to have non-null `attendance_url` and `attendance_template` on all ten sessions (required by both QR and Staff check-in) plus evaluation templates for all approved sessions. The deployed central page responds successfully, and the Opening Morning session form definition returns HTTP 410 directing students to the central desk. Whether any QR was already printed or distributed still needs organizer confirmation.
- **Registration and capacity.** The event is published. At the time of this audit, ZapRoll’s manual registration switch was on and the student-only setting was enabled (`student_pre_registration_only = true`). The Student, CCS Faculty Member, Alumni, and Other roles exist, but all seven venues allocated all seats to the Student role (`0` in `role_caps` for non-students). **Check-in blocker:** `submit_scheduled_event` enforces `role_caps` at check-in, so every imported non-student will be rejected with `409` unless venue `role_caps` allocate non-zero seats to those roles (or rostered Summit check-ins validate against total session capacity). Verify exact production `event_roles.name` casing (`Student`, `CCS Faculty Member`, `Alumni`, `Other`). Also keep ZapRoll pre-registration closed while `student_pre_registration_only = true`, because that legacy path does not write `event_session_registrations`. Confirm the intended student quota and non-student seat allocations, and check which registration links have already been shared.
- **Schema difference.** Production is missing the repository’s `events.shared_venue_capacity` column even though later central check-in behavior is deployed. Audit `supabase_migrations.schema_migrations` against the repository and verify all six pending migrations in order (`20261127161149`, `20261128025323`, `20261128095428`, `20261128101721`, `20261128120037`, `20261128132435`) in staging before production cutover. [Shared venue capacity migration](supabase/migrations/20261127161149_shared_venue_session_capacity.sql)

### Organizer decisions deferred to pilot or launch

| Decision | Proposed starting point |
| --- | --- |
| Venues, seat limits, and check-in windows | Use the saved schedule as the review baseline. Confirm staffed windows and seat limits, including whether Day 3 check-in opens at 8:00 or 8:30 AM. Keep the three existing Day 3 venue records and defer exact room assignments. Restore Opening Morning to its scheduled window before launch. |
| Competition entry and evaluations | Require a match to the imported session roster. Add an approved competition roster where the organizers require one. Publish evaluations only for approved sessions. |
| Response export and review | Confirm the Google response Sheet time zone. Use Asia/Manila if the response timestamps represent local time. Hold privacy declines and identity conflicts for authorized review. Record staff-approved session corrections and preserve recorded attendance. |
| Import responsibility and refresh | The organizer who requested this plan will run the Excel imports. Set the refresh cadence and final reconciliation time before live imports. Keep Google Forms intake under organizer control and confirm any QR already distributed. |

## Where the current flow breaks

| Current behavior | Effect |
| --- | --- |
| The CCS Summit routes disable both loading the public session attendance form and submitting session attendance. The admin UI hides the session QR and attendance form builder when the central check-in URL is present. | The central desk derives the session from the current Manila date. Venue staff cannot use a session QR to record arrivals at their own room. [API routes](backend/src/routes/eventWorkspaceRoutes.js#L167) · [Admin check-in screen](frontend/src/screens/ScheduledEventSettings.tsx#L788) |
| Registration accepts session labels and a Summit-specific trigger saves at most one session ID per day in participant metadata. Days 1 and 2 are required. The session conditions depend on a fixed Summit UUID and a list of label aliases in SQL. | Students cannot select both opening sessions or combine other sessions that fit their schedule. Form labels, the live schedule, and saved selections can drift. [Central attendance migration](supabase/migrations/20261127170201_central_student_attendance.sql#L4) · [Public registration contract](ccs-summit-public-form-integration.md) |
| Pre-registration checks the event-wide student quota. The session attendance transaction checks venue-derived capacity at check-in. | A saved preference can look like a confirmed seat even when the session fills. [Registration and attendance rules](supabase/migrations/20261127131148_session_attendance_switch.sql#L49) |
| Venue editing expands inside Setup alongside capacity summaries and linked sessions. | Editing one room pushes the rest of the setup down the screen and mixes the draft with saved settings. [Venue editor](frontend/src/screens/ScheduledEventSettings.tsx#L679) |

## Summit registration and response import

The public form presents three **single-choice** questions. Day 1 and Day 2 are required, and Day 3 is optional. A response submitted under these rules contains two or three session choices. Keep those selections when importing. If the Summit needs to let students attend both opening sessions, provide an organizer-approved way for existing respondents to add a session. A change to checkboxes in Google Forms applies to future submissions and requires testing the export format. [Live CCS Summit Google Form](https://docs.google.com/forms/d/e/1FAIpQLSd03MExuWii_Z8WwI266kMQaOvxpZ_6jBcyWYb9DXXSBK0XxA/viewform)

| Google Forms question | Rule | ZapRoll session mapping |
| --- | --- | --- |
| Day 1 (`865490821`) | One required choice | Opening Morning or Afternoon at the Auditorium, Quiz Bee at the Gymnasium, or Technical Competition at the Computer Laboratory. |
| Day 2 (`510598601`) | One required choice | Hackathon / Innovation Challenge at the Computer Laboratory, the Auditorium finale and recognition session, or esports at the Student Resource Center. |
| Day 3 (`504760361`) | One optional choice | SYVSIS, JPCS CyberSecureU, or LESIT. Verify the room assignment in ZapRoll. |

The form requires a student-number answer and an email address, and also accepts faculty, alumni, and an Other category. Confirm how organizers want those registrations to check in. The form shows an explicit privacy-decline choice. Confirm how to handle those rows before enrolling anyone. Use the Google Forms email answer for matching to an evaluation email verified by the webform. [Live CCS Summit Google Form](https://docs.google.com/forms/d/e/1FAIpQLSd03MExuWii_Z8WwI266kMQaOvxpZ_6jBcyWYb9DXXSBK0XxA/viewform)

### Excel import format

The sample `.xlsx` contains one response on **Form Responses 1**, with 15 columns from A through O. Use this workbook format for uploads in **Registration → Import responses**.

| Columns | Import handling |
| --- | --- |
| A | Convert the Excel date serial using the workbook's date system and the confirmed response sheet time zone. Keep the original submission time. |
| B and D | The export has both `Email Address` and `EMAIL ADDRESS`. They match in the sample. Map these columns distinctly before normalizing headers, and read ExcelJS hyperlink cell values (`{ text, hyperlink }`) that Google Sheets often emits for emails. When they agree, use that address. If only one is populated and valid, preview it. If they differ, flag the row for staff review before check-in or evaluation. |
| C and E–G | Map name, optional contact number, year and section, and student number. Keep phone and student numbers as text when available. Because Google Sheets auto-converts numeric phone numbers and numeric-only answers unless pre-formatted as Plain Text, do not trap valid registrants in un-approvable `review` status over optional numeric contact numbers or non-student numeric entries in the student-number column; still flag malformed student numbers for Student categories. |
| H | Import the exact participant category, retaining any free-text Other answer. |
| I–K | Resolve Day 1, Day 2, and optional Day 3 responses to existing session IDs. |
| L–O | Map activity concerns, special requirements, referral, and privacy response. Restrict access to concerns and keep them out of event-day rosters. |

Resolve fields using the expected header order and names, allowing whitespace differences. If a different export layout makes the two email columns ambiguous, the importer asks for the original Google Forms export layout—do not edit/reorder Google Form questions or disable email collection after testing. The sample contains one row, so staging rehearsal must use a **real multi-row Google Sheets `.xlsx` download** covering hyperlinked emails, numeric phone numbers, duplicate submissions, mismatched email columns, all six categories, a blank Day 3, and a privacy decline.

### Participant categories

Use the same six categories in the custom registration picker, import preview, participant records, roster filters, and exports. The three student categories use the existing Student role. Reuse the existing CCS Faculty Member, Alumni, and Other roles for the remaining categories. Organizers can enable the shared category picker in Pre-Reg once they have working role forms and seat allocations. The Google Forms import remains available independently.

| Category shown in ZapRoll | Proposed role and check-in |
| --- | --- |
| Information Technology Student | Reuse the shared Student quota, store the exact category, and match by student number. |
| Information Systems Student | Reuse the shared Student quota, store the exact category, and match by student number. |
| Computer Science Student | Reuse the shared Student quota, store the exact category, and match by student number. |
| CCS Faculty Member | Restore the faculty role and allow verified-email or staff-assisted roster check-in. |
| Alumni | Restore the alumni role and allow verified-email or staff-assisted roster check-in. |
| Other | Restore the Other role, save the written answer separately, and use verified-email or staff-assisted roster check-in. |

Use the same session roster requirement for every category. Match student categories by normalized student number and the remaining categories by reviewed email within the event. Keep any student-number answer provided by a non-student as restricted source data if needed, outside the student lookup field. Review identity conflicts across categories before importing them. Show category totals separately from operational role quotas and confirm non-student seat allocations with organizers. [Current student-only configuration](supabase/migrations/20261127150549_ccs_summit_student_pre_registration.sql)

### Import workflow

1. **Verify the export against the schedule.** Use the imported questions and the actual export headers to build the mapping. Add fixtures for all ten live choices, including the Google Form’s punctuation and time formatting. Map the live labels to the existing session IDs. Verify that the import retains a blank Day 3 and flags unexpected labels. [Summit session alias migration](supabase/migrations/20261127170201_central_student_attendance.sql#L4)
2. **Import a test workbook, then run repeatable imports while intake is open.** Use the school-authorized Google Forms `.xlsx` export. Preserve leading zeros, map identities and selections to the correct event and session IDs, and use the category-specific matching rules above. Flag conflicts, missing identifiers, unknown labels, overlapping selections, and over-capacity sessions for review. Keep the workbook access restricted. [Existing question mapping](ccs-summit-registration-mapping.md)
3. **Preview before writing.** Show rows to create, rows already imported, and rows needing review. Make re-importing the same export safe. Preserve existing check-ins and evaluations when an authorized correction changes a student’s selections. The import runs through an authenticated organizer workflow and can still run after Google Forms closes. Imported session selections establish QR eligibility once reconciled. If a session is oversubscribed, staff resolve the exception before publishing the roster and avoid dropping a student’s selection silently.
4. **Close and reconcile.** During intake, set a named organizer and a regular refresh time. Before opening the first session’s check-in, close Google Forms at the organizer’s chosen time, take a final export, import it, and compare unique students and per-session totals against the export. If organizers keep intake open during the event, post the next sync time for staff and use an authorized desk lookup for recent responses awaiting import. Keep a record of unresolved rows and their decisions.

### Import API for the organizer screen

Open **Config → Pre-Reg → Google Forms registration → Import responses** in the organizer app. Select the Excel export, confirm the response sheet's time zone, preview the workbook, and approve any corrections before applying. The screen shows the last successful import time and worksheet row numbers for entries needing review.

The endpoints require an organizer's ZapRoll admin session. For the two POST requests, send raw `.xlsx` bytes with `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and the response sheet's IANA time zone in the `timeZone` query parameter. The API accepts up to 3 MB and 5,000 responses.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/event-workspace/{eventId}/registration-import` | Returns `lastImportedAt` for the latest import that wrote records, or `null`. |
| `POST /api/event-workspace/{eventId}/registration-import/preview` | Returns worksheet row numbers, names, categories, matched session titles, and row decisions. `ready` means a new registration, `correction` requires approval, `skip` means an existing or repeated response, and `review` lists exception codes. The response includes totals and a `previewToken`. Preview leaves Supabase records unchanged. |
| `POST /api/event-workspace/{eventId}/registration-import/apply` | Re-upload the same bytes and time zone with `X-ZapRoll-Import-Preview` set to the preview token. Send comma-separated worksheet row numbers in `X-ZapRoll-Import-Corrections` for explicitly approved corrections. Writes new registrations and approved corrections in one transaction. The response includes `applied`, `appliedRows`, and `appliedAt`. A `409` means the organizer must refresh the preview or resolve a capacity conflict. |

A correction can update answers and roster selections for a matched identity. Identity conflicts and corrections that would remove an already checked-in session stay in review. The import retains the first recorded submission time. Read-only preview must not acquire `events FOR UPDATE` (so previews cannot block live check-ins), apply imports must not be run during active check-in windows, and Vercel serverless function timeouts (`maxDuration`) must be verified for realistic Summit workbook sizes. On mobile, accept broader Android MIME types in `DocumentPicker` (keeping the `.xlsx` extension check) and enforce `AbortController` request timeouts in `workspaceFetch` so venue Wi-Fi stalls cannot freeze the organizer screen. The hosted import needs the [Google Forms import migration](supabase/migrations/20261128101721_summit_google_forms_import.sql).

## Student flow for ZapRoll-managed registration

1. Open the Summit registration link, verify email using the webform’s existing flow, and enter the student number and required profile details once.
2. Choose **one or more sessions across the three days**, grouped by Manila date. Each option shows the session name, time, venue, and availability. Students can skip an entire day, select both opening sessions, or choose a seminar or competition that fits their schedule. For the first release, propose rejecting overlapping reservations and naming the conflicting sessions.
3. Submit once and show a confirmation grouped by day with the reserved sessions and their venues. Keep the existing event-level student quota and reserve a seat for each selected session in the same transaction. If a session fills before submission, preserve the student’s entries and ask them to update the affected choice before retrying.

## Session check-in and evaluation

1. At the venue, scan its session QR. For the **CCS Summit Opening Morning Session**, the page shows **Auditorium**, the session time, and a **Student number** field. The server validates the session and its check-in window, matches the student number within CCS Summit, verifies that the student is on that session’s roster, and saves one timestamped check-in. A repeat returns the original receipt. A student who selected Opening Afternoon only is directed to the desk when using the morning QR.
2. Offer an evaluation after check-in where the organizer has enabled one. Keep the existing verified-email evaluation path and require a check-in for that exact session. For the public attendance page, use a generic confirmation and keep names, emails, and student numbers out of URLs, receipts, and application logs.
3. When a participant needs help, staff can open **Staff check-in** for the intended session and confirm the participant’s identity in person before entering a student number or registration email. The same roster, attendance window, and capacity checks apply. If a previously printed central QR resolves to multiple rostered sessions on the same Manila date, it asks the student to scan the QR for the session they are attending.

**Registration and check-in controls.** For Google Forms intake, the organizer controls the form’s open/closed state and staff reconcile responses against the approved session rosters. ZapRoll-managed intake has its own manual switch. For future events with multi-session registration, the proposed event-day default is to stop accepting new selections for an individual session when that session starts. Students can check in during the session’s configured window. For competitions, confirm whether any QR requires an approved roster and whether spectators have a separate capacity or attendance requirement. Start with staffed venues and a desk for wrong-session or unmatched-number cases.

## Organizer experience

| Area | Primary tasks |
| --- | --- |
| **Overview** | See the next session, registration status, and unresolved setup items. Open the relevant screen from each issue. |
| **Schedule** | Browse Day 1, Day 2, and Day 3. Each row shows time, venue, and session type. Open a session for its schedule, entry rules, and optional evaluation. |
| **Venues** | See room capacities and linked sessions. Tap **Edit capacity** to open a modal with the current limit, new limit, affected sessions, and **Cancel** and **Save**. Keep the list visible behind it and restore focus to the edited row on close. |
| **Registration** | Design and share a ZapRoll form with custom questions by role. Open or close ZapRoll intake. Optionally upload Google Forms Excel responses and review exceptions. Provide server-side participant lookup (by name, email, or `student_number`) showing each participant's rostered sessions, plus roster filters and totals by participant category for both sources. |
| **Event day** | Default to today in Manila time. Give each session a **Show QR** action, a scheduled/open/closed status, separate **Reserved** and **Checked in** counts, **Staff check-in**, and a per-session roster view with category filters so help-desk staff can diagnose wrong-session scans from the app. |
| **Reports** | Keep distinct totals for registered participants, reserved seats, unique attendees, check-ins by session, and evaluations. Support per-session exports for both attendance and evaluations. |

Continue using the existing Expo navigation and visual components. Give new events a draft setup path through **Event details → Venues → Schedule → Registration → Review**, then open the same workspace used for CCS Summit. The review flags unassigned rooms, overlapping bookings for the same venue, missing capacities, and broken form links. The venue capacity editor already opens in a modal; add database checks against `event_session_registrations` (not just `event_checkins`), preview linked sessions with reserved/checked-in counts, and enforce optimistic concurrency (`expected_venue`) when `shared_venue_capacity` is enabled. Move the longer session editor out of its nested `<Modal>` onto a dedicated navigation stack screen so `DateTimePickerModal` does not open a modal-inside-a-modal on iOS. Preserve the draft value on a failed save and reload the impact when another organizer changed the venue.

## Supabase records and webform contract

Keep the scheduled-event tables. Add one relational table for session reservations so the same enrollment check can support the Summit and future events.

| Record | Canonical purpose |
| --- | --- |
| `events`, `event_roles` | Event identity, time zone, publication and manual registration controls, event-wide role quotas. |
| `event_venues`, `event_schedule` | Venue capacity, session identity and timing, check-in window, and session-specific form configuration. Use the venue limit as the Summit session capacity unless a smaller approved limit is required. |
| `event_participants` | One event registration per participant. Keep the canonical Google Forms label in `metadata.participant_category` and any custom Other text in `metadata.participant_category_other`. Reuse existing operational roles and event-scoped student-number and email matching. |
| `event_session_registrations` | One reservation per participant and session, with event-scoped foreign keys to both records and indexes for session rosters and participant itineraries. The local migration backfills recognized Summit selections. Session eligibility will use this table when check-in is enabled. |
| `event_checkins`, `event_session_feedback` | Actual attendance and optional evaluation. Reuse the unique check-in constraint and the feedback relationship to the same participant’s session check-in. |

Enable session selection and reservation-required attendance through event configuration. Generate session choices from the published schedule and expose stable session UUIDs. Keep display labels editable. Enforce eligibility, window, capacity, and event scoping in the database transaction for every allowed check-in path. Keep write operations behind ZapRoll and organizer data behind authorization. Restrict grants and apply Row Level Security to exposed tables. Use a shared rate limit that accounts for students on the same campus network. [Existing scheduled-event schema](supabase/migrations/20261122064540_multi_event_workspace.sql#L11) · [Supabase API security](https://supabase.com/docs/guides/api/securing-your-api)

| Public form | Proposed contract |
| --- | --- |
| **Registration for future events** | Keep the existing event link and `GET /api/event-workspace/{eventId}/config?form=pre-registration`. Add selectable sessions grouped by date, with IDs, labels, times, venues, and availability. Keep `POST /api/event-workspace/{eventId}/submissions/pre-registration` and accept `session_ids` alongside the verified email, name, and profile answers. Return the registration ID and confirmed itinerary. A retry returns the saved itinerary. Changes to an existing itinerary need a separate authorized staff action. |
| **Attendance** | Use the established `/forms/{sessionId}?type=attendance` link and load `GET /api/event-workspace/forms/{sessionId}?type=attendance` for the session title, time, venue, and open state. Show student number as the primary field and offer verified-email check-in for other participants. The web server posts the session ID and the appropriate identifier to `POST /api/event-workspace/{eventId}/submissions/attendance`. Both paths require an existing entry on the session roster and return the same type of receipt. Use consistent error codes for invalid input, ineligible registration, full sessions, and closed check-in. |
| **Evaluation** | Continue to load the session’s optional template by `type=evaluation` and submit through `/submissions/feedback`. Bind the response to the same session and existing check-in. Because `POST /submissions/attendance` does not return `feedback_url`, resolve whether the checked-in session has an active evaluation via `GET /{eventId}/config` and ensure approved sessions have saved evaluation templates before pilot. |

For this Summit, confirm the **intake channel Go/No-Go** early: the recommended path for December 2 is **Google Forms + Excel import only** (keeping ZapRoll pre-registration closed so the webform co-developer focuses on attendance and evaluations and there is no dual-intake seat contention). ZapRoll imports responses and validates eligibility, and the co-developer’s webform renders attendance and evaluation. Confirm the export includes student numbers for matching and email addresses students can verify when they submit evaluations. The forms integration key stays on the web server. Verify the deployed attendance and evaluation forms against the contract before distributing QRs. [Current attendance form guide](ccs-summit-attendance-form-integration.md) · [Current registration guide](ccs-summit-public-form-integration.md)

## Implementation and rollout

1. **Verify the live schedule and finalize the Excel mapping.** Use the supplied workbook structure and the ten verified production session IDs. Confirm configured capacities, non-student venue `role_caps` (or rostered total-capacity check-in), competition entry rules, attendance windows, response sheet time zone, and which evaluations to publish. Exact Day 3 room assignments are deferred. Inventory any webform paths that write directly to Supabase.
2. **Harden the Excel import and session eligibility checks.** Add the reservation table and constraints, index session roster lookups, and import against the verified session IDs. Handle ExcelJS hyperlink emails and optional numeric contact fields cleanly, remove the `events FOR UPDATE` lock during preview, reconcile with any existing ZapRoll registrations before creating new records, and preserve original check-ins and feedback.
3. **Connect attendance, evaluations, event-day controls, and migrations.** Audit production migration history, apply all six pending migrations in order, deploy the updated backend to Vercel, verify all ten sessions have attendance templates/URLs, and publish evaluation templates for approved sessions. Update the co-developer’s attendance and evaluation forms and enable session QR check-in after staging checks. Complete the Event day reserved/checked-in counts, server-side help-desk participant lookup, per-session roster view, reservation-aware venue capacity guards, and dedicated session editor screen. If a central QR was already printed, use its landing page to direct students to venue QRs and staff help. A staff fallback uses an explicit session and the same eligibility check.
4. **Build and device-test the Expo organizer binary (`M1`) before the pilot.** Do not rely on Expo Go on event day (`api.ts` defaults to local LAN in `__DEV__`, `expo-document-picker` is a new native dependency, and Android QR saving differs between Expo Go and standalone builds). Add a `staging` EAS profile (or explicit staging env steps), bump `app.json` version/build numbers, build the EAS `preview` APK / internal iOS build, and smoke-test native `.xlsx` import, Staff check-in, QR PNG export + scan readability, CSV export, and iOS/Android pickers on physical staff devices.
5. **Run a staffed pilot before distributing QRs.** Import a real multi-row Google Sheets `.xlsx` export from the EAS binary, check in students and non-students (Faculty, Alumni, Other) at the right and wrong sessions, verify help-desk lookup, and submit an evaluation through the deployed webform. Reconcile the final import before the first session (never run apply imports during active check-in windows). Keep a rollback release for the attendance and evaluation pages that can read the imported reservations.
6. **Build reusable event setup after the Summit workflow is ready.** Add the guided setup and ZapRoll-managed multi-session registration with atomic seat allocation. A registration UI rollback must preserve each student’s full itinerary.

| Acceptance check | Expected result |
| --- | --- |
| Import a Google Forms Excel export twice with a leading-zero student number, a custom Other answer, mismatched emails, and an unknown session label. | Valid participants and selections appear once. The student number and Other text are preserved, and ambiguous rows appear in the review list. |
| A faculty member and an alumnus each use verified email on the session QR. | Each can check in only to a session on their imported roster. Their category appears in organizer views. |
| Import a newer export containing additional responses and a corrected row. | Additional valid responses are included. Changes to an existing roster entry are reviewed before applying and preserve recorded check-ins and evaluations. |
| Import an Opening Morning choice, a Day 2 choice, and a blank Day 3 from Google Forms. | One event participant and two roster entries. Opening Afternoon remains unselected unless staff add it through the approved process. |
| In a future ZapRoll-managed event, one submission selects both opening sessions, skips Day 2, and selects one Day 3 seminar. | One event participant, three reservation rows, and a matching confirmation. |
| In a future ZapRoll-managed event, two students submit for the final seat at the same time and an admin later closes registration. | One confirmed reservation. The other receives a full-session result with their draft choices intact. Closing registration also stops submissions from already-open forms. |
| A student scans Opening Morning twice or enters the scanner page for an unselected session. | One attendance row for Opening Morning and the same receipt on retry. The unselected session produces no check-in, including through a verified-email fallback. |
| Staff close a session while its page is open. | A stale page cannot create a new check-in. Restoring the schedule resumes the configured window. |
| Organizer edits a venue below an existing reservation or check-in count. | The capacity stays at its saved value and the modal identifies the affected sessions. A valid change updates the linked limits atomically. |
| Staff migrate a legacy label, preview a seminar evaluation, and open a legacy event report. | The label resolves to the correct reservation or is flagged for review. Feedback requires the seminar check-in. Historical reports reconcile against the pre-cutover totals. |

Baseline evidence from the latest repository validation (November 28, 2026): `48/48` frontend Jest tests (8 suites) and `tsc --noEmit` passed; backend `summitWorkbook` unit test passed while the 23 local HTTP route tests require a non-sandboxed port. Staging migration push, EAS preview/internal binary checks on physical Android and iOS devices, and deployed webform checks remain rollout tasks.
