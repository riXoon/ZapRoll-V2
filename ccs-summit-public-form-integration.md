# CCS Summit public pre-registration integration guide

CCS Summit organizers can publish a custom ZapRoll form, import an existing Google Forms workbook, or use both during a transition. In **Config → Pre-Reg → ZapRoll pre-registration form**, use **Design Pre-Registration Form** to save custom questions by role. **Enable all participant categories** switches the older student-only form to the shared category picker. **ZapRoll registration status** controls the hosted form independently of Google Forms.

## Load the public form

Use the existing `/forms/{eventId}?type=pre-registration` URL. The CCS Summit event ID is `dd191aad-6220-4683-96e0-c82e051acb9c`. Set the forms server’s ZapRoll API origin and configure the same `ZAPROLL_FORMS_API_KEY` on both servers. Send the key only in server-to-server requests using the `X-ZapRoll-Forms-Key` header.

1. Fetch `GET /api/event-workspace/{eventId}/config?form=pre-registration` on entry. Show the closed state if `data.event.pre_reg_open` is false or the API returns `410`.
2. When `data.participantCategories` is present, render **Participant category** as a required choice using each option’s `value` and `label`. Options point to a saved `roleId`. For the `hasOther` option, require the written category. The three student categories point to the same Student role.
3. Load the chosen role’s custom pages from `GET /api/event-workspace/forms/{roleId}?type=pre-registration`. Render the questions using their saved IDs, options, and required flags. Collect the full name and verify email as usual. Collect a student number as text for the Student role using the existing question if the template already includes it.
4. Render `data.sessionChoices` grouped by `day`. Require one choice for Day 1 and Day 2 and allow one optional choice for Day 3. Submit the IDs as `metadata.day_1_session_id`, `metadata.day_2_session_id`, and `metadata.day_3_session_id`. The shared category, student program, and session choices are managed by ZapRoll so the role-specific form can focus on custom questions.

While `data.event.student_pre_registration_only` is true, retain the older renderer for `data.form.pages` and its existing submission format.

## Submit from the forms server

Send `POST /api/event-workspace/{eventId}/submissions/pre-registration` with the verified `email`, `full_name`, and the answers in `metadata`. Include `metadata.participant_category`, the written `metadata.participant_category_other` for Other, and the selected session IDs. ZapRoll resolves the role from the category and checks any supplied `role_id` against it. Validate custom answers using the role template. Keep contact and student numbers as strings. Apply the school’s existing handling of a privacy decline.

A first custom Summit submission reserves the chosen sessions and returns `201`. A retry returns `200` and the existing registration ID. Show the API’s validation or capacity message for `400` or `409`. A `410` means registration closed after the page was opened. This path requires the [custom registration migration](supabase/migrations/20261128132435_summit_custom_preregistration_rosters.sql) and the updated webform renderer.

## Session attendance and student numbers

Use **Config → Check-in → Attendance sessions** to display each session's hosted webform QR. The URL uses the session UUID with `type=attendance`. The forms server must call a reachable ZapRoll backend with the hosted-session migration applied. [Attendance form integration](ccs-summit-attendance-form-integration.md)

Both student-number and verified-email submissions require a roster entry for the scanned session. Session switches and capacity rules apply. The attendance CSV includes session, venue, and check-in time.

## Session-link integration for other scheduled events

Use one attendance QR per session. Its public URL is `/forms/{sessionId}?type=attendance`. On that page, fetch `GET /api/event-workspace/forms/{sessionId}?type=attendance` to get the event ID, session title, check-in state, and any optional attendance questions. A draft returns `404`. An archived event or a closed check-in window returns `410`.

Give the participant two paths on the same attendance page:

1. **Pre-registered student.** Ask for the student number used at pre-registration. Send it as a string so leading zeroes survive. The forms server calls `POST /api/event-workspace/{eventId}/submissions/attendance` with the same server-side key as pre-registration. Use the session ID from the form definition.

   ```json
   {
     "session_id": "bde8d1a2-b528-483b-9542-d15fabff3cd5",
     "student_number": "26-0042"
   }
   ```

   ZapRoll matches `metadata.student_number` on an existing **Student** pre-registration in this event. Matching ignores case and spaces and treats ordinary and typographic dashes alike. A student number identifies one participant per event. A successful response includes a check-in ID and timestamp. Show a generic confirmation and keep the matched participant’s name and email private.
2. **Verified email.** Send `session_id` and the verified `email`. An existing pre-registrant uses their saved role and details. For a first-time walk-in, also send `full_name`, `role_id`, and any metadata required by the role once the session allows walk-ins. A first-time Student walk-in supplies `student_college` and `student_number`. Use the verified-email path for faculty, alumni, and other participants. An unmatched student number can be resolved at the event desk or through the verified-email path.

Both paths record one check-in per participant per session and honor the session’s attendance setting and capacity. In ZapRoll, an admin can open or close each session under **Settings → Check-in → Attendance sessions**. A manual setting takes effect immediately on a published event. **Use schedule** restores the saved times. The session’s walk-in time still applies. A form left open in the browser must handle `410` from the submission endpoint when an admin turns attendance off.

A retry while the session is open returns HTTP `200` and the original check-in ID. The first successful check-in returns `201`. An unmatched number returns `404`, a capacity conflict returns `409`, and a closed window returns `410`. Send `answers` only if the form has additional attendance answers to save.

A student number identifies a registration, so use this flow at a staffed venue. Limit repeated attempts at the forms server, avoid logging raw identifiers, and direct failed matches to the event desk. Test a matching student number, a retry, an unmatched number, a closed session, and an existing pre-registrant using email. The student-number path requires the student-number attendance migration and the updated ZapRoll backend.
