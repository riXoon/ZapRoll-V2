const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const express = require('express');
const { Workbook } = require('exceljs');
const { workbookType, parseSummitWorkbook } = require('../src/models/summitWorkbook');
const { createRateLimiter } = require('../src/middleware/rateLimitMiddleware');

const eventId = '49b030b7-fd5e-41bb-ac4c-36f982ab41ed';
const roleId = '560a856b-233d-41af-975c-d43b656acd2b';
const alumniRoleId = '35f8565c-cb9c-4dd9-8146-5f43210c76af';
const sessionId = '4b3162cb-3d32-414e-bf11-8d358999a140';
const summitId = 'dd191aad-6220-4683-96e0-c82e051acb9c';
let lifecycle = 'active';
let manualOpen = false;
let walkinOpen = false;
let evaluationOpen = false;
let checkinOpen = false;
let attendanceOverride = null;
let attendanceOverrideColumnPresent = true;
let submission;
let server;
let base;
let collegeReport;
let participantRecords;
let evaluationResponses;
let sessionRegistrations;
let checkinRecords;
let sharedPreRegistration;
let customSchedule;
let customVenues;
let studentPreRegistrationOnly = false;
let studentPreRegistrationColumnPresent = true;
let hostedSummitAttendance = false;
let summitNativeRegistrationOpen = false;
let summitNativeStudentOnly = true;
let preregAvailabilityMock;
const scopedReads = [];

async function makeSummitWorkbook(responses, uses1904 = false) {
  const workbook = new Workbook();
  workbook.properties.date1904 = uses1904;
  const sheet = workbook.addWorksheet('Form Responses 1');
  sheet.addRow([
    'Timestamp', 'Email Address', 'Full name', 'EMAIL ADDRESS', 'Active contact number',
    'Year and section', 'Student number', 'Participant category', 'Day 1 – Opening', 'Day 2 – Activities',
    'Day 3 – Seminars', 'Do you have any preferred seminar concerns?',
    'Do you have any special requirements?', 'How did you hear about the CCS Summit?',
    'Acknowledgment of data privacy compliance',
  ]);
  const sample = [
    new Date('2026-11-28T09:20:00.000Z'), 'sample@example.test', 'Sample Student', 'sample@example.test',
    '09001234567', 'Class A', '000123', 'Computer Science Student',
    'CCS Summit Opening Morning Session', 'CCS Summit Hackathon / Innovation Challenge', null, '', '', '',
    'I have read and understood the data privacy notice and agree to the collection and processing of my personal information.',
  ];
  for (const edits of responses) {
    const row = [...sample];
    for (const [index, value] of Object.entries(edits)) row[index] = value;
    sheet.addRow(row).getCell(1).numFmt = 'm/d/yyyy h:mm:ss';
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

before(async () => {
  process.env.ZAPROLL_FORMS_API_KEY = 'local-test-key';
  const config = require.resolve('../src/config/supabase');
  const auth = require.resolve('../src/middleware/authMiddleware');
  const role = { id: roleId, event_id: eventId, name: 'Students', required_fields: ['course'],
    registration_url: 'https://forms.example/register?original=a%20b&eventId=old#part/1' };
  const session = {
    id: sessionId, event_id: eventId, title: 'Seminar', attendance_url: 'https://forms.example/checkin',
    venue: { name: 'Hall' }, starts_at: '2026-12-01T02:00:00Z',
  };
  const values = {
    events: () => [{ id: eventId, event_mode: 'scheduled', lifecycle, name: 'Sample', timezone: 'Asia/Manila',
      pre_reg_manual: true, pre_reg_open: manualOpen, walkin_open: walkinOpen, evaluation_open: evaluationOpen, student_pre_registration_only: studentPreRegistrationOnly },
    { id: summitId, event_mode: 'scheduled', lifecycle, name: 'CCS Summit', timezone: 'Asia/Manila',
      pre_reg_manual: true, pre_reg_open: summitNativeRegistrationOpen, walkin_open: walkinOpen, evaluation_open: evaluationOpen, student_pre_registration_only: summitNativeStudentOnly }],
    event_roles: () => sharedPreRegistration ?? (collegeReport ? [{ ...role, name: 'Student' }] : [role]),
    event_schedule: () => {
      if (customSchedule) return customSchedule;
      session.checkin_opens_at = new Date(Date.now() + (checkinOpen ? -3600000 : 3600000)).toISOString();
      session.ends_at = new Date(Date.now() + 7200000).toISOString();
      session.walkins_open_at = session.ends_at;
      session.attendance_open_override = attendanceOverride;
      return [hostedSummitAttendance
        ? { ...session, event_id: summitId, attendance_template: { title: 'Session attendance', questions: [] } }
        : session];
    },
    event_venues: () => customVenues ?? [],
    admin_profiles: () => [{ id: 'admin' }],
    event_checkins: () => checkinRecords ?? [{ id: 'receipt', participant_id: 'student', session_id: sessionId, checked_in_at: session.starts_at, participant: { full_name: 'Student', role_id: roleId } }],
    event_session_registrations: () => sessionRegistrations ?? [],
    event_participants: () => participantRecords ?? collegeReport ?? [],
    event_session_feedback: () => [],
    event_evaluation_responses: () => evaluationResponses ?? [],
  };
  require.cache[config] = { exports: {
    from(table) {
      let countOnly = false;
      let selectError;
      let matchedRow = true;
      let rowId;
      let templateUpdate;
      let participantCategory;
      let sessionRegistrationFilter;
      let inFilter;
      let orFilter;
      const query = {
        select: (columns, options) => {
          countOnly = Boolean(options?.head);
          if (!attendanceOverrideColumnPresent && table === 'event_schedule' && columns.includes('attendance_open_override')) {
            selectError = { code: '42703', message: 'column event_schedule.attendance_open_override does not exist' };
          }
          if (!studentPreRegistrationColumnPresent && table === 'events' && columns.includes('student_pre_registration_only')) {
            selectError = { code: '42703', message: 'column events.student_pre_registration_only does not exist' };
          }
          return query;
        },
        update: values => { templateUpdate = values; return query; },
        eq: (column, value) => {
          if (column === 'event_id') scopedReads.push({ table, value });
          if (column === 'id') rowId = value;
          if (table === 'event_participants' && column === 'metadata->>participant_category') participantCategory = value;
          if (table === 'event_participants' && column === 'session_registration.session_id') sessionRegistrationFilter = value;
          if (['events', 'event_schedule', 'event_roles'].includes(table) && column === 'event_id' &&
            value !== (table === 'event_schedule' && hostedSummitAttendance ? summitId : eventId)) matchedRow = false;
          return query;
        },
        ilike: (column, value) => {
          if (table === 'event_participants' && column === 'metadata->>participant_category') participantCategory = value;
          return query;
        },
        in: (column, list) => { inFilter = { column, list }; return query; },
        or: expression => { orFilter = expression; return query; },
        not: () => query,
        gt: () => query,
        lt: () => query,
        order: () => query, limit: () => query,
        maybeSingle: () => {
          if (selectError) return Promise.resolve({ error: selectError });
          if (!matchedRow) return Promise.resolve({ data: null });
          const rows = values[table]();
          const row = rowId ? rows.find(value => value.id === rowId) : rows[0];
          if (row && templateUpdate) Object.assign(row, templateUpdate);
          return Promise.resolve({ data: row });
        },
        then: callback => {
          let rows = values[table]();
          if (templateUpdate) {
            for (const row of rows) {
              if (!rowId || row.id === rowId) Object.assign(row, templateUpdate);
            }
            return Promise.resolve(selectError ? { error: selectError } : { data: rows }).then(callback);
          }
          rows = rows.filter(row => participantCategory === undefined
            || String(row.participant_category || '').toLowerCase() === String(participantCategory).toLowerCase());
          if (sessionRegistrationFilter !== undefined && table === 'event_participants') {
            const allowedIds = new Set((sessionRegistrations ?? [])
              .filter(reg => reg.session_id === sessionRegistrationFilter)
              .map(reg => reg.participant_id));
            rows = rows.filter(row => allowedIds.has(row.id));
          }
          if (inFilter) {
            rows = rows.filter(row => inFilter.list.includes(row[inFilter.column]));
          }
          if (orFilter && table === 'event_participants') {
            const match = orFilter.match(/ilike\.%([^%]+)%/i);
            if (match) {
              const needle = match[1].toLowerCase();
              rows = rows.filter(row => [row.full_name, row.email, row.student_number]
                .some(value => typeof value === 'string' && value.toLowerCase().includes(needle)));
            }
          }
          return Promise.resolve(selectError ? { error: selectError }
            : countOnly ? { count: participantCategory === undefined ? 1 : rows.length } : { data: rows }).then(callback);
        },
      };
      return query;
    },
    rpc(name, payload) {
      submission = { name, payload };
      if (name === 'ccs_summit_session_choices') {
        return Promise.resolve({ data: [{ session_id: sessionId, day_number: 1, sort_order: 1, label: 'Opening Morning' }] });
      }
      if (name === 'submit_summit_custom_registration') {
        return Promise.resolve({ data: { registration_id: 'registration', created: true } });
      }
      if (name === 'import_summit_google_forms') {
        return Promise.resolve({ data: {
          previewToken: 'a'.repeat(32), applied: payload.p_preview_token ? payload.p_rows.length : 0,
          rows: payload.p_rows.map(row => ({ rowNumber: row.rowNumber, status: 'ready', notes: [], sessions: [] })),
        } });
      }
      if (name === 'submit_central_student_attendance') {
        return Promise.resolve({ data: {
          created: true, session_title: 'Quiz Bee <Final>', venue_name: 'Gymnasium',
        } });
      }
      if (name === 'set_scheduled_attendance_override') {
        attendanceOverride = payload.p_open;
        return Promise.resolve({ data: { id: payload.p_session, attendance_open_override: attendanceOverride } });
      }
      if (name === 'set_scheduled_walkin_open') {
        walkinOpen = payload.p_open;
        return Promise.resolve({ data: { id: payload.p_event, walkin_open: walkinOpen } });
      }
      if (name === 'set_scheduled_evaluation_open') {
        evaluationOpen = payload.p_open;
        return Promise.resolve({ data: { id: payload.p_event, evaluation_open: evaluationOpen } });
      }
      if (name === 'submit_event_evaluation') {
        return Promise.resolve({ data: {
          response_id: 'eval-resp-1',
          event_id: payload.p_event,
          submitted_at: '2026-12-02T05:00:00Z',
          selected_day: payload.p_data?.selected_day || 'Day 1',
          selected_activity: payload.p_data?.selected_activity || 'Opening',
          evaluation_track: 'session',
          created: true,
        } });
      }
      if (name === 'submit_scheduled_walkin') {
        return Promise.resolve({ data: { checkin_id: 'walkin-receipt', checked_in_at: '2026-12-02T01:00:00Z', participant_id: 'p-walkin', session_id: payload.p_session, source: 'walk-in', created: true } });
      }
      if (name === 'get_scheduled_prereg_availability') {
        return preregAvailabilityMock
          ? Promise.resolve({ data: preregAvailabilityMock })
          : Promise.resolve({ error: { code: 'PGRST202', message: 'not found' } });
      }
      return Promise.resolve({ data: { checkin_id: 'receipt', created: true,
        ...(name !== 'submit_scheduled_student_attendance' && { display_name: 'Student' }) } });
    },
  } };
  require.cache[auth] = { exports: (req, res, next) => {
    if (!req.get('Authorization')) return res.sendStatus(401);
    req.user = { id: 'admin' };
    next();
  } };
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use('/workspace', require('../src/routes/eventWorkspaceRoutes'));
  app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ message: error.message }));
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve);
    server.on('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}/workspace`;
});

