/// <reference types="jest" />
import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ScheduledEventSettings from '../ScheduledEventSettings';
import { exportWorkspaceReport, workspaceRequest } from '../../lib/eventWorkspace';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../../lib/eventWorkspace', () => ({
  workspaceRequest: jest.fn(), exportWorkspaceReport: jest.fn(), getCachedWorkspace: () => undefined, newEventRequestId: () => 'role-id',
  calendarDay: (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-'),
}));
jest.mock('../../lib/eventSelection', () => ({ useEventSelection: () => ({ selectEvent: jest.fn() }) }));
jest.mock('react-native-modal-datetime-picker', () => {
  const { Pressable, Text } = require('react-native');
  return ({ isVisible, mode, date, onConfirm }: {
    isVisible: boolean; mode: string; date: Date; onConfirm: (date: Date) => void;
  }) => isVisible ? <>
    <Pressable onPress={() => onConfirm(mode === 'date' ? date : new Date(2040, 0, 1, 8, 0))}>
      <Text>{mode} picker</Text>
    </Pressable>
    {mode === 'time' && <Pressable onPress={() => onConfirm(new Date(2040, 0, 1, 8, 30))}>
      <Text>Choose 08:30</Text>
    </Pressable>}
  </> : null;
});
jest.mock('expo-sharing', () => ({}));
jest.mock('lucide-react-native', () => Object.fromEntries(
  ['Calendar', 'ChevronRight', 'Clock', 'LayoutDashboard', 'Users', 'Plus', 'Star', 'ClipboardCheck', 'Save', 'QrCode', 'MapPin', 'Pencil', 'Download', 'SlidersHorizontal', 'X', 'FileSpreadsheet', 'FileText']
    .map(name => [name, () => null]),
));
jest.mock('expo-file-system/legacy', () => ({}));

test('Pre-Reg opens one form editor with all participant categories', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const roles = ['Students', 'Faculty'].map(name => ({
    id: name.toLowerCase(), name, registration_capacity: 20, required_fields: [], student_priority: false,
  }));
  const navigate = jest.fn();
  jest.mocked(workspaceRequest).mockResolvedValueOnce({ event, roles, venues: [], sessions: [] });
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="pre-reg" />);
  expect(await screen.findByText('Pre-Registration Form')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Design Pre-Registration Form' }));
  expect(screen.queryByRole('button', { name: 'Faculty' })).toBeNull();
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('EvaluationForm', {
    eventId: 'school', eventName: 'Science Fair', formType: 'pre-registration',
    registrationRoles: [{ id: 'students', name: 'Students' }, { id: 'faculty', name: 'Faculty' }],
  });
});

test('pre-registration shows one QR when the event has a shared form link', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const url = 'https://forms.example.edu/forms/summit?type=pre-registration';
  const roles = ['Student', 'Alumni'].map(name => ({
    id: name.toLowerCase(), name, registration_capacity: 20, required_fields: [], student_priority: false,
    registration_url: url, qr_url: null,
  }));
  jest.mocked(workspaceRequest).mockResolvedValue({ event, roles, venues: [], sessions: [], pre_registration_url: url });
  const navigate = jest.fn();
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="pre-reg" />);

  fireEvent.press(await screen.findByLabelText('Pre-registration QR code'));
  expect(screen.getAllByLabelText(/QR code$/)).toHaveLength(1);
  expect(navigate).toHaveBeenCalledWith('QRGenerator', expect.objectContaining({ url }));
  fireEvent.press(screen.getByRole('button', { name: 'Design Pre-Registration Form' }));
  expect(navigate).toHaveBeenLastCalledWith('EvaluationForm', expect.objectContaining({
    eventId: 'summit', formType: 'pre-registration',
  }));
});

