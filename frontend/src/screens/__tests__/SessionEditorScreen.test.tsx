/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import SessionEditorScreen from '../SessionEditorScreen';
import { workspaceRequest } from '../../lib/eventWorkspace';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('../../lib/eventWorkspace', () => ({
  workspaceRequest: jest.fn(),
  newEventRequestId: () => 'new-session-id',
  calendarDay: (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-'),
}));
jest.mock('react-native-modal-datetime-picker', () => {
  const { Pressable, Text } = require('react-native');
  return ({ isVisible, onConfirm }: { isVisible: boolean; onConfirm: (date: Date) => void }) =>
    isVisible ? (
      <>
        <Pressable onPress={() => onConfirm(new Date(2040, 0, 1, 9, 0))}>
          <Text>Pick 09:00</Text>
        </Pressable>
        <Pressable onPress={() => onConfirm(new Date(2040, 0, 1, 10, 30))}>
          <Text>Pick 10:30</Text>
        </Pressable>
      </>
    ) : null;
});
jest.mock('lucide-react-native', () => Object.fromEntries(
  ['ArrowLeft', 'ChevronRight', 'Clock', 'Save'].map(name => [name, () => null]),
));

beforeEach(() => jest.mocked(workspaceRequest).mockReset());

test('SessionEditorScreen saves a session on a dedicated stack screen without nested modals', async () => {
  jest.mocked(workspaceRequest).mockResolvedValueOnce({});
  const goBack = jest.fn();
  render(
    <SessionEditorScreen
      navigation={{ goBack }}
      route={{
        params: {
          eventId: 'summit',
          eventName: 'CCS Summit',
          isSetup: true,
          sharedVenueCapacity: true,
          venues: [{ id: 'hall', name: 'Auditorium', capacity: 500, role_caps: { student: 500 } }],
          savedRoles: [{ id: 'student', name: 'Student' }],
          otherAllocated: 0,
          isEditing: false,
          initial: {
            day: '2026-12-02',
            title: '',
            venue_id: '',
            capacity: '',
            reserved_students: '0',
            attendance_url: '',
            feedback_url: '',
            starts_at: '',
            ends_at: '',
            checkin_opens_at: '',
            walkins_open_at: '',
            role_caps: {},
            checkedInCount: 0,
            reservedCount: 0,
          },
        },
      }}
    />,
  );

  expect(screen.getByText('New session')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save session' })).toBeDisabled();

  fireEvent.changeText(screen.getByLabelText('Session title'), 'Opening Keynote');
  fireEvent.press(screen.getByRole('radio', { name: 'Auditorium' }));
  expect(screen.getByText('500 seats from Auditorium')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Session starts'));
  fireEvent.press(screen.getByText('Pick 09:00'));
  fireEvent.press(screen.getByLabelText('Session ends'));
  fireEvent.press(screen.getByText('Pick 10:30'));

  fireEvent.press(screen.getByRole('button', { name: 'Save session' }));
  await waitFor(() => expect(workspaceRequest).toHaveBeenCalledWith('/summit/actions/session', expect.objectContaining({
    id: 'new-session-id',
    title: 'Opening Keynote',
    venue_id: 'hall',
    starts_at: '2026-12-02T01:00:00.000Z',
    ends_at: '2026-12-02T02:30:00.000Z',
  })));
  expect(goBack).toHaveBeenCalledTimes(1);
});
