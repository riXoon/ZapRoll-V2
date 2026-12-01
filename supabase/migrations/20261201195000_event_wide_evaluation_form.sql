begin;

-- Store an event-wide evaluation form template and open/close switch on scheduled events.
alter table public.events
  add column if not exists evaluation_open boolean not null default false,
  add column if not exists evaluation_template jsonb
    check (evaluation_template is null or jsonb_typeof(evaluation_template) = 'object');

-- Event-wide evaluation submissions (supports multiple responses per attendee, one per activity/seminar).
create table if not exists public.event_evaluation_responses (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id),
  full_name text not null,
  student_number text not null,
  program_section text not null,
  selected_day text not null,
  selected_activity text not null,
  evaluation_track text not null default 'general',
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  submitted_at timestamptz not null default now()
);

create index if not exists event_evaluation_responses_event_submitted_idx
  on public.event_evaluation_responses(event_id, submitted_at desc);

create index if not exists event_evaluation_responses_event_activity_idx
  on public.event_evaluation_responses(event_id, selected_activity);

alter table public.event_evaluation_responses enable row level security;
revoke all on public.event_evaluation_responses from public, anon, authenticated;
grant select, insert, update, delete on public.event_evaluation_responses to service_role;

drop trigger if exists protect_scheduled_event on public.event_evaluation_responses;
create trigger protect_scheduled_event
  before insert or update or delete on public.event_evaluation_responses
  for each row execute function public.guard_scheduled_event_write();

