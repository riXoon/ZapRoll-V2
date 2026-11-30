/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import EvaluationFormScreen from '../EvaluationFormScreen';
import { workspaceRequest } from '../../lib/eventWorkspace';

jest.mock('../../lib/eventWorkspace', () => ({ workspaceRequest: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../config/api', () => ({ API_URL: '' }));
jest.mock('../../components/FeedbackModal', () => ({ FeedbackModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('lucide-react-native', () => Object.fromEntries(
  ['Activity', 'ArrowLeft', 'Briefcase', 'ChevronDown', 'ChevronUp', 'ClipboardCheck', 'Edit3', 'GripVertical', 'Plus', 'Star', 'Trash2', 'X']
    .map(name => [name, () => null]),
));

test('one unified registration editor loads and saves questions for all categories', async () => {
  const studentPath = '/summit/roles/student/pre-registration-template';
  const page = (title: string) => ({ id: 'intro', title, description: '', questions: [] });
  const url = 'https://forms.example.edu/forms/summit?type=pre-registration';
  jest.mocked(workspaceRequest).mockImplementation(async <T,>(_path?: string, body?: object) => {
    if (body) return { url } as T;
    return { questions: [page('Unified registration questions')] } as T;
  });
  render(<EvaluationFormScreen navigation={{}} route={{ params: {
    eventId: 'summit', eventName: 'CCS Summit', formType: 'pre-registration',
    registrationRoles: [{ id: 'student', name: 'Student' }, { id: 'alumni', name: 'Alumni' }],
    registrationCategories: ['Computer Science Student', 'Alumni'], categoriesEnabled: true,
  } }} />);

  expect(await screen.findByRole('header', { name: 'Participant category' })).toBeTruthy();
  expect(screen.getByText('Computer Science Student · Alumni')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Alumni' })).toBeNull();
  expect(screen.getByText('Applies to all participant categories for this event.')).toBeTruthy();
  fireEvent.changeText(await screen.findByDisplayValue('Unified registration questions'), 'Updated registration questions');
  fireEvent.press(screen.getByRole('button', { name: 'Save form' }));
  await waitFor(() => expect(workspaceRequest).toHaveBeenLastCalledWith(studentPath, {
    title: 'Updated registration questions', questions: [page('Updated registration questions')],
  }));
});

test('unified attendance editor loads and saves one template for all sessions with placeholder guide', async () => {
  const path = '/summit/attendance-template';
  const page = { id: 'checkin', title: 'Check in — {{session_title}}', description: 'Venue: {{venue}}', questions: [] };
  jest.mocked(workspaceRequest).mockImplementation(async <T,>(_p?: string, body?: object) => {
    if (body) return { appliedToAllSessions: true, sessionCount: 10, url: null } as T;
    return { questions: [page] } as T;
  });
  render(<EvaluationFormScreen navigation={{}} route={{ params: {
    eventId: 'summit', eventName: 'CCS Summit', formType: 'attendance', sessionCount: 10,
  } }} />);

  expect(await screen.findByText('Applies to all 10 sessions for this event.')).toBeTruthy();
  expect(screen.getByText(/\{\{session_title\}\}/)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Save form' }));
  await waitFor(() => expect(workspaceRequest).toHaveBeenLastCalledWith(path, {
    title: 'Check in — {{session_title}}', questions: [page],
  }));
});

test('toggles whether non-header fields are required and saves the updated state', async () => {
  const path = '/summit/roles/student/pre-registration-template';
  const page = {
    id: 'days',
    title: 'Event Days',
    description: '',
    questions: [
      { id: 'h_1', type: 'header', label: 'Sessions', statements: [], required: false },
      { id: 'day_1', type: 'choice', label: 'Day 1 Session', statements: [], options: ['Keynote'], required: true },
      { id: 'day_2', type: 'choice', label: 'Day 2 Session', statements: [], options: ['Workshop'], required: true },
    ],
  };
  jest.mocked(workspaceRequest).mockImplementation(async <T,>(_p?: string, body?: object) => {
    if (body) return { url: null } as T;
    return { questions: [page] } as T;
  });
  render(<EvaluationFormScreen navigation={{}} route={{ params: {
    eventId: 'summit', eventName: 'CCS Summit', formType: 'pre-registration',
    registrationRoles: [{ id: 'student', name: 'Student' }],
  } }} />);

  const day2Switch = await screen.findByRole('switch', { name: 'Required field: Day 2 Session' });
  expect(day2Switch.props.accessibilityState.checked).toBe(true);
  expect(screen.queryByRole('switch', { name: 'Required field: Sessions' })).toBeNull();

  fireEvent.press(day2Switch);
  expect(screen.getByRole('switch', { name: 'Required field: Day 2 Session' }).props.accessibilityState.checked).toBe(false);
  expect(screen.getByText('OPTIONAL')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Save form' }));
  await waitFor(() => expect(workspaceRequest).toHaveBeenLastCalledWith(path, {
    title: 'Event Days',
    questions: [{
      ...page,
      questions: [
        page.questions[0],
        page.questions[1],
        { ...page.questions[2], required: false },
      ],
    }],
  }));
});
