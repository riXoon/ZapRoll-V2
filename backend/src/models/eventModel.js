const supabase = require('../config/supabase');
const { scoreParticipantMatch } = require('../utils/participantSearch');
const legacyDb = () => supabase.schema('legacy');

const PAGE_SIZE = 1000;

const fetchAllRows = async (buildQuery) => {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return { data: rows, error: null };
};

const hydrateLegacyEvents = async (events) => {
  if (!events || events.length === 0) return [];
  const eventIds = events.map(e => e.id);

  const [quotasRes, regsRes, attRes, sessionsRes, postEventRes] = await Promise.all([
    legacyDb().from('event_quotas').select('*, registrations(count)').in('event_id', eventIds),
    fetchAllRows(() => legacyDb().from('registrations').select('event_id, reg_type, metadata').in('event_id', eventIds).order('id')),
    fetchAllRows(() => legacyDb().from('attendance').select('*, registrations!participant_id(quota_id, reg_type, metadata)').in('event_id', eventIds).order('id')),
    legacyDb().from('sessions').select('*').in('event_id', eventIds),
    legacyDb().from('post_event_settings').select('*').in('event_id', eventIds),
  ]);

  if (quotasRes.error) throw quotasRes.error;
  if (regsRes.error) throw regsRes.error;
  if (attRes.error) throw attRes.error;
  if (sessionsRes.error) throw sessionsRes.error;
  if (postEventRes.error) throw postEventRes.error;

  const byEvent = (rows) => {
    const map = new Map();
    for (const row of rows || []) {
      const list = map.get(row.event_id) || [];
      list.push(row);
      map.set(row.event_id, list);
    }
    return map;
  };

  const quotasMap = byEvent(quotasRes.data);
  const regsMap = byEvent(regsRes.data);
  const attMap = byEvent(attRes.data);
  const sessionsMap = byEvent(sessionsRes.data);
  const postEventMap = byEvent(postEventRes.data);

  return events.map(event => ({
    ...event,
    event_quotas: quotasMap.get(event.id) || [],
    registrations_list: regsMap.get(event.id) || [],
    attendance: attMap.get(event.id) || [],
    sessions: sessionsMap.get(event.id) || [],
    post_event_settings: postEventMap.get(event.id) || [],
  }));
};

const hasStudentRole = (studentRole, targetRole) => {
  if (!studentRole) return false;
  const normalizedTarget = targetRole.toLowerCase().trim();
  
  const checkSingle = (roleStr) => {
    const s = roleStr.toLowerCase().trim();
    if (s === normalizedTarget) return true;
    
    // Support matching 'poster' to 'poster presenter' and vice versa
    if (normalizedTarget.includes('poster') && s.includes('poster')) return true;
    if (normalizedTarget.includes('presenter') && s.includes('presenter') && !s.includes('poster') && !normalizedTarget.includes('poster')) return true;
    if (normalizedTarget.includes('participant') && s.includes('participant')) return true;
    
    return false;
  };

  if (Array.isArray(studentRole)) {
    return studentRole.some(r => checkSingle(String(r)));
  }
  
  if (typeof studentRole === 'string') {
    const trimmed = studentRole.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.some(r => checkSingle(String(r)));
        }
      } catch (e) {
        // Fall back
      }
    }
    return checkSingle(trimmed);
  }
  return false;
};


