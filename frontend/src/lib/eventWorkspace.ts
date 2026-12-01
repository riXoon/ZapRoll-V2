import { API_URL } from '../config/api';
import { supabase } from './supabase';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { fetch as expoFetch } from 'expo/fetch';

let refreshInFlight: ReturnType<typeof supabase.auth.refreshSession> | undefined;

const WORKSPACE_CACHE_TTL = 5 * 60 * 1000;
const workspaceCache = new Map<string, { data: unknown; timestamp: number }>();

export function getCachedWorkspace<T>(path = ''): T | undefined {
  const entry = workspaceCache.get(path);
  if (!entry) return undefined;
  if (Date.now() - entry.timestamp > WORKSPACE_CACHE_TTL) {
    workspaceCache.delete(path);
    return undefined;
  }
  return entry.data as T;
}

export function clearWorkspaceCache() {
  workspaceCache.clear();
}

async function workspaceFetch<T>(
  path: string,
  request: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> },
  fetcher = fetch,
  timeoutMs = 25000,
): Promise<T> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (isAuthRetryableFetchError(error)) throw new Error('Could not reach the sign-in service. Try again in a moment.');
  if (!session) throw new Error('Sign in to manage events.');
  const isIdempotentGet = (request.method || 'GET').toUpperCase() === 'GET';
  const retryDelaysMs = isIdempotentGet ? [400, 1000] : [];

  const send = async (token: string) => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetcher(`${API_URL}/api/event-workspace${path}`, {
          ...request,
          ...(controller ? { signal: controller.signal } : {}),
          headers: { ...request.headers, Authorization: `Bearer ${token}` },
        });
        if (isIdempotentGet && (res.status === 502 || res.status === 504) && attempt < retryDelaysMs.length) {
          await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
          continue;
        }
        return res;
      } catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') {
          throw new Error('The request timed out. Check your connection and try again.');
        }
        lastError = cause;
        if (attempt < retryDelaysMs.length) {
          await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
          continue;
        }
        throw cause;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastError;
  };
  let response = await send(session.access_token);
  if (response.status === 401) {
    const rejected = await response.json().catch(() => null);
    // The auth middleware rejected the request before calling the route.
    if (rejected?.code !== 'invalid_access_token') throw new Error(rejected?.message || 'Sign in to manage events.');
    const { data: { session: current }, error: currentError } = await supabase.auth.getSession();
    if (isAuthRetryableFetchError(currentError)) throw new Error('Could not reach the sign-in service. Try again in a moment.');
    if (!current || current.user.id !== session.user.id) throw new Error('Your session expired. Sign in again.');
    let token = current.access_token;
    if (token === session.access_token) {
      refreshInFlight ??= supabase.auth.refreshSession().finally(() => { refreshInFlight = undefined; });
      const { data: refreshed, error: refreshError } = await refreshInFlight;
      if (isAuthRetryableFetchError(refreshError)) throw new Error('Could not reach the sign-in service. Try again in a moment.');
      if (!refreshed.session || refreshed.session.user.id !== session.user.id) throw new Error('Your session expired. Sign in again.');
      token = refreshed.session.access_token;
    }
    response = await send(token);
  }
  if (response.ok && response.headers.get('content-type')?.includes('text/csv')) return await response.text() as T;
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.message || 'The event service is unavailable.');
  return result.data;
}

export async function workspaceRequest<T>(path = '', body?: object): Promise<T> {
  const result = await workspaceFetch<T>(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body && JSON.stringify(body),
  });
  if (body) {
    workspaceCache.clear();
  } else if (typeof result !== 'string') {
    workspaceCache.set(path, { data: result, timestamp: Date.now() });
  }
  return result;
}

