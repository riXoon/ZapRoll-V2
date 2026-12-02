const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const ExcelJS = require('exceljs');
const db = require('../config/supabase');
const auth = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimitMiddleware');
const renderStudentCheckin = require('../views/studentCheckin');
const { workbookType, categories: summitParticipantCategories, studentPrograms, parseSummitWorkbook } = require('../models/summitWorkbook');
const { extractStudentNumber, scoreParticipantMatch } = require('../utils/participantSearch');
const { summitEvaluationTemplate } = require('../models/summitEvaluationTemplate');

const router = express.Router();
const publicReadLimiter = createRateLimiter({ windowMs: 60_000, max: 120, message: 'Too many requests. Please try again in a minute.' });
const eventFields = 'id,name,event_date,event_mode,lifecycle,timezone,registration_opens_at,pre_reg_deadline,pre_reg_manual,pre_reg_open,archived_at';
const eventRegistrationFields = `${eventFields},student_pre_registration_only`;
const roleFields = 'id,name,student_priority,registration_capacity,registration_url,required_fields';
const venueFields = 'id,name,capacity,role_caps';
const sessionFields = 'id,venue_id,title,starts_at,ends_at,checkin_opens_at,walkins_open_at,capacity,role_caps,attendance_url,feedback_url,reserved_students';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const summitId = 'dd191aad-6220-4683-96e0-c82e051acb9c';
const summitGoogleForm = 'https://docs.google.com/forms/d/e/1FAIpQLSd03MExuWii_Z8WwI266kMQaOvxpZ_6jBcyWYb9DXXSBK0XxA/viewform';
const participantCategoryPath = 'metadata->>participant_category';
const participantCategoryFields = 'participant_category:metadata->>participant_category,participant_category_other:metadata->>participant_category_other';
const sessionForms = new Map([
  ['evaluation', { template: 'feedback_template', link: 'feedback_url' }],
  ['attendance', { template: 'attendance_template', link: 'attendance_url' }],
]);

function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}

async function result(query) {
  const { data, error } = await query;
  if (error) {
    if (/^PT[45][0-9]{2}$/.test(error.code)) fail(Number(error.code.slice(2)), error.message);
    if (['22007', '22008', '22P02', '22003', '23502', '23514'].includes(error.code)) fail(400, 'Check the supplied fields and values.');
    if (error.code === '23505') fail(409, 'That name or identifier is already in use for this event.');
    throw error;
  }
  return data;
}

async function eventById(id, fields = eventRegistrationFields) {
  const event = await result(db.from('events').select(fields).eq('id', id).maybeSingle());
  if (!event) fail(404, 'Event not found.');
  return event;
}

function isStudentRole(role) {
  return role.name.trim().toLowerCase() === 'student';
}

async function studentRegistrationRole(eventId) {
  const roles = await result(db.from('event_roles').select(`${roleFields},registration_template`).eq('event_id', eventId));
  const role = roles.find(isStudentRole);
  if (!role) fail(409, 'The student registration form is not configured.');
  return role;
}

function registrationForm(event, role) {
  const pages = event.id === summitId && !event.student_pre_registration_only
    ? role.registration_template.questions.map(page => ({
      ...page,
      questions: page.questions.filter(question => ![
        'participant_category', 'participant_category_other', 'student_program',
      ].includes(question.id) && !/^day_[123]_session_(preference|id)$/.test(question.id)),
    }))
    : role.registration_template.questions;
  return {
    id: role.id, type: 'pre-registration', eventId: event.id, roleId: role.id, eventName: event.name, roleName: role.name,
    title: role.registration_template.title, pages,
    requiredFields: role.required_fields,
  };
}

function summitCategoryOptions(roles) {
  return summitParticipantCategories.flatMap(category => {
    const program = studentPrograms.find(name => `${name} Student` === category);
    const role = roles.find(item => item.name.trim().toLowerCase() === (program ? 'student' : category.toLowerCase()));
    return role ? [{ value: category, label: category, roleId: role.id, ...(category === 'Other' && { hasOther: true }) }] : [];
  });
}

async function preRegistrationAvailability(eventId) {
  const response = await db.rpc('get_scheduled_prereg_availability', { p_event: eventId });
  if (!response.error && response.data && Array.isArray(response.data.sessions) && Array.isArray(response.data.roles)) {
    return response.data;
  }
  if (response.error && response.error.code !== 'PGRST202') {
    throw response.error;
  }
  const [roleRows, sessionRows] = await Promise.all([
    result(db.from('event_roles').select('id,registration_capacity,registrations:event_participants(count)')
      .eq('event_id', eventId).eq('registrations.source', 'pre-reg')),
    result(db.from('event_schedule')
      .select('id,title,starts_at,ends_at,capacity,role_caps,reserved_students,venue:event_venues(name),reservations:event_session_registrations(count)')
      .eq('event_id', eventId).order('starts_at')).catch(async err => {
        if (err?.code === 'PGRST200' || err?.code === '42P01') {
          return result(db.from('event_schedule')
            .select('id,title,starts_at,ends_at,capacity,role_caps,reserved_students,venue:event_venues(name)')
            .eq('event_id', eventId).order('starts_at'));
        }
        throw err;
      }),
  ]);
  const roles = roleRows.map(role => {
    const cap = role.registration_capacity ?? 0;
    const registered = role.registrations?.[0]?.count ?? 0;
    const remaining = Math.max(0, cap - registered);
    return {
      id: role.id,
      registration_capacity: cap,
      registered_count: registered,
      remaining_slots: remaining,
      full: cap > 0 && remaining === 0,
    };
  });
  const sessions = sessionRows.map(session => {
    const capacity = session.capacity ?? 0;
    const reserved = session.reservations?.[0]?.count ?? 0;
    const remainingSeats = Math.max(0, capacity - reserved);
    return {
      id: session.id,
      title: session.title,
      venue: session.venue?.name || null,
      startsAt: session.starts_at,
      endsAt: session.ends_at,
      capacity,
      reserved,
      remainingSeats,
      full: capacity > 0 && remainingSeats === 0,
      roleRemaining: {},
    };
  });
  return { roles, sessions };
}

function applyRoleAvailability(roles, availabilityRoles) {
  const byId = new Map((availabilityRoles || []).map(role => [role.id, role]));
  return roles.map(role => {
    const stats = byId.get(role.id);
    if (!stats) return role;
    return {
      ...role,
      registeredCount: stats.registered_count,
      remainingSlots: stats.remaining_slots,
      full: stats.full,
    };
  });
}

function isPreRegFull(roles, sessions) {
  const rolesWithCap = roles.filter(role => typeof role.registration_capacity === 'number' && role.registration_capacity > 0);
  const allRolesFull = rolesWithCap.length > 0 && rolesWithCap.every(role => role.full);
  const sessionsWithCap = (sessions || []).filter(session => typeof session.capacity === 'number' && session.capacity > 0);
  const allSessionsFull = sessionsWithCap.length > 0 && sessionsWithCap.every(session => session.full);
  return allRolesFull || allSessionsFull;
}

async function summitRegistrationConfig(event) {
  const [roleRows, choices, schedule, availability] = await Promise.all([
    result(db.from('event_roles').select(`${roleFields},registration_template`).eq('event_id', event.id).order('name')),
    result(db.rpc('ccs_summit_session_choices')),
    result(db.from('event_schedule').select('id,starts_at,ends_at,capacity,venue:event_venues(name)').eq('event_id', event.id)),
    event.lifecycle === 'draft' ? Promise.resolve(null) : preRegistrationAvailability(event.id),
  ]);
  const configuredRoles = roleRows.filter(role => role.registration_template && role.registration_url);
  const rawRoles = configuredRoles.map(({ registration_template, ...role }) => role);
  const roles = availability ? applyRoleAvailability(rawRoles, availability.roles) : rawRoles;
  const form = configuredRoles[0] ? registrationForm(event, configuredRoles[0]) : null;
  const sessions = new Map(schedule.map(session => [session.id, session]));
  const sessionStats = new Map((availability?.sessions || []).map(session => [session.id, session]));
  const sessionChoices = choices.filter(choice => sessions.has(choice.session_id))
    .sort((a, b) => a.day_number - b.day_number || a.sort_order - b.sort_order)
    .map(choice => {
      const session = sessions.get(choice.session_id);
      const stats = sessionStats.get(session.id);
      return {
        id: session.id, label: choice.label, day: choice.day_number,
        startsAt: session.starts_at, endsAt: session.ends_at, venue: session.venue?.name,
        ...(stats && {
          capacity: stats.capacity,
          reserved: stats.reserved,
          remainingSeats: stats.remainingSeats,
          full: stats.full,
          roleRemaining: stats.roleRemaining,
        }),
      };
    });
  const full = availability ? isPreRegFull(roles, sessionChoices) : false;
  return { roles, participantCategories: summitCategoryOptions(roles), sessionChoices, form, full, acceptingRegistrations: !full };
}

async function selectSessions(query) {
  let response = await query(',attendance_open_override,feedback_open');
  if (response.error?.code === '42703' && response.error.message.includes('feedback_open')) {
    response = await query(',attendance_open_override');
  }
  if (response.error?.code === '42703' && response.error.message.includes('attendance_open_override')) {
    return result(query(''));
  }
  return result(response);
}

async function selectAdminSessions(id) {
  const response = await selectSessions(override => db.from('event_schedule')
    .select(sessionFields + override + ',checkins:event_checkins(count),reservations:event_session_registrations(count)')
    .eq('event_id', id).order('starts_at')).catch(async err => {
      if (err?.code === 'PGRST200' || err?.code === '42P01') {
        return selectSessions(override => db.from('event_schedule')
          .select(sessionFields + override + ',checkins:event_checkins(count)')
          .eq('event_id', id).order('starts_at'));
      }
      throw err;
    });
  return response;
}

function deriveEventFormUrl(eventId, type, roles, sessions) {
  const configured = formUrl(eventId, type);
  if (configured) return configured;
  const candidate = sharedPreRegistrationUrl(roles, eventId)
    || sessions.find(session => session.attendance_url)?.attendance_url
    || sessions.find(session => session.feedback_url)?.feedback_url
    || roles.find(role => role.registration_url)?.registration_url;
  if (!candidate || !URL.canParse(candidate)) return null;
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'https:') return null;
  const formsMatch = parsed.pathname.match(/^(.*\/forms)(?:\/|$)/);
  const basePath = formsMatch ? formsMatch[1] : '/forms';
  parsed.pathname = `${basePath.replace(/\/+$/, '')}/${eventId}`;
  parsed.search = '';
  parsed.hash = '';
  parsed.searchParams.set('type', type);
  return parsed.toString();
}

function deriveWalkinUrl(eventId, roles, sessions) {
  return deriveEventFormUrl(eventId, 'walk-in', roles, sessions);
}

function deriveEvaluationUrl(eventId, roles, sessions) {
  return deriveEventFormUrl(eventId, 'event-evaluation', roles, sessions);
}

