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

export type WorkspaceReportKind = 'participants' | 'attendance' | 'feedback' | 'event-evaluation' | 'student-colleges';
export type WorkspaceExportFormat = 'xlsx' | 'pdf';
export type ParticipantExportStatus = 'all' | 'checked-in' | 'pre-reg' | 'walk-in';
export type ParticipantExportFilters = {
  sessionId?: string;
  category?: string;
  status?: ParticipantExportStatus;
  roleId?: string;
  section?: string;
  activity?: string;
};

function extractAttachmentFileName(headers?: Record<string, string>): string | null {
  if (!headers) return null;
  const headerKey = Object.keys(headers).find(k => k.toLowerCase() === 'content-disposition');
  const raw = headerKey ? headers[headerKey] : '';
  if (!raw) return null;
  const utf8Match = raw.match(/filename\*=UTF-8''([^;]+)/i);
  const quotedMatch = raw.match(/filename="([^"]+)"/i);
  const bareMatch = raw.match(/filename=([^;\s]+)/i);
  const candidate = utf8Match ? decodeURIComponent(utf8Match[1]) : (quotedMatch?.[1] || bareMatch?.[1] || '');
  const clean = candidate.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[_.-]+/, '');
  return clean && /\.xlsx$/i.test(clean) ? clean : null;
}

export async function exportWorkspaceReport(
  eventId: string,
  kind: WorkspaceReportKind,
  format: WorkspaceExportFormat,
  sessionId?: string,
  category?: string,
  extra?: Omit<ParticipantExportFilters, 'sessionId' | 'category'>,
) {
  const parts = [`format=${encodeURIComponent(format === 'pdf' ? 'json' : 'xlsx')}`];
  if (sessionId) parts.push(`sessionId=${encodeURIComponent(sessionId)}`);
  if (category) parts.push(`category=${encodeURIComponent(category)}`);
  if (extra?.status && extra.status !== 'all') parts.push(`status=${encodeURIComponent(extra.status)}`);
  if (extra?.roleId) parts.push(`roleId=${encodeURIComponent(extra.roleId)}`);
  const cleanSection = extra?.section?.trim();
  if (cleanSection) parts.push(`section=${encodeURIComponent(cleanSection)}`);
  const cleanActivity = extra?.activity?.trim();
  if (cleanActivity) parts.push(`activity=${encodeURIComponent(cleanActivity)}`);
  const query = `?${parts.join('&')}`;

  if (format === 'pdf') {
    const [{ exportTableToPDF }, table] = await Promise.all([
      import('../utils/exportUtils'),
      workspaceRequest<import('../utils/exportUtils').WorkspaceReportTable>(`/${eventId}/report/${kind}${query}`),
    ]);
    const fallbackBase = `ZapRoll_${kind}${extra?.status && extra.status !== 'all' ? `_${extra.status}` : ''}`;
    await exportTableToPDF(table, table.fileBase || fallbackBase);
    return;
  }

  const [{ data: { session }, error }, FileSystem, Sharing] = await Promise.all([
    supabase.auth.getSession(),
    import('expo-file-system/legacy'),
    import('expo-sharing'),
  ]);
  if (isAuthRetryableFetchError(error)) throw new Error('Could not reach the sign-in service. Try again in a moment.');
  if (!session) throw new Error('Sign in to manage events.');

  const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
  if (!baseDir || !(await Sharing.isAvailableAsync())) {
    throw new Error('File sharing is unavailable on this device.');
  }

  const url = `${API_URL}/api/event-workspace/${eventId}/report/${kind}${query}`;
  const tempUri = `${baseDir}zaproll_tmp_${Date.now()}.xlsx`;
  let downloaded = await FileSystem.downloadAsync(url, tempUri, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (downloaded.status === 401) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) {
      downloaded = await FileSystem.downloadAsync(url, tempUri, {
        headers: { Authorization: `Bearer ${refreshed.session.access_token}` },
      });
    }
  }
  if (downloaded.status !== 200) {
    await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
    throw new Error(`Could not export Excel report (HTTP ${downloaded.status}).`);
  }
  const info = await FileSystem.getInfoAsync(downloaded.uri);
  if (!info.exists || ('size' in info && typeof info.size === 'number' && info.size === 0)) {
    await FileSystem.deleteAsync(downloaded.uri, { idempotent: true }).catch(() => {});
    throw new Error('The exported Excel file was empty. Please try again.');
  }

  const serverFileName = extractAttachmentFileName(downloaded.headers);
  let shareUri = downloaded.uri;
  if (serverFileName) {
    const namedUri = `${baseDir}${serverFileName}`;
    if (namedUri !== downloaded.uri) {
      await FileSystem.deleteAsync(namedUri, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: downloaded.uri, to: namedUri });
      shareUri = namedUri;
    }
  }

  await Sharing.shareAsync(shareUri, {
    mimeType: summitWorkbookMime,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
    dialogTitle: serverFileName ? `Share ${serverFileName}` : `Share ${kind} Excel report`,
  });
}
