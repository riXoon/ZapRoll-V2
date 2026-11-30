import React from 'react';
import { render, screen } from '@testing-library/react-native';
import QRGeneratorScreen from '../QRGeneratorScreen';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const chain = { delay: () => chain, duration: () => chain };
  return {
    __esModule: true,
    default: { View },
    FadeInDown: chain,
    FadeInUp: chain,
  };
});

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('react-native-view-shot', () => {
  const React = require('react');
  const { View } = require('react-native');
  return React.forwardRef(({ children }: { children: React.ReactNode }, _ref: unknown) => <View>{children}</View>);
});
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'bare' },
  ExecutionEnvironment: { StoreClient: 'storeClient' },
}));
jest.mock('expo-file-system/legacy', () => ({}));

test('session attendance QR card appends Attendance Form to title and displays the session day', () => {
  render(
    <QRGeneratorScreen
      navigation={{ goBack: jest.fn() }}
      route={{
        params: {
          url: 'https://synergy-zaproll.vercel.app/forms/s1?type=attendance',
          title: 'Opening Morning Session',
          eventName: 'CCS Summit',
          eventMode: 'scheduled',
          isOpen: true,
          type: 'session-attendance',
          sessionDay: 'Day 2 · Thu, Dec 3, 2026',
        },
      }}
    />,
  );

  expect(screen.getByText('Opening Morning Session — Attendance Form')).toBeTruthy();
  expect(screen.getByText('OPENING MORNING SESSION — ATTENDANCE FORM')).toBeTruthy();
  expect(screen.getByText('Day 2 · Thu, Dec 3, 2026')).toBeTruthy();
  expect(screen.getByText('DAY 2 · THU, DEC 3, 2026')).toBeTruthy();
  expect(screen.queryByText('DESTINATION LINK')).toBeNull();
  expect(screen.queryByText('https://synergy-zaproll.vercel.app/forms/s1?type=attendance')).toBeNull();
  expect(screen.queryByText('synergy-zaproll.vercel.app')).toBeNull();
});

test('other QR cards also omit destination link and host text', () => {
  render(
    <QRGeneratorScreen
      navigation={{ goBack: jest.fn() }}
      route={{
        params: {
          url: 'https://synergy-zaproll.vercel.app/forms/summit?type=walk-in',
          title: 'CCS Summit Walk-in Check-in',
          eventName: 'CCS Summit',
          eventMode: 'scheduled',
          isOpen: true,
          type: 'walkin',
        },
      }}
    />,
  );

  expect(screen.queryByText('DESTINATION LINK')).toBeNull();
  expect(screen.queryByText('https://synergy-zaproll.vercel.app/forms/summit?type=walk-in')).toBeNull();
  expect(screen.queryByText('synergy-zaproll.vercel.app')).toBeNull();
});

test('session attendance QR card does not duplicate Attendance Form when already in title', () => {
  render(
    <QRGeneratorScreen
      navigation={{ goBack: jest.fn() }}
      route={{
        params: {
          url: 'https://synergy-zaproll.vercel.app/forms/s1?type=attendance',
          title: 'Attendance Form',
          eventName: 'CCS Summit',
          eventMode: 'scheduled',
          isOpen: true,
          type: 'session-attendance',
        },
      }}
    />,
  );

  expect(screen.getByText('Attendance Form')).toBeTruthy();
  expect(screen.getByText('ATTENDANCE FORM')).toBeTruthy();
});

test('session attendance QR card uses a distinct color theme for each day', () => {
  const renderDay = (dayNumber: number, sessionDay: string) =>
    render(
      <QRGeneratorScreen
        navigation={{ goBack: jest.fn() }}
        route={{
          params: {
            url: `https://synergy-zaproll.vercel.app/forms/day-${dayNumber}?type=attendance`,
            title: 'Opening Morning Session',
            eventName: 'CCS Summit',
            eventMode: 'scheduled',
            isOpen: true,
            type: 'session-attendance',
            sessionDay,
            sessionDayNumber: dayNumber,
          },
        }}
      />,
    );

  const day1 = renderDay(1, 'Day 1 · Wed, Dec 2, 2026');
  const day1Color = day1.getByText('Day 1 · Wed, Dec 2, 2026').props.style[1].color;
  day1.unmount();

  const day2 = renderDay(2, 'Day 2 · Thu, Dec 3, 2026');
  const day2Color = day2.getByText('Day 2 · Thu, Dec 3, 2026').props.style[1].color;
  day2.unmount();

  const day3 = renderDay(3, 'Day 3 · Fri, Dec 4, 2026');
  const day3Color = day3.getByText('Day 3 · Fri, Dec 4, 2026').props.style[1].color;
  day3.unmount();

  expect(new Set([day1Color, day2Color, day3Color]).size).toBe(3);
});