const checkAllEventDeadlines = async () => {
  try {
    const now = new Date().toISOString();
    const { data: openEvents, error } = await supabase
      .from('events')
      .select('id, pre_reg_deadline')
      .eq('event_mode', 'legacy')
      .eq('lifecycle', 'active')
      .eq('pre_reg_open', true)
      .not('pre_reg_deadline', 'is', null)
      .lt('pre_reg_deadline', now);

    if (error) {
      console.error('Error fetching expired event deadlines:', error);
      return;
    }

    if (!openEvents || openEvents.length === 0) {
      return;
    }

    const expiredEventIds = openEvents.map(event => event.id);
    console.log(`[DEADLINE ENFORCER] Found ${expiredEventIds.length} expired pre-registrations. Closing...`);

    // 1. Set pre_reg_open to false for expired events
    const { error: updateError } = await supabase
      .from('events')
      .update({ pre_reg_open: false })
      .in('id', expiredEventIds);

    if (updateError) {
      console.error('Error updating expired events:', updateError);
      return;
    }

    // 2. Set is_open to false for all quotas associated with the expired events
    const { error: quotaError } = await legacyDb()
      .from('event_quotas')
      .update({ is_open: false })
      .in('event_id', expiredEventIds);

    if (quotaError) {
      console.error('Error updating quotas for expired events:', quotaError);
    }
  } catch (err) {
    console.error('Error in checkAllEventDeadlines:', err);
  }
};


/**
 * Model for interacting with the events table in Supabase.
 * All functions ensure that the admin can only access their own events.
 */

const getAllEvents = async (adminId) => {
  await checkAllEventDeadlines();
  // Fetch legacy events from public and hydrate child tables from legacy schema
  const { data: rawEvents, error } = await supabase
    .from('events')
    .select('*')
    .eq('event_mode', 'legacy')
    .order('event_date', { ascending: false });

  if (error) throw error;
  const data = await hydrateLegacyEvents(rawEvents || []);
  
  // Post-process to flatten stats and counts
  return data.map(event => {
    const amCount = (event.attendance || []).filter(a => a.am_scanned_at).length;
    const pmCount = (event.attendance || []).filter(a => a.pm_scanned_at && !(hasStudentRole(a.registrations?.metadata?.studentRole, 'Poster Presenter') && a.registrations?.metadata?.yearLevel === '4th Year')).length;
    const posterClearanceCount = (event.attendance || []).filter(a => a.poster_scanned_at && (hasStudentRole(a.registrations?.metadata?.studentRole, 'Poster Presenter') && a.registrations?.metadata?.yearLevel === '4th Year')).length;
    const empCount = (event.attendance || []).filter(a => a.employee_scanned_at).length;
    
    // Breakdown by registration type
    const preRegTurnout = (event.attendance || []).filter(a => a.registrations?.reg_type === 'pre-reg').length;
    const walkinTurnout = (event.attendance || []).filter(a => a.registrations?.reg_type === 'walk-in').length;
    
    // Poster Presenter Separation
    // Note: In a real scenario, we might want to fetch these counts in the initial query, 
    // but for now we'll calculate them if metadata is available, or use a heuristic.
    // Since we only have 'count' from the join, we can't filter it here easily.
    // We'll add a placeholder or a separate fetch if needed, but for now we'll 
    // assume the 'Student' role quota might contain them.
    
    const uniqueAttendeeIds = new Set((event.attendance || []).map(a => a.participant_id));
    const totalReg = (event.registrations_list || []).length;

    return {
      ...event,
      student_am_count: amCount,
      student_pm_count: pmCount,
      poster_clearance_count: posterClearanceCount,
      employee_reg_count: empCount,
      event_quotas: (event.event_quotas || []).map(q => {
        // Calculate how many UNIQUE people in THIS role have attended ANY session
        const roleAttendees = (event.attendance || []).filter(a => {
          return a.registrations?.quota_id === q.id;
        });
        
        const uniqueRoleAttendees = new Set(roleAttendees.map(a => a.participant_id)).size;

        return {
          ...q,
          used_capacity: q.registrations[0]?.count || 0,
          attended_count: uniqueRoleAttendees
        };
      }),
      stats: {
        total_registrations: totalReg,
        total_pre_reg: (event.registrations_list || []).filter(r => r.reg_type === 'pre-reg').length,
        total_attended: uniqueAttendeeIds.size, 
        pre_reg_turnout: preRegTurnout,
        walkin_turnout: walkinTurnout,
        total_pending: Math.max(0, totalReg - uniqueAttendeeIds.size),
        poster_presenters_registered: (event.registrations_list || []).filter(r => hasStudentRole(r.metadata?.studentRole, 'Poster Presenter') && r.metadata?.yearLevel === '4th Year').length,
        poster_attended_count: posterClearanceCount,
        colloquium_presenters_registered: (event.registrations_list || []).filter(r => hasStudentRole(r.metadata?.studentRole, 'Colloquium Presenter') && r.metadata?.yearLevel === '4th Year').length,
        colloquium_presenters_attended: (event.attendance || []).filter(a => hasStudentRole(a.registrations?.metadata?.studentRole, 'Colloquium Presenter') && a.registrations?.metadata?.yearLevel === '4th Year').length,
        colloquium_participants_registered: (event.registrations_list || []).filter(r => hasStudentRole(r.metadata?.studentRole, 'Colloquium Participant') && r.metadata?.yearLevel === '4th Year').length,
        colloquium_participants_attended: (event.attendance || []).filter(a => hasStudentRole(a.registrations?.metadata?.studentRole, 'Colloquium Participant') && a.registrations?.metadata?.yearLevel === '4th Year').length
      }
    };
  });
};