export const summitWorkbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function workspaceWorkbookRequest<T>(path: string, body: ArrayBuffer, headers?: Record<string, string>): Promise<T> {
  const result = await workspaceFetch<T>(path, {
    method: 'POST', body, headers: { 'Content-Type': summitWorkbookMime, ...headers },
  }, expoFetch, 60000);
  workspaceCache.clear();
  return result;
}

// A request identifier deduplicates a retry. It is unrelated to authentication.
export function newEventRequestId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const digit = Math.floor(Math.random() * 16);
    return (char === 'x' ? digit : (digit & 3) | 8).toString(16);
  });
}

export function calendarDay(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

export type ScheduledDashboard = {
  preRegistered: number;
  participants: number;
  attendance: number;
  uniqueAttendees?: number;
  reservedSeats?: number;
  feedback: number;
  roles: { id: string; name: string; count: number }[];
  sessions: { id: string; title: string; venue: string; startsAt: string; capacity: number; count: number; reserved?: number }[];
  recent: { id: string; name: string; role: string; checkedInAt: string }[];
};

export type ScheduledFeedbackSession = {
  id: string;
  title: string;
  startsAt: string;
  venue: string;
  feedbackTemplate: { title?: string; questions?: any[] } | null;
  responseCount: number;
};

export type ScheduledFeedbackResponse = {
  id: string;
  sessionId: string;
  submittedAt: string;
  fullName: string;
  email: string;
  role: string;
  answers: Record<string, any>;
};

export type ScheduledFeedbackAnalytics = {
  event: { id: string; name: string; timezone: string };
  sessions: ScheduledFeedbackSession[];
  responses: ScheduledFeedbackResponse[];
};

export type WorkspaceReportKind = 'participants' | 'attendance' | 'feedback' | 'student-colleges';
export type WorkspaceExportFormat = 'xlsx' | 'pdf';

export async function exportWorkspaceReport(
  eventId: string,
  kind: WorkspaceReportKind,
  format: WorkspaceExportFormat,
  sessionId?: string,
  category?: string,
) {
  const parts = [`format=${encodeURIComponent(format === 'pdf' ? 'json' : 'xlsx')}`];
  if (sessionId) parts.push(`sessionId=${encodeURIComponent(sessionId)}`);
  if (category) parts.push(`category=${encodeURIComponent(category)}`);
  const query = `?${parts.join('&')}`;

  if (format === 'pdf') {
    const [{ exportTableToPDF }, table] = await Promise.all([
      import('../utils/exportUtils'),
      workspaceRequest<import('../utils/exportUtils').WorkspaceReportTable>(`/${eventId}/report/${kind}${query}`),
    ]);
    const fileBase = `zaproll-${kind}-${eventId}${sessionId ? `-${sessionId}` : ''}`;
    await exportTableToPDF(table, fileBase);
    return;
  }

  const { data: { session }, error } = await supabase.auth.getSession();
  if (isAuthRetryableFetchError(error)) throw new Error('Could not reach the sign-in service. Try again in a moment.');
  if (!session) throw new Error('Sign in to manage events.');

  const [FileSystem, Sharing] = await Promise.all([
    import('expo-file-system/legacy'),
    import('expo-sharing'),
  ]);
  if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) {
    throw new Error('File sharing is unavailable on this device.');
  }

  const url = `${API_URL}/api/event-workspace/${eventId}/report/${kind}${query}`;
  const uri = `${FileSystem.cacheDirectory}zaproll-${kind}-${eventId}${sessionId ? `-${sessionId}` : ''}.xlsx`;
  let downloaded = await FileSystem.downloadAsync(url, uri, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (downloaded.status === 401) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) {
      downloaded = await FileSystem.downloadAsync(url, uri, {
        headers: { Authorization: `Bearer ${refreshed.session.access_token}` },
      });
    }
  }
  if (downloaded.status !== 200) {
    throw new Error(`Could not export Excel report (HTTP ${downloaded.status}).`);
  }
  await Sharing.shareAsync(downloaded.uri, {
    mimeType: summitWorkbookMime,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}