create or replace function public.set_scheduled_evaluation_open(p_event uuid, p_open boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  event_state text;
begin
  select lifecycle into event_state from public.events
    where id = p_event and event_mode = 'scheduled' for update;
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if event_state = 'archived' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;

  update public.events set evaluation_open = p_open where id = p_event;
  return jsonb_build_object('id', p_event, 'evaluation_open', p_open);
end $$;

revoke execute on function public.set_scheduled_evaluation_open(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_scheduled_evaluation_open(uuid, boolean) to service_role;

create or replace function public.submit_event_evaluation(p_event uuid, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  e public.events%rowtype;
  raw_answers jsonb;
  v_full_name text;
  v_student_number text;
  v_program_section text;
  v_selected_day text;
  v_selected_activity text;
  v_track text;
  inserted public.event_evaluation_responses%rowtype;
begin
  select * into e from public.events
    where id = p_event and event_mode = 'scheduled';
  if not found then raise sqlstate 'PT404' using message = 'Event not found.'; end if;
  if e.lifecycle <> 'active' then raise sqlstate 'PT410' using message = 'This event is closed.'; end if;
  if not coalesce(e.evaluation_open, false) then
    raise sqlstate 'PT410' using message = 'Evaluation form is closed.';
  end if;
  if e.evaluation_template is null then
    raise sqlstate 'PT404' using message = 'Evaluation form is not configured.';
  end if;

  if p_data is null or jsonb_typeof(p_data) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Provide evaluation submission data as an object.';
  end if;

  raw_answers := coalesce(p_data->'answers', '{}'::jsonb);
  if jsonb_typeof(raw_answers) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Provide evaluation answers as an object.';
  end if;

  v_full_name := btrim(coalesce(nullif(p_data->>'full_name', ''), raw_answers->>'full_name', ''));
  v_student_number := btrim(coalesce(nullif(p_data->>'student_number', ''), raw_answers->>'student_number', ''));
  v_program_section := btrim(coalesce(
    nullif(p_data->>'program_section', ''),
    nullif(p_data->>'program_year_section', ''),
    raw_answers->>'program_year_section',
    ''
  ));
  v_selected_day := btrim(coalesce(
    nullif(p_data->>'selected_day', ''),
    raw_answers->>'evaluation_day',
    ''
  ));
  v_selected_activity := btrim(coalesce(
    nullif(p_data->>'selected_activity', ''),
    nullif(raw_answers->>'day_1_activity', ''),
    nullif(raw_answers->>'day_2_activity', ''),
    nullif(raw_answers->>'day_3_seminar', ''),
    ''
  ));
  v_track := btrim(coalesce(nullif(p_data->>'evaluation_track', ''), ''));
  if v_track = '' then
    if raw_answers ? 'competition_role' or raw_answers ? 'competition_guidelines_mechanics' then
      v_track := 'competition';
    elsif raw_answers ? 'session_program_flow' then
      v_track := 'session';
    else
      v_track := 'general';
    end if;
  end if;

  if length(v_full_name) < 1 or length(v_full_name) > 200 then
    raise sqlstate 'PT400' using message = 'Enter your full name.';
  end if;
  if length(v_student_number) < 1 or length(v_student_number) > 128 then
    raise sqlstate 'PT400' using message = 'Enter your student number / ID.';
  end if;
  if length(v_program_section) < 1 or length(v_program_section) > 128 then
    raise sqlstate 'PT400' using message = 'Enter your program, year & section.';
  end if;
  if length(v_selected_day) < 1 or length(v_selected_day) > 200 then
    raise sqlstate 'PT400' using message = 'Select which day you are evaluating.';
  end if;
  if length(v_selected_activity) < 1 or length(v_selected_activity) > 300 then
    raise sqlstate 'PT400' using message = 'Select the activity or seminar you attended.';
  end if;

  insert into public.event_evaluation_responses(
    event_id,
    full_name,
    student_number,
    program_section,
    selected_day,
    selected_activity,
    evaluation_track,
    answers
  ) values (
    p_event,
    v_full_name,
    v_student_number,
    v_program_section,
    v_selected_day,
    v_selected_activity,
    v_track,
    raw_answers
  ) returning * into inserted;

  return jsonb_build_object(
    'response_id', inserted.id,
    'event_id', inserted.event_id,
    'submitted_at', inserted.submitted_at,
    'selected_day', inserted.selected_day,
    'selected_activity', inserted.selected_activity,
    'evaluation_track', inserted.evaluation_track,
    'created', true
  );
end $$;

revoke execute on function public.submit_event_evaluation(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_event_evaluation(uuid, jsonb) to service_role;

-- Seed CCS Summit 2026 with the exact event-wide evaluation form imported from Google Forms.
update public.events
set
  evaluation_open = true,
  evaluation_template = $template${
    "title": "CCS Summit 2026 – Evaluation Form",
    "questions": [
      {
        "id": "page_info",
        "title": "CCS Summit 2026 – Evaluation Form",
        "description": "Thank you for attending the CCS Summit 2026! Please complete this evaluation to help us improve future events.\n\nNote: Please submit a separate response for each specific activity or seminar you attended.",
        "questions": [
          {
            "id": "full_name",
            "type": "text",
            "subtype": "short",
            "label": "Full Name (Last Name, First Name, M.I.)",
            "required": true,
            "statements": []
          },
          {
            "id": "student_number",
            "type": "text",
            "subtype": "short",
            "label": "Student Number / ID",
            "required": true,
            "statements": []
          },
          {
            "id": "program_year_section",
            "type": "text",
            "subtype": "short",
            "label": "Program, Year & Section (e.g., BSIT-1A, SFIT-1A, BAIT-1A)",
            "required": true,
            "statements": []
          },
          {
            "id": "evaluation_day",
            "type": "choice",
            "label": "Which day are you evaluating?",
            "required": true,
            "statements": [],
            "options": [
              "Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions",
              "Day 2 – Innovate: Hackathon, Innovation Challenge, E-Sports, and Awarding / Recognition Ceremony",
              "Day 3 – Transform: Organization-Led Seminars"
            ],
            "optionBranches": {
              "Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions": "page_day_1",
              "Day 2 – Innovate: Hackathon, Innovation Challenge, E-Sports, and Awarding / Recognition Ceremony": "page_day_2",
              "Day 3 – Transform: Organization-Led Seminars": "page_day_3"
            }
          }
        ]
      },
      {
        "id": "page_day_1",
        "title": "DAY 1 – CCS SUMMIT OPENING, INDUSTRY TALK, DESIGN THINKING, AND COMPETITIONS",
        "description": "",
        "showIf": {
          "questionId": "evaluation_day",
          "equals": "Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions"
        },
        "questions": [
          {
            "id": "day_1_activity",
            "type": "choice",
            "label": "Select the Day 1 activity you attended:",
            "required": true,
            "statements": [],
            "showIf": {
              "questionId": "evaluation_day",
              "equals": "Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions"
            },
            "options": [
              "CCS Summit Opening Morning Session (8:30AM - 12NN) (Auditorium)",
              "CCS Summit Opening Afternoon Session (1PM - 5:15PM) (Auditorium)",
              "CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)",
              "CCS Summit (Technical Competition) (10:15AM - 5:00PM) (Computer Laboratory)"
            ],
            "optionBranches": {
              "CCS Summit Opening Morning Session (8:30AM - 12NN) (Auditorium)": "page_session_eval",
              "CCS Summit Opening Afternoon Session (1PM - 5:15PM) (Auditorium)": "page_session_eval",
              "CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)": "page_competition_eval",
              "CCS Summit (Technical Competition) (10:15AM - 5:00PM) (Computer Laboratory)": "page_competition_eval"
            }
          }
        ]
      },
      {
        "id": "page_day_2",
        "title": "DAY 2 – INNOVATE: HACKATHON, INNOVATION CHALLENGE, E-SPORTS, AND AWARDING / RECOGNITION CEREMONY",
        "description": "",
        "showIf": {
          "questionId": "evaluation_day",
          "equals": "Day 2 – Innovate: Hackathon, Innovation Challenge, E-Sports, and Awarding / Recognition Ceremony"
        },
        "questions": [
          {
            "id": "day_2_activity",
            "type": "choice",
            "label": "Select the Day 2 activity you attended:",
            "required": true,
            "statements": [],
            "showIf": {
              "questionId": "evaluation_day",
              "equals": "Day 2 – Innovate: Hackathon, Innovation Challenge, E-Sports, and Awarding / Recognition Ceremony"
            },
            "options": [
              "CCS Summit Hackathon / Innovation Challenge (8:00AM - 3:00PM) (Computer Laboratory)",
              "CCS Summit Final Presentation, Day 1&2 Recognition and Announcements, and Day 2 Synthesis (3:00PM - 5:00PM) (Auditorium)",
              "CCS Summit Esport (8:00AM - 10:30AM) (Student Resource Center, New Academic Bldg Lobby)"
            ],
            "optionBranches": {
              "CCS Summit Hackathon / Innovation Challenge (8:00AM - 3:00PM) (Computer Laboratory)": "page_competition_eval",
              "CCS Summit Final Presentation, Day 1&2 Recognition and Announcements, and Day 2 Synthesis (3:00PM - 5:00PM) (Auditorium)": "page_session_eval",
              "CCS Summit Esport (8:00AM - 10:30AM) (Student Resource Center, New Academic Bldg Lobby)": "page_competition_eval"
            }
          }
        ]
      },
      {
        "id": "page_day_3",
        "title": "DAY 3 – TRANSFORM: ORGANIZATION-LED SEMINARS",
        "description": "",
        "showIf": {
          "questionId": "evaluation_day",
          "equals": "Day 3 – Transform: Organization-Led Seminars"
        },
        "questions": [
          {
            "id": "day_3_seminar",
            "type": "choice",
            "label": "Select the Day 3 seminar you attended:",
            "required": true,
            "statements": [],
            "showIf": {
              "questionId": "evaluation_day",
              "equals": "Day 3 – Transform: Organization-Led Seminars"
            },
            "options": [
              "SYVSIS – Seminar focusing on Emerging Trends in Information Systems",
              "JPCS CyberSecureU 2026: Break. Defend. Secure.",
              "LESIT – Seminar focusing on Artificial Intelligence (AI)"
            ],
            "optionBranches": {
              "SYVSIS – Seminar focusing on Emerging Trends in Information Systems": "page_session_eval",
              "JPCS CyberSecureU 2026: Break. Defend. Secure.": "page_session_eval",
              "LESIT – Seminar focusing on Artificial Intelligence (AI)": "page_session_eval"
            }
          }
        ]
      },
      {
        "id": "page_session_eval",
        "title": "Session / Seminar Evaluation",
        "description": "Rate each statement from 1 (Strongly Disagree / Poor) to 5 (Strongly Agree / Excellent).",
        "submitAfterPage": true,
        "showIf": {
          "anyOf": [
            {
              "questionId": "day_1_activity",
              "in": [
                "CCS Summit Opening Morning Session (8:30AM - 12NN) (Auditorium)",
                "CCS Summit Opening Afternoon Session (1PM - 5:15PM) (Auditorium)"
              ]
            },
            {
              "questionId": "day_2_activity",
              "equals": "CCS Summit Final Presentation, Day 1&2 Recognition and Announcements, and Day 2 Synthesis (3:00PM - 5:00PM) (Auditorium)"
            },
            {
              "questionId": "day_3_seminar",
              "in": [
                "SYVSIS – Seminar focusing on Emerging Trends in Information Systems",
                "JPCS CyberSecureU 2026: Break. Defend. Secure.",
                "LESIT – Seminar focusing on Artificial Intelligence (AI)"
              ]
            }
          ]
        },
        "questions": [
          {
            "id": "session_program_flow",
            "type": "rating",
            "label": "1. Program Flow & Pacing: The program started on time and transitions between segments were smooth.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "session_content_relevance",
            "type": "rating",
            "label": "2. Content & Relevance: The topics, presentations, or talks were informative and relevant to my field.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "session_speaker_delivery",
            "type": "rating",
            "label": "3. Speaker / Host Delivery: The speakers and hosts were engaging, clear, and well-prepared.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "session_knowledge_takeaways",
            "type": "rating",
            "label": "4. Knowledge & Takeaways: The session increased my understanding or gave me practical insights.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "session_audio_visuals_venue",
            "type": "rating",
            "label": "5. Audio, Visuals & Venue: The sound system, screen visibility, and venue setup were comfortable and free of technical issues.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "session_takeaway_suggestion",
            "type": "text",
            "subtype": "long",
            "label": "What was your biggest takeaway, favorite part, or suggestion for this session?",
            "required": false,
            "statements": []
          }
        ]
      },
      {
        "id": "page_competition_eval",
        "title": "Competition / Hackathon / Esports Evaluation",
        "description": "Rate each statement from 1 (Strongly Disagree / Poor) to 5 (Strongly Agree / Excellent).",
        "submitAfterPage": true,
        "showIf": {
          "anyOf": [
            {
              "questionId": "day_1_activity",
              "in": [
                "CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)",
                "CCS Summit (Technical Competition) (10:15AM - 5:00PM) (Computer Laboratory)"
              ]
            },
            {
              "questionId": "day_2_activity",
              "in": [
                "CCS Summit Hackathon / Innovation Challenge (8:00AM - 3:00PM) (Computer Laboratory)",
                "CCS Summit Esport (8:00AM - 10:30AM) (Student Resource Center, New Academic Bldg Lobby)"
              ]
            }
          ]
        },
        "questions": [
          {
            "id": "competition_role",
            "type": "choice",
            "label": "What was your role in this activity?",
            "required": true,
            "statements": [],
            "options": [
              "Participant / Player",
              "Audience / Spectator"
            ]
          },
          {
            "id": "competition_guidelines_mechanics",
            "type": "rating",
            "label": "1. Guidelines & Mechanics: The competition rules, mechanics, and judging criteria were explained clearly beforehand.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "competition_equipment_network_venue",
            "type": "rating",
            "label": "2. Equipment, Network & Venue: The computers, internet connection, power outlets, and venue setup worked reliably without major delays.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "competition_fairness_facilitation",
            "type": "rating",
            "label": "3. Fairness & Facilitation: The marshals, facilitators, and judges managed the event fairly and professionally.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "competition_time_allocation",
            "type": "rating",
            "label": "4. Time Allocation: The time given to complete the challenges or matches was fair and realistic.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "competition_overall_organization",
            "type": "rating",
            "label": "5. Overall Event Organization: The competition was well-coordinated and engaging.",
            "required": true,
            "statements": [],
            "min": 1,
            "max": 5,
            "scaleLabels": ["Strongly Disagree / Poor", "Strongly Agree / Excellent"]
          },
          {
            "id": "competition_issues_suggestions",
            "type": "text",
            "subtype": "long",
            "label": "Any technical issues, rule clarifications, or suggestions for future competitions?",
            "required": false,
            "statements": []
          }
        ]
      }
    ]
  }$template$::jsonb
where id = 'dd191aad-6220-4683-96e0-c82e051acb9c'
  and event_mode = 'scheduled'
  and lifecycle <> 'archived';

commit;