function localDateKey(value, timezone) {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

async function walkinFormPayload(event) {
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'draft') fail(404, 'Event not found.');
  if (event.lifecycle === 'archived') fail(410, 'This event is closed.');
  if (!event.walkin_open) fail(410, 'Walk-in check-in is closed.');

  const [roles, venues, sessions] = await Promise.all([
    result(db.from('event_roles').select(roleFields).eq('event_id', event.id).order('name')),
    result(db.from('event_venues').select(venueFields).eq('event_id', event.id).order('name')),
    selectSessions(override => db.from('event_schedule')
      .select(sessionFields + override + ',checkins:event_checkins(count)')
      .eq('event_id', event.id).order('starts_at')),
  ]);
  const timezone = event.timezone || 'Asia/Manila';
  const venueNames = new Map(venues.map(venue => [venue.id, venue.name]));
  const now = Date.now();
  const todayKey = localDateKey(new Date(now), timezone);
  const scheduledDays = [...new Set(
    sessions.map(session => localDateKey(session.starts_at, timezone)).filter(Boolean),
  )].sort();
  const dayNumberByDate = new Map(scheduledDays.map((date, index) => [date, index + 1]));
  const todayDayNumber = todayKey ? dayNumberByDate.get(todayKey) ?? null : null;
  const currentDay = todayDayNumber
    ? { number: todayDayNumber, date: todayKey, label: `Day ${todayDayNumber}` }
    : null;

  const openSessions = sessions
    .filter(session => {
      const isOpen = session.attendance_open_override
        ?? (now >= Date.parse(session.checkin_opens_at) && now < Date.parse(session.ends_at));
      if (!isOpen) return false;
      const sessionEndDay = localDateKey(session.ends_at || session.starts_at, timezone);
      return !(todayKey && sessionEndDay && sessionEndDay < todayKey);
    })
    .map(session => {
      const checkedIn = session.checkins?.[0]?.count ?? 0;
      const capacity = session.capacity ?? 0;
      const remainingSeats = Math.max(0, capacity - checkedIn);
      const sessionDate = localDateKey(session.starts_at, timezone);
      const dayNumber = sessionDate ? dayNumberByDate.get(sessionDate) ?? null : null;
      return {
        id: session.id,
        title: session.title,
        venue: venueNames.get(session.venue_id) || null,
        startsAt: session.starts_at,
        endsAt: session.ends_at,
        date: sessionDate,
        dayNumber,
        dayLabel: dayNumber ? `Day ${dayNumber}` : null,
        capacity,
        checkedIn,
        remainingSeats,
        full: capacity > 0 && remainingSeats === 0,
      };
    });
  return {
    id: event.id,
    type: 'walk-in',
    eventId: event.id,
    eventName: event.name,
    timezone,
    walkinOpen: true,
    currentDay,
    requireSessionSelection: openSessions.length > 1,
    sessions: openSessions,
    roles,
    ...(event.walkin_template && {
      title: event.walkin_template.title,
      questions: event.walkin_template.questions,
      template: event.walkin_template,
    }),
    ...(event.id === summitId && { participantCategories: summitCategoryOptions(roles) }),
  };
}

async function eventByIdWithWalkin(id) {
  let response = await db.from('events').select(`${eventRegistrationFields},walkin_open,walkin_template`).eq('id', id).maybeSingle();
  if (response.error?.code === '42703' && response.error.message.includes('walkin_template')) {
    response = await db.from('events').select(`${eventRegistrationFields},walkin_open`).eq('id', id).maybeSingle();
  }
  if (response.error?.code === '42703' && response.error.message.includes('walkin_open')) {
    return { ...await eventById(id), walkin_open: false, walkin_template: null };
  }
  const event = await result(response);
  if (!event) fail(404, 'Event not found.');
  return event;
}

async function eventByIdWithEvaluation(id) {
  let response = await db.from('events').select(`${eventRegistrationFields},evaluation_open,evaluation_template`).eq('id', id).maybeSingle();
  if (response.error?.code === '42703' && (response.error.message.includes('evaluation_template') || response.error.message.includes('evaluation_open'))) {
    return { ...await eventById(id), evaluation_open: false, evaluation_template: null };
  }
  const event = await result(response);
  if (!event) fail(404, 'Event not found.');
  return event;
}

function eventEvaluationFormPayload(event) {
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'draft') fail(404, 'Event not found.');
  if (event.lifecycle === 'archived') fail(410, 'This event is closed.');
  if (!event.evaluation_open) fail(410, 'Evaluation form is closed.');
  const template = event.evaluation_template || (event.id === summitId ? summitEvaluationTemplate : null);
  if (!template) fail(404, 'Form not found.');
  return {
    id: event.id,
    type: 'event-evaluation',
    eventId: event.id,
    eventName: event.name,
    timezone: event.timezone,
    evaluationOpen: true,
    title: template.title,
    pages: template.questions,
    questions: template.questions,
    template,
  };
}

async function eventConfiguration(id, adminView = false) {
  const roleQuery = db.from('event_roles').select(adminView
    ? `${roleFields},registrations:event_participants(count)` : roleFields).eq('event_id', id);
  if (adminView) roleQuery.eq('registrations.source', 'pre-reg');
  const [roles, venues, sessions] = await Promise.all([
    result(roleQuery.order('name')),
    result(db.from('event_venues').select(venueFields).eq('event_id', id).order('name')),
    adminView
      ? selectAdminSessions(id)
      : selectSessions(override => db.from('event_schedule')
        .select(sessionFields + override)
        .eq('event_id', id).order('starts_at')),
  ]);
  if (!adminView) return { roles, venues, sessions };
  const preRegistrationUrl = sharedPreRegistrationUrl(roles, id);
  const walkinUrl = deriveWalkinUrl(id, roles, sessions);
  const evaluationUrl = deriveEvaluationUrl(id, roles, sessions);
  return {
    venues,
    pre_registration_url: preRegistrationUrl,
    walkin_url: walkinUrl,
    walkin_qr_url: formQr(walkinUrl, { eventId: id }),
    evaluation_url: evaluationUrl,
    evaluation_qr_url: formQr(evaluationUrl, { eventId: id }),
    roles: roles.map(role => ({
      ...role,
      qr_url: preRegistrationUrl ? null : formQr(role.registration_url, { eventId: id, roleId: role.id }),
    })),
    sessions: sessions.map(session => ({
      ...session,
      reserved: session.reservations?.[0]?.count ?? 0,
      attendance_qr_url: formQr(session.attendance_url, { eventId: id, sessionId: session.id }),
      feedback_qr_url: formQr(session.feedback_url, { eventId: id, sessionId: session.id }),
    })),
  };
}

function sharedPreRegistrationUrl(roles, eventId) {
  const eventLinks = [];
  const legacyLinks = [];
  for (const { id, registration_url: link } of roles) {
    if (!link || !URL.canParse(link)) continue;
    const url = new URL(link);
    if (url.protocol !== 'https:' || url.searchParams.get('type') !== 'pre-registration' || url.searchParams.has('roleId')) continue;
    const path = url.pathname.replace(/\/$/, '');
    if (path.endsWith(`/${eventId}`)) {
      eventLinks.push(link);
    } else if (path.endsWith(`/${id}`)) {
      url.pathname = path.slice(0, -id.length) + eventId;
      legacyLinks.push(url.toString());
    }
  }
  return eventLinks.sort()[0] ?? legacyLinks.sort()[0] ?? null;
}

function formQr(link, context) {
  if (!link) return null;
  const fragmentStart = link.indexOf('#');
  const fragment = fragmentStart === -1 ? '' : link.slice(fragmentStart);
  const base = fragmentStart === -1 ? link : link.slice(0, fragmentStart);
  const queryStart = base.indexOf('?');
  const path = queryStart === -1 ? base : base.slice(0, queryStart);
  const pairs = queryStart === -1 ? [] : base.slice(queryStart + 1).split('&').filter(Boolean);
  const preserved = pairs.filter(pair => !Object.hasOwn(context, new URLSearchParams(pair).keys().next().value));
  return `${path}?${[...preserved, new URLSearchParams(context).toString()].join('&')}${fragment}`;
}

function validateUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.toString();
  } catch {
    // Return a consistent message for invalid URLs or unsupported schemes.
  }
  fail(400, 'Enter a public HTTPS web form URL.');
}

