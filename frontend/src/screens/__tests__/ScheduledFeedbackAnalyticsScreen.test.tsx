/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import ScheduledFeedbackAnalyticsScreen, { buildFeedbackStats } from '../ScheduledFeedbackAnalyticsScreen';
import { type ScheduledFeedbackAnalytics, workspaceRequest } from '../../lib/eventWorkspace';
import type { SelectedEvent } from '../../lib/eventSelection';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../lib/eventWorkspace', () => ({
  getCachedWorkspace: jest.fn(() => undefined),
  workspaceRequest: jest.fn(),
}));
jest.mock('lucide-react-native', () =>
  Object.fromEntries(
    ['AlertCircle', 'ArrowLeft', 'BarChart3', 'CheckCircle2', 'ChevronRight', 'MessageSquare', 'Search', 'Star', 'Users', 'X'].map(
      name => [name, () => null],
    ),
  ),
);

const event: SelectedEvent = {
  id: 'summit',
  name: 'CCS Summit',
  event_date: '2026-12-02',
  timezone: 'Asia/Manila',
  lifecycle: 'active',
  event_mode: 'scheduled',
  registration_opens_at: null,
  pre_reg_deadline: null,
};

const template = {
  title: 'Session Feedback',
  questions: [
    {
      id: 'page_1',
      title: 'Feedback',
      questions: [
        { id: 'q_rating', type: 'rating', label: 'Overall session rating', required: true },
        {
          id: 'q_likert',
          type: 'likert',
          label: 'Speaker & content quality',
          likertScaleType: 'agreement',
          statements: ['The speaker was engaging', 'The topic was relevant'],
          required: true,
        },
        {
          id: 'q_choice',
          type: 'choice',
          label: 'Would you recommend this session?',
          options: ['Yes', 'Maybe', 'No'],
          required: true,
        },
        { id: 'q_comments', type: 'text', label: 'Additional comments', required: false },
      ],
    },
  ],
};

const payload: ScheduledFeedbackAnalytics = {
  event: { id: 'summit', name: 'CCS Summit', timezone: 'Asia/Manila' },
  sessions: [
    {
      id: 's1',
      title: 'Opening Keynote',
      startsAt: '2026-12-02T01:00:00Z',
      venue: 'Auditorium',
      feedbackTemplate: template,
      responseCount: 2,
    },
    {
      id: 's2',
      title: 'AI Workshop',
      startsAt: '2026-12-02T04:00:00Z',
      venue: 'Lab 1',
      feedbackTemplate: template,
      responseCount: 1,
    },
  ],
  responses: [
    {
      id: 'r1',
      sessionId: 's1',
      submittedAt: '2026-12-02T02:00:00Z',
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      role: 'Student',
      answers: {
        q_rating: 5,
        q_likert: { 0: 5, 1: 'Agree' },
        q_choice: 'Yes',
        q_comments: 'Loved the keynote!',
      },
    },
    {
      id: 'r2',
      sessionId: 's1',
      submittedAt: '2026-12-02T02:10:00Z',
      fullName: 'Grace Hopper',
      email: 'grace@example.com',
      role: 'Faculty',
      answers: {
        q_rating: 3,
        q_likert_s0: 4,
        q_likert_s1: 5,
        q_choice: 'Yes',
        q_comments: 'Great pace.',
      },
    },
    {
      id: 'r3',
      sessionId: 's2',
      submittedAt: '2026-12-02T05:00:00Z',
      fullName: 'Alan Turing',
      email: 'alan@example.com',
      role: 'Alumni',
      answers: {
        q_rating: 4,
        q_likert: { 0: 5, 1: 5 },
        q_choice: 'Maybe',
        q_comments: 'More hands-on demos please.',
      },
    },
  ],
};

beforeEach(() => jest.mocked(workspaceRequest).mockReset());

test('buildFeedbackStats aggregates ratings, likert statements, choices, and text comments', () => {
  const result = buildFeedbackStats(payload.responses, [template]);
  expect(result).not.toBeNull();
  expect(result!.totalResponses).toBe(3);

  const rating = result!.stats.find(s => s.type === 'rating');
  expect(rating && rating.type === 'rating' && rating.avg).toBe('4.0');
  expect(rating && rating.type === 'rating' && rating.breakdown).toEqual([0, 0, 1, 1, 1]);

  const likert = result!.stats.find(s => s.type === 'likert');
  expect(likert && likert.type === 'likert' && likert.data[0].counts).toEqual([0, 0, 0, 1, 2]);
  expect(likert && likert.type === 'likert' && likert.data[1].counts).toEqual([0, 0, 0, 1, 2]);

  const choice = result!.stats.find(s => s.type === 'choice');
  expect(choice && choice.type === 'choice' && choice.options[0]).toEqual({ label: 'Yes', count: 2, pct: 67 });
});

test('renders Synergy-style rating, likert, choice, and session graphs and switches to Responses tab', async () => {
  jest.mocked(workspaceRequest).mockResolvedValue(payload);
  render(
    <ScheduledFeedbackAnalyticsScreen
      navigation={{ goBack: jest.fn() }}
      route={{ params: { event } }}
    />,
  );

  expect(await screen.findByText('Total Responses')).toBeTruthy();
  expect(screen.getByText('Responses by Session')).toBeTruthy();
  expect(screen.getByText('Overall session rating')).toBeTruthy();
  expect(screen.getByText('Speaker & content quality')).toBeTruthy();
  expect(screen.getByText('The speaker was engaging')).toBeTruthy();
  expect(screen.getByText('Would you recommend this session?')).toBeTruthy();
  expect(screen.getByText('"Loved the keynote!"')).toBeTruthy();

  // Filter to AI Workshop session
  fireEvent.press(screen.getByRole('tab', { name: 'AI Workshop (1)' }));
  expect(screen.queryByText('Responses by Session')).toBeNull();
  expect(screen.getByText('"More hands-on demos please."')).toBeTruthy();

  // Switch to Responses tab and verify participant row
  fireEvent.press(screen.getByRole('tab', { name: 'Responses' }));
  expect(screen.getByText('Alan Turing')).toBeTruthy();
  expect(screen.queryByText('Ada Lovelace')).toBeNull();
});
