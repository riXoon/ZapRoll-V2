import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import type { User } from '@supabase/supabase-js';

export type TourRect = { x: number; y: number; width: number; height: number };

function getStorage(): {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@react-native-async-storage/async-storage');
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

const COMPLETED_KEY_PREFIX = '@zaproll_app_tour_completed:';
const PENDING_EMAIL_PREFIX = '@zaproll_app_tour_pending_email:';
const NEW_ACCOUNT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

export type TourTabName = 'Home' | 'Events' | 'Config' | 'Analytics';

export interface TourStep {
  id: string;
  tab?: TourTabName;
  tabParams?: Record<string, unknown>;
  targetId?: string;
  badge: string;
  title: string;
  description: string;
  highlights: string[];
  accent: 'blue' | 'emerald' | 'amber' | 'violet';
}

export const APP_TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'welcome',
    badge: 'WELCOME · FULL APP TOUR',
    title: 'Welcome to ZapRoll',
    description:
      'Let’s highlight each section across ZapRoll so you know exactly what is displayed and how to use every screen.',
    highlights: [
      'Events — create or switch event workspaces',
      'Home — live event totals & daily shortcuts',
      'Settings — Setup, Pre-registration, Check-in & Feedback',
      'Analytics — turnout, room capacity, reports & feedback graphs',
    ],
    accent: 'blue',
  },
  {
    id: 'events-create',
    tab: 'Events',
    targetId: 'events-create',
    badge: 'EVENTS · CREATE',
    title: 'Create a New Event',
    description:
      'Tap “New Event” here whenever you want to spin up a new scheduled event with its own date, venues, roles, and forms.',
    highlights: [
      'Starts in Draft mode so you can configure safely before publishing',
      'Sets up a dedicated workspace for rosters, QRs, and analytics',
    ],
    accent: 'emerald',
  },
  {
    id: 'events-list',
    tab: 'Events',
    targetId: 'events-list',
    badge: 'EVENTS · WORKSPACE LIST',
    title: 'Switch Between Events',
    description:
      'Your active and archived events appear here. Tap any event to load its live data across Home, Settings, and Analytics.',
    highlights: [
      'Filter between Current and Archived events using the tabs above',
      'Search quickly by event name when managing multiple events',
    ],
    accent: 'emerald',
  },
  {
    id: 'home-banner',
    tab: 'Home',
    targetId: 'home-banner',
    badge: 'HOME · STATUS BANNER',
    title: 'Active Event & Primary Action',
    description:
      'This banner displays your selected event’s date, status (Draft, Published, Archived), and the most important next action.',
    highlights: [
      'Tap the primary button to jump straight into Setup or Check-in',
      'Tap “Change event” anytime to switch to another workspace',
    ],
    accent: 'blue',
  },
  {
    id: 'home-totals',
    tab: 'Home',
    targetId: 'home-totals',
    badge: 'HOME · EVENT TOTALS',
    title: 'Live Event Totals',
    description:
      'Track your key numbers at a glance — pre-registrations, total registrations, session check-ins, and feedback responses.',
    highlights: [
      'Pull down anywhere on Home to refresh live counts',
      'Sub-labels show seat fill %, reserved seats, and response rates',
    ],
    accent: 'blue',
  },
  {
    id: 'home-tools',
    tab: 'Home',
    targetId: 'home-tools',
    badge: 'HOME · EVENT TOOLS',
    title: 'Quick Shortcuts',
    description:
      'Jump directly to Pre-registration setup, Participant records, Session check-in, or Feedback forms in one tap.',
    highlights: [
      'Participant records lets you search & inspect every attendee',
      'Feedback forms opens evaluation toggles and shareable QR links',
    ],
    accent: 'violet',
  },
  {
    id: 'settings-tabs',
    tab: 'Config',
    tabParams: { section: 'setup', showParticipants: false },
    targetId: 'settings-tabs',
    badge: 'SETTINGS · SECTION BAR',
    title: 'Event Lifecycle Sections',
    description:
      'Settings is organized in the order you run an event: Setup → Pre-reg → Check-in → Feedback.',
    highlights: [
      'Setup: roles, venues, and session schedules',
      'Pre-reg: registration forms, QR codes, and roster import',
      'Check-in & Feedback: event-day attendance and evaluation forms',
    ],
    accent: 'amber',
  },
  {
    id: 'settings-setup',
    tab: 'Config',
    tabParams: { section: 'setup', showParticipants: false },
    targetId: 'settings-content',
    badge: 'SETTINGS → SETUP',
    title: 'Roles, Venues & Sessions',
    description:
      'This area is where you configure participant roles, room capacities, and your session timetable before publishing.',
    highlights: [
      'Set seat capacities per venue so sessions never overbook',
      'Publish when ready so public registration and check-in links go live',
    ],
    accent: 'amber',
  },
  {
    id: 'settings-prereg',
    tab: 'Config',
    tabParams: { section: 'pre-reg', showParticipants: false },
    targetId: 'settings-content',
    badge: 'SETTINGS → PRE-REG',
    title: 'Pre-Registration & Roster',
    description:
      'Open or close pre-registration, edit the registration form template, share QR links, or import participants from Excel.',
    highlights: [
      'Toggle Pre-registration open/closed at any time',
      'Inspect and search the full Participant Records list here',
    ],
    accent: 'emerald',
  },
  {
    id: 'settings-eventday',
    tab: 'Config',
    tabParams: { section: 'event-day', showParticipants: false },
    targetId: 'settings-content',
    badge: 'SETTINGS → CHECK-IN',
    title: 'Attendance & Walk-in Check-in',
    description:
      'Manage event-day operations here — toggle per-session attendance, share session QRs, enable Walk-in QR, or run staff check-in.',
    highlights: [
      'Each session has its own attendance switch and QR code',
      'Staff check-in lets help-desk staff verify and admit attendees fast',
    ],
    accent: 'amber',
  },
  {
    id: 'settings-feedback',
    tab: 'Config',
    tabParams: { section: 'post-event', showParticipants: false },
    targetId: 'settings-content',
    badge: 'SETTINGS → FEEDBACK',
    title: 'Post-Event Evaluation Forms',
    description:
      'Control evaluation forms for each session, customize rating/Likert/text questions, and share feedback QR codes.',
    highlights: [
      'Open or close feedback collection per session with one switch',
      'Export raw feedback responses per session or for the whole event',
    ],
    accent: 'violet',
  },
  {
    id: 'analytics-tabs',
    tab: 'Analytics',
    targetId: 'analytics-tabs',
    badge: 'ANALYTICS · VIEW SWITCHER',
    title: 'Overview, Sessions, Venues & Reports',
    description:
      'Switch between high-level Overview, filterable Sessions, Venue utilization, and Excel/PDF Reports right from this bar.',
    highlights: [
      'Sessions: filter by day, venue, full/busy status, or sort by fill %',
      'Reports: export Participants, Attendance, or Feedback as Excel/PDF',
    ],
    accent: 'blue',
  },
  {
    id: 'analytics-funnel',
    tab: 'Analytics',
    targetId: 'analytics-funnel',
    badge: 'ANALYTICS · TURNOUT FUNNEL',
    title: 'Turnout & Seat Fill Summary',
    description:
      'Compare total Registered participants against live Check-ins and overall Seat fill % across all scheduled sessions.',
    highlights: [
      'Instantly see how much of your total room capacity is filled',
      'Scroll down to see Pre-reg vs. Walk-in mix and Audience breakdown',
    ],
    accent: 'emerald',
  },
  {
    id: 'analytics-feedback',
    tab: 'Analytics',
    targetId: 'analytics-feedback',
    badge: 'ANALYTICS · FEEDBACK GRAPHS',
    title: 'Interactive Feedback Insights',
    description:
      'Tap “Open” on Feedback insights to view visual star-rating bars, 5-color stacked Likert graphs, choice charts, and comments.',
    highlights: [
      'Filter charts by All Sessions or any specific session',
      'Switch to the Responses tab to search and read individual submissions',
    ],
    accent: 'violet',
  },
  {
    id: 'ready',
    badge: 'ALL SET',
    title: 'You’re Ready to Roll!',
    description:
      'You’ve toured every screen and section of ZapRoll. Tap the floating “Tour” button anytime if you want a refresher.',
    highlights: [
      '1. Pick or create an event in Events',
      '2. Configure Setup, Pre-reg & Check-in in Settings',
      '3. Monitor turnout & feedback graphs in Analytics',
    ],
    accent: 'emerald',
  },
];