after(async () => {
  delete process.env.ZAPROLL_FORMS_API_KEY;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('Summit workbook keeps identifier strings and marks spreadsheet exceptions', async () => {
  const workbook = await makeSummitWorkbook([
    {}, {},
    { 1: 'different@example.test' },
    { 1: 'faculty@example.test', 3: '', 6: 'N/A', 7: 'Community guest' },
    { 1: 'numeric@example.test', 3: '', 6: 123 },
    { 1: 'declined@example.test', 3: '', 6: '000332', 14: 'I do not agree to the collection' },
  ], true);
  const parsed = await parseSummitWorkbook(workbook);
  assert.equal(parsed.records[0].submittedLocal, '2026-11-28T09:20:00.000');
  assert.equal(parsed.records[0].metadata.student_number, '000123');
  assert.equal(parsed.records[0].metadata.contact_number, '09001234567');
  assert.equal(parsed.records[0].metadata.day_3_session_preference, '');
  assert.equal(parsed.records[1].role, 'Other');
  assert.equal(parsed.records[1].metadata.participant_category_other, 'Community guest');
  assert.equal(parsed.records[1].metadata.student_number, undefined);
  assert.deepEqual(parsed.rows.map(row => row.notes), [
    [], ['duplicate_workbook_row'], ['email_mismatch'], [], ['invalid_student_number'], ['privacy_declined'],
  ]);
  const conflicting = await parseSummitWorkbook(await makeSummitWorkbook([
    {}, { 8: 'CCS Summit Opening Afternoon Session' },
  ]));
  assert.deepEqual(conflicting.records, []);
  assert(conflicting.rows.every(row => row.notes.includes('conflicting_workbook_rows')));
});

test('Summit import exposes the Google Form and latest successful import to organizers', async () => {
  const workspacePath = `${base}/${summitId}`;
  const headers = { Authorization: 'Bearer admin' };
  const response = await fetch(workspacePath, { headers });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.match(data.google_forms_registration_url, /^https:\/\/docs\.google\.com\/forms\//);
  const path = `${workspacePath}/registration-import`;
  assert.equal((await fetch(path)).status, 401);
  const empty = await (await fetch(path, { headers })).json();
  assert.equal(empty.data.lastImportedAt, null);
  participantRecords = [{ imported_at: '2026-11-28T08:00:00.000Z' }];
  try {
    const latest = await (await fetch(path, { headers })).json();
    assert.equal(latest.data.lastImportedAt, participantRecords[0].imported_at);
  } finally {
    participantRecords = undefined;
  }
});

test('Summit Excel apply requires an authenticated preview of the same workbook and time zone', async () => {
  const workbook = await makeSummitWorkbook([{}]);
  const url = mode => `${base}/${summitId}/registration-import/${mode}?timeZone=Asia%2FManila`;
  const headers = { Authorization: 'Bearer admin', 'Content-Type': workbookType };
  const post = (mode, extra = {}, body = workbook) => fetch(url(mode), { method: 'POST', headers: { ...headers, ...extra }, body });
  assert.equal((await fetch(url('preview'), { method: 'POST', headers: { 'Content-Type': workbookType }, body: workbook })).status, 401);
  assert.equal((await post('apply')).status, 400);
  const response = await post('preview');
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.totals.ready, 1);
  assert.equal(data.rows[0].email, undefined);
  assert.equal(submission.payload.p_timezone, 'Asia/Manila');
  const approval = { 'X-ZapRoll-Import-Preview': data.previewToken };
  assert.equal((await post('apply', approval, await makeSummitWorkbook([{ 2: 'Edited Name' }]))).status, 409);
  const applied = await post('apply', approval);
  assert.equal(applied.status, 200);
  assert.equal((await applied.json()).data.applied, 1);
  assert.equal(submission.payload.p_preview_token, 'a'.repeat(32));
});

test('Summit participant records and exports preserve Google Form categories', async () => {
  const path = `${base}/${summitId}/participants`;
  const headers = { Authorization: 'Bearer admin' };
  participantRecords = [
    { id: 'student', role_id: roleId, full_name: 'Zoe Student', source: 'pre-reg',
      participant_category: 'Computer Science Student', metadata: { student_number: '26-0042', year_and_section: 'BSCS-3A' } },
    { id: 'other', role_id: alumniRoleId, full_name: 'Alpha Guest', source: 'pre-reg',
      participant_category: 'Other', participant_category_other: 'Community partner', metadata: { year_and_section: 'Alumni' } },
  ];
  try {
    assert.equal((await fetch(path)).status, 401);
    const all = await (await fetch(path, { headers })).json();
    assert.deepEqual(all.data.categoryCounts, {
      'Information Technology Student': 0,
      'Information Systems Student': 0,
      'Computer Science Student': 1,
      'CCS Faculty Member': 0,
      Alumni: 0,
      Other: 1,
    });
    const response = await fetch(`${path}?category=Other`, { headers });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.deepEqual(data.people.map(person => person.id), ['other']);
    assert.equal(data.categories.length, 6);
    assert.equal((await fetch(`${path}?category=Unknown`, { headers })).status, 400);
    const report = await fetch(`${base}/${summitId}/report/participants`, { headers });
    assert.equal(report.status, 200);
    const csv = await report.text();
    assert.match(csv, /"Name","Student number","Email","Role","Section","Registration type"/);
    assert.match(csv, /"Participant category","Other category response"/);
    assert.match(csv, /"26-0042"/);
    assert.match(csv, /"BSCS-3A"/);
    assert.match(csv, /"Computer Science Student"/);
    assert.match(csv, /"Other","Community partner"/);
    assert.ok(csv.indexOf('Alpha Guest') < csv.indexOf('Zoe Student'));
  } finally {
    participantRecords = undefined;
  }
});

test('Summit hosted attendance uses the scanned session and a roster check for both identity paths', async () => {
  hostedSummitAttendance = true;
  checkinOpen = true;
  try {
    const form = await fetch(`${base}/forms/${sessionId}?type=attendance`);
    assert.equal(form.status, 200);
    const { data } = await form.json();
    assert.equal(data.eventId, summitId);
    assert.equal(data.sessionId, sessionId);
    assert.equal(data.registrationRequired, true);
    assert.equal(data.walkinsOpenAt, undefined);
    const submit = body => fetch(`${base}/${summitId}/submissions/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' },
      body: JSON.stringify({ session_id: sessionId, ...body }),
    });
    assert.equal((await submit({ student_number: '26-0042' })).status, 201);
    assert.deepEqual(submission, { name: 'submit_summit_session_attendance',
      payload: { p_event: summitId, p_session: sessionId, p_data: { student_number: '26-0042' } } });
    assert.equal((await submit({ email: 'faculty@example.test', role_id: alumniRoleId, full_name: 'Ignored' })).status, 201);
    assert.deepEqual(submission, { name: 'submit_summit_session_attendance',
      payload: { p_event: summitId, p_session: sessionId, p_data: { email: 'faculty@example.test', answers: undefined } } });
  } finally {
    hostedSummitAttendance = false;
    checkinOpen = false;
  }
});

test('staff check-in requires an admin and forwards only the identity and exact session', async () => {
  const path = `${base}/${summitId}/sessions/${sessionId}/staff-checkin`;
  const post = (body, headers = {}) => fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const headers = { Authorization: 'Bearer admin' };
  assert.equal((await post({ email: 'faculty@example.test' }, { 'X-ZapRoll-Forms-Key': 'local-test-key' })).status, 401);
  assert.equal((await post({ email: 'faculty@example.test', student_number: '26-0042' }, headers)).status, 400);
  assert.equal((await post({ email: ' faculty@example.test ', role_id: alumniRoleId }, headers)).status, 201);
  assert.deepEqual(submission, { name: 'submit_summit_session_attendance',
    payload: { p_event: summitId, p_session: sessionId, p_data: { email: 'faculty@example.test' } } });
  assert.equal((await post({ student_number: '26-0042' }, headers)).status, 201);
  assert.deepEqual(submission.payload.p_data, { student_number: '26-0042' });
});

test('central attendance serves a one-field page and returns the selected session and venue', async () => {
  const path = `/${summitId}/student-checkin`;
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const page = await response.text();
  assert.match(page, /name="student_number"/);
  assert.doesNotMatch(page, /name="(?:email|session_id)"/);

  const submitted = await fetch(base + path, {
    method: 'POST',
    body: new URLSearchParams({ student_number: '00-42', session_id: sessionId }),
  });
  assert.equal(submitted.status, 201);
  assert.deepEqual(submission, {
    name: 'submit_central_student_attendance',
    payload: { p_event: summitId, p_student_number: '00-42' },
  });
  const receipt = await submitted.text();
  assert.match(receipt, /Quiz Bee &lt;Final&gt;/);
  assert.match(receipt, /Gymnasium/);
  assert.doesNotMatch(receipt, /00-42/);

  const workspace = await fetch(`${base}/${summitId}`, { headers: { Authorization: 'Bearer test' } });
  assert.equal(workspace.status, 200);
  assert.equal((await workspace.json()).data.central_attendance_path, undefined);
  assert.equal((await fetch(`${base}/${eventId}/student-checkin`)).status, 404);
});

test('Summit custom registration exposes categories and submits them without an Excel import', async () => {
  summitNativeRegistrationOpen = true;
  summitNativeStudentOnly = false;
  sharedPreRegistration = ['Student', 'CCS Faculty Member', 'Alumni', 'Other'].map((name, index) => ({
    id: [roleId, sessionId, alumniRoleId, 'aa1a30ca-d48e-4893-89fb-96296aba5898'][index], name, event_id: summitId,
    registration_url: `https://forms.example.test/forms/${summitId}?type=pre-registration`,
    registration_template: { title: 'Questions', questions: [{ id: 'main', questions: [
      { id: 'participant_category' }, { id: 'day_1_session_preference' }, { id: 'custom_question' },
    ] }] },
  }));
  try {
    const config = await (await fetch(`${base}/${summitId}/config?form=pre-registration`)).json();
    assert.equal(config.data.participantCategories.length, 6);
    assert.equal(config.data.participantCategories[0].roleId, roleId);
    assert.equal(config.data.sessionChoices[0].id, sessionId);
    const template = await (await fetch(`${base}/forms/${alumniRoleId}?type=pre-registration`)).json();
    assert.deepEqual(template.data.pages[0].questions.map(question => question.id), ['custom_question']);
    const post = metadata => fetch(`${base}/${summitId}/submissions/pre-registration`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' },
      body: JSON.stringify({ email: 'faculty@example.test', full_name: 'Test Participant', metadata }),
    });
    assert.equal((await post({})).status, 400);
    assert.equal((await post({ participant_category: 'Other' })).status, 400);
    assert.equal((await post({ participant_category: 'Computer Science Student', student_number: '000123', custom_question: 'Answer' })).status, 201);
    assert.equal(submission.name, 'submit_summit_custom_registration');
    assert.deepEqual(submission.payload.p_data.metadata, {
      participant_category: 'Computer Science Student', student_number: '000123', student_program: 'Computer Science', custom_question: 'Answer',
    });
    assert.equal((await post({ participant_category: 'Alumni', student_number: 'N/A' })).status, 201);
    assert.deepEqual(submission.payload.p_data.metadata, { participant_category: 'Alumni' });
  } finally {
    summitNativeRegistrationOpen = false;
    summitNativeStudentOnly = true;
    sharedPreRegistration = undefined;
  }
});