test('Summit Pre-Reg offers Google Forms import and the custom ZapRoll form independently', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    student_pre_registration_only: true,
  } as const;
  const googleForm = 'https://docs.google.com/forms/example';
  const categories = ['Information Technology Student', 'Information Systems Student', 'Computer Science Student', 'CCS Faculty Member', 'Alumni', 'Other'];
  const roles = ['Student', 'CCS Faculty Member', 'Alumni', 'Other'].map(name => ({
    id: name, name, registration_capacity: 20, required_fields: [],
  }));
  const navigate = jest.fn();
  const workspace = {
    event, roles, venues: [], sessions: [], registration_categories: categories,
    google_forms_registration_url: googleForm, pre_registration_url: 'https://forms.example.edu/old',
  };
  jest.mocked(workspaceRequest).mockImplementation(async <T,>(path?: string) => (
    path?.endsWith('/enable-registration-categories') ? { ...event, student_pre_registration_only: false } : workspace
  ) as T);
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="pre-reg" />);
  fireEvent.press(await screen.findByLabelText('Google Forms registration QR code'));
  expect(screen.getByText(/Edit registration questions in Google Forms/)).toBeTruthy();
  expect(navigate).toHaveBeenLastCalledWith('QRGenerator', expect.objectContaining({ url: googleForm }));
  fireEvent.press(screen.getByRole('button', { name: 'Import responses' }));
  expect(navigate).toHaveBeenLastCalledWith('SummitRegistrationImport', {
    eventId: event.id, eventName: event.name, timeZone: event.timezone, registrationUrl: googleForm,
  });
  fireEvent.press(screen.getByRole('button', { name: 'Design Pre-Registration Form' }));
  expect(navigate).toHaveBeenLastCalledWith('EvaluationForm', expect.objectContaining({
    registrationRoles: roles.map(({ id, name }) => ({ id, name })), registrationCategories: categories, categoriesEnabled: false,
  }));
  fireEvent.press(screen.getByRole('button', { name: 'Enable all participant categories' }));
  await waitFor(() => expect(workspaceRequest).toHaveBeenCalledWith('/summit/actions/enable-registration-categories', {}));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Enable all participant categories' })).toBeNull());
  expect(screen.getByRole('button', { name: 'Import responses' })).toBeTruthy();
});

test('student-only pre-registration opens the Student template directly', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    student_pre_registration_only: true,
  } as const;
  const roles = ['Alumni', 'Student'].map(name => ({
    id: name.toLowerCase(), name, registration_capacity: 20, required_fields: [], student_priority: false,
  }));
  const navigate = jest.fn();
  jest.mocked(workspaceRequest).mockResolvedValueOnce({ event, roles, venues: [], sessions: [] });
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="pre-reg" />);

  fireEvent.press(await screen.findByRole('button', { name: 'Design Pre-Registration Form' }));
  expect(navigate).toHaveBeenCalledWith('EvaluationForm', expect.objectContaining({
    registrationRoles: [{ id: 'student', name: 'Student' }],
  }));
  expect(screen.queryByText('Alumni')).toBeNull();
});

test('participant category filtering stays active when loading the next page', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
  } as const;
  const category = 'Computer Science Student';
  const categories = [category, 'Alumni'];
  const student = { id: 'student', full_name: 'Sample Student', source: 'pre-reg', participant_category: category };
  const request = jest.mocked(workspaceRequest);
  request.mockResolvedValueOnce({ people: [], next: null, categories, categoryCounts: { [category]: 2, Alumni: 0 } })
    .mockResolvedValueOnce({ event, roles: [], venues: [], sessions: [] })
    .mockResolvedValueOnce({ people: [student], next: 'student', categories })
    .mockResolvedValueOnce({ people: [{ ...student, id: 'second', full_name: 'Second Student' }], next: null, categories });

  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="pre-reg" showParticipants />);
  fireEvent.press(await screen.findByRole('button', { name: 'Filters' }));
  expect(screen.getByRole('button', { name: 'Alumni (0)' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: `${category} (2)` }));
  fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));

  expect(await screen.findByText('Second Student')).toBeTruthy();
  expect(screen.getByText('Sample Student')).toBeTruthy();
  expect(screen.getByRole('button', { name: `${category} (2)` })).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/summit/participants?category=Computer%20Science%20Student');
  expect(request).toHaveBeenCalledWith('/summit/participants?after=student&category=Computer%20Science%20Student');
});

test('Attendance Form Builder opens one unified attendance editor for all sessions', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const navigate = jest.fn();
  const session = { id: 'morning', venue_id: 'hall', title: 'Morning check-in', capacity: 20,
    starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-01T00:30:00Z' };
  jest.mocked(workspaceRequest).mockResolvedValueOnce({
    event, roles: [], venues: [{ id: 'hall', name: 'Auditorium' }], sessions: [session],
  });
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="event-day" />);
  fireEvent.press(await screen.findByRole('button', { name: 'Design Attendance Form' }));
  expect(navigate).toHaveBeenCalledWith('EvaluationForm', {
    eventId: 'school', eventName: 'Science Fair', formType: 'attendance', sessionCount: 1,
  });
});