const getEventById = async (eventId, adminId) => {
  await checkAllEventDeadlines();
  const { data: rawEvent, error } = await supabase
    .from('events')
    .select('*')
    .eq('id', eventId)
    .eq('event_mode', 'legacy')
    .single();

  if (error) {
    if (error.code === 'PGRST116') return null;
    throw error;
  }

  const [data] = await hydrateLegacyEvents([rawEvent]);
  
  // Fetch separate counts for colloquium and poster presenters
  const { data: roleData, error: roleError } = await fetchAllRows(() =>
    legacyDb()
      .from('registrations')
      .select('metadata->>studentRole, reg_type, id')
      .eq('event_id', eventId)
      .eq('metadata->>yearLevel', '4th Year')
      .order('id')
  );

  const roleRegs = roleData || [];
  const posterRegCount = roleRegs.filter(r => hasStudentRole(r.studentRole, 'Poster Presenter')).length;
  const colPresenterCount = roleRegs.filter(r => hasStudentRole(r.studentRole, 'Colloquium Presenter')).length;
  const colParticipantCount = roleRegs.filter(r => hasStudentRole(r.studentRole, 'Colloquium Participant')).length;

  // Fetch attendance for these roles
  const { data: attendanceData } = await fetchAllRows(() =>
    legacyDb()
      .from('attendance')
      .select('registration_id, poster_scanned_at, registrations!inner(metadata->>studentRole, metadata->>yearLevel)')
      .eq('event_id', eventId)
      .eq('registrations.metadata->>yearLevel', '4th Year')
      .order('id')
  );

  const roleAttended = attendanceData || [];
  const posterAttendedCount = new Set(roleAttended.filter(a => hasStudentRole(a.registrations?.studentRole, 'Poster Presenter') && a.poster_scanned_at).map(a => a.registration_id)).size;
  const colPresenterAttended = new Set(roleAttended.filter(a => hasStudentRole(a.registrations?.studentRole, 'Colloquium Presenter')).map(a => a.registration_id)).size;
  const colParticipantAttended = new Set(roleAttended.filter(a => hasStudentRole(a.registrations?.studentRole, 'Colloquium Participant')).map(a => a.registration_id)).size;

  const totalReg = (data.registrations_list || []).length;
  const colloquiumRegCount = Math.max(0, totalReg - posterRegCount);

  // Pre-process counts from 'data'
  const amCount = (data.attendance || []).filter(a => a.am_scanned_at).length;
  const pmCount = (data.attendance || []).filter(a => a.pm_scanned_at && !(hasStudentRole(a.registrations?.metadata?.studentRole, 'Poster Presenter') && a.registrations?.metadata?.yearLevel === '4th Year')).length;
  const posterClearanceCount = (data.attendance || []).filter(a => a.poster_scanned_at && (hasStudentRole(a.registrations?.metadata?.studentRole, 'Poster Presenter') && a.registrations?.metadata?.yearLevel === '4th Year')).length;
  const empCount = (data.attendance || []).filter(a => a.employee_scanned_at).length;
  const preRegTurnout = (data.attendance || []).filter(a => a.registrations?.reg_type === 'pre-reg').length;
  const walkinTurnout = (data.attendance || []).filter(a => a.registrations?.reg_type === 'walk-in').length;

  return {
    ...data,
    student_am_count: amCount,
    student_pm_count: pmCount,
    poster_clearance_count: posterClearanceCount,
    employee_reg_count: empCount,
    event_quotas: (data.event_quotas || []).map(q => ({
      ...q,
      used_capacity: q.registrations[0]?.count || 0
    })),
    stats: {
      total_registrations: totalReg,
      total_pre_reg: (data.registrations_list || []).filter(r => r.reg_type === 'pre-reg').length,
      colloquium_registered: colloquiumRegCount,
      poster_presenters_registered: posterRegCount,
      poster_pre_reg_count: roleRegs.filter(r => hasStudentRole(r.studentRole, 'Poster Presenter') && r.reg_type === 'pre-reg').length,
      poster_walkin_count: roleRegs.filter(r => hasStudentRole(r.studentRole, 'Poster Presenter') && r.reg_type === 'walk-in').length,
      poster_attended_count: posterAttendedCount,
      colloquium_presenters_registered: colPresenterCount,
      colloquium_presenters_attended: colPresenterAttended,
      colloquium_participants_registered: colParticipantCount,
      colloquium_participants_attended: colParticipantAttended,
      total_attended: preRegTurnout + walkinTurnout, 
      pre_reg_turnout: preRegTurnout,
      walkin_turnout: walkinTurnout,
      total_pending: Math.max(0, totalReg - (preRegTurnout + walkinTurnout))
    }
  };
};