test('public config hides drafts and closes archived links', async () => {
  for (const [state, expected] of [['draft', 404], ['archived', 410], ['active', 200]]) {
    lifecycle = state;
    const response = await fetch(`${base}/${eventId}/config`);
    assert.equal(response.status, expected);
  }
});

test('admin QR replaces event context and preserves the original query and fragment', async () => {
  assert.equal((await fetch(`${base}/${eventId}`)).status, 401);
  const response = await fetch(`${base}/${eventId}`, { headers: { Authorization: 'Bearer test' } });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.roles[0].qr_url,
    `https://forms.example/register?original=a%20b&eventId=${eventId}&roleId=${roleId}#part/1`);
});

test('a Setup venue resize sends the venue and acknowledged sessions to one database transaction', async () => {
  const path = `${base}/${eventId}/actions/venue`;
  const body = {
    id: 'd1772f09-24fc-4ec0-b455-626caac656ca', name: 'Seminar Room', capacity: 100, role_caps: { [roleId]: 100 },
    expected_venue: { name: 'Seminar Room', capacity: 500, role_caps: { [roleId]: 249 } },
    affected_sessions: { [sessionId]: { capacity: 500, role_caps: { [roleId]: 249 } } },
  };
  const request = { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  assert.equal((await fetch(path, request)).status, 401);
  request.headers.Authorization = 'Bearer test';
  assert.equal((await fetch(path, request)).status, 200);
  assert.deepEqual(submission, { name: 'resize_student_event_venue', payload: { p_event: eventId, p_admin: 'admin', p_data: body } });
});

test('the existing event pre-registration link survives edits to multiple categories', async () => {
  const url = `https://forms.example.edu/forms/${eventId}?type=pre-registration`;
  const alumniLink = `https://legacy.example.edu/forms/${alumniRoleId}?type=pre-registration`;
  sharedPreRegistration = [
    { id: roleId, name: 'Student', registration_url: null },
    { id: alumniRoleId, name: 'Alumni', registration_url: alumniLink },
  ];
  const headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
  try {
    const legacy = await fetch(`${base}/${eventId}`, { headers });
    assert.equal((await legacy.json()).data.pre_registration_url, alumniLink.replace(alumniRoleId, eventId));

    sharedPreRegistration[0].registration_url = url;
    const response = await fetch(`${base}/${eventId}`, { headers });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.pre_registration_url, url);
    assert.deepEqual(data.roles.map(role => role.qr_url), [null, null]);

    process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://new.example.edu/forms';
    for (const role of sharedPreRegistration) {
      const title = `${role.name} questions`;
      const saved = await fetch(`${base}/${eventId}/roles/${role.id}/pre-registration-template`, {
        method: 'POST', headers,
        body: JSON.stringify({ title, questions: [{ id: 'about', title: 'About you', description: '', questions: [] }] }),
      });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).data.url, url);
      assert.equal(role.registration_template.title, title);
    }
    assert.deepEqual(sharedPreRegistration.map(role => role.registration_url), [url, url]);
  } finally {
    sharedPreRegistration = undefined;
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('draft pre-registration form reads the switch without exposing the session setup', async () => {
  lifecycle = 'draft';
  try {
    for (const open of [false, true, false]) {
      manualOpen = open;
      const response = await fetch(`${base}/${eventId}/config?form=pre-registration`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const { data } = await response.json();
      assert.equal(data.event.pre_reg_open, open);
      assert.equal(data.roles.length, open ? 1 : 0);
      assert.equal(data.sessions, undefined);
    }
  } finally {
    lifecycle = 'active';
  }
});

test('student-only pre-registration serves and submits one form without a role selection', async () => {
  const link = `https://forms.example.edu/forms/${eventId}?type=pre-registration`;
  const questions = [{ id: 'student-details', questions: [] }];
  const registration_template = { title: 'Student registration', questions };
  sharedPreRegistration = [
    { id: alumniRoleId, event_id: eventId, name: 'Alumni', registration_url: link, registration_template },
    { id: roleId, event_id: eventId, name: 'Student', registration_url: link, registration_template },
  ];
  studentPreRegistrationOnly = true;
  manualOpen = true;
  const configUrl = `${base}/${eventId}/config?form=pre-registration`;
  const submitUrl = `${base}/${eventId}/submissions/pre-registration`;
  const submit = fields => fetch(submitUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' },
    body: JSON.stringify({ email: 'student@example.com', full_name: 'Test Student', ...fields }),
  });
  try {
    const { data } = await (await fetch(configUrl)).json();
    assert.equal(data.event.student_pre_registration_only, true);
    assert.deepEqual(data.roles.map(role => role.id), [roleId]);
    assert.deepEqual(data.form.pages, questions);
    assert.equal(data.form.roleId, roleId);
    assert.equal((await fetch(`${base}/forms/${alumniRoleId}?type=pre-registration`)).status, 404);

    assert.equal((await submit({})).status, 201);
    assert.equal(submission.payload.p_data.role_id, roleId);
    assert.equal((await submit({ role_id: alumniRoleId })).status, 400);

    manualOpen = false;
    assert.equal((await submit({})).status, 410);
    const closed = await (await fetch(configUrl)).json();
    assert.deepEqual(closed.data.roles, []);
    assert.equal(closed.data.form, undefined);
  } finally {
    studentPreRegistrationOnly = false;
    sharedPreRegistration = undefined;
    manualOpen = false;
  }
});

test('attendance is server-to-server and returns confirmation details', async () => {
  const url = `${base}/${eventId}/submissions/attendance`;
  const body = JSON.stringify({ session_id: sessionId, email: 'verified@example.com' });
  const headers = { 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'POST', body, headers })).status, 401);
  const response = await fetch(url, { method: 'POST', body, headers: { ...headers, 'X-ZapRoll-Forms-Key': 'local-test-key' } });
  assert.equal(response.status, 201);
  assert.equal(submission.name, 'submit_scheduled_event');
  assert.equal(submission.payload.p_session, sessionId);
  const { data } = await response.json();
  assert.equal(data.checkin_id, 'receipt');
  assert.equal(data.venue_name, 'Hall');
  assert.equal(data.display_name, 'Student');
  const withAnswers = await fetch(url, { method: 'POST', headers: { ...headers, 'X-ZapRoll-Forms-Key': 'local-test-key' },
    body: JSON.stringify({ session_id: sessionId, email: 'verified@example.com', answers: { confirmation: 'yes' } }) });
  assert.equal(withAnswers.status, 201);
  assert.equal(submission.name, 'submit_scheduled_attendance');
  assert.deepEqual(submission.payload.p_data.answers, { confirmation: 'yes' });
});