export async function markAppTourPendingForEmail(email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  try {
    const storage = getStorage();
    if (storage) await storage.setItem(`${PENDING_EMAIL_PREFIX}${normalized}`, 'true');
  } catch {
    // Non-fatal if storage is unavailable
  }
}

export async function markAppTourCompleted(user: Pick<User, 'id' | 'email'>): Promise<void> {
  try {
    const storage = getStorage();
    if (storage) {
      await storage.setItem(`${COMPLETED_KEY_PREFIX}${user.id}`, 'true');
      if (user.email) {
        await storage.removeItem(`${PENDING_EMAIL_PREFIX}${user.email.trim().toLowerCase()}`);
      }
    }
  } catch {
    // Non-fatal if storage is unavailable
  }

  // Persist completion on Supabase user metadata so it stays dismissed across devices.
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { supabase } = require('./supabase');
    void supabase?.auth
      ?.updateUser({
        data: {
          app_tour_pending: false,
          app_tour_completed: true,
        },
      })
      .catch(() => {});
  } catch {
    // Non-fatal in test/offline environments
  }
}

export async function shouldShowAppTour(user: User): Promise<boolean> {
  if (user.user_metadata?.app_tour_completed === true) return false;

  try {
    const storage = getStorage();
    if (storage) {
      const completed = await storage.getItem(`${COMPLETED_KEY_PREFIX}${user.id}`);
      if (completed === 'true') return false;
    }

    if (user.user_metadata?.app_tour_pending === true) return true;

    if (storage && user.email) {
      const pending = await storage.getItem(
        `${PENDING_EMAIL_PREFIX}${user.email.trim().toLowerCase()}`,
      );
      if (pending === 'true') return true;
    }
  } catch {
    if (user.user_metadata?.app_tour_pending === true) return true;
  }

  // Fallback: detect freshly created accounts (within 10 minutes of signup).
  if (user.created_at) {
    const createdMs = Date.parse(user.created_at);
    if (Number.isFinite(createdMs) && Date.now() - createdMs <= NEW_ACCOUNT_WINDOW_MS) {
      return true;
    }
  }

  return false;
}