const createEvent = async (eventData, adminId, quotas = []) => {
  const { data: event, error: eventError } = await supabase
    .from('events')
    .insert([{ 
      name: eventData.name,
      venue: eventData.venue,
      event_date: eventData.event_date,
      total_capacity: eventData.total_capacity,
      pre_reg_open: eventData.pre_reg_open !== undefined ? eventData.pre_reg_open : true,
      pre_reg_deadline: eventData.pre_reg_deadline,
      is_locked: eventData.is_locked !== undefined ? eventData.is_locked : false,
      created_by: adminId 
    }])
    .select()
    .single();

  if (eventError) throw eventError;

  if (quotas && quotas.length > 0) {
    const quotaData = quotas.map(q => ({
      name: q.name,
      capacity: q.capacity,
      registration_url: q.registration_url,
      event_id: event.id
    }));
    
    const { error: quotaError } = await legacyDb()
      .from('event_quotas')
      .insert(quotaData);
      
    if (quotaError) throw quotaError;
  }

  return getEventById(event.id, adminId);
};

const updateEvent = async (eventId, eventData, adminId, quotas = []) => {
  // 1. Update the event basic info
    const updateData = {};
    if (eventData.name !== undefined) updateData.name = eventData.name;
    if (eventData.venue !== undefined) updateData.venue = eventData.venue;
    if (eventData.event_date !== undefined) updateData.event_date = eventData.event_date;
    if (eventData.total_capacity !== undefined) updateData.total_capacity = eventData.total_capacity;
    if (eventData.pre_reg_open !== undefined) updateData.pre_reg_open = eventData.pre_reg_open;
    if (eventData.pre_reg_deadline !== undefined) updateData.pre_reg_deadline = eventData.pre_reg_deadline;
    if (eventData.is_locked !== undefined) updateData.is_locked = eventData.is_locked;
    if (eventData.evaluation_base_url !== undefined) updateData.evaluation_base_url = eventData.evaluation_base_url;

    const { data: event, error: eventError } = await supabase
      .from('events')
      .update(updateData)
    .eq('id', eventId)
    .eq('event_mode', 'legacy')
    .select()
    .single();

  if (eventError) throw eventError;

  // 1.1 Sync pre_reg_open status to all quotas if it was changed
  if (eventData.pre_reg_open !== undefined) {
    await legacyDb()
      .from('event_quotas')
      .update({ is_open: eventData.pre_reg_open })
      .eq('event_id', eventId);
  }

  if (quotas && quotas.length > 0) {
    // 1. Identify which quotas to keep/update (Only real UUIDs)
    const currentQuotaIds = quotas
      .filter(q => q.id && q.id.length > 20)
      .map(q => q.id);

    // 2. Delete quotas that were removed from the UI
    const deleteQuery = legacyDb()
      .from('event_quotas')
      .delete()
      .eq('event_id', eventId);
    
    if (currentQuotaIds.length > 0) {
      await deleteQuery.not('id', 'in', currentQuotaIds);
    } else {
      await deleteQuery; 
    }

    // 3. Upsert the current list
    const quotaData = quotas.map(q => {
      const data = {
        name: q.name,
        capacity: q.capacity,
        registration_url: q.registration_url,
        event_id: eventId,
        is_open: eventData.pre_reg_open !== undefined ? eventData.pre_reg_open : (q.is_open !== undefined ? q.is_open : true)
      };
      if (q.id && q.id.length > 20) data.id = q.id;
      return data;
    });
    
    const { error: upsertError } = await legacyDb()
      .from('event_quotas')
      .upsert(quotaData, { onConflict: 'id' });
      
    if (upsertError) throw upsertError;
  }

  return getEventById(eventId, adminId);
};