test('Summit attendance keeps the opening sessions together and uses the hosted QR', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const morningId = 'bde8d1a2-b528-483b-9542-d15fabff3cd5';
  const afternoonId = '9754bb37-ac85-46ab-8261-3ce97e6c488f';
  const url = `https://synergy-zaproll.vercel.app/forms/${morningId}?type=attendance`;
  const qr = `${url}&eventId=summit&sessionId=${morningId}`;
  const sessions = [{
    id: morningId, title: 'Opening Morning Session',
    starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z',
    attendance_open_override: null, attendance_url: url, attendance_qr_url: qr,
  }, {
    id: 'quiz-bee', title: 'Quiz Bee', starts_at: '2026-12-02T02:15:00Z', ends_at: '2026-12-02T09:00:00Z',
    attendance_open_override: null,
  }, {
    id: afternoonId, title: 'Opening Afternoon Session',
    starts_at: '2026-12-02T05:00:00Z', ends_at: '2026-12-02T09:15:00Z',
    attendance_open_override: null,
  }];
  jest.mocked(workspaceRequest).mockResolvedValueOnce({
    event, roles: [], venues: [], sessions, central_attendance_path: '/api/event-workspace/summit/student-checkin',
  });
  const navigate = jest.fn();
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="event-day" />);

  fireEvent.press(await screen.findByLabelText('Attendance form QR code'));
  expect(screen.getAllByLabelText(/QR code$/)).toHaveLength(1);
  expect(screen.getAllByRole('switch').map(control => control.props.accessibilityLabel)).toEqual([
    'Attendance for Opening Morning Session', 'Attendance for Opening Afternoon Session', 'Attendance for Quiz Bee',
  ]);
  expect(screen.queryByText('Central student check-in')).toBeNull();
  expect(screen.getByText('Design Attendance Form')).toBeTruthy();
  expect(navigate).toHaveBeenCalledWith('QRGenerator', expect.objectContaining({
    url: qr,
    type: 'session-attendance',
    sessionDay: expect.stringMatching(/^Day 1 · /),
  }));
});

test('check-in shows the sessions for the selected day', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2040-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const sessions = [{ id: 'day-one', title: 'Opening', starts_at: '2040-12-02T00:00:00Z', ends_at: '2040-12-02T01:00:00Z' },
    { id: 'day-two', title: 'Finale', starts_at: '2040-12-03T00:00:00Z', ends_at: '2040-12-03T01:00:00Z' }];
  jest.mocked(workspaceRequest).mockResolvedValueOnce({ event, roles: [], venues: [], sessions });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="event-day" />);

  expect(await screen.findByText('Opening')).toBeTruthy();
  expect(screen.getByLabelText('Attendance for Opening')).toBeDisabled();
  expect(screen.getByText(/Manual controls require a backend update/)).toBeTruthy();
  expect(screen.queryByText('Finale')).toBeNull();
  fireEvent.press(screen.getAllByRole('tab')[1]);
  expect(screen.getByText('Finale')).toBeTruthy();
  expect(screen.queryByText('Opening')).toBeNull();
});

test('staff check-in uses the selected Summit session and displays rejection and retry results', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const session = { id: 'morning', title: 'Opening Morning', venue_id: 'hall',
    starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z', attendance_open_override: true };
  const workspace = { event, roles: [], venues: [], sessions: [session],
    google_forms_registration_url: 'https://docs.google.com/forms/example' };
  const request = jest.mocked(workspaceRequest);
  request.mockResolvedValueOnce(workspace)
    .mockRejectedValueOnce(new Error('Unable to match a registration for this session.'))
    .mockResolvedValueOnce({ created: false })
    .mockResolvedValueOnce(workspace);
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="event-day" />);
  fireEvent.press(await screen.findByRole('button', { name: 'Staff check-in for Opening Morning' }));
  fireEvent.changeText(screen.getByLabelText('Student number or registration email'), 'faculty@example.test');
  fireEvent.press(screen.getByRole('button', { name: 'Record check-in' }));
  expect(await screen.findByText('Unable to match a registration for this session.')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Student number or registration email'), '26-0042');
  fireEvent.press(screen.getByRole('button', { name: 'Record check-in' }));
  expect(await screen.findByText('This participant is already checked in.')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/summit/sessions/morning/staff-checkin', { email: 'faculty@example.test' });
  expect(request).toHaveBeenCalledWith('/summit/sessions/morning/staff-checkin', { student_number: '26-0042' });
});

test('closes one attendance session and restores its scheduled window', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const session = { id: 'morning', venue_id: 'hall', title: 'Morning check-in', capacity: 20,
    starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 3600000).toISOString(),
    checkin_opens_at: new Date(Date.now() - 3600000).toISOString(), attendance_open_override: null };
  jest.mocked(workspaceRequest).mockResolvedValueOnce({ event, roles: [], venues: [], sessions: [session] })
    .mockResolvedValueOnce({ id: session.id, attendance_open_override: false })
    .mockResolvedValueOnce({ id: session.id, attendance_open_override: null });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="event-day" />);

  const toggle = await screen.findByLabelText('Attendance for Morning check-in');
  fireEvent(toggle, 'valueChange', false);
  expect(await screen.findByText('Closed · Manual control')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/attendance-status', { id: 'morning', open: false });
  fireEvent.press(screen.getByText('Use schedule'));
  expect(await screen.findByText('Open · Follows schedule')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/attendance-status', { id: 'morning', open: null });
});

