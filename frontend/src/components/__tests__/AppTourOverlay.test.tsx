/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppTourOverlay } from '../AppTourOverlay';
import {
  markAppTourCompleted,
  markAppTourPendingForEmail,
  shouldShowAppTour,
} from '../../lib/appTour';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItem: jest.fn(async (key: string, val: string) => {
    mockStore.set(key, val);
  }),
  removeItem: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

jest.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      updateUser: jest.fn(async () => ({ data: {}, error: null })),
    },
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('lucide-react-native', () =>
  Object.fromEntries(
    ['ArrowLeft', 'ArrowRight', 'BarChart3', 'CalendarDays', 'CheckCircle2', 'ClipboardCheck', 'Home', 'QrCode', 'Settings', 'Sparkles', 'Star', 'X'].map(
      name => [name, () => null],
    ),
  ),
);

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
});

test('shouldShowAppTour triggers for newly created accounts and stays dismissed after completion', async () => {
  const oldDate = '2025-01-01T00:00:00Z';

  // Existing account should not auto-trigger
  const existingUser: any = { id: 'u-old', email: 'old@example.com', created_at: oldDate, user_metadata: {} };
  expect(await shouldShowAppTour(existingUser)).toBe(false);

  // Account with app_tour_pending metadata triggers
  const pendingMetaUser: any = {
    id: 'u-new-1',
    email: 'new1@example.com',
    created_at: oldDate,
    user_metadata: { app_tour_pending: true },
  };
  expect(await shouldShowAppTour(pendingMetaUser)).toBe(true);

  // After completion, it no longer triggers
  await markAppTourCompleted(pendingMetaUser);
  expect(await shouldShowAppTour(pendingMetaUser)).toBe(false);

  // Account registered locally via pending email flag triggers
  await markAppTourPendingForEmail('Fresh@Example.com');
  const localPendingUser: any = { id: 'u-new-2', email: 'fresh@example.com', created_at: oldDate, user_metadata: {} };
  expect(await shouldShowAppTour(localPendingUser)).toBe(true);
  expect(AsyncStorage.getItem).toHaveBeenCalled();

  // Brand-new created_at timestamp triggers automatically
  const recentUser: any = {
    id: 'u-new-3',
    email: 'recent@example.com',
    created_at: new Date().toISOString(),
    user_metadata: {},
  };
  expect(await shouldShowAppTour(recentUser)).toBe(true);
});

test('AppTourOverlay walks through highlighted screen sections and finishes cleanly', () => {
  const onNavigateTab = jest.fn();
  const onClose = jest.fn();

  render(
    <AppTourOverlay
      visible
      userName="Alex Rivera"
      onNavigateTab={onNavigateTab}
      onClose={onClose}
    />,
  );

  // Step 1: personalized welcome
  expect(screen.getByText('Welcome to ZapRoll, Alex!')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Start Tour' }));

  // Step 2: Events -> Create New Event highlight
  expect(screen.getByText('Create a New Event')).toBeTruthy();
  expect(onNavigateTab).toHaveBeenLastCalledWith('Events', undefined);

  // Step 3: Events -> Event list highlight
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Switch Between Events')).toBeTruthy();

  // Step 4: Home -> Banner highlight
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Active Event & Primary Action')).toBeTruthy();
  expect(onNavigateTab).toHaveBeenLastCalledWith('Home', undefined);

  // Jump to Settings via spotlight bar
  fireEvent.press(screen.getByRole('button', { name: 'Jump to Settings step' }));
  expect(screen.getByText('Event Lifecycle Sections')).toBeTruthy();
  expect(onNavigateTab).toHaveBeenLastCalledWith('Config', { section: 'setup', showParticipants: false });

  // Jump to Analytics via spotlight bar
  fireEvent.press(screen.getByRole('button', { name: 'Jump to Analytics step' }));
  expect(screen.getByText('Overview, Sessions, Venues & Reports')).toBeTruthy();
  expect(onNavigateTab).toHaveBeenLastCalledWith('Analytics', undefined);

  // Advance through Funnel, Feedback Insights, and Final step
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Turnout & Seat Fill Summary')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Interactive Feedback Insights')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('You’re Ready to Roll!')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Get Started' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