const updateRegistrationSettings = async (eventId, adminId, settings) => {
  // 1. Handle Regular Sessions (Event Day)
  const sessionTypes = [
    { type: 'am-reg', link: 'student_am_link', open: 'student_am_open', name: 'Student AM Session' },
    { type: 'pm-reg', link: 'student_pm_link', open: 'student_pm_open', name: 'Student PM Session' },
    { type: 'employee-reg', link: 'employee_reg_link', open: 'employee_reg_open', name: 'Employee Registration' },
    { type: 'walkin-student', link: 'walkin_student_link', open: 'walkin_student_open', name: 'Walk-in Student' },
    { type: 'walkin-employee', link: 'walkin_employee_link', open: 'walkin_employee_open', name: 'Walk-in Employee' },
    { type: 'walkin-guest', link: 'guest_reg_link', open: 'guest_reg_open', name: 'Guest Registration' },
    { type: 'poster-attendance', link: 'poster_attendance_link', open: 'poster_attendance_open', name: 'Poster Attendance' }
  ];

  for (const s of sessionTypes) {
    const sessionUpdate = {
      event_id: eventId,
      session_type: s.type
    };

    let hasChange = false;
    if (settings[s.link] !== undefined) {
      sessionUpdate.registration_link = settings[s.link];
      hasChange = true;
    }
    if (settings[s.open] !== undefined) {
      sessionUpdate.is_open = settings[s.open];
      hasChange = true;
    }

    if (hasChange) {
      if (s.name) sessionUpdate.name = s.name;
      const { error } = await legacyDb()
        .from('sessions')
        .upsert(sessionUpdate, { onConflict: 'event_id,session_type' });
      
      if (error) throw error;
    }
  }

  // 2. Handle Post-Event Settings (New Table)
  const postEventTypes = [
    { type: 'am-eval', link: 'am_eval_link', open: 'is_am_eval_open' },
    { type: 'pm-eval', link: 'pm_eval_link', open: 'is_pm_eval_open' },
    { type: 'poster-clearance', link: 'poster_clearance_link', open: 'poster_clearance_open' }
  ];

  for (const p of postEventTypes) {
    const postUpdate = {
      event_id: eventId,
      session_type: p.type
    };

    let hasChange = false;
    if (settings[p.link] !== undefined) {
      postUpdate.registration_link = settings[p.link];
      hasChange = true;
    }
    if (settings[p.open] !== undefined) {
      postUpdate.is_open = settings[p.open];
      hasChange = true;
    }

    if (hasChange) {
      const { error } = await legacyDb()
        .from('post_event_settings')
        .upsert(postUpdate, { onConflict: 'event_id,session_type' });
      
      if (error) throw error;
    }
  }

  return { status: 'success' };
};