test('edits a venue inline and saves its role limits for the selected event', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const venue = { id: 'hall', name: 'Main Hall', capacity: 50, role_caps: { student: 40 } };
  const workspace = { event, venues: [venue], roles: [{ id: 'student', name: 'Students', registration_capacity: 40, required_fields: [], student_priority: false }], sessions: [] };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce({})
    .mockResolvedValue({ ...workspace, venues: [{ ...venue, capacity: 60, role_caps: { student: 55 } }] });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);
  fireEvent.press(await screen.findByLabelText('Edit Main Hall'));
  expect(screen.getByText('Event schedule')).toBeTruthy();
  expect(screen.getByDisplayValue('Science Fair')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '60');
  fireEvent.changeText(screen.getByLabelText('Students capacity'), '55');
  fireEvent.press(screen.getByText('Save venue'));
  expect(await screen.findByText('Students · 55')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/venue', {
    id: 'hall', name: 'Main Hall', capacity: 60, role_caps: { student: 55 },
  });
});

test('student-only Setup shows venue capacity and keeps existing allocations when saved', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    student_pre_registration_only: true,
  } as const;
  const roles = ['Student', 'Alumni'].map(name => ({
    id: name.toLowerCase(), name, registration_capacity: 40, required_fields: [], student_priority: false,
    registrations: [{ count: 6 }],
  }));
  const venue = { id: 'hall', name: 'Auditorium', capacity: 50, role_caps: { student: 25, alumni: 10 } };
  const sessions = [
    { id: 'opening', title: 'Opening', venue_id: venue.id, capacity: 25, checkins: [{ count: 18 }],
      starts_at: '2026-12-02T00:00:00Z', ends_at: '2026-12-02T00:30:00Z' },
    { id: 'finale', title: 'Finale', venue_id: venue.id, capacity: 10, checkins: [{ count: 10 }],
      starts_at: '2026-12-02T01:00:00Z', ends_at: '2026-12-02T01:30:00Z' },
  ];
  const workspace = { event, roles, venues: [venue], sessions };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce({})
    .mockResolvedValueOnce({ ...workspace, venues: [{ ...venue, role_caps: { student: 30, alumni: 10 } }] });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);

  expect(await screen.findByText('Student quota')).toBeTruthy();
  expect(screen.queryByLabelText('Add role')).toBeNull();
  expect(screen.queryByText('Alumni')).toBeNull();
  expect(screen.getByText('35 allocated')).toBeTruthy();
  expect(screen.getByText('15 unallocated')).toBeTruthy();
  expect(screen.getByText('7 seats left')).toBeTruthy();
  expect(screen.getByText('Full')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Edit Auditorium'));
  expect(screen.queryByLabelText('Alumni capacity')).toBeNull();
  expect(screen.getByText('Up to 40 seats can be allocated to students.')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Student capacity'), '10');
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '20');
  expect(screen.getByText('In Event schedule, lower Opening from 25 to 20 seats or fewer before saving this venue.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save venue' })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '50');
  fireEvent.changeText(screen.getByLabelText('Student capacity'), '41');
  expect(screen.getByText('Student capacity cannot exceed 40 seats.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save venue' })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('Student capacity'), '30');
  fireEvent.press(screen.getByText('Save venue'));
  expect(await screen.findByText('40 allocated')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/summit/actions/venue', {
    id: 'hall', name: 'Auditorium', capacity: 50, role_caps: { student: 30, alumni: 10 },
  });
  fireEvent.press(screen.getByLabelText('Edit Opening'));
  expect(screen.getByLabelText('Student capacity')).toBeTruthy();
  expect(screen.queryByLabelText('Alumni capacity')).toBeNull();
});