function formUrl(formId, type) {
  const base = process.env.ZAPROLL_WEBFORM_BASE_URL?.trim();
  if (!base) return null;
  let url;
  try {
    url = new URL(base);
  } catch {
    fail(503, 'The webform base URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    fail(503, 'The webform base URL must be an HTTPS URL without credentials, a query, or a fragment.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${formId}`;
  url.searchParams.set('type', type);
  return url.toString();
}

function confirmFormsIntegration(req) {
  const key = process.env.ZAPROLL_FORMS_API_KEY;
  if (!key) fail(503, 'The form integration is not configured.');
  const sent = Buffer.from(req.get('X-ZapRoll-Forms-Key') || '');
  const expected = Buffer.from(key);
  if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) fail(401, 'Invalid form integration key.');
}

router.param('id', (req, res, next, id) => {
  if (!uuidPattern.test(id)) return next(Object.assign(new Error('Invalid event ID.'), { statusCode: 400 }));
  next();
});

router.get('/forms/:formId', publicReadLimiter, async (req, res) => {
  const { formId } = req.params;
  const { type } = req.query;
  res.set('Cache-Control', 'no-store');
  if (!uuidPattern.test(formId)) fail(404, 'Form not found.');
  if (type === 'walk-in') {
    const event = await eventByIdWithWalkin(formId);
    res.json({ data: await walkinFormPayload(event) });
    return;
  }
  if (type === 'event-evaluation') {
    const event = await eventByIdWithEvaluation(formId);
    res.json({ data: eventEvaluationFormPayload(event) });
    return;
  }
  if (type === 'pre-registration') {
    let role = await result(db.from('event_roles').select('id,event_id,name,registration_capacity,registration_url,registration_template,required_fields')
      .eq('id', formId).maybeSingle());
    if (!role) {
      // Also allow fetching the shared event-wide pre-registration form using the event UUID
      const eventRoles = await result(db.from('event_roles').select('id,event_id,name,registration_capacity,registration_url,registration_template,required_fields')
        .eq('event_id', formId).not('registration_template', 'is', null).not('registration_url', 'is', null).order('name').limit(1));
      role = eventRoles?.[0] || null;
    }
    if (!role?.registration_template || !role.registration_url) fail(404, 'Form not found.');
    const event = await eventById(role.event_id);
    if (event.student_pre_registration_only && !isStudentRole(role)) fail(404, 'Form not found.');
    if (!preRegistrationOpen(event)) fail(410, 'Pre-registration is closed.');
    const baseForm = registrationForm(event, role);
    if (event.lifecycle === 'draft') {
      res.json({ data: baseForm });
      return;
    }
    const availability = await preRegistrationAvailability(event.id);
    const enrichedRole = applyRoleAvailability([role], availability.roles)[0];
    const full = isPreRegFull([enrichedRole], availability.sessions);
    res.json({ data: { ...baseForm, sessions: availability.sessions, full, acceptingRegistrations: !full } });
    return;
  }
  const form = sessionForms.get(type);
  if (!form) fail(404, 'Form not found.');
  const sessionQuery = (extra = '') => db.from('event_schedule').select(`event_id,title,${form.link},${form.template}${extra}`)
    .eq('id', formId).maybeSingle();
  const session = type === 'attendance'
    ? await selectSessions(override => sessionQuery(',checkin_opens_at,ends_at,walkins_open_at' + override))
    : await selectSessions(override => sessionQuery(override));
  const template = session?.[form.template];
  if (!template || !session[form.link]) fail(404, 'Form not found.');
  const event = await eventById(session.event_id);
  if (event.lifecycle === 'archived') fail(410, 'This form is closed.');
  if (event.event_mode !== 'scheduled' || event.lifecycle !== 'active') fail(404, 'Form not found.');
  if (type === 'evaluation' && session.feedback_open === false) {
    fail(410, 'Evaluation form is closed.');
  }
  if (type === 'attendance') {
    const now = Date.now();
    const open = session.attendance_open_override ?? (now >= Date.parse(session.checkin_opens_at) && now < Date.parse(session.ends_at));
    if (!open) {
      fail(410, 'Session check-in is closed.');
    }
  }
  res.json({ data: {
    id: formId, type, eventId: event.id, sessionId: formId,
    eventName: event.name, sessionTitle: session.title,
    title: template.title, pages: template.questions,
    ...(type === 'attendance' && event.id !== summitId && { walkinsOpenAt: session.walkins_open_at }),
    ...(type === 'attendance' && event.id === summitId && { registrationRequired: true }),
  } });
});

function preRegistrationOpen(event) {
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') return false;
  if (event.pre_reg_manual) return !!event.pre_reg_open;
  const now = Date.now();
  return event.lifecycle === 'active' && now >= Date.parse(event.registration_opens_at) &&
    now < Date.parse(event.pre_reg_deadline);
}

router.get('/:id/config', publicReadLimiter, async (req, res) => {
  if (req.query.form === 'walk-in') {
    res.set('Cache-Control', 'no-store');
    const event = await eventByIdWithWalkin(req.params.id);
    return res.json({ data: await walkinFormPayload(event) });
  }
  if (req.query.form === 'event-evaluation') {
    res.set('Cache-Control', 'no-store');
    const event = await eventByIdWithEvaluation(req.params.id);
    return res.json({ data: eventEvaluationFormPayload(event) });
  }
  const event = await eventById(req.params.id);
  const preRegForm = req.query.form === 'pre-registration';
  res.set('Cache-Control', 'no-store');
  if (event.event_mode !== 'scheduled' || (event.lifecycle === 'draft' && !preRegForm)) fail(404, 'Event not found.');
  if (event.lifecycle === 'archived') fail(410, 'This event is closed.');
  const open = preRegistrationOpen(event);
  const publicEvent = { ...event, pre_reg_open: open };
  if (preRegForm) {
    if (open && event.student_pre_registration_only) {
      const [role, availability] = await Promise.all([
        studentRegistrationRole(event.id),
        event.lifecycle === 'draft' ? Promise.resolve(null) : preRegistrationAvailability(event.id),
      ]);
      const { registration_template, ...student } = role;
      const roles = availability ? applyRoleAvailability([student], availability.roles) : [student];
      const form = registration_template && student.registration_url
        ? registrationForm(event, role) : null;
      if (!availability) {
        return res.json({ data: { event: publicEvent, roles, ...(form && { form }) } });
      }
      const full = isPreRegFull(roles, availability.sessions);
      return res.json({ data: {
        event: publicEvent, roles, sessions: availability.sessions, full, acceptingRegistrations: !full,
        ...(form && { form }),
      } });
    }
    if (open && event.id === summitId) {
      const summitConfig = await summitRegistrationConfig(event);
      return res.json({ data: { event: publicEvent, ...summitConfig } });
    }
    const [roleRows, availability] = open
      ? await Promise.all([
        result(db.from('event_roles').select(`${roleFields},registration_template`).eq('event_id', event.id).order('name')),
        event.lifecycle === 'draft' ? Promise.resolve(null) : preRegistrationAvailability(event.id),
      ])
      : [[], null];
    const rawRoles = roleRows.map(({ registration_template, ...role }) => role);
    const roles = availability ? applyRoleAvailability(rawRoles, availability.roles) : rawRoles;
    const firstWithTemplate = roleRows.find(r => r.registration_template && r.registration_url);
    const form = firstWithTemplate ? registrationForm(event, firstWithTemplate) : null;
    if (!availability) {
      return res.json({ data: { event: publicEvent, roles, ...(form && { form }) } });
    }
    const full = isPreRegFull(roles, availability.sessions);
    return res.json({ data: {
      event: publicEvent, roles, sessions: availability.sessions, full, acceptingRegistrations: !full,
      ...(form && { form }),
    } });
  }
  res.json({ data: { event: publicEvent, ...await eventConfiguration(event.id) } });
});

router.post('/:id/submissions/:action', async (req, res) => {
  confirmFormsIntegration(req);
  const { action, id } = req.params;
  if (!['pre-registration', 'attendance', 'feedback', 'walk-in', 'event-evaluation'].includes(action)) fail(404, 'Unknown submission type.');
  if (action === 'event-evaluation') {
    const response = await db.rpc('submit_event_evaluation', {
      p_event: id, p_data: req.body || {},
    });
    if (response.error?.code === 'PGRST202') fail(503, 'Event evaluation submission requires the latest database migration.');
    const data = await result(response);
    const event = await eventById(id);
    res.set('Cache-Control', 'no-store');
    return res.status(data.created ? 201 : 200).json({
      data: { ...data, event_name: event.name, timezone: event.timezone },
    });
  }
  const summitAttendance = action === 'attendance' && id.toLowerCase() === summitId;
  const { session_id: sessionId, session_ids: sessionIds, email, student_number: studentNumber, role_id: roleId, full_name: fullName, metadata, answers } = req.body || {};
  const studentCheckin = action === 'attendance' && studentNumber !== undefined;
  if (studentCheckin && (email !== undefined || !validStudentNumber(studentNumber))) {
    fail(400, 'Provide a valid student number by itself for student check-in.');
  }
  if (action !== 'pre-registration' && !uuidPattern.test(sessionId)) fail(400, 'Choose a valid session.');
  if (action === 'pre-registration') {
    if (sessionId !== undefined && sessionId !== null && !uuidPattern.test(sessionId)) {
      fail(400, 'Choose a valid session.');
    }
    if (sessionIds !== undefined && (!Array.isArray(sessionIds) || !sessionIds.length
      || sessionIds.some(value => typeof value !== 'string' || !uuidPattern.test(value)))) {
      fail(400, 'Choose valid sessions for this event.');
    }
  }
  if (!studentCheckin && typeof email !== 'string') fail(400, 'Provide the verified email.');
  if (action === 'walk-in') {
    if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 200) {
      fail(400, 'Enter your full name.');
    }
    let resolvedRoleId = roleId;
    let cleanedMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? { ...metadata } : {};
    if (id.toLowerCase() === summitId) {
      const category = typeof cleanedMetadata.participant_category === 'string' ? cleanedMetadata.participant_category.trim() : '';
      if (!summitParticipantCategories.includes(category)) fail(400, 'Choose a participant category.');
      const description = typeof cleanedMetadata.participant_category_other === 'string' ? cleanedMetadata.participant_category_other.trim() : '';
      if (category === 'Other' && (!description || description.length > 200)) fail(400, 'Describe your participant category.');
      const program = studentPrograms.find(name => `${name} Student` === category);
      cleanedMetadata.participant_category = category;
      if (program) {
        if (!validStudentNumber(cleanedMetadata.student_number)) fail(400, 'Enter a valid student number.');
        cleanedMetadata.student_program = program;
      } else {
        delete cleanedMetadata.student_number;
        delete cleanedMetadata.student_program;
      }
      if (category === 'Other') cleanedMetadata.participant_category_other = description;
      else delete cleanedMetadata.participant_category_other;
      if (!resolvedRoleId) {
        const roles = await result(db.from('event_roles').select(roleFields).eq('event_id', id));
        const matched = summitCategoryOptions(roles).find(option => option.value === category);
        if (matched) resolvedRoleId = matched.roleId;
      }
    } else if (cleanedMetadata.student_number !== undefined && !validStudentNumber(cleanedMetadata.student_number)) {
      fail(400, 'Enter a valid student number.');
    }
    if (!uuidPattern.test(resolvedRoleId || '')) fail(400, 'Choose a participant category for this event.');
    const response = await db.rpc('submit_scheduled_walkin', {
      p_event: id,
      p_session: sessionId,
      p_data: {
        email,
        full_name: fullName.trim(),
        role_id: resolvedRoleId,
        metadata: cleanedMetadata,
        ...(answers !== undefined && { answers }),
      },
    });
    if (response.error?.code === 'PGRST202') fail(503, 'Walk-in check-in requires the latest server update.');
    const data = await result(response);
    const [event, session] = await Promise.all([
      eventById(id),
      result(db.from('event_schedule').select('id,title,starts_at,venue:event_venues(name)').eq('event_id', id).eq('id', sessionId).maybeSingle()),
    ]);
    res.set('Cache-Control', 'no-store');
    return res.status(data.created ? 201 : 200).json({
      data: {
        ...data,
        event_name: event.name,
        timezone: event.timezone,
        session_title: session?.title,
        session_starts_at: session?.starts_at,
        venue_name: session?.venue?.name,
      },
    });
  }
  const registrationEvent = action === 'pre-registration' ? await eventById(id) : null;
  if (registrationEvent?.id === summitId && !registrationEvent.student_pre_registration_only) {
    if (!preRegistrationOpen(registrationEvent)) fail(410, 'Pre-registration is closed.');
    if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 200) fail(400, 'Enter your full name.');
    const category = typeof metadata?.participant_category === 'string' ? metadata.participant_category.trim() : '';
    if (!summitParticipantCategories.includes(category)) fail(400, 'Choose a participant category.');
    const description = typeof metadata.participant_category_other === 'string' ? metadata.participant_category_other.trim() : '';
    if (category === 'Other' && (!description || description.length > 200)) fail(400, 'Describe your participant category.');
    const program = studentPrograms.find(name => `${name} Student` === category);
    const cleanedMetadata = { ...metadata, participant_category: category };
    if (program) {
      if (!validStudentNumber(metadata.student_number)) fail(400, 'Enter a valid student number.');
      cleanedMetadata.student_program = program;
    } else {
      delete cleanedMetadata.student_number;
      delete cleanedMetadata.student_program;
    }
    if (category === 'Other') cleanedMetadata.participant_category_other = description;
    else delete cleanedMetadata.participant_category_other;
    const response = await db.rpc('submit_summit_custom_registration', {
      p_event: id, p_data: { email, full_name: fullName, role_id: roleId, metadata: cleanedMetadata },
    });
    if (response.error?.code === 'PGRST202') fail(503, 'Custom Summit registration is temporarily unavailable.');
    const data = await result(response);
    res.set('Cache-Control', 'no-store');
    return res.status(data.created ? 201 : 200).json({ data: { ...data, event_name: registrationEvent.name, timezone: registrationEvent.timezone } });
  }
  if (!studentCheckin && action !== 'feedback' && metadata?.student_number !== undefined && !validStudentNumber(metadata.student_number)) {
    fail(400, 'Enter a valid student number.');
  }
  let registrationRoleId = roleId;
  if (registrationEvent?.student_pre_registration_only) {
    if (!preRegistrationOpen(registrationEvent)) fail(410, 'Pre-registration is closed.');
    const student = await studentRegistrationRole(id);
    if (roleId !== undefined && roleId !== student.id) fail(400, 'Pre-registration is for students.');
    registrationRoleId = student.id;
  }
  if (action === 'feedback') {
    const feedbackSession = await db.from('event_schedule').select('id,feedback_open').eq('event_id', id).eq('id', sessionId).maybeSingle();
    if (!feedbackSession.error && feedbackSession.data?.feedback_open === false) {
      fail(410, 'Evaluation form is closed.');
    }
  }
  const withAttendanceAnswers = action === 'attendance' && answers !== undefined;
  const rpc = studentCheckin ? 'submit_scheduled_student_attendance'
    : withAttendanceAnswers ? 'submit_scheduled_attendance' : 'submit_scheduled_event';
  const submission = studentCheckin ? { student_number: studentNumber, ...(answers !== undefined && { answers }) }
    : summitAttendance ? { email, answers }
      : { email, role_id: registrationRoleId, full_name: fullName, metadata, answers, ...(sessionIds !== undefined && { session_ids: sessionIds }) };
  const data = summitAttendance ? await submitSummitAttendance(id, sessionId, submission) : await result(db.rpc(rpc, {
    p_event: id, p_session: sessionId || null,
    ...(rpc === 'submit_scheduled_event' && { p_action: action }),
    p_data: submission,
  }));
  const event = registrationEvent || await eventById(id);
  const session = sessionId && await result(db.from('event_schedule')
    .select('id,title,starts_at,venue:event_venues(name)').eq('event_id', id).eq('id', sessionId).maybeSingle());
  res.set('Cache-Control', 'no-store');
  res.status(data.created ? 201 : 200).json({
    data: { ...data, event_name: event.name, timezone: event.timezone, session_title: session?.title,
      session_starts_at: session?.starts_at, venue_name: session?.venue?.name },
  });
});

function validStudentNumber(value) {
  return typeof value === 'string' && value.length <= 128
    && /^[a-z\d][a-z\d-]{0,63}$/i.test(value.replace(/\s/g, '').replace(/[‐‑‒–—−]/g, '-'));
}

async function submitSummitAttendance(eventId, sessionId, data) {
  const response = await db.rpc('submit_summit_session_attendance', {
    p_event: eventId, p_session: sessionId, p_data: data,
  });
  if (response.error?.code === 'PGRST202') fail(503, 'Session check-in is temporarily unavailable.');
  return result(response);
}

const attemptsByAddress = new Map();
let attemptWindow = 0;

router.route('/:id/student-checkin')
  .all(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (req.params.id.toLowerCase() !== summitId) fail(404, 'Check-in page not found.');
    const event = await eventById(req.params.id, eventFields);
    if (event.event_mode !== 'scheduled' || event.lifecycle !== 'active') {
      return res.status(410).send(renderStudentCheckin(event.name, { closed: true }));
    }
    res.locals.event = event;
    next();
  })
  .get((req, res) => res.send(renderStudentCheckin(res.locals.event.name)))
  .post(async (req, res) => {
    const { event } = res.locals;
    const studentNumber = req.body?.student_number;
    if (!validStudentNumber(studentNumber)) {
      return res.status(400).send(renderStudentCheckin(event.name, { error: 'Enter a valid student number.' }));
    }
    const currentWindow = Math.floor(Date.now() / 60000);
    if (currentWindow !== attemptWindow) {
      attemptsByAddress.clear();
      attemptWindow = currentWindow;
    }
    const address = (process.env.VERCEL && req.get('x-vercel-forwarded-for')) || req.ip;
    const attempts = (attemptsByAddress.get(address) || 0) + 1;
    attemptsByAddress.set(address, attempts);
    if (attempts > 120) {
      res.set('Retry-After', String(60 - Math.floor(Date.now() / 1000) % 60));
      return res.status(429).send(renderStudentCheckin(event.name, { error: 'Please try again in a minute or ask the check-in desk for help.' }));
    }

    try {
      const receipt = await result(db.rpc('submit_central_student_attendance', {
        p_event: event.id,
        p_student_number: studentNumber,
      }));
      return res.status(receipt.created ? 201 : 200).send(renderStudentCheckin(event.name, { receipt }));
    } catch (error) {
      if (![400, 404, 409, 410].includes(error.statusCode)) {
        console.error('Central student check-in failed', error.code || error.statusCode || 'unknown');
        return res.status(503).send(renderStudentCheckin(event.name, { error: 'Check-in is temporarily unavailable. Try again or ask the check-in desk for help.' }));
      }
      return res.status(error.statusCode).send(renderStudentCheckin(event.name, { error: error.message }));
    }
  });

const ADMIN_CACHE_TTL_MS = 60_000;
const verifiedAdminCache = new Map();

router.use(auth, async (req, res, next) => {
  const useCache = process.env.NODE_ENV !== 'test';
  const cachedExp = useCache ? verifiedAdminCache.get(req.user.id) : 0;
  if (!cachedExp || cachedExp <= Date.now()) {
    const profile = await result(db.from('admin_profiles').select('id').eq('id', req.user.id).maybeSingle());
    if (!profile) fail(403, 'An admin profile is required.');
    if (useCache) verifiedAdminCache.set(req.user.id, Date.now() + ADMIN_CACHE_TTL_MS);
  }
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/:id/sessions/:sessionId/staff-checkin', async (req, res) => {
  const { id, sessionId } = req.params;
  if (id.toLowerCase() !== summitId) fail(404, 'Staff check-in is unavailable for this event.');
  if (!uuidPattern.test(sessionId)) fail(400, 'Choose a valid session.');
  const { student_number: studentNumber, email } = req.body ?? {};
  if (studentNumber !== undefined ? email !== undefined || !validStudentNumber(studentNumber)
    : typeof email !== 'string' || !email.trim() || email.trim().length > 254) {
    fail(400, 'Enter the participant’s student number or registration email.');
  }
  const data = await submitSummitAttendance(id, sessionId,
    studentNumber !== undefined ? { student_number: studentNumber } : { email: email.trim() });
  res.status(data.created ? 201 : 200).json({ data });
});

router.get('/', async (req, res) => {
  const events = await result(db.from('events').select(eventFields).order('event_date', { ascending: false }));
  res.json({ data: events });
});

router.post('/', async (req, res) => {
  const { id, name, event_date: date, timezone = 'Asia/Manila' } = req.body || {};
  if (!uuidPattern.test(id) || typeof name !== 'string' || !name.trim() || name.length > 120) {
    fail(400, 'Provide a request ID and an event name.');
  }
  const saved = await result(db.rpc('manage_scheduled_event', {
    p_event: id, p_admin: req.user.id, p_action: 'create',
    p_data: { name: name.trim(), event_date: date, timezone },
  }));
  res.status(201).json({ data: saved });
});

function extractEvaluationActivities(template) {
  const activities = [];
  const seen = new Set();
  const pages = Array.isArray(template?.questions) ? template.questions : [];
  for (const page of pages) {
    const items = Array.isArray(page?.questions) ? page.questions : [page];
    for (const q of items) {
      if (!q || typeof q !== 'object' || !Array.isArray(q.options)) continue;
      if (!/(activity|seminar|session)/i.test(String(q.id || ''))) continue;
      for (const opt of q.options) {
        const clean = typeof opt === 'string' ? opt.trim() : '';
        if (clean && !seen.has(clean.toLowerCase())) {
          seen.add(clean.toLowerCase());
          activities.push(clean);
        }
      }
    }
  }
  return activities;
}

router.get('/:id', async (req, res) => {
  const id = req.params.id;
  let response = await db.from('events').select(`${eventRegistrationFields},shared_venue_capacity,walkin_open,evaluation_open,evaluation_template`).eq('id', id).maybeSingle();
  if (response.error?.code === '42703' && (response.error.message.includes('evaluation_open') || response.error.message.includes('evaluation_template'))) {
    response = await db.from('events').select(`${eventRegistrationFields},shared_venue_capacity,walkin_open`).eq('id', id).maybeSingle();
  }
  if (response.error?.code === '42703' && response.error.message.includes('walkin_open')) {
    response = await db.from('events').select(`${eventRegistrationFields},shared_venue_capacity`).eq('id', id).maybeSingle();
  }
  const rawEvent = response.error?.code === '42703' && response.error.message.includes('shared_venue_capacity')
    ? await eventById(id) : await result(response);
  if (!rawEvent) fail(404, 'Event not found.');
  const { evaluation_template: evalTemplate, ...event } = rawEvent;
  const effectiveEvalTemplate = evalTemplate || (event.id === summitId ? summitEvaluationTemplate : null);
  const evaluationActivities = extractEvaluationActivities(effectiveEvalTemplate);
  res.json({ data: {
    event,
    ...await eventConfiguration(event.id, true),
    ...(evaluationActivities.length > 0 && { evaluation_activities: evaluationActivities }),
    ...(event.id === summitId && {
      google_forms_registration_url: summitGoogleForm,
      registration_categories: summitParticipantCategories,
    }),
  } });
});

const questionTypes = new Set(['rating', 'text', 'choice', 'checkbox', 'likert', 'privacy', 'signature', 'header']);

function validShowIf(showIf) {
  if (showIf === undefined) return true;
  if (!showIf || typeof showIf !== 'object' || Array.isArray(showIf)) return false;
  if (Array.isArray(showIf.anyOf)) {
    return showIf.anyOf.length > 0 && showIf.anyOf.every(validShowIf);
  }
  if (typeof showIf.questionId !== 'string' || !showIf.questionId.trim()) return false;
  if (typeof showIf.equals === 'string' && showIf.equals.trim().length > 0) return true;
  if (Array.isArray(showIf.in) && showIf.in.length > 0 && showIf.in.every(v => typeof v === 'string' && v.trim().length > 0)) return true;
  return false;
}

function readFormTemplate(body) {
  const { title, questions } = body || {};
  if (typeof title !== 'string' || !Array.isArray(questions) || !questions.length || questions.some(page =>
    typeof page?.id !== 'string' || typeof page.title !== 'string' || typeof page.description !== 'string' ||
    !validShowIf(page.showIf) ||
    !Array.isArray(page.questions) || page.questions.some(question =>
      typeof question?.id !== 'string' || !questionTypes.has(question.type) || typeof question.label !== 'string' ||
      typeof question.required !== 'boolean' || !Array.isArray(question.statements) || !validShowIf(question.showIf)
    )
  )) fail(400, 'Enter a valid form template.');
  return { title, questions };
}

router.get('/:id/roles/:roleId/pre-registration-template', async (req, res) => {
  const { id, roleId } = req.params;
  if (!uuidPattern.test(roleId)) fail(400, 'Choose a role for this event.');
  const role = await result(db.from('event_roles').select('registration_template')
    .eq('event_id', id).eq('id', roleId).maybeSingle());
  if (!role) fail(404, 'Role not found for this event.');
  res.json({ data: role.registration_template });
});

router.post('/:id/roles/:roleId/pre-registration-template', async (req, res) => {
  const { id, roleId } = req.params;
  if (!uuidPattern.test(roleId)) fail(400, 'Choose a role for this event.');
  const template = readFormTemplate(req.body);
  const update = { registration_template: template };
  const event = await eventById(id);
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited here.');
  const roles = await result(db.from('event_roles').select('id,registration_url').eq('event_id', id));
  if (!roles.some(r => r.id === roleId)) fail(404, 'Role not found for this event.');
  const url = sharedPreRegistrationUrl(roles, id) || formUrl(id, 'pre-registration');
  if (url) update.registration_url = url;
  // Apply the unified pre-registration form template and shared link to all roles in this event
  await result(db.from('event_roles').update(update).eq('event_id', id));
  sectionKeysCache.delete(id);
  res.json({ data: { ...template, formId: roleId, type: 'pre-registration', url, shared: !!url, appliedToAllRoles: true } });
});

function formatSessionDate(iso, timezone) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function formatSessionTime(startsAt, endsAt, timezone) {
  if (!startsAt) return '';
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'Asia/Manila', hour: 'numeric', minute: '2-digit',
    });
    const start = fmt.format(new Date(startsAt));
    return endsAt ? `${start} – ${fmt.format(new Date(endsAt))}` : start;
  } catch {
    return '';
  }
}

function resolveTemplatePlaceholders(template, context) {
  const tokens = {
    session_title: context.sessionTitle || '',
    venue: context.venue || '',
    event_name: context.eventName || '',
    session_date: formatSessionDate(context.startsAt, context.timezone),
    session_time: formatSessionTime(context.startsAt, context.endsAt, context.timezone),
  };
  const replace = text => (typeof text === 'string'
    ? text.replace(/\{\{\s*(session_title|venue|event_name|session_date|session_time)\s*\}\}/gi, (_, key) => tokens[key.toLowerCase()] ?? '')
    : text);
  return {
    ...template,
    title: replace(template.title),
    questions: template.questions.map(page => ({
      ...page,
      title: replace(page.title),
      description: replace(page.description),
      questions: page.questions.map(question => ({
        ...question,
        label: replace(question.label),
        ...(Array.isArray(question.options) && { options: question.options.map(replace) }),
      })),
    })),
  };
}

async function syncUnifiedAttendanceTemplates(event, masterTemplate, targetSessionId = null) {
  let sessionQuery = db.from('event_schedule')
    .select('id,title,venue_id,starts_at,ends_at,attendance_url')
    .eq('event_id', event.id);
  if (targetSessionId) sessionQuery = sessionQuery.eq('id', targetSessionId);
  const [sessions, venues] = await Promise.all([
    result(sessionQuery.order('starts_at')),
    result(db.from('event_venues').select('id,name').eq('event_id', event.id)),
  ]);
  const venueNames = new Map(venues.map(v => [v.id, v.name]));
  await Promise.all(sessions.map(session => {
    const resolved = resolveTemplatePlaceholders(masterTemplate, {
      eventName: event.name,
      sessionTitle: session.title,
      venue: venueNames.get(session.venue_id) || '',
      startsAt: session.starts_at,
      endsAt: session.ends_at,
      timezone: event.timezone,
    });
    const url = session.attendance_url || formUrl(session.id, 'attendance');
    const update = { attendance_template: resolved, ...(url && { attendance_url: url }) };
    return result(db.from('event_schedule').update(update).eq('event_id', event.id).eq('id', session.id));
  }));
  return sessions.length;
}

router.get('/:id/attendance-template', async (req, res) => {
  const { id } = req.params;
  const eventRes = await db.from('events').select('id,attendance_template').eq('id', id).maybeSingle();
  let master = null;
  if (eventRes.error?.code === '42703' && eventRes.error.message.includes('attendance_template')) {
    await eventById(id);
  } else {
    const event = await result(eventRes);
    if (!event) fail(404, 'Event not found.');
    master = event.attendance_template ?? null;
  }
  if (!master) {
    const sessions = await result(db.from('event_schedule').select('attendance_template')
      .eq('event_id', id).order('starts_at'));
    master = sessions.find(s => s.attendance_template)?.attendance_template ?? null;
  }
  res.json({ data: master });
});

router.post('/:id/attendance-template', async (req, res) => {
  const { id } = req.params;
  const template = readFormTemplate(req.body);
  const event = await eventById(id);
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited here.');
  const masterSave = await db.from('events').update({ attendance_template: template }).eq('id', id);
  if (masterSave.error && !(masterSave.error.code === '42703' && masterSave.error.message.includes('attendance_template'))) {
    await result(Promise.resolve(masterSave));
  }
  const sessionCount = await syncUnifiedAttendanceTemplates(event, template);
  res.json({ data: { ...template, type: 'attendance', url: null, appliedToAllSessions: true, sessionCount } });
});

router.get('/:id/walkin-template', async (req, res) => {
  const { id } = req.params;
  const eventRes = await db.from('events').select('id,walkin_template').eq('id', id).maybeSingle();
  if (eventRes.error?.code === '42703' && eventRes.error.message.includes('walkin_template')) {
    await eventById(id);
    return res.json({ data: null });
  }
  const event = await result(eventRes);
  if (!event) fail(404, 'Event not found.');
  res.json({ data: event.walkin_template ?? null });
});

router.post('/:id/walkin-template', async (req, res) => {
  const { id } = req.params;
  const template = readFormTemplate(req.body);
  const event = await eventById(id);
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited here.');
  const saved = await db.from('events').update({ walkin_template: template }).eq('id', id).select('walkin_template').maybeSingle();
  if (saved.error?.code === '42703' && saved.error.message.includes('walkin_template')) {
    fail(503, 'Walk-in form builder requires the latest database migration.');
  }
  await result(Promise.resolve(saved));
  const [roles, sessions] = await Promise.all([
    result(db.from('event_roles').select('id,registration_url').eq('event_id', id)),
    result(db.from('event_schedule').select('id,attendance_url,feedback_url').eq('event_id', id)),
  ]);
  const url = deriveWalkinUrl(id, roles, sessions);
  res.json({ data: { ...template, formId: id, type: 'walk-in', url } });
});

router.get('/:id/evaluation-template', async (req, res) => {
  const { id } = req.params;
  const eventRes = await db.from('events').select('id,evaluation_template').eq('id', id).maybeSingle();
  if (eventRes.error?.code === '42703' && eventRes.error.message.includes('evaluation_template')) {
    await eventById(id);
    return res.json({ data: id.toLowerCase() === summitId ? summitEvaluationTemplate : null });
  }
  const event = await result(eventRes);
  if (!event) fail(404, 'Event not found.');
  res.json({ data: event.evaluation_template ?? (id.toLowerCase() === summitId ? summitEvaluationTemplate : null) });
});

router.post('/:id/evaluation-template', async (req, res) => {
  const { id } = req.params;
  const template = readFormTemplate(req.body);
  const event = await eventById(id);
  if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited here.');
  const saved = await db.from('events').update({ evaluation_template: template }).eq('id', id).select('evaluation_template').maybeSingle();
  if (saved.error?.code === '42703' && saved.error.message.includes('evaluation_template')) {
    fail(503, 'Event evaluation form builder requires the latest database migration.');
  }
  await result(Promise.resolve(saved));
  const [roles, sessions] = await Promise.all([
    result(db.from('event_roles').select('id,registration_url').eq('event_id', id)),
    result(db.from('event_schedule').select('id,attendance_url,feedback_url').eq('event_id', id)),
  ]);
  const url = deriveEvaluationUrl(id, roles, sessions);
  res.json({ data: { ...template, formId: id, type: 'event-evaluation', url } });
});

for (const [type, form] of sessionForms) {
  const route = router.route(`/:id/sessions/:sessionId/${type}-template`);
  route.get(async (req, res) => {
    const { id, sessionId } = req.params;
    if (!uuidPattern.test(sessionId)) fail(400, 'Choose a session for this event.');
    const session = await result(db.from('event_schedule').select(form.template)
      .eq('event_id', id).eq('id', sessionId).maybeSingle());
    if (!session) fail(404, 'Session not found for this event.');
    res.json({ data: session[form.template] });
  });
  route.post(async (req, res) => {
    const { id, sessionId } = req.params;
    if (!uuidPattern.test(sessionId)) fail(400, 'Choose a session for this event.');
    const url = formUrl(sessionId, type);
    const update = { [form.template]: readFormTemplate(req.body) };
    if (url) update[form.link] = url;
    const session = await result(db.from('event_schedule').update(update)
      .eq('event_id', id).eq('id', sessionId).select(form.template).maybeSingle());
    if (!session) fail(404, 'Session not found for this event.');
    res.json({ data: { ...session[form.template], formId: sessionId, type, url } });
  });
}

async function countRows(query) {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

router.get('/:id/dashboard', async (req, res) => {
  const event = await eventById(req.params.id, 'id,event_mode');
  if (event.event_mode !== 'scheduled') fail(409, 'Use the historical analytics for this event.');
  const id = event.id;
  const forEvent = table => db.from(table).select('id', { count: 'exact', head: true }).eq('event_id', id);
  const [roleRows, sessions, preRegistered, participants, attendance, sessionFeedback, eventFeedback, recent, checkinPeople] = await Promise.all([
    result(db.from('event_roles').select('id,name,participants:event_participants(count)').eq('event_id', id).order('name')),
    result(db.from('event_schedule').select('id,title,starts_at,capacity,venue:event_venues(name),checkins:event_checkins(count),reservations:event_session_registrations(count)')
      .eq('event_id', id).order('starts_at')).catch(async err => {
        if (err?.code === 'PGRST200' || err?.code === '42P01') {
          return result(db.from('event_schedule').select('id,title,starts_at,capacity,venue:event_venues(name),checkins:event_checkins(count)')
            .eq('event_id', id).order('starts_at'));
        }
        throw err;
      }),
    countRows(forEvent('event_participants').eq('source', 'pre-reg')),
    countRows(forEvent('event_participants')),
    countRows(forEvent('event_checkins')),
    countRows(forEvent('event_session_feedback')),
    countRows(forEvent('event_evaluation_responses')).catch(() => 0),
    result(db.from('event_checkins').select('id,checked_in_at,participant:event_participants(full_name,role_id)')
      .eq('event_id', id).order('checked_in_at', { ascending: false }).limit(10)),
    readEventRows('event_checkins', 'id,participant_id', id).catch(() => []),
  ]);
  const feedback = sessionFeedback + eventFeedback;
  const roles = roleRows.map(role => ({ id: role.id, name: role.name, count: role.participants?.[0]?.count ?? 0 }));
  const sessionCounts = sessions.map(session => ({
    id: session.id, title: session.title, venue: session.venue?.name,
    startsAt: session.starts_at, capacity: session.capacity,
    count: session.checkins?.[0]?.count ?? 0,
    reserved: session.reservations?.[0]?.count ?? 0,
  }));
  const reservedSeats = sessionCounts.reduce((total, session) => total + session.reserved, 0);
  const distinctIds = new Set(checkinPeople.map(row => row.participant_id).filter(Boolean));
  const uniqueAttendees = distinctIds.size > 0 ? distinctIds.size : attendance;
  const roleNames = new Map(roles.map(role => [role.id, role.name]));
  res.json({ data: {
    preRegistered, participants, attendance, uniqueAttendees, reservedSeats, feedback, roles, sessions: sessionCounts,
    recent: recent.map(row => ({
      id: row.id, checkedInAt: row.checked_in_at,
      name: row.participant?.full_name || 'Participant', role: roleNames.get(row.participant?.role_id) || 'Participant',
    })),
  } });
});

router.get('/:id/feedback-analytics', async (req, res) => {
  const event = await eventById(req.params.id, 'id,name,event_mode,timezone');
  if (event.event_mode !== 'scheduled') fail(409, 'Use the historical analytics for this event.');
  const id = event.id;
  const [sessions, roles, feedbackRows, participants, eventEvalRes, eventEvalRows] = await Promise.all([
    result(db.from('event_schedule')
      .select('id,title,starts_at,venue:event_venues(name),feedback_template')
      .eq('event_id', id)
      .order('starts_at')),
    result(db.from('event_roles').select('id,name').eq('event_id', id)),
    readEventRows('event_session_feedback', 'id,participant_id,session_id,submitted_at,answers', id),
    readEventRows('event_participants', 'id,full_name,email,role_id', id),
    Promise.resolve(db.from('events').select('evaluation_template').eq('id', id).maybeSingle()).catch(() => ({ data: null })),
    readEventRows('event_evaluation_responses', 'id,full_name,student_number,program_section,selected_day,selected_activity,evaluation_track,submitted_at,answers', id).catch(() => []),
  ]);
  const eventEvalTemplate = eventEvalRes?.data?.evaluation_template
    || (id.toLowerCase() === summitId ? summitEvaluationTemplate : null);
  const roleById = new Map(roles.map(role => [role.id, role.name]));
  const personById = new Map(participants.map(person => [person.id, person]));
  const countsBySession = new Map();
  for (const row of feedbackRows) {
    countsBySession.set(row.session_id, (countsBySession.get(row.session_id) || 0) + 1);
  }
  const sessionResponses = feedbackRows.map(row => {
    const person = personById.get(row.participant_id);
    return {
      id: row.id,
      sessionId: row.session_id,
      submittedAt: row.submitted_at,
      fullName: person?.full_name || 'Anonymous',
      email: person?.email || '',
      role: person ? (roleById.get(person.role_id) || 'Participant') : 'Participant',
      answers: row.answers && typeof row.answers === 'object' ? row.answers : {},
    };
  });
  const eventResponses = eventEvalRows.map(row => ({
    id: row.id,
    sessionId: '__event__',
    submittedAt: row.submitted_at,
    fullName: row.full_name || 'Anonymous',
    email: row.student_number || '',
    role: row.program_section || 'Participant',
    answers: {
      ...(row.answers && typeof row.answers === 'object' ? row.answers : {}),
      ...(row.selected_day && { evaluation_day: row.selected_day }),
      ...(row.selected_activity && { selected_activity: row.selected_activity }),
    },
  }));
  const responses = [...sessionResponses, ...eventResponses]
    .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''));

  const mappedSessions = sessions.map(session => ({
    id: session.id,
    title: session.title,
    startsAt: session.starts_at,
    venue: session.venue?.name || '',
    feedbackTemplate: session.feedback_template || null,
    responseCount: countsBySession.get(session.id) || 0,
  }));
  if (eventEvalTemplate || eventResponses.length > 0) {
    mappedSessions.unshift({
      id: '__event__',
      title: eventEvalTemplate?.title || 'Whole Event Evaluation',
      startsAt: '',
      venue: 'Whole Event',
      feedbackTemplate: eventEvalTemplate,
      responseCount: eventResponses.length,
    });
  }

  res.json({
    data: {
      event: { id: event.id, name: event.name, timezone: event.timezone },
      sessions: mappedSessions,
      responses,
    },
  });
});

router.post('/:id/actions/:action', async (req, res) => {
  const { id, action } = req.params;
  if (!['archive', 'publish', 'settings', 'role', 'venue', 'session', 'feedback-link', 'feedback-status', 'evaluation-status', 'pre-reg-status', 'attendance-status', 'walkin-status', 'enable-registration-categories'].includes(action)) fail(404, 'Unknown event action.');
  const data = { ...req.body };
  if (action === 'evaluation-status') {
    if (typeof data.open !== 'boolean') {
      fail(400, 'Set event evaluation form to open or closed.');
    }
    const response = await db.rpc('set_scheduled_evaluation_open', {
      p_event: id, p_open: data.open,
    });
    if (response.error?.code === 'PGRST202') fail(503, 'Event evaluation toggle requires the latest database migration.');
    return res.json({ data: await result(response) });
  }
  if (action === 'feedback-status') {
    if (!uuidPattern.test(data.session_id || '')) fail(400, 'Choose a valid session.');
    if (typeof data.open !== 'boolean') fail(400, 'Set evaluation form to open or closed.');
    const event = await eventById(id);
    if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited.');
    const saved = await db.from('event_schedule')
      .update({ feedback_open: data.open })
      .eq('event_id', id)
      .eq('id', data.session_id)
      .select('id,feedback_open')
      .maybeSingle();
    if (saved.error?.code === '42703' && saved.error.message.includes('feedback_open')) {
      fail(503, 'Evaluation form toggle requires the latest database migration.');
    }
    const row = await result(Promise.resolve(saved));
    if (!row) fail(404, 'Session not found for this event.');
    return res.json({ data: row });
  }
  if (action === 'walkin-status') {
    if (typeof data.open !== 'boolean') {
      fail(400, 'Set walk-in check-in to open or closed.');
    }
    const response = await db.rpc('set_scheduled_walkin_open', {
      p_event: id, p_open: data.open,
    });
    if (response.error?.code === 'PGRST202') fail(503, 'Walk-in check-in toggle requires the latest server update.');
    return res.json({ data: await result(response) });
  }
  if (action === 'enable-registration-categories') {
    if (id.toLowerCase() !== summitId) fail(404, 'This setting is unavailable for the event.');
    const event = await eventById(id);
    if (event.event_mode !== 'scheduled' || event.lifecycle === 'archived') fail(409, 'This event cannot be edited.');
    const roles = await result(db.from('event_roles').select('id,name').eq('event_id', id));
    if (summitCategoryOptions(roles).length !== summitParticipantCategories.length) {
      fail(409, 'Set up the Student, CCS Faculty Member, Alumni, and Other roles first.');
    }
    const saved = await result(db.from('events').update({ student_pre_registration_only: false })
      .eq('id', id).select(eventRegistrationFields).maybeSingle());
    return res.json({ data: saved });
  }
  if (action === 'attendance-status') {
    if (!uuidPattern.test(data.id) || ![true, false, null].includes(data.open)) {
      fail(400, 'Choose a session and set attendance to open, closed, or scheduled.');
    }
    const saved = await result(db.rpc('set_scheduled_attendance_override', {
      p_event: id, p_session: data.id, p_open: data.open,
    }));
    return res.json({ data: saved });
  }
  if (action === 'settings' && (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 120)) {
    fail(400, 'Enter an event name.');
  }
  if (action === 'role') data.registration_url = validateUrl(data.registration_url);
  if (action === 'session') {
    data.attendance_url = validateUrl(data.attendance_url);
    data.feedback_url = validateUrl(data.feedback_url);
  }
  if (action === 'feedback-link') {
    if (!uuidPattern.test(data.id)) fail(400, 'Choose a session for this event.');
    const saved = await result(db.from('event_schedule').update({ feedback_url: validateUrl(data.feedback_url) })
      .eq('event_id', id).eq('id', data.id).select('id,feedback_url').maybeSingle());
    if (!saved) fail(404, 'Session not found for this event.');
    return res.json({ data: saved });
  }
  if (action === 'venue' && data.affected_sessions !== undefined) {
    if (!uuidPattern.test(data.id) || !data.affected_sessions || typeof data.affected_sessions !== 'object'
      || Array.isArray(data.affected_sessions) || !Object.keys(data.affected_sessions).length) {
      fail(400, 'Review the linked sessions before saving the venue.');
    }
    const response = await db.rpc('resize_student_event_venue', { p_event: id, p_admin: req.user.id, p_data: data });
    if (response.error?.code === 'PGRST202') fail(503, 'Saving a venue with its sessions requires the latest server update.');
    return res.json({ data: await result(response) });
  }
  const saved = await result(db.rpc('manage_scheduled_event', {
    p_event: id, p_admin: req.user.id, p_action: action, p_data: data,
  }));
  if ((action === 'session' || action === 'venue') && saved) {
    const eventRes = await db.from('events').select('id,name,timezone,attendance_template').eq('id', id).maybeSingle();
    if (!eventRes.error && eventRes.data?.attendance_template) {
      await syncUnifiedAttendanceTemplates(
        eventRes.data,
        eventRes.data.attendance_template,
        action === 'session' ? saved.id : null,
      ).catch(() => {});
    }
  }
  res.json({ data: saved });
});

async function readEventRows(table, columns, eventId, applyFilter, orderCol = 'id') {
  const pageSize = 1000;
  const rows = [];
  let cursor;
  for (;;) {
    let query = db.from(table).select(columns).eq('event_id', eventId);
    if (applyFilter) query = applyFilter(query);
    query = query.order(orderCol).limit(pageSize);
    if (cursor) query = query.gt(orderCol, cursor);
    const page = await result(query);
    rows.push(...page);
    if (page.length < pageSize) return rows;
    cursor = page.at(-1)[orderCol];
  }
}

router.get('/:id/registration-import', async (req, res) => {
  if (req.params.id.toLowerCase() !== summitId) fail(404, 'Import not found.');
  const path = 'metadata->>google_forms_imported_at';
  const latest = await result(db.from('event_participants').select(`imported_at:${path}`)
    .eq('event_id', summitId).order(path, { ascending: false, nullsFirst: false }).limit(1).maybeSingle());
  const lastImportedAt = latest?.imported_at;
  res.json({ data: { lastImportedAt: Number.isFinite(Date.parse(lastImportedAt)) ? lastImportedAt : null } });
});

router.post('/:id/registration-import/:mode', express.raw({ type: workbookType, limit: '3mb', inflate: false }), async (req, res) => {
  const { id, mode } = req.params;
  if (id.toLowerCase() !== summitId || !['preview', 'apply'].includes(mode)) fail(404, 'Import not found.');
  if (!req.is(workbookType)) fail(415, 'Upload a Google Forms .xlsx workbook.');
  const timeZone = req.query.timeZone;
  if (typeof timeZone !== 'string' || !/^[A-Za-z0-9_+/-]{1,64}$/.test(timeZone)) {
    fail(400, 'Choose the time zone used by the Google response sheet.');
  }
  const workbook = await parseSummitWorkbook(req.body);
  const workbookDigest = createHash('sha256').update(req.body).update('\0').update(timeZone).digest('hex');
  const providedToken = req.get('X-ZapRoll-Import-Preview');
  const correctionRows = req.get('X-ZapRoll-Import-Corrections') ?? '';
  if (mode === 'apply' && !/^[a-f0-9]{64}\.[a-f0-9]{32}$/.test(providedToken ?? '')) {
    fail(400, 'Preview the workbook before applying the import.');
  }
  if (mode === 'apply' && !providedToken.startsWith(`${workbookDigest}.`)) {
    fail(409, 'The workbook or time zone has changed. Preview the import again.');
  }
  if (correctionRows && !/^\d{1,7}(,\d{1,7})*$/.test(correctionRows)) {
    fail(400, 'Choose corrections from the current preview.');
  }

  const response = await db.rpc('import_summit_google_forms', {
    p_event: id, p_admin: req.user.id, p_rows: workbook.records, p_timezone: timeZone,
    ...(mode === 'apply' && {
      p_preview_token: providedToken.split('.')[1],
      p_correction_rows: correctionRows ? [...new Set(correctionRows.split(',').map(Number))] : [],
    }),
  });
  if (response.error?.code === 'PGRST202') fail(503, 'Apply the Summit Excel import migration before using the importer.');
  const plan = await result(response);
  const decisions = new Map(plan.rows.map(row => [row.rowNumber, row]));
  const rows = workbook.rows.map(row => ({ ...row, ...decisions.get(row.rowNumber) }));
  const totals = { ready: 0, correction: 0, skip: 0, review: 0 };
  for (const row of rows) totals[row.status]++;
  res.set('Cache-Control', 'no-store');
  res.json({ data: {
    rows, totals, applied: plan.applied, appliedRows: plan.appliedRows, appliedAt: plan.appliedAt,
    previewToken: `${workbookDigest}.${plan.previewToken}`,
  } });
});

const participantSearchStatuses = new Set(['all', 'checked-in', 'pre-reg', 'walk-in']);

function cleanParticipantRow(person) {
  const {
    session_registration,
    student_id,
    studentId,
    year_and_section,
    section,
    program_section,
    student_program,
    ...rest
  } = person;
  const resolvedStudentNumber = extractStudentNumber(person) || null;
  return {
    ...rest,
    student_number: resolvedStudentNumber,
  };
}

function compareParticipantsByRecency(a, b) {
  const timeComp = String(b?.created_at || '').localeCompare(String(a?.created_at || ''));
  if (timeComp !== 0) return timeComp;
  return String(b?.id || '').localeCompare(String(a?.id || ''));
}

router.get('/:id/participants', async (req, res) => {
  const event = await eventById(req.params.id);
  if (event.event_mode !== 'scheduled') fail(409, 'Use the historical reports for this event.');
  const summit = event.id === summitId;
  const category = req.query.category;
  if (category !== undefined && (!summit || !summitParticipantCategories.includes(category))) {
    fail(400, 'Choose a participant category for this event.');
  }
  const sessionFilter = typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
    ? req.query.sessionId.trim() : undefined;
  if (sessionFilter && !uuidPattern.test(sessionFilter)) {
    fail(400, 'Choose a valid session.');
  }
  const rawStatus = typeof req.query.status === 'string' && req.query.status.trim()
    ? req.query.status.trim().toLowerCase() : 'all';
  if (!participantSearchStatuses.has(rawStatus)) {
    fail(400, 'Choose a valid participant status filter.');
  }
  const statusFilter = rawStatus === 'all' ? undefined : rawStatus;
  if (req.query.after && !uuidPattern.test(req.query.after)) {
    fail(400, 'Invalid participant cursor.');
  }
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';

  const participantSelect = 'id,full_name,email,source,role_id,created_at,'
    + 'student_number:metadata->>student_number,student_id:metadata->>student_id,studentId:metadata->>studentId,'
    + 'year_and_section:metadata->>year_and_section,section:metadata->>section,'
    + 'program_section:metadata->>program_section,student_program:metadata->>student_program'
    + (summit ? `,${participantCategoryFields}` : '');

  const categoryCounts = summit && category === undefined && !sessionFilter && !statusFilter && !search && !req.query.after
    ? Promise.all(summitParticipantCategories.map(async label => {
      const count = await countRows(db.from('event_participants').select('id', { count: 'exact', head: true })
        .eq('event_id', event.id).ilike(participantCategoryPath, label));
      return [label, count];
    })).then(Object.fromEntries)
    : undefined;

  let rawPeople;
  let totalMatches;

  if (!search && !sessionFilter && !statusFilter) {
    // Fast cursor-paginated browse path when no search/session/status filter is active
    let query = db.from('event_participants').select(participantSelect)
      .eq('event_id', event.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(51);
    if (category !== undefined) query = query.ilike(participantCategoryPath, category);
    if (req.query.after) {
      const cursor = await result(db.from('event_participants').select('id,created_at')
        .eq('event_id', event.id).eq('id', req.query.after).maybeSingle());
      if (cursor?.created_at) {
        query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
      } else {
        query = query.lt('id', req.query.after);
      }
    }
    rawPeople = await result(query);
  } else {
    // Full-event lookup path: scans all event participants so multi-word names, reordered names,
    // diacritics, hyphenless student numbers, walk-ins in session rosters, and status filters
    // never miss a record that exists in the database.
    const dbFilter = category !== undefined
      ? q => q.ilike(participantCategoryPath, category)
      : undefined;
    const needSessionRegs = Boolean(sessionFilter);
    const needCheckins = Boolean(sessionFilter || statusFilter === 'checked-in' || statusFilter === 'pre-reg');
    const sessionEq = sessionFilter ? q => q.eq('session_id', sessionFilter) : undefined;

    const [allRows, sessionRegs, eventCheckins] = await Promise.all([
      readEventRows('event_participants', participantSelect, event.id, dbFilter),
      needSessionRegs
        ? readEventRows('event_session_registrations', 'participant_id,session_id', event.id, sessionEq, 'participant_id').catch(() => [])
        : Promise.resolve([]),
      needCheckins
        ? readEventRows('event_checkins', 'id,participant_id,session_id', event.id, sessionEq).catch(() => [])
        : Promise.resolve([]),
    ]);

    const checkedInIds = new Set(
      eventCheckins
        .filter(c => !sessionFilter || c.session_id === sessionFilter)
        .map(c => c.participant_id),
    );
    const sessionAllowedIds = sessionFilter
      ? new Set([
        ...sessionRegs.filter(r => r.session_id === sessionFilter).map(r => r.participant_id),
        ...checkedInIds,
      ])
      : null;

    let candidates = allRows;
    if (category !== undefined) {
      const targetCat = category.toLowerCase();
      candidates = candidates.filter(p => String(p.participant_category || '').trim().toLowerCase() === targetCat);
    }
    if (sessionAllowedIds) {
      candidates = candidates.filter(p => sessionAllowedIds.has(p.id));
    }
    if (statusFilter === 'checked-in') {
      candidates = candidates.filter(p => checkedInIds.has(p.id));
    } else if (statusFilter === 'pre-reg') {
      candidates = candidates.filter(p => !checkedInIds.has(p.id) && !String(p.source || '').toLowerCase().includes('walk'));
    } else if (statusFilter === 'walk-in') {
      candidates = candidates.filter(p => String(p.source || '').toLowerCase().includes('walk'));
    }

    if (search) {
      const scored = [];
      for (const person of candidates) {
        const score = scoreParticipantMatch(person, search);
        if (score > 0) scored.push({ person, score });
      }
      scored.sort((a, b) => (b.score - a.score) || compareParticipantsByRecency(a.person, b.person));
      candidates = scored.map(entry => entry.person);
    } else {
      candidates = [...candidates].sort(compareParticipantsByRecency);
    }

    totalMatches = candidates.length;
    let startIndex = 0;
    if (req.query.after) {
      const idx = candidates.findIndex(p => p.id === req.query.after);
      startIndex = idx >= 0 ? idx + 1 : candidates.length;
    }
    rawPeople = candidates.slice(startIndex, startIndex + 51);
  }

  const counts = categoryCounts ? await categoryCounts : undefined;
  const pagePeople = rawPeople.slice(0, 50).map(cleanParticipantRow);

  let enrichedPeople = pagePeople;
  if (pagePeople.length > 0) {
    const ids = pagePeople.map(person => person.id);
    const [registrations, checkins, schedule] = await Promise.all([
      result(db.from('event_session_registrations').select('participant_id,session_id')
        .eq('event_id', event.id).in('participant_id', ids)).catch(() => []),
      result(db.from('event_checkins').select('participant_id,session_id')
        .eq('event_id', event.id).in('participant_id', ids)).catch(() => []),
      result(db.from('event_schedule').select('id,title,starts_at')
        .eq('event_id', event.id).order('starts_at')).catch(() => []),
    ]);
    const sessionById = new Map(schedule.map(s => [s.id, s]));
    const checkedInSet = new Set(checkins.map(c => `${c.participant_id}:${c.session_id}`));
    const sessionsByParticipant = new Map();
    const seenByParticipant = new Map();
    const attachSession = (participantId, sessionId, rostered) => {
      const session = sessionById.get(sessionId);
      if (!session) return;
      let seen = seenByParticipant.get(participantId);
      if (!seen) {
        seen = new Set();
        seenByParticipant.set(participantId, seen);
      }
      if (seen.has(sessionId)) return;
      seen.add(sessionId);
      const list = sessionsByParticipant.get(participantId) || [];
      list.push({
        id: session.id,
        title: session.title,
        starts_at: session.starts_at,
        rostered,
        checked_in: checkedInSet.has(`${participantId}:${session.id}`),
      });
      sessionsByParticipant.set(participantId, list);
    };
    for (const reg of registrations) attachSession(reg.participant_id, reg.session_id, true);
    for (const checkin of checkins) attachSession(checkin.participant_id, checkin.session_id, false);
    enrichedPeople = pagePeople.map(person => ({
      ...person,
      sessions: (sessionsByParticipant.get(person.id) || [])
        .sort((a, b) => String(a.starts_at || '').localeCompare(String(b.starts_at || ''))),
    }));
  }

  res.json({ data: {
    people: enrichedPeople,
    next: rawPeople.length > 50 ? rawPeople[49].id : null,
    ...(totalMatches !== undefined && { total: totalMatches }),
    ...(summit && { categories: summitParticipantCategories }),
    ...(counts && { categoryCounts: counts }),
  } });
});

function csvCell(value) {
  const raw = String(value ?? '');
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function sendCsv(res, fileBase, columns, rows) {
  res.set('Access-Control-Expose-Headers', 'Content-Disposition')
    .attachment(`${fileBase}.csv`).type('text/csv')
    .send('\uFEFF' + [columns, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n'));
}

const illegalXmlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function sanitizeXlsxCell(cell) {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : '';
  if (typeof cell === 'boolean') return cell;
  return String(cell).replace(illegalXmlChars, '');
}

function sanitizeXlsxSheetName(raw) {
  const cleaned = String(raw || '')
    .replace(illegalXmlChars, '')
    .replace(/[*?:\\/[\]]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31)
    .replace(/^'+|'+$/g, '')
    .trim();
  return cleaned || 'Report';
}

function sanitizeFileSegment(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');
}

function buildReportFileBase(event, kind, fileParts = []) {
  const eventSegment = sanitizeFileSegment(event?.name) || 'Event';
  const cleanParts = fileParts.map(sanitizeFileSegment).filter(Boolean);
  let segments;
  if (kind === 'participants') {
    segments = cleanParts.length > 0
      ? [eventSegment, ...cleanParts]
      : [eventSegment, 'All_Participants'];
  } else {
    const kindLabels = {
      attendance: 'Attendance',
      feedback: 'Feedback',
      'event-evaluation': 'Event_Evaluation',
      'student-colleges': 'Student_Colleges',
    };
    segments = [eventSegment, kindLabels[kind] || sanitizeFileSegment(kind) || 'Report', ...cleanParts];
  }
  return segments.join('_').slice(0, 120).replace(/_+$/g, '') || `ZapRoll_${kind}`;
}

async function sendReport(res, req, event, kind, columns, rows, subtitle = '', fileParts = []) {
  const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'csv';
  const fileBase = buildReportFileBase(event, kind, fileParts);
  if (format === 'json') {
    const labels = {
      participants: 'Participant Records',
      attendance: 'Attendance Report',
      feedback: 'Feedback Report',
      'event-evaluation': 'Event Evaluation',
      'student-colleges': 'Student Counts by College',
    };
    return res.json({
      data: {
        title: labels[kind] || kind,
        subtitle,
        eventName: event.name,
        fileBase,
        columns,
        rows: rows.map(row => row.map(cell => (cell ?? ''))),
      },
    });
  }
  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ZapRoll';
    workbook.created = new Date();
    workbook.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
    const sheetName = sanitizeXlsxSheetName(subtitle || kind);
    const sheet = workbook.addWorksheet(sheetName, {
      state: 'visible',
      views: [{ state: 'normal', showGridLines: true, tabSelected: true }],
      pageSetup: {
        orientation: 'landscape',
        horizontalDpi: 300,
        verticalDpi: 300,
      },
    });
    sheet.addRow(columns.map(sanitizeXlsxCell));
    const headerRow = sheet.getRow(1);
    headerRow.font = { name: 'Calibri', size: 11, bold: true };
    for (const row of rows) {
      sheet.addRow(row.map(sanitizeXlsxCell));
    }
    sheet.columns.forEach((col, index) => {
      let maxLen = String(columns[index] ?? '').length;
      for (const row of rows) {
        const cell = row[index];
        if (cell !== null && cell !== undefined) {
          const text = String(cell);
          const longestLine = text.includes('\n')
            ? Math.max(...text.split('\n').map(line => line.length))
            : text.length;
          if (longestLine > maxLen) maxLen = longestLine;
        }
      }
      col.width = Math.min(60, Math.max(12, Math.ceil(maxLen * 1.15) + 4));
    });
    const buffer = await workbook.xlsx.writeBuffer();
    res.set('Cache-Control', 'no-store')
      .set('Access-Control-Expose-Headers', 'Content-Disposition')
      .attachment(`${fileBase}.xlsx`)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(Buffer.from(buffer));
    return;
  }
  return sendCsv(res, fileBase, columns, rows);
}

function extractTemplateSectionKeys(roles) {
  const keys = [];
  const seen = new Set();
  const addKey = key => {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(key) || seen.has(key)) return;
    seen.add(key);
    keys.push(key);
  };
  for (const role of roles || []) {
    const sections = role?.registration_template?.questions;
    if (!Array.isArray(sections)) continue;
    for (const group of sections) {
      const items = Array.isArray(group?.questions) ? group.questions : [group];
      for (const q of items) {
        if (!q || typeof q !== 'object' || q.type === 'header') continue;
        const id = String(q.id || '');
        const label = String(q.label || '');
        if (/\bsection\b/i.test(label) || /section/i.test(id)) {
          addKey(id);
        }
      }
    }
  }
  for (const fallback of ['year_and_section', 'program_section', 'section', 'yearSection', 'year_section', 'q_walkin_section']) {
    addKey(fallback);
  }
  return keys;
}

async function studentCollegeRows(eventId) {
  const [roles, people] = await Promise.all([
    result(db.from('event_roles').select('id,name').eq('event_id', eventId)),
    readEventRows('event_participants', 'id,role_id,source,student_college:metadata->>student_college,checkins:event_checkins(count)', eventId),
  ]);
  const studentRole = roles.find(role => role.name.trim().toLowerCase() === 'student');
  if (!studentRole) return [];

  const colleges = new Map();
  for (const student of people.filter(person => person.role_id === studentRole.id)) {
    const college = student.student_college?.trim().replace(/\s+/g, ' ');
    const key = college ? college.toLowerCase() : null;
    const totals = colleges.get(key) || { college: college || 'Unspecified', preRegistered: 0, walkIns: 0, attended: 0, checkins: 0 };
    if (student.source === 'pre-reg') totals.preRegistered++;
    if (student.source === 'walk-in') totals.walkIns++;
    const checkins = student.checkins?.[0]?.count ?? 0;
    totals.attended += Number(checkins > 0);
    totals.checkins += checkins;
    colleges.set(key, totals);
  }
  return [...colleges.values()].sort((a, b) => a.college.localeCompare(b.college))
    .map(row => [row.college, row.preRegistered, row.walkIns, row.preRegistered + row.walkIns, row.attended, row.checkins]);
}

const SECTION_KEYS_CACHE_TTL_MS = 5 * 60_000;
const sectionKeysCache = new Map();

function getCachedSectionKeys(eventId) {
  if (process.env.NODE_ENV === 'test') return null;
  const entry = sectionKeysCache.get(eventId);
  if (entry && entry.expiresAt > Date.now()) return entry.keys;
  if (entry) sectionKeysCache.delete(eventId);
  return null;
}

function setCachedSectionKeys(eventId, keys) {
  if (process.env.NODE_ENV === 'test') return;
  sectionKeysCache.set(eventId, { keys, expiresAt: Date.now() + SECTION_KEYS_CACHE_TTL_MS });
}

router.get('/:id/report/:kind', async (req, res) => {
  const eventId = req.params.id;
  const { kind } = req.params;
  if (!['student-colleges', 'event-evaluation', 'participants', 'attendance', 'feedback'].includes(kind)) {
    const event = await eventById(eventId, 'id,event_mode');
    if (event.event_mode !== 'scheduled') fail(409, 'Use the historical reports for this event.');
    fail(404, 'Report not found.');
  }
  if (kind === 'student-colleges') {
    const [event, rows] = await Promise.all([
      eventById(eventId, 'id,name,event_mode,timezone'),
      studentCollegeRows(eventId),
    ]);
    if (event.event_mode !== 'scheduled') fail(409, 'Use the historical reports for this event.');
    return sendReport(res, req, event, kind,
      ['College', 'Pre-registered', 'Walk-ins', 'Total registrations', 'Unique attendees', 'Session check-ins'],
      rows);
  }
  if (kind === 'event-evaluation') {
    const activityFilter = typeof req.query.activity === 'string' && req.query.activity.trim()
      ? req.query.activity.trim()
      : undefined;
    const [event, evalRows] = await Promise.all([
      eventById(eventId, 'id,name,event_mode,timezone'),
      readEventRows(
        'event_evaluation_responses',
        'id,full_name,student_number,program_section,selected_day,selected_activity,evaluation_track,answers,submitted_at',
        eventId,
      ).catch(() => []),
    ]);
    if (event.event_mode !== 'scheduled') fail(409, 'Use the historical reports for this event.');
    const filteredEvalRows = activityFilter
      ? evalRows.filter(row => String(row.selected_activity || '').trim().toLowerCase() === activityFilter.toLowerCase())
      : evalRows;
    filteredEvalRows.sort((a, b) => Date.parse(a.submitted_at || '') - Date.parse(b.submitted_at || ''));
    const evalCols = [
      'Submitted at (UTC)',
      'Full Name (Last Name, First Name, M.I.)',
      'Student Number / ID',
      'Program, Year & Section',
      'Which day are you evaluating?',
      'Activity / Seminar Attended',
      'Evaluation Track',
      'Role (Competition)',
      'Session: 1. Program Flow & Pacing',
      'Session: 2. Content & Relevance',
      'Session: 3. Speaker / Host Delivery',
      'Session: 4. Knowledge & Takeaways',
      'Session: 5. Audio, Visuals & Venue',
      'Session: Takeaway / Suggestion',
      'Competition: 1. Guidelines & Mechanics',
      'Competition: 2. Equipment, Network & Venue',
      'Competition: 3. Fairness & Facilitation',
      'Competition: 4. Time Allocation',
      'Competition: 5. Overall Event Organization',
      'Competition: Issues / Suggestions',
    ];
    const mapped = filteredEvalRows.map(row => {
      const a = row.answers && typeof row.answers === 'object' ? row.answers : {};
      return [
        row.submitted_at,
        row.full_name,
        row.student_number,
        row.program_section,
        row.selected_day,
        row.selected_activity,
        row.evaluation_track,
        a.competition_role ?? '',
        a.session_program_flow ?? '',
        a.session_content_relevance ?? '',
        a.session_speaker_delivery ?? '',
        a.session_knowledge_takeaways ?? '',
        a.session_audio_visuals_venue ?? '',
        a.session_takeaway_suggestion ?? '',
        a.competition_guidelines_mechanics ?? '',
        a.competition_equipment_network_venue ?? '',
        a.competition_fairness_facilitation ?? '',
        a.competition_time_allocation ?? '',
        a.competition_overall_organization ?? '',
        a.competition_issues_suggestions ?? '',
      ];
    });
    return sendReport(
      res,
      req,
      event,
      kind,
      evalCols,
      mapped,
      activityFilter || 'Whole Event Evaluation',
      activityFilter ? [activityFilter] : [],
    );
  }
  const filter = req.query.sessionId;
  const summit = eventId.toLowerCase() === summitId;
  const category = req.query.category;
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  if (!['all', 'checked-in', 'pre-reg', 'walk-in'].includes(rawStatus)) {
    fail(400, 'Choose a valid attendance status filter.');
  }
  const roleIdFilter = typeof req.query.roleId === 'string' && req.query.roleId.trim() ? req.query.roleId.trim() : undefined;
  const sectionQuery = typeof req.query.section === 'string' && req.query.section.trim() ? req.query.section.trim() : undefined;
  if (category !== undefined && (!summit || !summitParticipantCategories.includes(category))) {
    fail(400, 'Choose a participant category for this event.');
  }
  const sessionFilter = filter ? query => query.eq('session_id', filter) : undefined;
  const cachedSectionKeys = getCachedSectionKeys(eventId);
  const participantFieldsFor = keys => {
    const secFields = keys.map((key, idx) => `sec_${idx}:metadata->>${key}`).join(',');
    return `id,full_name,email,role_id,source,created_at,student_number:metadata->>student_number,${secFields}${summit ? `,${participantCategoryFields}` : ''}`;
  };
  const participantDbFilter = process.env.NODE_ENV !== 'test' && (category !== undefined || roleIdFilter || rawStatus === 'walk-in')
    ? query => {
        let q = query;
        if (category !== undefined) q = q.ilike(participantCategoryPath, category);
        if (roleIdFilter) q = q.eq('role_id', roleIdFilter);
        if (rawStatus === 'walk-in') q = q.eq('source', 'walk-in');
        return q;
      }
    : undefined;

  // Run all independent Supabase queries in ONE parallel batch (1 RTT when section keys are cached).
  const [event, activity, config, sessionRegs, roleTemplates, prefetchedPeople, participantCheckins] = await Promise.all([
    eventById(eventId, 'id,name,event_mode,timezone'),
    kind === 'attendance'
      ? readEventRows('event_checkins', 'id,participant_id,session_id,checked_in_at', eventId, sessionFilter)
      : kind === 'feedback'
        ? readEventRows('event_session_feedback', 'id,participant_id,session_id,submitted_at,answers', eventId, sessionFilter)
        : Promise.resolve([]),
    kind === 'participants'
      ? Promise.all([
          result(db.from('event_roles').select(cachedSectionKeys ? 'id,name' : 'id,name,registration_template').eq('event_id', eventId)),
          filter
            ? result(db.from('event_schedule').select('id,title').eq('event_id', eventId).eq('id', filter).maybeSingle())
                .then(session => (session ? [session] : []))
            : Promise.resolve([]),
        ]).then(([roles, sessions]) => ({ roles, venues: [], sessions }))
      : eventConfiguration(eventId),
    kind === 'participants' && filter
      ? readEventRows('event_session_registrations', 'participant_id,session_id', eventId, sessionFilter, 'participant_id').catch(() => [])
      : Promise.resolve([]),
    kind !== 'participants' && !cachedSectionKeys
      ? result(db.from('event_roles').select('id,registration_template').eq('event_id', eventId)).catch(() => [])
      : Promise.resolve([]),
    cachedSectionKeys
      ? readEventRows('event_participants', participantFieldsFor(cachedSectionKeys), eventId, participantDbFilter)
      : Promise.resolve(null),
    kind === 'participants'
      ? readEventRows('event_checkins', 'id,participant_id,session_id', eventId, sessionFilter).catch(() => [])
      : Promise.resolve([]),
  ]);

  if (event.event_mode !== 'scheduled') fail(409, 'Use the historical reports for this event.');

  const { roles, venues, sessions } = config;
  const filteredSession = filter ? sessions.find(session => session.id === filter) : null;
  if (filter && !filteredSession) fail(400, 'Choose a session for this event.');
  const filteredRole = roleIdFilter ? roles.find(role => role.id === roleIdFilter) : null;
  if (roleIdFilter && !filteredRole) fail(400, 'Choose a valid role for this event.');

  const sectionKeys = cachedSectionKeys || extractTemplateSectionKeys(kind === 'participants' ? roles : roleTemplates);
  if (!cachedSectionKeys) setCachedSectionKeys(eventId, sectionKeys);

  const allPeople = prefetchedPeople ?? await readEventRows(
    'event_participants',
    participantFieldsFor(sectionKeys),
    event.id,
    participantDbFilter,
  );
  const participantSection = person => {
    for (let i = 0; i < sectionKeys.length; i++) {
      const projected = person?.[`sec_${i}`];
      if (projected !== null && projected !== undefined && String(projected).trim() !== '') {
        return String(projected).trim();
      }
    }
    const meta = person?.metadata && typeof person.metadata === 'object' ? person.metadata : {};
    for (const key of sectionKeys) {
      const val = meta[key] ?? person?.[key];
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        return String(val).trim();
      }
    }
    return '';
  };
  const sectionNeedle = sectionQuery ? sectionQuery.toLowerCase() : '';
  const people = allPeople.filter(person => {
    if (category !== undefined && (person.participant_category || '').trim().toLowerCase() !== category.toLowerCase()) {
      return false;
    }
    if (roleIdFilter && person.role_id !== roleIdFilter) {
      return false;
    }
    if (sectionNeedle && !participantSection(person).toLowerCase().includes(sectionNeedle)) {
      return false;
    }
    return true;
  });
  const comparePeopleAlphabetically = (a, b) => {
    const nameComp = String(a?.full_name || '').trim().localeCompare(
      String(b?.full_name || '').trim(),
      undefined,
      { sensitivity: 'base', numeric: true },
    );
    if (nameComp !== 0) return nameComp;
    const secComp = participantSection(a).localeCompare(
      participantSection(b),
      undefined,
      { sensitivity: 'base', numeric: true },
    );
    if (secComp !== 0) return secComp;
    return String(a?.email || '').localeCompare(String(b?.email || ''), undefined, { sensitivity: 'base' });
  };
  const participantStudentNumber = person => {
    const direct = person?.student_number;
    if (direct !== null && direct !== undefined && String(direct).trim() !== '') {
      return String(direct).trim();
    }
    const metaVal = person?.metadata && typeof person.metadata === 'object' ? person.metadata.student_number : undefined;
    if (metaVal !== null && metaVal !== undefined && String(metaVal).trim() !== '') {
      return String(metaVal).trim();
    }
    return '';
  };
  const roleById = new Map(roles.map(role => role.name ? [role.id, role.name] : [role.id, '']));
  const identity = person => [
    person.full_name,
    participantStudentNumber(person),
    person.email,
    roleById.get(person.role_id),
    participantSection(person),
    person.source,
  ];
  const columns = ['Name', 'Student number', 'Email', 'Role', 'Section', 'Registration type'];
  let rows;
  if (kind === 'participants') {
    const checkedInIds = new Set(
      participantCheckins
        .filter(c => !filter || c.session_id === filter)
        .map(c => c.participant_id),
    );
    let scopedPeople = people;
    if (filter) {
      const allowedIds = new Set(sessionRegs.filter(r => r.session_id === filter).map(r => r.participant_id));
      for (const id of checkedInIds) allowedIds.add(id);
      scopedPeople = people.filter(person => allowedIds.has(person.id));
    }
    if (rawStatus === 'checked-in') {
      scopedPeople = scopedPeople.filter(person => checkedInIds.has(person.id));
    } else if (rawStatus === 'pre-reg') {
      scopedPeople = scopedPeople.filter(person => {
        const src = String(person.source || '').toLowerCase();
        return !checkedInIds.has(person.id) && !src.includes('walk');
      });
    } else if (rawStatus === 'walk-in') {
      scopedPeople = scopedPeople.filter(person => String(person.source || '').toLowerCase().includes('walk'));
    }
    scopedPeople = [...scopedPeople].sort(comparePeopleAlphabetically);
    columns.push('Attendance status', 'Registered at (UTC)');
    if (summit) columns.push('Participant category', 'Other category response');
    rows = scopedPeople.map(person => [
      ...identity(person),
      checkedInIds.has(person.id) ? 'Checked in' : 'Pre-registered',
      person.created_at,
      ...(summit ? [person.participant_category, person.participant_category_other] : []),
    ]);
  } else {
    const personById = new Map(people.map(person => [person.id, person]));
    const sessionById = new Map(sessions.map(session => [session.id, session]));
    const venueById = new Map(venues.map(venue => [venue.id, venue.name]));
    const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: event.timezone });
    columns.push('Event day', 'Session', 'Venue');
    columns.push(...(kind === 'attendance' ? ['Checked in at (UTC)'] : ['Submitted at (UTC)', 'Answers']));
    if (summit) columns.push('Participant category');
    rows = activity
      .filter(row => (!filter || row.session_id === filter) && personById.has(row.participant_id))
      .sort((a, b) => {
        const personComp = comparePeopleAlphabetically(personById.get(a.participant_id), personById.get(b.participant_id));
        if (personComp !== 0) return personComp;
        return String(a.checked_in_at || a.submitted_at || '').localeCompare(String(b.checked_in_at || b.submitted_at || ''));
      })
      .map(row => {
        const session = sessionById.get(row.session_id);
        const person = personById.get(row.participant_id);
        return [...identity(person), day.format(new Date(session.starts_at)),
          session.title, venueById.get(session.venue_id),
          ...(kind === 'attendance' ? [row.checked_in_at] : [row.submitted_at, JSON.stringify(row.answers)]),
          ...(summit ? [person.participant_category] : [])];
      });
  }
  const statusLabel =
    rawStatus === 'checked-in' ? 'Checked-In'
      : rawStatus === 'pre-reg' ? 'Pre-Registered'
        : rawStatus === 'walk-in' ? 'Walk-In'
          : '';
  const subtitleParts = [filteredSession?.title, statusLabel, category, filteredRole?.name, sectionQuery].filter(Boolean);
  const fileParts = [statusLabel, filteredSession?.title, category, filteredRole?.name, sectionQuery].filter(Boolean);
  await sendReport(res, req, event, kind, columns, rows, subtitleParts.join(' · '), fileParts);
});

module.exports = router;