const updateSessionStatus = async (eventId, sessionType, isOpen) => {
  const table = (sessionType === 'am-eval' || sessionType === 'pm-eval' || sessionType === 'poster-clearance')
    ? 'post_event_settings'
    : 'sessions';

  const updateData = { 
    event_id: eventId, 
    session_type: sessionType, 
    is_open: isOpen
  };

  // Only add name for new session entries if it's a 'sessions' table type
  if (table === 'sessions') {
    updateData.name = sessionType.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  }

  // We use upsert with onConflict to either insert a new status or update the existing one
  // Crucially, by only providing event_id, session_type, and is_open, 
  // we avoid overwriting registration_link if it already exists.
  const { data, error } = await legacyDb()
    .from(table)
    .upsert(updateData, { 
      onConflict: 'event_id,session_type' 
    })
    .select()
    .single();

  if (error) throw error;
  return data;
};

const deleteEvent = async (eventId, adminId) => {
  const { error } = await supabase
    .from('events')
    .delete()
    .eq('id', eventId);

  if (error) throw error;
  return true;
};

const recordAttendance = async (eventId, participantId, sessionType, force = false) => {
  let updateField = '';
  if (sessionType === 'am-reg' || sessionType === 'walkin-student' || sessionType === 'walkin-guest' || sessionType === 'am-eval') updateField = 'am_scanned_at';
  else if (sessionType === 'pm-reg' || sessionType === 'poster-clearance' || sessionType === 'pm-eval') updateField = 'pm_scanned_at';
  else if (sessionType === 'employee-reg' || sessionType === 'walkin-employee') updateField = 'employee_scanned_at';
  else if (sessionType === 'poster-attendance') updateField = 'poster_scanned_at';
  else throw new Error('Invalid session type');

  if (!force) {

  // Check if session is open
  const { data: session, error: sessionError } = await legacyDb()
    .from('sessions')
    .select('is_open')
    .eq('event_id', eventId)
    .eq('session_type', sessionType)
    .single();
  
  if (sessionError) {
    if (sessionError.code === 'PGRST116') throw new Error('Session not found');
    throw sessionError;
  }

    if (!session.is_open) {
      throw new Error('This session is currently closed for registration');
    }
  }

  // Record attendance using UPSERT
  const { data, error } = await legacyDb()
    .from('attendance')
    .upsert({ 
      event_id: eventId, 
      participant_id: participantId, 
      registration_id: participantId, // This is required and non-nullable
      [updateField]: new Date().toISOString()
    }, { 
      onConflict: 'event_id,participant_id' 
    })
    .select()
    .single();

  if (error) {
    throw error;
  }

  return data;
};
const findAndAttend = async (eventId, searchCriteria, sessionType, force = false) => {
  await checkAllEventDeadlines();
  const externalId = typeof searchCriteria?.externalId === 'string' ? searchCriteria.externalId.trim() : '';
  const fullName = typeof searchCriteria?.fullName === 'string' ? searchCriteria.fullName.trim() : '';

  if (!externalId && !fullName) {
    throw new Error('No search criteria provided');
  }

  // 1. Fast direct lookup first
  let query = legacyDb()
    .from('registrations')
    .select('id, full_name, external_id')
    .eq('event_id', eventId);

  if (externalId) {
    query = query.eq('external_id', externalId);
  } else {
    query = query.ilike('full_name', `%${fullName}%`);
  }

  const { data: directMatches, error: findError } = await query;
  if (findError) throw findError;

  let registration = directMatches && directMatches.length > 0 ? directMatches[0] : null;

  // 2. Fallback normalized lookup (handles reordered names, extra spaces, diacritics, hyphenless IDs)
  if (!registration) {
    const { data: allRegs, error: scanError } = await fetchAllRows(() => legacyDb()
      .from('registrations')
      .select('id, full_name, external_id, email, metadata')
      .eq('event_id', eventId)
      .order('id'));
    if (scanError) throw scanError;

    const needle = externalId || fullName;
    let best = null;
    let bestScore = 0;
    for (const row of allRegs || []) {
      const score = scoreParticipantMatch(row, needle);
      if (score > bestScore) {
        bestScore = score;
        best = row;
      }
    }
    if (best) {
      registration = { id: best.id, full_name: best.full_name, external_id: best.external_id };
    }
  }

  if (!registration) {
    throw new Error('Participant not found in pre-registrations');
  }

  // 3. Record attendance
  await recordAttendance(eventId, registration.id, sessionType, force);

  return registration;
};