test('pre-registered student check-in calls the student-number RPC without forwarding an email', async () => {
  const url = `${base}/${eventId}/submissions/attendance`;
  const payload = { session_id: sessionId, student_number: '26-0042' };
  const headers = { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' };
  assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify(payload) })).status, 401);
  const send = body => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await send({ ...payload, email: 'verified@example.org' })).status, 400);
  assert.equal((await send({ ...payload, student_number: 42 })).status, 400);
  const response = await send(payload);
  assert.equal(response.status, 201);
  assert.deepEqual(submission, {
    name: 'submit_scheduled_student_attendance',
    payload: { p_event: eventId, p_session: sessionId, p_data: { student_number: '26-0042' } },
  });
  const { data } = await response.json();
  assert.equal(data.checkin_id, 'receipt');
  assert.equal(data.display_name, undefined);
  assert.equal(data.email, undefined);
});

test('evaluation templates require an admin and are saved for the specified event and session', async () => {
  const path = `/sessions/${sessionId}/evaluation-template`;
  const url = `${base}/${eventId}${path}`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
  const template = { title: 'Evaluation', questions: [{ id: 'page', title: 'Feedback', description: '',
    questions: [{ id: 'rating', type: 'rating', label: 'Rate the session', required: true, statements: [] }] }] };
  const save = { method: 'POST', headers, body: JSON.stringify(template) };
  assert.equal((await fetch(`${base}/${roleId}${path}`, save)).status, 404);
  assert.equal((await fetch(url, { ...save, body: '{}' })).status, 400);
  assert.equal((await fetch(url, save)).status, 200);
  const reloaded = await fetch(url, { headers });
  assert.deepEqual((await reloaded.json()).data, template);
});