test('reduces a student venue and its linked sessions in one Setup save', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    student_pre_registration_only: true,
  } as const;
  const venue = { id: 'hall', name: 'Seminar Room', capacity: 500, role_caps: { student: 249 } };
  const session = { id: 'workshop', title: 'Workshop', venue_id: venue.id, capacity: 500, role_caps: { student: 249 },
    starts_at: '2026-12-02T00:00:00Z', ends_at: '2026-12-02T01:00:00Z' };
  const workspace = {
    event, venues: [venue], sessions: [session],
    roles: [{ id: 'student', name: 'Student', registration_capacity: 249, student_priority: true, required_fields: [] }],
  };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      ...workspace,
      venues: [{ ...venue, capacity: 100, role_caps: { student: 100 } }],
      sessions: [{ ...session, capacity: 100, role_caps: { student: 100 } }],
    });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);

  fireEvent.press(await screen.findByLabelText('Edit Seminar Room'));
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '100');
  expect(screen.getByText(/Student allocation to 100 seats/)).toBeTruthy();
  expect(screen.getByText('Workshop · 500 → 100 seats')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Save venue and sessions' }));
  expect(await screen.findByText('100 seats total')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/summit/actions/venue', {
    id: 'hall', name: 'Seminar Room', capacity: 100, role_caps: { student: 100 },
    expected_venue: { name: venue.name, capacity: 500, role_caps: { student: 249 } },
    affected_sessions: { workshop: { capacity: 500, role_caps: { student: 249 } } },
  });
});

test('shared-capacity Setup edits a venue once and shows the inherited limit in each session', async () => {
  const event = {
    id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    student_pre_registration_only: true, shared_venue_capacity: true,
  } as const;
  const venue = { id: 'hall', name: 'Auditorium', capacity: 500, role_caps: { student: 500 } };
  const sessions = ['Morning', 'Afternoon'].map((title, index) => ({
    id: title, title, venue_id: venue.id, capacity: 500, role_caps: { student: 500 }, reserved_students: 0,
    starts_at: `2026-12-02T0${index * 2}:00:00Z`, ends_at: `2026-12-02T0${index * 2 + 1}:00:00Z`,
  }));
  const workspace = {
    event, venues: [venue], sessions,
    roles: [{ id: 'student', name: 'Student', registration_capacity: 249, student_priority: true, required_fields: [] }],
  };
  const updated = {
    ...workspace,
    venues: [{ ...venue, capacity: 100, role_caps: { student: 100 } }],
    sessions: sessions.map(session => ({ ...session, capacity: 100, role_caps: { student: 100 } })),
  };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce({}).mockResolvedValue(updated);
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);

  expect(await screen.findByText('Venues and sessions')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Edit Auditorium'));
  expect(screen.queryByLabelText('Student capacity')).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '100');
  fireEvent.press(screen.getByRole('button', { name: 'Save venue' }));
  expect(await screen.findByText('100 seats total')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/summit/actions/venue', {
    id: 'hall', name: 'Auditorium', capacity: 100, role_caps: { student: 100 },
    expected_venue: { name: 'Auditorium', capacity: 500, role_caps: { student: 500 } },
  });
  for (const title of ['Morning', 'Afternoon']) {
    fireEvent.press(screen.getByLabelText(`Edit ${title}`));
    expect(screen.getByText('100 seats from Auditorium')).toBeTruthy();
    expect(screen.queryByLabelText('Total capacity')).toBeNull();
    expect(screen.queryByLabelText('Student capacity')).toBeNull();
    fireEvent.press(screen.getByText('Cancel'));
  }
});

test('adds a second event day and saves a session using only time pickers', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const venue = { id: 'hall', name: 'Auditorium', capacity: 50, role_caps: { student: 40 } };
  const workspace = { event, venues: [venue], roles: [{ id: 'student', name: 'Students', registration_capacity: 40, required_fields: [], student_priority: false }], sessions: [] };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce({}).mockResolvedValue(workspace);
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);
  fireEvent.press(await screen.findByText('Add event day'));
  fireEvent.press(screen.getByText('date picker'));
  fireEvent.press(screen.getByText('Add session to Day 2'));
  fireEvent.changeText(screen.getByLabelText('Session title'), 'Auditorium Registration');
  fireEvent.press(screen.getByRole('radio', { name: 'Auditorium' }));
  fireEvent.press(screen.getByLabelText('Session starts'));
  fireEvent.press(screen.getByText('time picker'));
  fireEvent.press(screen.getByLabelText('Session ends'));
  fireEvent.press(screen.getByText('Choose 08:30'));
  fireEvent.press(screen.getByText('Save session'));
  await waitFor(() => expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/session', expect.objectContaining({
    venue_id: 'hall', starts_at: '2026-12-02T00:00:00.000Z', ends_at: '2026-12-02T00:30:00.000Z',
    checkin_opens_at: '2026-12-02T00:00:00.000Z', walkins_open_at: '2026-12-02T00:30:00.000Z',
    attendance_url: '',
  })));
});