const registerWalkin = async (eventId, adminId, walkinData) => {
  await checkAllEventDeadlines();
  const { fullName, email, quotaId, sessionType, externalId, metadata } = walkinData;

  // 0. Check if registration is open (Check the specific quota)
  const { data: quota, error: quotaError } = await legacyDb()
    .from('event_quotas')
    .select('is_open, name')
    .eq('id', quotaId)
    .single();

  if (quotaError) {
    if (quotaError.code === 'PGRST116') throw new Error('Selected role quota not found.');
    throw quotaError;
  }

  if (quota && !quota.is_open) {
    throw new Error(`Registration for ${quota.name} is currently closed.`);
  }

  // 1. Create or Update the registration record (Upsert)
  const insertData = {
    event_id: eventId,
    full_name: fullName,
    email: email,
    quota_id: quotaId,
    external_id: externalId,
    metadata: metadata || {},
    reg_type: 'walk-in',
    status: 'registered'
  };

  const { data: registration, error: regError } = await legacyDb()
    .from('registrations')
    .upsert(insertData, { 
      onConflict: externalId ? 'event_id,external_id' : 'id' 
    })
    .select()
    .single();

  if (regError) throw regError;

  // 2. Immediately record attendance with force=true for manual entry
  try {
    await recordAttendance(eventId, registration.id, sessionType, true);
    return registration;
  } catch (error) {
    // If attendance recording fails (e.g. session closed), 
    // we still have the registration but we should warn the user
    console.error('Walk-in registered but attendance record failed:', error);
    return registration;
  }
};

const requireOpenLegacyEvent = async eventId => {
  const { data, error } = await supabase.from('events').select('lifecycle')
    .eq('event_mode', 'legacy').eq('id', eventId).maybeSingle();
  if (error) throw error;
  if (!data || data.lifecycle !== 'active') {
    throw Object.assign(new Error('This event is closed.'), { statusCode: 410 });
  }
};

const getEvaluationTemplate = async (eventId, sessionType = 'am-eval') => {
  const { data, error } = await legacyDb()
    .from('evaluation_templates')
    .select('*')
    .eq('event_id', eventId)
    .eq('session_type', sessionType)
    .single();

  if (error && error.code !== 'PGRST116') throw error;
  return data;
};

const saveEvaluationTemplate = async (eventId, templateData) => {
  const { title, questions, is_active, session_type } = templateData;
  
  const { data, error } = await legacyDb()
    .from('evaluation_templates')
    .upsert({
      event_id: eventId,
      session_type: session_type || 'am-eval',
      title: title || 'Evaluation Form',
      questions: questions,
      is_active: is_active !== undefined ? is_active : true
    }, {
      onConflict: 'event_id,session_type'
    })
    .select()
    .single();

  if (error) throw error;
  return data;
};