test('saved evaluations have a stable participant URL and published forms can be fetched by type and ID', async () => {
  process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://forms.example.edu/forms/';
  const url = `${base}/${eventId}/sessions/${sessionId}/evaluation-template`;
  const publicUrl = `${base}/forms/${sessionId}?type=evaluation`;
  const pages = [{ id: 'page', title: 'Feedback', description: '', questions: [] }];
  try {
    lifecycle = 'draft';
    const saved = await fetch(url, {
      method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Evaluation', questions: pages }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).data.url, `https://forms.example.edu/forms/${sessionId}?type=evaluation`);
    assert.equal((await fetch(publicUrl)).status, 404);
    lifecycle = 'active';
    const response = await fetch(publicUrl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await response.json()).data, {
      id: sessionId, type: 'evaluation', eventId, sessionId, eventName: 'Sample',
      sessionTitle: 'Seminar', title: 'Evaluation', pages,
    });
    assert.equal((await fetch(publicUrl.replace('evaluation', 'attendance'))).status, 404);
    lifecycle = 'archived';
    assert.equal((await fetch(publicUrl)).status, 410);
  } finally {
    lifecycle = 'active';
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('dashboard reads registration, attendance, feedback and schedule data for the selected event', async () => {
  const from = scopedReads.length;
  const response = await fetch(`${base}/${eventId}/dashboard`, { headers: { Authorization: 'Bearer test' } });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.attendance, 1);
  assert.equal(data.recent[0].name, 'Student');
  assert.equal(data.sessions[0].venue, 'Hall');
  const reads = scopedReads.slice(from);
  assert.deepEqual(new Set(reads.map(read => read.table)), new Set([
    'event_roles', 'event_schedule', 'event_participants', 'event_checkins', 'event_session_feedback', 'event_evaluation_responses',
  ]));
  assert.ok(reads.every(read => read.value === eventId));
});

test('the event list and dashboard load before student pre-registration is migrated', async () => {
  studentPreRegistrationColumnPresent = false;
  try {
    const options = { headers: { Authorization: 'Bearer test' } };
    const list = await fetch(base, options);
    assert.equal(list.status, 200);
    assert.equal((await list.json()).data[0].id, eventId);

    const dashboard = await fetch(`${base}/${eventId}/dashboard`, options);
    assert.equal(dashboard.status, 200);
    assert.equal((await dashboard.json()).data.attendance, 1);
  } finally {
    studentPreRegistrationColumnPresent = true;
  }
});

test('student college report requires sign-in and distinguishes people from check-ins', async () => {
  collegeReport = [
    { role_id: roleId, source: 'pre-reg', student_college: 'College of Computing', checkins: [{ count: 3 }] },
    { role_id: roleId, source: 'walk-in', student_college: ' college  of computing ', checkins: [{ count: 1 }] },
    { role_id: roleId, source: 'pre-reg', student_college: 'College of Education', checkins: [{ count: 0 }] },
    { role_id: roleId, source: 'pre-reg', student_college: null, checkins: [{ count: 0 }] },
    { role_id: 'another-role', source: 'pre-reg', student_college: 'College of Computing', checkins: [{ count: 2 }] },
  ];
  try {
    const path = `${base}/${eventId}/report/student-colleges`;
    assert.equal((await fetch(path)).status, 401);
    const from = scopedReads.length;
    const response = await fetch(path, { headers: { Authorization: 'Bearer test' } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    assert.deepEqual((await response.text()).split('\r\n'), [
      '"College","Pre-registered","Walk-ins","Total registrations","Unique attendees","Session check-ins"',
      '"College of Computing","1","1","2","2","4"',
      '"College of Education","1","0","1","0","0"',
      '"Unspecified","1","0","1","0","0"',
    ]);
    assert.deepEqual(scopedReads.slice(from), [
      { table: 'event_roles', value: eventId },
      { table: 'event_participants', value: eventId },
    ]);
  } finally {
    collegeReport = undefined;
  }
});

test('pre-registration templates belong to the selected role and honor the registration switch', async () => {
  process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://forms.example.edu/forms';
  const path = `/roles/${roleId}/pre-registration-template`;
  const adminUrl = `${base}/${eventId}${path}`;
  const publicUrl = `${base}/forms/${roleId}?type=pre-registration`;
  const headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
  const template = { title: 'Student registration', questions: [{ id: 'page', title: 'About you', description: '',
    questions: [{ id: 'course', type: 'text', label: 'Course', required: true, statements: [] }] }] };
  const save = { method: 'POST', headers, body: JSON.stringify(template) };
  try {
    lifecycle = 'draft';
    assert.equal((await fetch(adminUrl)).status, 401);
    assert.equal((await fetch(`${base}/${sessionId}${path}`, save)).status, 404);
    const response = await fetch(adminUrl, save);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.url, `https://forms.example.edu/forms/${eventId}?type=pre-registration`);
    assert.deepEqual((await (await fetch(adminUrl, { headers })).json()).data, template);

    assert.equal((await fetch(publicUrl)).status, 410);
    manualOpen = true;
    const published = await fetch(publicUrl);
    assert.equal(published.status, 200);
    assert.deepEqual((await published.json()).data, {
      id: roleId, type: 'pre-registration', eventId, roleId, eventName: 'Sample', roleName: 'Students',
      title: template.title, pages: template.questions, requiredFields: ['course'],
    });
    lifecycle = 'archived';
    assert.equal((await fetch(publicUrl)).status, 410);
  } finally {
    lifecycle = 'active';
    manualOpen = false;
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('attendance has its own session template and URL, available during check-in', async () => {
  process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://forms.example.edu/forms';
  const path = `/sessions/${sessionId}/attendance-template`;
  const adminUrl = `${base}/${eventId}${path}`;
  const publicUrl = `${base}/forms/${sessionId}?type=attendance`;
  const headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
  const template = { title: 'Attendance', questions: [{ id: 'page', title: 'Check in', description: '', questions: [] }] };
  const save = { method: 'POST', headers, body: JSON.stringify(template) };
  try {
    assert.equal((await fetch(adminUrl)).status, 401);
    assert.equal((await fetch(`${base}/${roleId}${path}`, save)).status, 404);
    const response = await fetch(adminUrl, save);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.url, `https://forms.example.edu/forms/${sessionId}?type=attendance`);
    assert.deepEqual((await (await fetch(adminUrl, { headers })).json()).data, template);
    assert.equal((await fetch(publicUrl)).status, 410);
    checkinOpen = true;
    lifecycle = 'draft';
    assert.equal((await fetch(publicUrl)).status, 404);
    lifecycle = 'active';
    const published = await fetch(publicUrl);
    assert.equal(published.status, 200);
    const { data } = await published.json();
    assert.equal(data.sessionId, sessionId);
    assert.equal(data.type, 'attendance');
    assert.equal(data.eventId, eventId);
    assert.deepEqual(data.pages, template.questions);
    const evaluation = await fetch(publicUrl.replace('attendance', 'evaluation'));
    assert.equal((await evaluation.json()).data.title, 'Evaluation');
  } finally {
    lifecycle = 'active';
    checkinOpen = false;
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('the session attendance switch requires admin access and controls the public form', async () => {
  const headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json' };
  const url = `${base}/${eventId}/actions/attendance-status`;
  const publicUrl = `${base}/forms/${sessionId}?type=attendance`;
  const setAttendance = open => fetch(url, { method: 'POST', headers, body: JSON.stringify({ id: sessionId, open }) });
  try {
    await fetch(`${base}/${eventId}/sessions/${sessionId}/attendance-template`, {
      method: 'POST', headers, body: JSON.stringify({ title: 'Attendance', questions: [{ id: 'page', title: 'Check in', description: '', questions: [] }] }),
    });
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    assert.equal((await setAttendance('false')).status, 400);
    checkinOpen = false;
    assert.equal((await fetch(publicUrl)).status, 410);
    const opened = await setAttendance(true);
    assert.equal(opened.status, 200);
    assert.deepEqual((await opened.json()).data, { id: sessionId, attendance_open_override: true });
    assert.deepEqual(submission.payload, { p_event: eventId, p_session: sessionId, p_open: true });
    assert.equal((await fetch(publicUrl)).status, 200);
    lifecycle = 'draft';
    assert.equal((await fetch(publicUrl)).status, 404);
    lifecycle = 'active';
    checkinOpen = true;
    assert.equal((await setAttendance(false)).status, 200);
    assert.equal((await fetch(publicUrl)).status, 410);
    assert.equal((await setAttendance(null)).status, 200);
    assert.equal((await fetch(publicUrl)).status, 200);
    attendanceOverrideColumnPresent = false;
    assert.equal((await fetch(`${base}/${eventId}`, { headers })).status, 200);
    assert.equal((await fetch(publicUrl)).status, 200);
  } finally {
    attendanceOverrideColumnPresent = true;
    attendanceOverride = null;
    checkinOpen = false;
    lifecycle = 'active';
  }
});

test('help-desk participant lookup searches student numbers, filters by session, and attaches rostered sessions', async () => {
  const path = `${base}/${summitId}/participants`;
  const headers = { Authorization: 'Bearer admin' };
  participantRecords = [
    { id: 'student', role_id: roleId, full_name: 'Ana Cruz', email: 'ana@example.test',
      student_number: '26-0042', source: 'pre-reg', participant_category: 'Computer Science Student' },
    { id: 'other', role_id: alumniRoleId, full_name: 'Mark Lee', email: 'mark@example.test',
      student_number: null, source: 'pre-reg', participant_category: 'Alumni' },
  ];
  sessionRegistrations = [
    { participant_id: 'student', session_id: sessionId },
  ];
  checkinRecords = [
    { id: 'c1', participant_id: 'student', session_id: sessionId, checked_in_at: '2026-12-01T02:00:00Z',
      participant: { full_name: 'Ana Cruz', role_id: roleId } },
  ];
  try {
    const byNumber = await (await fetch(`${path}?q=26-0042`, { headers })).json();
    assert.deepEqual(byNumber.data.people.map(p => p.id), ['student']);
    assert.equal(byNumber.data.people[0].student_number, '26-0042');
    assert.deepEqual(byNumber.data.people[0].sessions, [
      { id: sessionId, title: 'Seminar', starts_at: '2026-12-01T02:00:00Z', rostered: true, checked_in: true },
    ]);

    const bySession = await (await fetch(`${path}?sessionId=${sessionId}`, { headers })).json();
    assert.deepEqual(bySession.data.people.map(p => p.id), ['student']);

    assert.equal((await fetch(`${path}?sessionId=not-a-uuid`, { headers })).status, 400);
  } finally {
    participantRecords = undefined;
    sessionRegistrations = undefined;
    checkinRecords = undefined;
  }
});

test('participant lookup handles reordered names, diacritics, hyphenless student numbers, underscore emails, walk-ins in session rosters, and status filters', async () => {
  const path = `${base}/${summitId}/participants`;
  const headers = { Authorization: 'Bearer admin' };
  participantRecords = [
    { id: 'p-reordered', role_id: roleId, full_name: 'Dela Cruz, Juan Miguel', email: 'juan_delacruz@example.test',
      student_number: '26-0042', year_and_section: 'BSCS 3A', source: 'pre-reg', participant_category: 'Computer Science Student',
      created_at: '2026-12-01T01:00:00Z' },
    { id: 'p-diacritic', role_id: roleId, full_name: 'Peña, María Clara', email: 'maria.pena@example.test',
      student_number: '260099', year_and_section: 'BSIT 2B', source: 'pre-reg', participant_category: 'Information Technology Student',
      created_at: '2026-12-01T02:00:00Z' },
    { id: 'p-walkin', role_id: alumniRoleId, full_name: 'Reyes, Carlo', email: 'carlo@example.test',
      student_number: null, source: 'walk-in', participant_category: 'Alumni',
      created_at: '2026-12-01T03:00:00Z' },
  ];
  sessionRegistrations = [
    { participant_id: 'p-reordered', session_id: sessionId },
  ];
  checkinRecords = [
    { id: 'c-walkin', participant_id: 'p-walkin', session_id: sessionId, checked_in_at: '2026-12-01T03:05:00Z',
      participant: { full_name: 'Reyes, Carlo', role_id: alumniRoleId } },
  ];
  try {
    // Reordered multi-word name
    const byReordered = await (await fetch(`${path}?q=${encodeURIComponent('Juan Dela Cruz')}`, { headers })).json();
    assert.deepEqual(byReordered.data.people.map(p => p.id), ['p-reordered']);
    assert.equal(byReordered.data.total, 1);

    // Hyphenless student number matches hyphenated DB value
    const byCompactNum = await (await fetch(`${path}?q=260042`, { headers })).json();
    assert.deepEqual(byCompactNum.data.people.map(p => p.id), ['p-reordered']);

    // Hyphenated student number matches hyphenless DB value
    const byHyphenNum = await (await fetch(`${path}?q=26-0099`, { headers })).json();
    assert.deepEqual(byHyphenNum.data.people.map(p => p.id), ['p-diacritic']);

    // Diacritic-insensitive search
    const byPlainAscii = await (await fetch(`${path}?q=${encodeURIComponent('Maria Pena')}`, { headers })).json();
    assert.deepEqual(byPlainAscii.data.people.map(p => p.id), ['p-diacritic']);

    // Underscore in email is preserved
    const byUnderscoreEmail = await (await fetch(`${path}?q=${encodeURIComponent('juan_delacruz')}`, { headers })).json();
    assert.deepEqual(byUnderscoreEmail.data.people.map(p => p.id), ['p-reordered']);

    // Section search
    const bySection = await (await fetch(`${path}?q=${encodeURIComponent('BSCS 3A')}`, { headers })).json();
    assert.deepEqual(bySection.data.people.map(p => p.id), ['p-reordered']);

    // Session filter includes both pre-registered AND walk-in checked-in attendees
    const bySession = await (await fetch(`${path}?sessionId=${sessionId}`, { headers })).json();
    assert.deepEqual(bySession.data.people.map(p => p.id).sort(), ['p-reordered', 'p-walkin']);

    // Server-side status filters
    const checkedInOnly = await (await fetch(`${path}?status=checked-in`, { headers })).json();
    assert.deepEqual(checkedInOnly.data.people.map(p => p.id), ['p-walkin']);

    const walkInOnly = await (await fetch(`${path}?status=walk-in`, { headers })).json();
    assert.deepEqual(walkInOnly.data.people.map(p => p.id), ['p-walkin']);

    const preRegOnly = await (await fetch(`${path}?status=pre-reg`, { headers })).json();
    assert.deepEqual(preRegOnly.data.people.map(p => p.id).sort(), ['p-diacritic', 'p-reordered']);

    // Invalid status rejected
    assert.equal((await fetch(`${path}?status=invalid`, { headers })).status, 400);
  } finally {
    participantRecords = undefined;
    sessionRegistrations = undefined;
    checkinRecords = undefined;
  }
});

test('dashboard reports distinct uniqueAttendees and reservedSeats', async () => {
  const headers = { Authorization: 'Bearer admin' };
  checkinRecords = [
    { id: 'c1', participant_id: 'p1', session_id: sessionId, checked_in_at: '2026-12-01T02:00:00Z', participant: { full_name: 'One', role_id: roleId } },
    { id: 'c2', participant_id: 'p1', session_id: sessionId, checked_in_at: '2026-12-01T03:00:00Z', participant: { full_name: 'One', role_id: roleId } },
    { id: 'c3', participant_id: 'p2', session_id: sessionId, checked_in_at: '2026-12-01T04:00:00Z', participant: { full_name: 'Two', role_id: roleId } },
  ];
  try {
    const response = await fetch(`${base}/${eventId}/dashboard`, { headers });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.uniqueAttendees, 2);
    assert.equal(typeof data.reservedSeats, 'number');
  } finally {
    checkinRecords = undefined;
  }
});

test('rateLimitMiddleware enforces sliding-window limits outside test env', () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: null,
        set(k, v) { headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
      };
    };
    const req = { headers: {}, ip: '192.0.2.10', baseUrl: '/api', path: '/forms/abc' };
    let nextCalls = 0;
    limiter(req, makeRes(), () => { nextCalls++; });
    limiter(req, makeRes(), () => { nextCalls++; });
    const blocked = makeRes();
    limiter(req, blocked, () => { nextCalls++; });
    assert.equal(nextCalls, 2);
    assert.equal(blocked.statusCode, 429);
    assert.ok(blocked.headers['Retry-After']);
  } finally {
    process.env.NODE_ENV = previousEnv;
  }
});

test('single Walk-in QR exposes open sessions when enabled and submits walk-in check-ins atomically', async () => {
  process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://forms.example.edu/forms';
  const adminHeaders = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  const formHeaders = { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' };
  const toggleUrl = `${base}/${summitId}/actions/walkin-status`;
  const formUrl = `${base}/forms/${summitId}?type=walk-in`;
  const configUrl = `${base}/${summitId}/config?form=walk-in`;
  const submitUrl = `${base}/${summitId}/submissions/walk-in`;
  sharedPreRegistration = ['Student', 'CCS Faculty Member', 'Alumni', 'Other'].map((name, index) => ({
    id: [roleId, sessionId, alumniRoleId, 'aa1a30ca-d48e-4893-89fb-96296aba5898'][index],
    name, event_id: summitId, registration_capacity: 100, required_fields: [],
  }));
  hostedSummitAttendance = true;
  try {
    // Admin workspace exposes the single walk-in QR URL
    const workspace = await (await fetch(`${base}/${summitId}`, { headers: adminHeaders })).json();
    assert.equal(workspace.data.walkin_url, `https://forms.example.edu/forms/${summitId}?type=walk-in`);
    assert.equal(workspace.data.walkin_qr_url, `https://forms.example.edu/forms/${summitId}?type=walk-in&eventId=${summitId}`);

    // Closed by default -> 410 on both /forms and /config
    assert.equal((await fetch(formUrl)).status, 410);
    assert.equal((await fetch(configUrl)).status, 410);

    // Toggle requires admin & boolean
    assert.equal((await fetch(toggleUrl, { method: 'POST', body: JSON.stringify({ open: true }) })).status, 401);
    assert.equal((await fetch(toggleUrl, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ open: 'yes' }) })).status, 400);
    const opened = await fetch(toggleUrl, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ open: true }) });
    assert.equal(opened.status, 200);
    assert.deepEqual((await opened.json()).data, { id: summitId, walkin_open: true });

    // Open -> returns currently open sessions and 6 Summit categories
    checkinOpen = true;
    const loaded = await fetch(formUrl);
    assert.equal(loaded.status, 200);
    const { data } = await loaded.json();
    assert.equal(data.type, 'walk-in');
    assert.equal(data.sessions.length, 1);
    assert.equal(data.sessions[0].id, sessionId);
    assert.equal(data.participantCategories.length, 6);

    // Submit requires forms key & validates Summit category + student number
    assert.equal((await fetch(submitUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })).status, 401);
    assert.equal((await fetch(submitUrl, { method: 'POST', headers: formHeaders, body: JSON.stringify({ session_id: sessionId, email: 'w@example.test', full_name: 'Walk In', metadata: {} }) })).status, 400);

    const submitted = await fetch(submitUrl, {
      method: 'POST',
      headers: formHeaders,
      body: JSON.stringify({
        session_id: sessionId,
        email: 'walkin@example.test',
        full_name: 'Juan Dela Cruz',
        metadata: { participant_category: 'Computer Science Student', student_number: '26-0099' },
      }),
    });
    assert.equal(submitted.status, 201);
    assert.equal(submission.name, 'submit_scheduled_walkin');
    assert.equal(submission.payload.p_session, sessionId);
    assert.equal(submission.payload.p_data.role_id, roleId);
    assert.deepEqual(submission.payload.p_data.metadata, {
      participant_category: 'Computer Science Student',
      student_number: '26-0099',
      student_program: 'Computer Science',
    });
    const receipt = await submitted.json();
    assert.equal(receipt.data.source, 'walk-in');
    assert.equal(receipt.data.checkin_id, 'walkin-receipt');
  } finally {
    walkinOpen = false;
    checkinOpen = false;
    hostedSummitAttendance = false;
    sharedPreRegistration = undefined;
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('walk-in form auto-detects Day 2, excludes stale Day 1 overrides, and requires selection for overlapping Day 2 sessions', async () => {
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const yesterdayStart = new Date(now - dayMs - 3600000).toISOString();
  const yesterdayEnd = new Date(now - dayMs + 3600000).toISOString();
  const todayStart = new Date(now - 1800000).toISOString();
  const todayEnd = new Date(now + 3600000).toISOString();
  const todayLaterStart = new Date(now + 7200000).toISOString();
  const todayLaterEnd = new Date(now + 10800000).toISOString();
  const todayDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(now));

  walkinOpen = true;
  customVenues = [
    { id: 'v-aud', event_id: summitId, name: 'Auditorium', capacity: 200, role_caps: {} },
    { id: 'v-lab', event_id: summitId, name: 'NAB Room 601', capacity: 80, role_caps: {} },
  ];
  customSchedule = [
    {
      id: 'd1-stale', event_id: summitId, venue_id: 'v-aud', title: 'Day 1 Opening',
      starts_at: yesterdayStart, ends_at: yesterdayEnd, checkin_opens_at: yesterdayStart,
      capacity: 200, attendance_open_override: true, checkins: [{ count: 50 }],
    },
    {
      id: 'd2-track-a', event_id: summitId, venue_id: 'v-aud', title: 'Day 2 Track A',
      starts_at: todayStart, ends_at: todayEnd, checkin_opens_at: todayStart,
      capacity: 200, attendance_open_override: null, checkins: [{ count: 20 }],
    },
    {
      id: 'd2-track-b', event_id: summitId, venue_id: 'v-lab', title: 'Day 2 Track B',
      starts_at: todayStart, ends_at: todayEnd, checkin_opens_at: todayStart,
      capacity: 80, attendance_open_override: true, checkins: [{ count: 10 }],
    },
    {
      id: 'd2-closed', event_id: summitId, venue_id: 'v-lab', title: 'Day 2 Later (Closed)',
      starts_at: todayLaterStart, ends_at: todayLaterEnd, checkin_opens_at: todayLaterStart,
      capacity: 80, attendance_open_override: null, checkins: [{ count: 0 }],
    },
  ];
  try {
    const res = await fetch(`${base}/forms/${summitId}?type=walk-in`);
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.deepEqual(data.currentDay, { number: 2, date: todayDate, label: 'Day 2' });
    assert.equal(data.requireSessionSelection, true);
    assert.deepEqual(data.sessions.map(s => s.id), ['d2-track-a', 'd2-track-b']);
    assert.equal(data.sessions[0].venue, 'Auditorium');
    assert.equal(data.sessions[0].dayNumber, 2);
    assert.equal(data.sessions[0].dayLabel, 'Day 2');
    assert.equal(data.sessions[1].venue, 'NAB Room 601');
    assert.equal(data.sessions[1].remainingSeats, 70);
  } finally {
    walkinOpen = false;
    customSchedule = undefined;
    customVenues = undefined;
  }
});

test('unified attendance template saves placeholders and resolves dynamic headers per session', async () => {
  process.env.ZAPROLL_WEBFORM_BASE_URL = 'https://forms.example.edu/forms';
  const adminHeaders = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  const s1Id = '11111111-1111-4111-8111-111111111111';
  const s2Id = '22222222-2222-4222-8222-222222222222';
  const v1Id = '33333333-3333-4333-8333-333333333333';
  const v2Id = '44444444-4444-4444-8444-444444444444';
  customVenues = [
    { id: v1Id, event_id: eventId, name: 'Auditorium' },
    { id: v2Id, event_id: eventId, name: 'AVR 2' },
  ];
  customSchedule = [
    { id: s1Id, event_id: eventId, title: 'Opening Morning', venue_id: v1Id, starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z', attendance_url: null },
    { id: s2Id, event_id: eventId, title: 'Hackathon Finals', venue_id: v2Id, starts_at: '2026-12-03T01:00:00Z', ends_at: '2026-12-03T05:00:00Z', attendance_url: null },
  ];
  const masterTemplate = {
    title: '{{session_title}} Attendance',
    questions: [{
      id: 'page_1',
      title: 'Check in — {{session_title}}',
      description: 'Venue: {{venue}} ({{session_date}})',
      questions: [
        { id: 'hdr', type: 'header', label: 'Welcome to {{event_name}} · {{session_title}} at {{venue}}', required: false, statements: [] },
      ],
    }],
  };
  try {
    const saved = await fetch(`${base}/${eventId}/attendance-template`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify(masterTemplate),
    });
    assert.equal(saved.status, 200);
    const savedJson = await saved.json();
    assert.equal(savedJson.data.appliedToAllSessions, true);
    assert.equal(savedJson.data.sessionCount, 2);

    // Session 1 and Session 2 each get their own resolved header and attendance URL
    assert.equal(customSchedule[0].attendance_template.title, 'Opening Morning Attendance');
    assert.equal(customSchedule[0].attendance_template.questions[0].description, 'Venue: Auditorium (Dec 2, 2026)');
    assert.equal(customSchedule[0].attendance_template.questions[0].questions[0].label, 'Welcome to Sample · Opening Morning at Auditorium');
    assert.equal(customSchedule[0].attendance_url, `https://forms.example.edu/forms/${s1Id}?type=attendance`);

    assert.equal(customSchedule[1].attendance_template.title, 'Hackathon Finals Attendance');
    assert.equal(customSchedule[1].attendance_template.questions[0].description, 'Venue: AVR 2 (Dec 3, 2026)');
    assert.equal(customSchedule[1].attendance_template.questions[0].questions[0].label, 'Welcome to Sample · Hackathon Finals at AVR 2');
    assert.equal(customSchedule[1].attendance_url, `https://forms.example.edu/forms/${s2Id}?type=attendance`);

    // GET /:id/attendance-template returns the template
    const fetched = await fetch(`${base}/${eventId}/attendance-template`, { headers: adminHeaders });
    assert.equal(fetched.status, 200);
    assert.ok((await fetched.json()).data);
  } finally {
    customSchedule = undefined;
    customVenues = undefined;
    delete process.env.ZAPROLL_WEBFORM_BASE_URL;
  }
});

test('pre-registration config and form expose per-session venue availability and forward session_ids', async () => {
  const morningId = '11111111-1111-4111-8111-111111111111';
  const afternoonId = '22222222-2222-4222-8222-222222222222';
  const link = `https://forms.example.edu/forms/${eventId}?type=pre-registration`;
  const template = { title: 'Event Pre-Registration', questions: [{ id: 'p1', title: 'Details', description: '', questions: [] }] };
  sharedPreRegistration = [{
    id: roleId, event_id: eventId, name: 'Students', registration_capacity: 200,
    registration_url: link, registration_template: template, required_fields: [],
  }];
  manualOpen = true;
  preregAvailabilityMock = {
    roles: [{ id: roleId, registration_capacity: 200, registered_count: 100, remaining_slots: 100, full: false }],
    sessions: [
      { id: morningId, title: 'Morning Session', venue: 'Auditorium', startsAt: '2026-12-02T01:00:00Z', endsAt: '2026-12-02T04:00:00Z', capacity: 100, reserved: 100, remainingSeats: 0, full: true, roleRemaining: { [roleId]: 0 } },
      { id: afternoonId, title: 'Afternoon Session', venue: 'Auditorium', startsAt: '2026-12-02T05:00:00Z', endsAt: '2026-12-02T08:00:00Z', capacity: 100, reserved: 25, remainingSeats: 75, full: false, roleRemaining: { [roleId]: 75 } },
    ],
  };
  const formHeaders = { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' };
  try {
    // 1. Config exposes sessions with remaining seats & acceptingRegistrations = true while afternoon has seats
    const configRes = await fetch(`${base}/${eventId}/config?form=pre-registration`);
    assert.equal(configRes.status, 200);
    const { data: config } = await configRes.json();
    assert.equal(config.full, false);
    assert.equal(config.acceptingRegistrations, true);
    assert.equal(config.roles[0].registeredCount, 100);
    assert.equal(config.roles[0].remainingSlots, 100);
    assert.equal(config.sessions.length, 2);
    assert.equal(config.sessions[0].full, true);
    assert.equal(config.sessions[0].remainingSeats, 0);
    assert.equal(config.sessions[1].full, false);
    assert.equal(config.sessions[1].remainingSeats, 75);

    // 2. Form endpoint also exposes session availability when active
    const formRes = await fetch(`${base}/forms/${roleId}?type=pre-registration`);
    assert.equal(formRes.status, 200);
    const { data: form } = await formRes.json();
    assert.equal(form.acceptingRegistrations, true);
    assert.equal(form.sessions.length, 2);

    // 3. When all sessions are full, config & form report full = true and acceptingRegistrations = false
    preregAvailabilityMock = {
      ...preregAvailabilityMock,
      sessions: preregAvailabilityMock.sessions.map(s => ({ ...s, reserved: s.capacity, remainingSeats: 0, full: true })),
    };
    const fullConfig = (await (await fetch(`${base}/${eventId}/config?form=pre-registration`)).json()).data;
    assert.equal(fullConfig.full, true);
    assert.equal(fullConfig.acceptingRegistrations, false);
    const fullForm = (await (await fetch(`${base}/forms/${roleId}?type=pre-registration`)).json()).data;
    assert.equal(fullForm.full, true);
    assert.equal(fullForm.acceptingRegistrations, false);

    // 4. Submission validates session_ids and forwards them to submit_scheduled_event
    const badSessions = await fetch(`${base}/${eventId}/submissions/pre-registration`, {
      method: 'POST', headers: formHeaders,
      body: JSON.stringify({ email: 'a@example.test', full_name: 'Alice', role_id: roleId, session_ids: [] }),
    });
    assert.equal(badSessions.status, 400);

    const invalidUuid = await fetch(`${base}/${eventId}/submissions/pre-registration`, {
      method: 'POST', headers: formHeaders,
      body: JSON.stringify({ email: 'a@example.test', full_name: 'Alice', role_id: roleId, session_ids: ['not-a-uuid'] }),
    });
    assert.equal(invalidUuid.status, 400);

    const okSubmit = await fetch(`${base}/${eventId}/submissions/pre-registration`, {
      method: 'POST', headers: formHeaders,
      body: JSON.stringify({ email: 'a@example.test', full_name: 'Alice', role_id: roleId, session_ids: [afternoonId] }),
    });
    assert.equal(okSubmit.status, 201);
    assert.equal(submission.name, 'submit_scheduled_event');
    assert.deepEqual(submission.payload.p_data.session_ids, [afternoonId]);
  } finally {
    preregAvailabilityMock = undefined;
    sharedPreRegistration = undefined;
    manualOpen = false;
  }
});

test('feedback-analytics returns session templates and feedback responses for scheduled events', async () => {
  const res = await fetch(`${base}/${eventId}/feedback-analytics`, {
    headers: { Authorization: 'Bearer admin' },
  });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.event.id, eventId);
  assert.ok(Array.isArray(data.sessions));
  assert.ok(Array.isArray(data.responses));
});

test('whole-event evaluation form toggles, serves exact Summit Google Form content, accepts saves, and submits responses', async () => {
  const adminHeaders = { Authorization: 'Bearer admin', 'Content-Type': 'application/json' };
  const formHeaders = { 'Content-Type': 'application/json', 'X-ZapRoll-Forms-Key': 'local-test-key' };
  try {
    // Closed by default -> 410
    const closed = await fetch(`${base}/forms/${summitId}?type=event-evaluation`);
    assert.equal(closed.status, 410);

    // Organizer opens event evaluation
    const opened = await fetch(`${base}/${summitId}/actions/evaluation-status`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ open: true }),
    });
    assert.equal(opened.status, 200);
    assert.equal((await opened.json()).data.evaluation_open, true);

    // Public form serves exact 6 pages and 20 questions
    const formRes = await fetch(`${base}/forms/${summitId}?type=event-evaluation`);
    assert.equal(formRes.status, 200);
    const { data: form } = await formRes.json();
    assert.equal(form.type, 'event-evaluation');
    assert.equal(form.title, 'CCS Summit 2026 – Evaluation Form');
    assert.equal(form.pages.length, 6);
    const totalQuestions = form.pages.reduce((sum, page) => sum + page.questions.length, 0);
    assert.equal(totalQuestions, 20);

    // Organizer can fetch and save the template (including anyOf/in branching showIf)
    const getTpl = await fetch(`${base}/${summitId}/evaluation-template`, { headers: adminHeaders });
    assert.equal(getTpl.status, 200);
    const { data: tpl } = await getTpl.json();
    const saveTpl = await fetch(`${base}/${summitId}/evaluation-template`, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify(tpl),
    });
    assert.equal(saveTpl.status, 200);

    // Public submission calls submit_event_evaluation RPC
    const submitRes = await fetch(`${base}/${summitId}/submissions/event-evaluation`, {
      method: 'POST', headers: formHeaders,
      body: JSON.stringify({
        full_name: 'Dela Cruz, Juan M.',
        student_number: '2026-0001',
        program_section: 'BSIT-1A',
        selected_day: 'Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions',
        selected_activity: 'CCS Summit Opening Morning Session (8:30AM - 12NN) (Auditorium)',
        evaluation_track: 'session',
        answers: {
          session_program_flow: 5,
          session_content_relevance: 5,
          session_speaker_delivery: 4,
          session_knowledge_takeaways: 5,
          session_audio_visuals_venue: 4,
        },
      }),
    });
    assert.equal(submitRes.status, 201);
    assert.equal(submission.name, 'submit_event_evaluation');

    // CSV export works for all sessions and filtered by specific activity
    evaluationResponses = [
      {
        id: 'eval-1',
        full_name: 'Dela Cruz, Juan M.',
        student_number: '2026-0001',
        program_section: 'BSIT-1A',
        selected_day: 'Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions',
        selected_activity: 'CCS Summit Opening Morning Session (8:30AM - 12NN) (Auditorium)',
        evaluation_track: 'session',
        submitted_at: '2026-12-01T04:00:00Z',
        answers: { session_program_flow: 5 },
      },
      {
        id: 'eval-2',
        full_name: 'Santos, Maria L.',
        student_number: '2026-0002',
        program_section: 'BSCS-2B',
        selected_day: 'Day 1 – CCS Summit Opening, Industry Talk, Design Thinking, and Competitions',
        selected_activity: 'CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)',
        evaluation_track: 'competition',
        submitted_at: '2026-12-01T05:00:00Z',
        answers: { competition_overall_organization: 5 },
      },
    ];
    const reportRes = await fetch(`${base}/${summitId}/report/event-evaluation`, { headers: adminHeaders });
    assert.equal(reportRes.status, 200);
    const csv = await reportRes.text();
    assert.match(csv, /Full Name \(Last Name, First Name, M\.I\.\)/);
    assert.match(csv, /Session: 1\. Program Flow & Pacing/);
    assert.match(csv, /Competition: 5\. Overall Event Organization/);
    assert.match(csv, /Dela Cruz, Juan M\./);
    assert.match(csv, /Santos, Maria L\./);

    const filteredRes = await fetch(
      `${base}/${summitId}/report/event-evaluation?activity=${encodeURIComponent('CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)')}`,
      { headers: adminHeaders },
    );
    assert.equal(filteredRes.status, 200);
    const filteredCsv = await filteredRes.text();
    assert.doesNotMatch(filteredCsv, /Dela Cruz, Juan M\./);
    assert.match(filteredCsv, /Santos, Maria L\./);

    // Workspace detail exposes evaluation_activities for the export session picker
    const wsRes = await fetch(`${base}/${summitId}`, { headers: adminHeaders });
    assert.equal(wsRes.status, 200);
    const wsData = (await wsRes.json()).data;
    assert.ok(Array.isArray(wsData.evaluation_activities));
    assert.ok(wsData.evaluation_activities.includes('CCS Summit (Quiz Bee) (10:15AM - 5:00PM) (Gymnasium)'));
  } finally {
    evaluationOpen = false;
    evaluationResponses = undefined;
  }
});