test('a draft opens with inline identity settings and empty event-specific configuration', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const workspace = { event, roles: [], venues: [], sessions: [] };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce({ ...event, name: 'Research Fair' }).mockResolvedValue(workspace);
  const props = { event, navigation: {} as never };
  const view = render(<ScheduledEventSettings {...props} activeTab="setup" />);
  await screen.findByText('Event details');
  expect(screen.getByDisplayValue('Science Fair')).toBeTruthy();
  expect(screen.queryByLabelText('Pre-registration open')).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Event Name'), 'Research Fair');
  fireEvent.press(screen.getByText('Save event details'));
  await waitFor(() => expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/settings', {
    name: 'Research Fair', event_date: event.event_date, registration_opens_at: null, pre_reg_deadline: null,
  }));
  view.rerender(<ScheduledEventSettings {...props} activeTab="pre-reg" />);
  expect(screen.getByLabelText('Pre-registration open')).toBeTruthy();
  expect(screen.queryByText('Event details')).toBeNull();
  view.rerender(<ScheduledEventSettings {...props} activeTab="setup" />);
  expect(screen.getByLabelText('Add venue')).toBeDisabled();
  expect(screen.getByText('Add a venue before scheduling a session.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Add session to Day 1' })).toBeDisabled();
  view.rerender(<ScheduledEventSettings {...props} activeTab="post-event" />);
  expect(screen.getByText('Evaluation Forms')).toBeTruthy();
});

test('adds a quota inline, preserves the event identity, and shows pre-registration usage', async () => {
  const event = { id: 'school', name: 'Science Fair', event_date: '2026-12-01', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'draft', registration_opens_at: null, pre_reg_deadline: null } as const;
  const workspace = { event, roles: [], venues: [], sessions: [] };
  const role = { id: 'role-id', name: 'Faculty', registration_capacity: 20, registration_url: null,
    required_fields: [], student_priority: false, registrations: [{ count: 3 }] };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace).mockResolvedValueOnce(role)
    .mockResolvedValue({ ...workspace, roles: [role] });
  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="setup" />);
  fireEvent.press(await screen.findByRole('button', { name: 'Add role' }));
  fireEvent.changeText(screen.getByLabelText('Role'), 'Faculty');
  fireEvent.changeText(screen.getByLabelText('Slots'), '20');
  expect(screen.getByDisplayValue('Science Fair')).toBeTruthy();
  fireEvent.press(screen.getByText('Save role'));
  expect(await screen.findByText('17 left')).toBeTruthy();
  expect(workspaceRequest).toHaveBeenCalledWith('/school/actions/role', {
    id: 'role-id', name: 'Faculty', registration_capacity: 20, required_fields: [], student_priority: false,
    registration_url: undefined,
  });
});

test('Check-in opens per-session roster, runs server-side student lookup, and displays rostered sessions', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const session = { id: 'morning', venue_id: 'hall', title: 'Opening Morning', capacity: 100, reserved: 25,
    starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z', attendance_open_override: true };
  const workspace = { event, roles: [], venues: [{ id: 'hall', name: 'Auditorium', capacity: 100, role_caps: {} }], sessions: [session] };
  const request = jest.mocked(workspaceRequest);
  request
    .mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce({
      people: [{
        id: 'p1', full_name: 'Ana Cruz', email: 'ana@example.test', student_number: '26-0042',
        role_id: 'student', source: 'pre-reg', participant_category: 'Computer Science Student',
        sessions: [{ id: 'morning', title: 'Opening Morning', checked_in: true }],
      }],
      next: null,
    })
    .mockResolvedValueOnce({
      people: [{
        id: 'p1', full_name: 'Ana Cruz', email: 'ana@example.test', student_number: '26-0042',
        role_id: 'student', source: 'pre-reg', participant_category: 'Computer Science Student',
        sessions: [{ id: 'morning', title: 'Opening Morning', checked_in: true }],
      }],
      next: null,
    });

  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="event-day" />);
  fireEvent.press(await screen.findByRole('button', { name: 'View roster for Opening Morning' }));
  expect(await screen.findByText('Opening Morning roster')).toBeTruthy();
  expect(screen.getByText('26-0042 · Computer Science Student · 1 session')).toBeTruthy();
  fireEvent.press(screen.getByText('Ana Cruz'));
  expect(await screen.findByText('✓ Opening Morning')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(request).toHaveBeenCalledWith('/summit/participants?sessionId=morning');

  fireEvent.changeText(screen.getByLabelText('Search participant records'), '26-0042');
  fireEvent.press(screen.getByLabelText('Search server'));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/summit/participants?sessionId=morning&q=26-0042'));
});