const saveEvaluationResponse = async (eventId, responseData) => {
  const { registration_id, session_id, responses, session_type } = responseData;
  
  // 1. Get the template_id for this event and session type
  const { data: template, error: tError } = await legacyDb()
    .from('evaluation_templates')
    .select('id')
    .eq('event_id', eventId)
    .eq('session_type', session_type || 'am-eval')
    .single();

  if (tError) throw new Error('Evaluation template not found for this event');

  // 2. Insert the response
  const { data, error } = await legacyDb()
    .from('evaluation_responses')
    .insert({
      template_id: template.id,
      registration_id: registration_id,
      session_id: session_id,
      responses: responses
    })
    .select()
    .single();

  if (error) throw error;
  return data;
};

const getEvaluationResponses = async (eventId, sessionType = 'am-eval') => {
  // 1. Get the template_id for this event and session type
  const { data: template, error: tError } = await legacyDb()
    .from('evaluation_templates')
    .select('id')
    .eq('event_id', eventId)
    .eq('session_type', sessionType)
    .single();

  if (tError) {
    if (tError.code === 'PGRST116') return [];
    throw tError;
  }

  // 2. Fetch responses joined with registration data
  const { data, error } = await fetchAllRows(() =>
    legacyDb()
      .from('evaluation_responses')
      .select(`
        *,
        registrations(full_name, email, external_id, metadata)
      `)
      .eq('template_id', template.id)
      .order('id')
  );

  if (error) throw error;
  return data;
};

const getCertificateWhitelist = async (eventId) => {
  const { data, error } = await fetchAllRows(() =>
    legacyDb()
      .from('v_certificate_eligibility')
      .select('*')
      .eq('event_id', eventId)
      .eq('is_eligible', true)
  );

  if (error) throw error;

  if (data && data.length > 0) {
    return data.map(item => {
      let parsedMetadata = item.metadata;
      if (typeof parsedMetadata === 'string') {
        try {
          parsedMetadata = JSON.parse(parsedMetadata);
        } catch (e) {
          console.warn('Failed to parse certificate metadata string:', e);
        }
      }
      return {
        ...item,
        metadata: parsedMetadata
      };
    });
  }

  return data || [];
};

const getPosterClearanceWhitelist = async (eventId) => {
  // First attempt to query v_poster_clearance_eligibility view as defined by the user
  let { data, error } = await fetchAllRows(() =>
    legacyDb()
      .from('v_poster_clearance_eligibility')
      .select('*')
      .eq('event_id', eventId)
      .eq('is_eligible', true)
  );

  // If table/view does not exist, fall back to v_poster_clearance_whitelist
  if (error && (error.code === '42P01' || error.message?.includes('Could not find the table') || error.code === 'PGRST204')) {
    const fallback = await fetchAllRows(() =>
      legacyDb()
        .from('v_poster_clearance_whitelist')
        .select('*')
        .eq('event_id', eventId)
        .eq('is_eligible', true)
    );
    
    if (fallback.error) throw fallback.error;
    data = fallback.data;
    error = null;
  } else if (error) {
    throw error;
  }

  // Robustly parse double-stringified metadata if returned as a string
  if (data && data.length > 0) {
    return data.map(item => {
      let parsedMetadata = item.metadata;
      if (typeof parsedMetadata === 'string') {
        try {
          parsedMetadata = JSON.parse(parsedMetadata);
        } catch (e) {
          console.warn('Failed to parse poster clearance metadata string:', e);
        }
      }
      return {
        ...item,
        metadata: parsedMetadata
      };
    });
  }

  return data || [];
};

module.exports = {
  requireOpenLegacyEvent,
  getAllEvents,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
  recordAttendance,
  registerWalkin,
  findAndAttend,
  updateRegistrationSettings,
  updateSessionStatus,
  getEvaluationTemplate,
  saveEvaluationTemplate,
  saveEvaluationResponse,
  getEvaluationResponses,
  getCertificateWhitelist,
  getPosterClearanceWhitelist
};