type MeasureFn = () => Promise<TourRect | null>;

type AppTourContextValue = {
  visible: boolean;
  startTour: () => void;
  closeTour: () => void;
  registerTarget: (id: string, measure: MeasureFn) => void;
  unregisterTarget: (id: string, measure: MeasureFn) => void;
  measureTarget: (id: string) => Promise<TourRect | null>;
};

const AppTourContext = createContext<AppTourContextValue>({
  visible: false,
  startTour: () => {},
  closeTour: () => {},
  registerTarget: () => {},
  unregisterTarget: () => {},
  measureTarget: async () => null,
});

export function AppTourProvider({
  user,
  children,
}: {
  user: User;
  children: React.ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  const targetsRef = useRef<Map<string, MeasureFn>>(new Map());

  useEffect(() => {
    let active = true;
    void shouldShowAppTour(user).then(shouldShow => {
      if (active && shouldShow) setVisible(true);
    });
    return () => {
      active = false;
    };
  }, [user.id]);

  const startTour = useCallback(() => {
    setVisible(true);
  }, []);

  const closeTour = useCallback(() => {
    setVisible(false);
    void markAppTourCompleted(user);
  }, [user]);

  const registerTarget = useCallback((id: string, measure: MeasureFn) => {
    targetsRef.current.set(id, measure);
  }, []);

  const unregisterTarget = useCallback((id: string, measure: MeasureFn) => {
    if (targetsRef.current.get(id) === measure) {
      targetsRef.current.delete(id);
    }
  }, []);

  const measureTarget = useCallback(async (id: string): Promise<TourRect | null> => {
    const fn = targetsRef.current.get(id);
    if (!fn) return null;
    try {
      return await fn();
    } catch {
      return null;
    }
  }, []);

  return (
    <AppTourContext.Provider
      value={{ visible, startTour, closeTour, registerTarget, unregisterTarget, measureTarget }}
    >
      {children}
    </AppTourContext.Provider>
  );
}

export function useAppTour() {
  return useContext(AppTourContext);
}

export function TourTarget({
  id,
  style,
  children,
}: {
  id: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const ref = useRef<View>(null);
  const { registerTarget, unregisterTarget } = useAppTour();

  useEffect(() => {
    const measure: MeasureFn = () =>
      new Promise(resolve => {
        const node = ref.current;
        if (!node || typeof node.measureInWindow !== 'function') {
          resolve(null);
          return;
        }
        node.measureInWindow((x, y, width, height) => {
          if (width > 0 && height > 0) {
            resolve({ x, y, width, height });
          } else {
            resolve(null);
          }
        });
      });
    registerTarget(id, measure);
    return () => unregisterTarget(id, measure);
  }, [id, registerTarget, unregisterTarget]);

  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}