test('Feedback tab exports per-session feedback as Excel or PDF and allows switching between a specific session and all sessions', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const sessions = [
    { id: 'morning', venue_id: 'hall', title: 'Opening Morning', capacity: 100,
      starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z', feedback_url: 'https://forms.example/eval' },
    { id: 'afternoon', venue_id: 'hall', title: 'Closing Afternoon', capacity: 100,
      starts_at: '2026-12-02T05:00:00Z', ends_at: '2026-12-02T08:00:00Z', feedback_url: 'https://forms.example/eval2' },
  ];
  const request = jest.mocked(workspaceRequest);
  const exporter = jest.mocked(exportWorkspaceReport);
  exporter.mockReset().mockResolvedValue(undefined);
  request.mockResolvedValueOnce({ event, roles: [], venues: [], sessions });

  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="post-event" />);
  fireEvent.press(await screen.findByRole('button', { name: 'Export feedback for Opening Morning' }));
  expect(await screen.findByText('Export Feedback Report')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'All sessions' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Opening Morning' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Closing Afternoon' })).toBeTruthy();

  // Export pre-selected specific session
  fireEvent.press(screen.getByRole('button', { name: 'Excel (.xlsx)' }));
  await waitFor(() => expect(exporter).toHaveBeenCalledWith('summit', 'feedback', 'xlsx', 'morning', undefined, expect.any(Object)));

  // Re-open, switch to All sessions, and export all
  fireEvent.press(screen.getByRole('button', { name: 'Export feedback for Opening Morning' }));
  fireEvent.press(await screen.findByRole('button', { name: 'All sessions' }));
  fireEvent.press(screen.getByRole('button', { name: 'PDF (.pdf)' }));
  await waitFor(() => expect(exporter).toHaveBeenCalledWith('summit', 'feedback', 'pdf', undefined, undefined, expect.any(Object)));
});

test('shared-capacity Venue modal blocks lowering capacity below linked session reservations and opens SessionEditor stack screen', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    shared_venue_capacity: true } as const;
  const venue = { id: 'hall', name: 'Auditorium', capacity: 100, role_caps: { student: 100 } };
  const session = { id: 'morning', title: 'Opening Morning', venue_id: 'hall', capacity: 100, reserved: 60,
    checkins: [{ count: 15 }], role_caps: { student: 100 }, reserved_students: 0,
    starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z' };
  const workspace = {
    event, venues: [venue], sessions: [session],
    roles: [{ id: 'student', name: 'Student', registration_capacity: 100, required_fields: [], student_priority: true }],
  };
  jest.mocked(workspaceRequest).mockResolvedValueOnce(workspace);
  const navigate = jest.fn();
  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="setup" />);

  fireEvent.press(await screen.findByLabelText('Edit Auditorium'));
  expect(screen.getByText('Linked sessions (1)')).toBeTruthy();
  expect(screen.getByText('Opening Morning · 60 reserved · 15 checked in')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Total venue capacity'), '40');
  expect(screen.getByText(/Capacity cannot be lower than 60 seats/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save venue' })).toBeDisabled();
  fireEvent.press(screen.getByText('Cancel'));

  fireEvent.press(screen.getByLabelText('Edit Opening Morning'));
  expect(navigate).toHaveBeenCalledWith('SessionEditor', expect.objectContaining({
    eventId: 'summit',
    isSetup: true,
    sharedVenueCapacity: true,
    isEditing: true,
  }));
});

test('Participant records clearly distinguish Checked in, Partial multi-day, and Pre-registered with day labels', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const sessions = [
    { id: 'day1', venue_id: 'hall', title: 'Opening Morning', capacity: 100,
      starts_at: '2026-12-02T00:30:00Z', ends_at: '2026-12-02T04:00:00Z' },
    { id: 'day2', venue_id: 'hall', title: 'Hackathon', capacity: 100,
      starts_at: '2026-12-03T00:30:00Z', ends_at: '2026-12-03T04:00:00Z' },
  ];
  const request = jest.mocked(workspaceRequest);
  request
    .mockResolvedValueOnce({
      people: [
        {
          id: 'checked-person', full_name: 'Ana Cruz', email: 'ana@example.test', source: 'pre-reg', role_id: 'student',
          sessions: [
            { id: 'day1', title: 'Opening Morning', starts_at: '2026-12-02T00:30:00Z', checked_in: true },
            { id: 'day2', title: 'Hackathon', starts_at: '2026-12-03T00:30:00Z', checked_in: true },
          ],
        },
        {
          id: 'partial-person', full_name: 'Cara Reyes', email: 'cara@example.test', source: 'pre-reg', role_id: 'student',
          sessions: [
            { id: 'day1', title: 'Opening Morning', starts_at: '2026-12-02T00:30:00Z', checked_in: true },
            { id: 'day2', title: 'Hackathon', starts_at: '2026-12-03T00:30:00Z', checked_in: false },
          ],
        },
        {
          id: 'pending-person', full_name: 'Ben Santos', email: 'ben@example.test', source: 'pre-reg', role_id: 'student',
          sessions: [
            { id: 'day1', title: 'Opening Morning', starts_at: '2026-12-02T00:30:00Z', checked_in: false },
          ],
        },
      ],
      next: null,
    })
    .mockResolvedValueOnce({ event, roles: [], venues: [], sessions });

  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="pre-reg" showParticipants />);
  expect(await screen.findByText('✓ Checked in (2/2)')).toBeTruthy();
  expect(screen.getByText('◐ 1/2 checked in')).toBeTruthy();
  expect(screen.getByText('○ Pre-registered')).toBeTruthy();

  fireEvent.press(screen.getByText('Cara Reyes'));
  expect(await screen.findByText('✓ Dec 2 · Opening Morning')).toBeTruthy();
  expect(screen.getByText('○ Dec 3 · Hackathon')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Close' }));

  fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  fireEvent.press(screen.getByRole('tab', { name: 'Checked in' }));
  fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByText('Ana Cruz')).toBeTruthy();
  expect(screen.getByText('Cara Reyes')).toBeTruthy();
  expect(screen.queryByText('Ben Santos')).toBeNull();

  fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  fireEvent.press(screen.getByRole('tab', { name: 'Pre-registered' }));
  fireEvent.press(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByText('Ben Santos')).toBeTruthy();
  expect(screen.queryByText('Ana Cruz')).toBeNull();
  expect(screen.queryByText('Cara Reyes')).toBeNull();
});

