# CCS Summit whole-event evaluation form integration guide (Direct Supabase)

In ZapRoll, open **Settings → Post-Event → Event Evaluation Form** to toggle the whole-event evaluation form open/closed, view/share the single event-wide QR (`/forms/{eventId}?type=event-evaluation`), edit the template, or export responses.

The hosted webform app (`synergy-zaproll.vercel.app`) connects **directly to the shared ZapRoll Supabase database** from server-side code using `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Always disable caching (`Cache-Control: no-store`).

- **Whole-event evaluation URL:** `/forms/{eventId}?type=event-evaluation` (CCS Summit event ID: `dd191aad-6220-4683-96e0-c82e051acb9c`)

---

## 1. Load the event and saved evaluation template

```ts
const { data: event, error } = await supabaseAdmin
  .from('events')
  .select('id, name, event_mode, lifecycle, timezone, evaluation_open, evaluation_template')
  .eq('id', eventId)
  .maybeSingle();
```

| Condition | Status / Web page behavior |
| --- | --- |
| Row missing, `evaluation_template` is `null`, `event.event_mode !== 'scheduled'`, or `event.lifecycle === 'draft'` | **Unavailable (`404`)** |
| `event.lifecycle === 'archived'` or `!event.evaluation_open` | **Closed (`410`)** — Show that the evaluation form is closed. |
| Otherwise | **Open (`200`)** — Render `event.evaluation_template` (`title` and `questions` pages). |

---

## 2. Render pages, linear scales, and conditional branching

`event.evaluation_template` has shape `{ title, questions: Page[] }`.

- **Page branching (`showIf` and `optionBranches`):**
  - Page 1 (`page_info`) collects `full_name`, `student_number`, `program_year_section`, and `evaluation_day`.
  - Selecting `evaluation_day` branches to `page_day_1`, `page_day_2`, or `page_day_3`.
  - Selecting an activity/seminar on the day page branches to either `page_session_eval` (**Session / Seminar Evaluation**) or `page_competition_eval` (**Competition / Hackathon / Esports Evaluation**).
  - Both `page_session_eval` and `page_competition_eval` have `submitAfterPage: true` so submitting from `page_session_eval` finishes the form without showing `page_competition_eval`.
- **Evaluating `showIf`:**
  ```ts
  function matchesCondition(cond: any, answers: Record<string, any>): boolean {
    if (!cond) return true;
    if (Array.isArray(cond.anyOf)) return cond.anyOf.some((c: any) => matchesCondition(c, answers));
    const val = answers[cond.questionId];
    if (typeof cond.equals === 'string') return val === cond.equals;
    if (Array.isArray(cond.in)) return cond.in.includes(val);
    return true;
  }
  ```
- **Linear scale questions (`type === 'rating'`):** Render a 1–5 scale (`min: 1`, `max: 5`) with endpoint labels from `scaleLabels` (`['Strongly Disagree / Poor', 'Strongly Agree / Excellent']`). Store the selected integer `1..5` under `answers[question.id]`.
- **Multiple responses:** Attendees are encouraged to submit a separate response for each specific activity or seminar they attended. Offer a "Submit another response" button after success.

---

## 3. Submit via Supabase RPC

Call `public.submit_event_evaluation` from your server handler:

```ts
const { data, error } = await supabaseAdmin.rpc('submit_event_evaluation', {
  p_event: eventId,
  p_data: {
    full_name: answers.full_name,
    student_number: answers.student_number,
    program_section: answers.program_year_section,
    selected_day: answers.evaluation_day,
    selected_activity: answers.day_1_activity || answers.day_2_activity || answers.day_3_seminar,
    evaluation_track: activeTrack, // 'session' | 'competition'
    answers,
  },
});
```

- **Success (`201`):** Returns `{ response_id, event_id, submitted_at, selected_day, selected_activity, evaluation_track, created: true }`.
- **Errors (`error.code`):**
  - `PT400` → Missing/invalid required field (`error.message`).
  - `PT404` → Event or template not found.
  - `PT410` → Event or evaluation form is closed.

Schema reference: [Event-wide evaluation form migration](supabase/migrations/20261201195000_event_wide_evaluation_form.sql).