test('Check-in shows a single Walk-in Check-in card with Open/Closed switch and event-wide QR', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null,
    walkin_open: false } as const;
  const walkinUrl = 'https://synergy-zaproll.vercel.app/forms/summit?type=walk-in';
  const walkinQr = `${walkinUrl}&eventId=summit`;
  const navigate = jest.fn();
  const request = jest.mocked(workspaceRequest);
  request
    .mockResolvedValueOnce({ event, roles: [], venues: [], sessions: [], walkin_url: walkinUrl, walkin_qr_url: walkinQr })
    .mockResolvedValueOnce({ id: 'summit', walkin_open: true });

  render(<ScheduledEventSettings event={event} navigation={{ navigate } as never} activeTab="event-day" />);
  const toggle = await screen.findByLabelText('Walk-in check-in open');
  fireEvent(toggle, 'valueChange', true);
  expect(await screen.findByText('Accepting walk-ins for open sessions')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/summit/actions/walkin-status', { open: true });

  fireEvent.press(screen.getByLabelText('Walk-in check-in QR code'));
  expect(navigate).toHaveBeenCalledWith('QRGenerator', expect.objectContaining({
    url: walkinQr,
    type: 'walkin',
  }));
});

test('Participant records auto-searches the server when typing without tapping Search and queries server status when paginated', async () => {
  const event = { id: 'summit', name: 'CCS Summit', event_date: '2026-12-02', timezone: 'Asia/Manila',
    event_mode: 'scheduled', lifecycle: 'active', registration_opens_at: null, pre_reg_deadline: null } as const;
  const request = jest.mocked(workspaceRequest);
  request
    .mockResolvedValueOnce({
      people: [
        { id: 'p1', full_name: 'Ana Cruz', email: 'ana@example.test', source: 'pre-reg', role_id: 'student', sessions: [] },
      ],
      next: 'p1',
    })
    .mockResolvedValueOnce({ event, roles: [], venues: [], sessions: [] })
    .mockResolvedValueOnce({
      people: [
        { id: 'p55', full_name: 'Dela Cruz, Juan', email: 'juan@example.test', student_number: '26-0055', source: 'walk-in', role_id: 'student', sessions: [] },
      ],
      next: null,
      total: 1,
    })
    .mockResolvedValueOnce({
      people: [
        { id: 'p55', full_name: 'Dela Cruz, Juan', email: 'juan@example.test', student_number: '26-0055', source: 'walk-in', role_id: 'student', sessions: [] },
      ],
      next: null,
      total: 1,
    });

  render(<ScheduledEventSettings event={event} navigation={{} as never} activeTab="pre-reg" showParticipants />);
  expect(await screen.findByText('Ana Cruz')).toBeTruthy();

  // Type a search query without pressing the Search button; debounced auto-search queries the server
  fireEvent.changeText(screen.getByLabelText('Search participant records'), 'Juan Dela Cruz');
  await waitFor(() => expect(request).toHaveBeenCalledWith('/summit/participants?q=Juan%20Dela%20Cruz'));
  expect(await screen.findByText('Dela Cruz, Juan')).toBeTruthy();
});
