import { eventPalette as palette } from '../components/eventPalette';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight, BarChart3, CalendarDays, ChevronRight, ClipboardCheck, Download, HelpCircle, LogOut, SlidersHorizontal, Star, UserPlus, Users, X, type LucideIcon } from 'lucide-react-native';
import { BrandMark, EventBanner, eventLayout, touchHitSlop } from '../components/eventLayout';
import { ExportFormatModal } from '../components/ExportFormatModal';
import { supabase } from '../lib/supabase';
import { TourTarget, useAppTour } from '../lib/appTour';
import { getCachedWorkspace, workspaceRequest, type ParticipantExportFilters, type ScheduledDashboard } from '../lib/eventWorkspace';
import type { SelectedEvent } from '../lib/eventSelection';

type Session = ScheduledDashboard['sessions'][number];
type OverviewProps = { navigation: NavigationProp<ParamListBase>; event: SelectedEvent; mode: 'home' | 'analytics' };

function dateKey(date: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(date));
  return ['year', 'month', 'day'].map(part => parts.find(value => value.type === part)?.value).join('-');
}

function dateLabel(day: string) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function Section({ title, right, children }: React.PropsWithChildren<{ title: string; right?: React.ReactNode }>) {
  return <View style={styles.section}>
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      {right}
    </View>
    {children}
  </View>;
}

function CollapsiblePanel({ title, summary, defaultOpen = true, children }: React.PropsWithChildren<{
  title: string; summary?: string; defaultOpen?: boolean;
}>) {
  const [open, setOpen] = useState(defaultOpen);
  return <View style={[eventLayout.panel, styles.analyticsPanel]}>
    <TouchableOpacity accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(value => !value)} style={styles.panelHeader}>
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
        {!!summary && <Text style={styles.panelSummary}>{summary}</Text>}
      </View>
      <ChevronRight size={18} color={palette.muted} style={open ? { transform: [{ rotate: '90deg' }] } : undefined} />
    </TouchableOpacity>
    {open && <View style={styles.panelBody}>{children}</View>}
  </View>;
}

function capacityColor(filled: number) {
  if (filled >= 95) return palette.rose.ink;
  if (filled >= 80) return palette.amber.ink;
  return palette.emerald.ink;
}

function LinkRow({ icon: Icon, title, onPress, tone = palette.blue }: { icon: LucideIcon; title: string; onPress: () => void; tone?: { ink: string; surface: string } }) {
  return <TouchableOpacity accessibilityRole="button" onPress={onPress} style={styles.link}>
    <View style={[styles.iconTile, { backgroundColor: tone.surface }]}><Icon size={19} color={tone.ink} /></View>
    <Text style={styles.linkTitle}>{title}</Text>
    <ChevronRight size={16} color={palette.secondary} />
  </TouchableOpacity>;
}

function SessionRows({ sessions, timezone, showDate = true, onPressSession }: {
  sessions: Session[]; timezone: string; showDate?: boolean; onPressSession?: (session: Session) => void;
}) {
  const time = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: 'numeric', minute: '2-digit' });
  return <>
    {sessions.map((session, index) => {
      const filled = session.capacity > 0 ? Math.min(100, Math.round(session.count / session.capacity * 100)) : 0;
      const barColor = capacityColor(filled);
      const remaining = Math.max(0, session.capacity - session.count);
      const reservedNote = typeof session.reserved === 'number' && session.reserved > 0
        ? `${session.reserved.toLocaleString()} reserved` : undefined;
      const subtitle = [showDate && dateLabel(dateKey(session.startsAt, timezone)), time.format(new Date(session.startsAt)), session.venue, reservedNote].filter(Boolean).join(' · ');
      const countText = session.capacity > 0
        ? `${session.count} / ${session.capacity}${remaining === 0 ? ' · Full' : ''}`
        : `${session.count} check-ins`;
      const content = <>
        <View style={styles.sessionTop}>
          <Text style={[styles.rowTitle, styles.grow]} numberOfLines={2}>{session.title}</Text>
          <Text style={[styles.percentPill, { color: barColor }]}>{filled}%</Text>
        </View>
        <View style={styles.sessionMetaRow}>
          <Text style={[styles.metaSub, styles.grow]} numberOfLines={1}>{subtitle}</Text>
          <Text style={[styles.count, remaining === 0 && session.capacity > 0 && { color: palette.rose.ink }]}>{countText}</Text>
        </View>
        <View accessible accessibilityRole="progressbar" accessibilityLabel={`${session.title}: ${filled}% full, ${session.count} of ${session.capacity} checked in`} style={styles.progress}>
          <View style={[styles.fill, { width: `${filled}%`, backgroundColor: barColor }]} />
        </View>
      </>;
      if (onPressSession) {
        return <TouchableOpacity key={session.id} accessibilityRole="button" onPress={() => onPressSession(session)} style={[styles.session, index > 0 && styles.rowDivider]}>
          {content}
        </TouchableOpacity>;
      }
      return <View key={session.id} style={[styles.session, index > 0 && styles.rowDivider]}>{content}</View>;
    })}
  </>;
}

function FilterChoices<T extends string>({ label, options, selected, onSelect }: {
  label: string; options: { key: T | null; label: string }[]; selected: T | null; onSelect: (selection: T | null) => void;
}) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={label} contentContainerStyle={styles.choices}>
    {options.map(option => {
      const active = option.key === selected;
      return <TouchableOpacity key={option.key ?? 'all'} hitSlop={touchHitSlop} accessibilityRole="tab" accessibilityState={{ selected: active }}
        onPress={() => onSelect(option.key)} style={[styles.choice, active && styles.choiceSelected]}>
        <Text style={[styles.choiceText, active && styles.choiceTextSelected]}>{option.label}</Text>
      </TouchableOpacity>;
    })}
  </ScrollView>;
}

export default function EventOverviewScreen({ navigation, event, mode }: OverviewProps) {
  const { top } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const cachedDashboard = getCachedWorkspace?.<ScheduledDashboard>(`/${event.id}/dashboard`) ?? null;
  const [dashboard, setDashboard] = useState<ScheduledDashboard | null>(cachedDashboard);
  const dashboardRef = useRef(dashboard);
  dashboardRef.current = dashboard;
  const [loading, setLoading] = useState(!cachedDashboard);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [analyticsTab, setAnalyticsTab] = useState<'overview' | 'sessions' | 'venues' | 'reports'>('overview');
  const [day, setDay] = useState<string | null>(null);
  const [venue, setVenue] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'busy' | 'full' | 'low'>('all');
  const [sessionSort, setSessionSort] = useState<'time' | 'fill' | 'count' | 'seats'>('time');
  const [sessionSearch, setSessionSearch] = useState('');
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [sessionFiltersOpen, setSessionFiltersOpen] = useState(false);
  const [exportSessionId, setExportSessionId] = useState<string | null>(null);
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [exportingKind, setExportingKind] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(cachedDashboard ? new Date() : null);

  useFocusEffect(useCallback(() => {
    let current = true;
    if (!dashboardRef.current) setLoading(true);
    setError('');
    workspaceRequest<ScheduledDashboard>(`/${event.id}/dashboard`)
      .then(data => { if (current) { setDashboard(data); setUpdatedAt(new Date()); } })
      .catch(() => { if (current) setError('Could not load event totals.'); })
      .finally(() => { if (current) { setLoading(false); setRefreshing(false); } });
    return () => { current = false; };
  }, [event.id, attempt]));

  const retry = () => {
    if (dashboardRef.current) setRefreshing(true);
    setAttempt(value => value + 1);
  };
  const showSettings = (section: 'setup' | 'pre-reg' | 'event-day' | 'post-event', showParticipants = false) =>
    navigation.navigate('Config', { section, showParticipants });
  const showReports = () => navigation.navigate('Analytics');
  const changeEvent = () => navigation.navigate('Events');
  const openDetail = (section: 'sessions' | 'venues' | 'roles' | 'exports', params?: { venue?: string | null; statusFilter?: 'all' | 'busy' | 'full' | 'low' }) =>
    navigation.navigate('ScheduledAnalyticsDetail', { event, section, ...params });
  const openFeedbackAnalytics = () =>
    navigation.navigate('ScheduledFeedbackAnalytics', { event });
  const { startTour } = useAppTour();
  const stackTiles = width < 340 || fontScale > 1.45;
  const wideTiles = width >= 680 && fontScale <= 1.15;
  const home = mode === 'home';
  const draft = event.lifecycle === 'draft';
  const archived = event.lifecycle === 'archived';
  const primary = draft ? 'Continue setup' : archived ? 'View reports' : 'Manage check-in';
  const signOut = () => Alert.alert('Sign out?', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', onPress: async () => {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) Alert.alert('Could not sign out', signOutError.message);
    } },
  ]);

  const sessions = dashboard?.sessions ?? [];
  const sessionDay = (session: Session) => dateKey(session.startsAt, event.timezone);
  const days = [...new Set(sessions.map(sessionDay))].sort();
  const currentDay = dateKey(new Date().toISOString(), event.timezone);
  const upcomingDay = days.find(value => value >= currentDay);
  const nextDay = upcomingDay ?? days.at(-1);
  const daySessions = sessions.filter(session => sessionDay(session) === nextDay)
    .sort((first, second) => Date.parse(first.startsAt) - Date.parse(second.startsAt));
  const scheduleTitle = nextDay === currentDay ? 'Today’s sessions' : upcomingDay ? 'Upcoming sessions' : nextDay ? 'Most recent sessions' : 'Sessions';
  const venues = [...new Set(sessions.map(session => session.venue).filter(Boolean))].sort();
  const selectedDay = day && days.includes(day) ? day : null;
  const selectedVenue = venue && venues.includes(venue) ? venue : null;
  const sessionFill = (session: Session) => session.capacity > 0 ? Math.min(100, Math.round((session.count / session.capacity) * 100)) : 0;
  const normalizedSearch = sessionSearch.trim().toLowerCase();
  const filteredSessions = sessions
    .filter(session => {
      if (selectedDay && sessionDay(session) !== selectedDay) return false;
      if (selectedVenue && session.venue !== selectedVenue) return false;
      const fill = sessionFill(session);
      if (statusFilter === 'full' && !(session.capacity > 0 && session.count >= session.capacity)) return false;
      if (statusFilter === 'busy' && fill < 80) return false;
      if (statusFilter === 'low' && !(session.capacity > 0 && fill < 25)) return false;
      if (normalizedSearch && !session.title.toLowerCase().includes(normalizedSearch) && !(session.venue || '').toLowerCase().includes(normalizedSearch)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sessionSort === 'fill') return sessionFill(b) - sessionFill(a) || b.count - a.count;
      if (sessionSort === 'count') return b.count - a.count;
      if (sessionSort === 'seats') return (b.capacity - b.count) - (a.capacity - a.count);
      return Date.parse(a.startsAt) - Date.parse(b.startsAt);
    });

  // Organizer intelligence rollups
  const totalSessionCapacity = sessions.reduce((sum, s) => sum + (s.capacity || 0), 0);
  const fullSessions = sessions.filter(s => s.capacity > 0 && s.count >= s.capacity);
  const busySessions = sessions.filter(s => s.capacity > 0 && sessionFill(s) >= 80 && s.count < s.capacity);
  const lowSessions = sessions.filter(s => s.capacity > 0 && sessionFill(s) < 25);
  const peakSession = sessions.reduce<Session | null>((best, s) => (!best || sessionFill(s) > sessionFill(best) || (sessionFill(s) === sessionFill(best) && s.count > best.count)) ? s : best, null);
  const walkIns = dashboard ? Math.max(0, dashboard.participants - dashboard.preRegistered) : 0;
  const preRegPct = dashboard && dashboard.participants > 0 ? Math.round((dashboard.preRegistered / dashboard.participants) * 100) : 0;
  const walkInPct = dashboard && dashboard.participants > 0 ? Math.max(0, 100 - preRegPct) : 0;
  const overallFillPct = dashboard && totalSessionCapacity > 0 ? Math.min(100, Math.round((dashboard.attendance / totalSessionCapacity) * 100)) : 0;
  const feedbackPct = dashboard && dashboard.attendance > 0 ? Math.min(100, Math.round((dashboard.feedback / dashboard.attendance) * 100)) : 0;

  const venueRollups = venues.map(venueName => {
    const group = sessions.filter(s => s.venue === venueName);
    const cap = group.reduce((sum, s) => sum + (s.capacity || 0), 0);
    const checked = group.reduce((sum, s) => sum + (s.count || 0), 0);
    const fill = cap > 0 ? Math.min(100, Math.round((checked / cap) * 100)) : 0;
    const peak = group.reduce((max, s) => Math.max(max, sessionFill(s)), 0);
    return { name: venueName, sessions: group.length, capacity: cap, count: checked, fill, peak };
  }).sort((a, b) => b.fill - a.fill || b.count - a.count);

  const [exportPromptKind, setExportPromptKind] = useState<'participants' | 'attendance' | 'feedback' | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'pdf' | null>(null);

  const exportCsv = (kind: 'participants' | 'attendance' | 'feedback') => {
    if (exportingKind) return;
    setExportPromptKind(kind);
  };

  const runExport = async (format: 'xlsx' | 'pdf', chosenFilters?: ParticipantExportFilters) => {
    if (!exportPromptKind || exportingKind) return;
    const kind = exportPromptKind;
    setExportingKind(kind);
    setExportingFormat(format);
    try {
      const { exportWorkspaceReport } = await import('../lib/eventWorkspace');
      const effectiveSessionId = chosenFilters ? chosenFilters.sessionId : (exportSessionId || undefined);
      await exportWorkspaceReport(event.id, kind, format, effectiveSessionId, chosenFilters?.category, {
        status: chosenFilters?.status,
        roleId: chosenFilters?.roleId,
        section: chosenFilters?.section,
      });
    } catch (cause) {
      Alert.alert('Export failed', cause instanceof Error ? cause.message : 'Could not export report.');
    } finally {
      setExportingKind(null);
      setExportingFormat(null);
      setExportPromptKind(null);
    }
  };

  const preRegShare = dashboard && typeof dashboard.reservedSeats === 'number' && dashboard.reservedSeats > 0
    ? `${dashboard.reservedSeats.toLocaleString()} reserved seats`
    : dashboard && dashboard.participants > 0
      ? `${preRegPct}% of total` : undefined;
  const checkInRate = dashboard && typeof dashboard.uniqueAttendees === 'number' && dashboard.attendance > 0
    ? `${dashboard.uniqueAttendees.toLocaleString()} unique${totalSessionCapacity > 0 ? ` · ${overallFillPct}%` : ''}`
    : dashboard && totalSessionCapacity > 0
      ? `${overallFillPct}% of ${totalSessionCapacity.toLocaleString()} seats`
      : dashboard && dashboard.participants > 0
        ? `${Math.round((dashboard.attendance / dashboard.participants) * 100)}% of reg`
        : undefined;
  const feedbackRate = dashboard && dashboard.attendance > 0
    ? `${feedbackPct}% of check-ins` : undefined;
  const metrics = [
    { label: 'Pre-registered', count: dashboard?.preRegistered, sub: preRegShare, tone: palette.emerald, icon: Users },
    { label: 'Total registrations', count: dashboard?.participants, sub: dashboard?.roles.length ? `${dashboard.roles.length} roles` : undefined, tone: palette.blue, icon: UserPlus },
    { label: 'Session check-ins', count: dashboard?.attendance, sub: checkInRate, tone: palette.amber, icon: ClipboardCheck },
    { label: 'Feedback responses', count: dashboard?.feedback, sub: feedbackRate, tone: palette.violet, icon: Star },
  ];
  const roleBarColors = [palette.blue.edge, palette.emerald.edge, palette.violet.edge, palette.amber.edge, palette.rose.edge];
  const updatedLabel = updatedAt
    ? `Updated ${updatedAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    : undefined;

  return <View style={[styles.page, { paddingTop: top }]}>
    <ScrollView contentContainerStyle={[eventLayout.frame, styles.content]} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={retry} tintColor="#a9caff" />}>
      <View style={styles.header}>
        {home ? <BrandMark /> : (
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={eventLayout.title}>Analytics</Text>
            <Text style={styles.compactDateText} numberOfLines={1}>
              {event.name} · {draft ? 'Draft' : archived ? 'Archived' : 'Published'}
            </Text>
          </View>
        )}
        {home ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="App tour"
              style={eventLayout.iconButton} onPress={startTour}>
              <HelpCircle size={19} color={palette.blue.ink} />
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sign out"
              style={eventLayout.iconButton} onPress={signOut}>
              <LogOut size={19} color={palette.secondary} />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity accessibilityRole="button" style={styles.changePill} onPress={changeEvent}>
            <Text style={styles.heroLink}>Switch</Text><ChevronRight size={15} color={palette.blue.ink} />
          </TouchableOpacity>
        )}
      </View>

      {home && <TourTarget id="home-banner"><EventBanner>
        <View style={styles.eventMeta}>
          <View style={styles.date}>
            <CalendarDays size={16} color={palette.blue.ink} />
            <Text style={styles.dateText}>{dateLabel(event.event_date)}</Text>
          </View>
          <Text style={[styles.badge, draft ? styles.draft : archived ? styles.archived : styles.published]}>
            {draft ? 'Draft' : archived ? 'Archived' : 'Published'}
          </Text>
        </View>
        <Text accessibilityRole="header" style={eventLayout.title}>{event.name}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={draft ? () => showSettings('setup') : archived ? showReports : () => showSettings('event-day')}
          style={styles.primary}>
          <Text style={styles.primaryText}>{primary}</Text><ArrowRight size={19} color={palette.text} />
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={[styles.changeEvent, styles.bannerLink]} onPress={changeEvent}>
          <Text style={styles.heroLink}>Change event</Text><ChevronRight size={16} color={palette.blue.ink} />
        </TouchableOpacity>
      </EventBanner></TourTarget>}

      {!home && (
        <TourTarget id="analytics-tabs">
        <View accessibilityRole="tablist" accessibilityLabel="Analytics views" style={styles.segmentBar}>
          {([
            { key: 'overview', label: 'Overview' },
            { key: 'sessions', label: 'Sessions' },
            { key: 'venues', label: 'Venues' },
            { key: 'reports', label: 'Reports' },
          ] as const).map(tab => {
            const active = analyticsTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setAnalyticsTab(tab.key)}
                style={[styles.segmentTab, active && styles.segmentTabActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        </TourTarget>
      )}

      {!!dashboard && !home && analyticsTab === 'overview' && (
        <TourTarget id="analytics-funnel">
        <View style={styles.funnelCard}>
          <View style={styles.funnelCell}>
            <Text style={styles.funnelValue}>{dashboard.participants.toLocaleString()}</Text>
            <Text style={styles.funnelLabel}>Registered</Text>
          </View>
          <View style={styles.funnelDivider} />
          <View style={styles.funnelCell}>
            <Text style={[styles.funnelValue, { color: palette.emerald.ink }]}>{dashboard.attendance.toLocaleString()}</Text>
            <Text style={styles.funnelLabel}>Check-ins</Text>
          </View>
          <View style={styles.funnelDivider} />
          <View style={styles.funnelCell}>
            <Text style={[styles.funnelValue, { color: palette.blue.ink }]}>{overallFillPct}%</Text>
            <Text style={styles.funnelLabel}>Seat fill</Text>
          </View>
        </View>
        </TourTarget>
      )}

      {(home || analyticsTab === 'overview') && (
        <TourTarget id={home ? 'home-totals' : 'analytics-totals'}>
        <Section title="Event totals" right={updatedLabel ? <Text style={styles.updatedText}>{updatedLabel}</Text> : undefined}>
          {loading && !dashboard && <ActivityIndicator accessibilityLabel="Loading event totals" color="#a9caff" />}
          {!!error && <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.error}>{error}{dashboard ? ' Showing the last loaded totals.' : ''}</Text>
            <TouchableOpacity accessibilityRole="button" onPress={retry} style={styles.changeEvent}><Text style={styles.changeText}>Try again</Text></TouchableOpacity>
          </View>}
          {!!dashboard && <View style={styles.metrics}>
            {metrics.map(metric => {
              const Icon = metric.icon;
              return <View key={metric.label} style={[eventLayout.panel, styles.metric, wideTiles && styles.metricQuarter, stackTiles && styles.metricWide]}>
                <View style={[styles.metricIconBox, { backgroundColor: metric.tone.surface }]}>
                  <Icon size={18} color={metric.tone.ink} />
                </View>
                <Text style={styles.metricValue}>{metric.count?.toLocaleString()}</Text>
                <Text style={styles.metricLabel}>{metric.label}</Text>
                {!!metric.sub && <Text style={styles.metricSub}>{metric.sub}</Text>}
              </View>;
            })}
          </View>}
        </Section>
        </TourTarget>
      )}

      {home && <>
        <TourTarget id="home-tools">
        <Section title="Event tools">
          <View style={styles.menuGrid}>
            {!archived && (
              <TouchableOpacity accessibilityRole="button" onPress={() => showSettings('pre-reg')} style={[eventLayout.panel, styles.menuBtn]}>
                <View style={[styles.iconTile, { backgroundColor: palette.emerald.surface }]}><UserPlus size={19} color={palette.emerald.ink} /></View>
                <Text style={styles.menuBtnText} numberOfLines={1}>Pre-registration</Text>
                <ChevronRight size={16} color={palette.secondary} />
              </TouchableOpacity>
            )}
            {draft && (
              <TouchableOpacity accessibilityRole="button" onPress={() => showSettings('event-day')} style={[eventLayout.panel, styles.menuBtn]}>
                <View style={[styles.iconTile, { backgroundColor: palette.amber.surface }]}><ClipboardCheck size={19} color={palette.amber.ink} /></View>
                <Text style={styles.menuBtnText} numberOfLines={1}>Session check-in</Text>
                <ChevronRight size={16} color={palette.secondary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity accessibilityRole="button" onPress={() => showSettings('pre-reg', true)} style={[eventLayout.panel, styles.menuBtn]}>
              <View style={[styles.iconTile, { backgroundColor: palette.blue.surface }]}><Users size={19} color={palette.blue.ink} /></View>
              <Text style={styles.menuBtnText} numberOfLines={1}>Participant records</Text>
              <ChevronRight size={16} color={palette.secondary} />
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" onPress={() => showSettings('post-event')} style={[eventLayout.panel, styles.menuBtn]}>
              <View style={[styles.iconTile, { backgroundColor: palette.violet.surface }]}><Star size={19} color={palette.violet.ink} /></View>
              <Text style={styles.menuBtnText} numberOfLines={1}>{archived ? 'Feedback exports' : 'Feedback forms'}</Text>
              <ChevronRight size={16} color={palette.secondary} />
            </TouchableOpacity>
          </View>
        </Section>
        </TourTarget>

        {!!dashboard && !archived && (
          <Section
            title={scheduleTitle}
            right={
              <TouchableOpacity accessibilityRole="button" onPress={showReports}>
                <Text style={styles.heroLink}>View analytics</Text>
              </TouchableOpacity>
            }
          >
            <View style={[eventLayout.panel, styles.analyticsPanel]}>
              {nextDay ? <>
                <Text style={styles.metaSub}>{dateLabel(nextDay)}</Text>
                <SessionRows sessions={daySessions.slice(0, 3)} timezone={event.timezone} showDate={false} onPressSession={() => showSettings('event-day')} />
                {daySessions.length > 3 && <LinkRow icon={CalendarDays} tone={palette.amber} title="View all sessions" onPress={() => showSettings('event-day')} />}
              </> : <Text style={styles.body}>No sessions have been scheduled.</Text>}
            </View>
          </Section>
        )}

        {!!dashboard && (
          <View style={styles.evaluationCard}>
            <View style={styles.evalIconContainer}>
              <Star color={palette.violet.ink} size={20} />
            </View>
            <View style={styles.grow}>
              <Text style={styles.evalTitle}>Feedback &amp; evaluations</Text>
              <Text style={styles.evalSub}>
                {dashboard.feedback.toLocaleString()} {dashboard.feedback === 1 ? 'response' : 'responses'}
                {dashboard.attendance > 0 ? ` · ${feedbackPct}% of check-ins` : ' collected'}
              </Text>
            </View>
            <TouchableOpacity accessibilityRole="button" onPress={openFeedbackAnalytics} style={styles.evalGoBtn}>
              <Text style={styles.evalGoText}>Open</Text>
              <ChevronRight color="#fff" size={16} />
            </TouchableOpacity>
          </View>
        )}
      </>}

      {!!dashboard && !home && analyticsTab === 'overview' && <>
        {/* Compact Registration Mix + Bottleneck Pills */}
        {(dashboard.participants > 0 || fullSessions.length > 0 || busySessions.length > 0) && (
          <View style={[eventLayout.panel, styles.insightsCard]}>
            {dashboard.participants > 0 && (
              <View style={styles.compositionBox}>
                <View style={styles.compositionLabels}>
                  <Text style={styles.compLegend}><Text style={{ color: palette.emerald.ink }}>●</Text> Pre-reg {dashboard.preRegistered.toLocaleString()} ({preRegPct}%)</Text>
                  <Text style={styles.compLegend}><Text style={{ color: palette.amber.ink }}>●</Text> Walk-in {walkIns.toLocaleString()} ({walkInPct}%)</Text>
                </View>
                <View style={styles.compositionTrack}>
                  {preRegPct > 0 && <View style={[styles.compositionSeg, { width: `${preRegPct}%`, backgroundColor: palette.emerald.ink }]} />}
                  {walkInPct > 0 && <View style={[styles.compositionSeg, { width: `${walkInPct}%`, backgroundColor: palette.amber.ink }]} />}
                </View>
              </View>
            )}
            {(fullSessions.length > 0 || busySessions.length > 0 || lowSessions.length > 0) && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.alertStrip}>
                {fullSessions.length > 0 && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => { setStatusFilter('full'); setAnalyticsTab('sessions'); }}
                    style={[styles.alertPill, styles.alertRose]}>
                    <Text style={[styles.alertPillText, { color: palette.rose.ink }]}>{fullSessions.length} full</Text>
                  </TouchableOpacity>
                )}
                {busySessions.length > 0 && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => { setStatusFilter('busy'); setAnalyticsTab('sessions'); }}
                    style={[styles.alertPill, styles.alertAmber]}>
                    <Text style={[styles.alertPillText, { color: palette.amber.ink }]}>{busySessions.length} filling fast</Text>
                  </TouchableOpacity>
                )}
                {lowSessions.length > 0 && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => { setStatusFilter('low'); setAnalyticsTab('sessions'); }}
                    style={[styles.alertPill, styles.alertBlue]}>
                    <Text style={[styles.alertPillText, { color: palette.blue.ink }]}>{lowSessions.length} low turnout</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}
          </View>
        )}

        {/* Synergy-style Audience Breakdown Chart */}
        {dashboard.roles.length > 0 && (
          <View style={[eventLayout.panel, styles.analyticsPanel]}>
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Audience breakdown</Text>
              <Text style={styles.panelSummary}>{dashboard.participants.toLocaleString()} total</Text>
            </View>
            {(() => {
              const roleTotal = dashboard.roles.reduce((sum, r) => sum + r.count, 0) || 1;
              return dashboard.roles.map((role, idx) => {
                const share = Math.round((role.count / roleTotal) * 100);
                const color = roleBarColors[idx % roleBarColors.length];
                return (
                  <View key={role.id} style={styles.chartRow}>
                    <Text style={styles.barLabel} numberOfLines={1}>{role.name}</Text>
                    <View style={styles.barBg}>
                      <View style={[styles.barFill, { width: `${share}%`, backgroundColor: color }]} />
                    </View>
                    <Text style={styles.barValue}>{share}% ({role.count})</Text>
                  </View>
                );
              });
            })()}
          </View>
        )}

        {/* Synergy-style Violet Feedback Insights Card */}
        <TourTarget id="analytics-feedback">
        <View style={styles.evaluationCard}>
          <View style={styles.evalIconContainer}>
            <Star color={palette.violet.ink} size={20} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.evalTitle}>Feedback insights</Text>
            <Text style={styles.evalSub}>
              {dashboard.feedback.toLocaleString()} {dashboard.feedback === 1 ? 'response' : 'responses'}
              {dashboard.attendance > 0 ? ` · ${feedbackPct}% response rate` : ' · Charts & responses'}
            </Text>
          </View>
          <TouchableOpacity accessibilityRole="button" onPress={openFeedbackAnalytics} style={styles.evalGoBtn}>
            <Text style={styles.evalGoText}>Open</Text>
            <ChevronRight color="#fff" size={16} />
          </TouchableOpacity>
        </View>
        </TourTarget>

        {/* Synergy-style Recent Check-ins Preview */}
        {dashboard.recent.length > 0 && (
          <Section
            title="Recent check-ins"
            right={
              <TouchableOpacity accessibilityRole="button" onPress={() => setAnalyticsTab('reports')}>
                <Text style={styles.heroLink}>Full list</Text>
              </TouchableOpacity>
            }
          >
            <View style={[eventLayout.panel, styles.cleanListPanel]}>
              {dashboard.recent.slice(0, 5).map((scan, index) => (
                <View key={scan.id} style={[styles.feedRow, index > 0 && styles.rowDivider]}>
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{scan.name}</Text>
                    <Text style={styles.metaSub}>
                      {scan.role} · {new Date(scan.checkedInAt).toLocaleTimeString(undefined, { timeZone: event.timezone, hour: 'numeric', minute: '2-digit' })}
                    </Text>
                  </View>
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>Checked in</Text>
                  </View>
                </View>
              ))}
            </View>
          </Section>
        )}

        {/* Clean Hub Drill-Down Cards */}
        <Section title="Explore reports">
          <View style={[eventLayout.panel, styles.hubList]}>
            <TouchableOpacity accessibilityRole="button" onPress={() => openDetail('sessions')} style={styles.hubRow}>
              <View style={[styles.iconTile, { backgroundColor: palette.amber.surface }]}><CalendarDays size={18} color={palette.amber.ink} /></View>
              <View style={styles.grow}>
                <Text style={styles.linkTitle}>Session attendance</Text>
                <Text style={styles.hubSub}>
                  {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
                  {totalSessionCapacity > 0 ? ` · ${overallFillPct}% seat fill` : ''}
                  {fullSessions.length > 0 ? ` · ${fullSessions.length} full` : ''}
                </Text>
              </View>
              <ChevronRight size={17} color={palette.muted} />
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button" onPress={() => openDetail('venues')} style={[styles.hubRow, styles.hubDivider]}>
              <View style={[styles.iconTile, { backgroundColor: palette.violet.surface }]}><BarChart3 size={18} color={palette.violet.ink} /></View>
              <View style={styles.grow}>
                <Text style={styles.linkTitle}>Venue utilization</Text>
                <Text style={styles.hubSub}>
                  {venueRollups.length ? `${venueRollups.length} ${venueRollups.length === 1 ? 'venue' : 'venues'} · Top: ${venueRollups[0].name} (${venueRollups[0].fill}%)` : 'No venues configured'}
                </Text>
              </View>
              <ChevronRight size={17} color={palette.muted} />
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button" onPress={() => openDetail('roles')} style={[styles.hubRow, styles.hubDivider]}>
              <View style={[styles.iconTile, { backgroundColor: palette.blue.surface }]}><Users size={18} color={palette.blue.ink} /></View>
              <View style={styles.grow}>
                <Text style={styles.linkTitle}>Audience &amp; roles</Text>
                <Text style={styles.hubSub}>
                  {dashboard.roles.length} {dashboard.roles.length === 1 ? 'role' : 'roles'} · {preRegPct}% pre-reg
                </Text>
              </View>
              <ChevronRight size={17} color={palette.muted} />
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button" onPress={openFeedbackAnalytics} style={[styles.hubRow, styles.hubDivider]}>
              <View style={[styles.iconTile, { backgroundColor: palette.violet.surface }]}><Star size={18} color={palette.violet.ink} /></View>
              <View style={styles.grow}>
                <Text style={styles.linkTitle}>Feedback responses</Text>
                <Text style={styles.hubSub}>
                  {dashboard.feedback.toLocaleString()} {dashboard.feedback === 1 ? 'response' : 'responses'} · Rating &amp; Likert charts
                </Text>
              </View>
              <ChevronRight size={17} color={palette.muted} />
            </TouchableOpacity>

            <TouchableOpacity accessibilityRole="button" onPress={() => openDetail('exports')} style={[styles.hubRow, styles.hubDivider]}>
              <View style={[styles.iconTile, { backgroundColor: palette.emerald.surface }]}><ClipboardCheck size={18} color={palette.emerald.ink} /></View>
              <View style={styles.grow}>
                <Text style={styles.linkTitle}>Check-ins &amp; exports</Text>
                <Text style={styles.hubSub}>
                  {dashboard.recent.length ? `Latest ${dashboard.recent.length} scans` : 'No check-ins yet'} · Excel &amp; PDF reports
                </Text>
              </View>
              <ChevronRight size={17} color={palette.muted} />
            </TouchableOpacity>
          </View>
        </Section>
      </>}

      {!!dashboard && !home && analyticsTab === 'sessions' && (() => {
        const activeSessionFilters = Number(selectedDay !== null) + Number(selectedVenue !== null) + Number(statusFilter !== 'all') + Number(sessionSort !== 'time');
        const sortLabels = { time: 'Time', fill: 'Most crowded', count: 'Most check-ins', seats: 'Most seats left' } as const;
        return (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={[styles.searchBar, { flex: 1 }]}>
                <TextInput
                  accessibilityLabel="Search sessions"
                  placeholder="Search session or venue"
                  placeholderTextColor={palette.muted}
                  value={sessionSearch}
                  onChangeText={value => { setSessionSearch(value); setShowAllSessions(false); }}
                  style={styles.searchInput}
                  autoCorrect={false}
                />
                {!!sessionSearch && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setSessionSearch('')} style={styles.clearBtn}>
                    <X size={16} color={palette.muted} />
                  </TouchableOpacity>
                )}
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Filter sessions"
                onPress={() => setSessionFiltersOpen(true)}
                style={[styles.choice, activeSessionFilters > 0 && styles.choiceSelected, { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }]}
              >
                <SlidersHorizontal size={15} color={activeSessionFilters > 0 ? palette.blue.ink : palette.muted} />
                <Text style={[styles.choiceText, activeSessionFilters > 0 && styles.choiceTextSelected]}>
                  {activeSessionFilters > 0 ? `Filter (${activeSessionFilters})` : 'Filter'}
                </Text>
              </TouchableOpacity>
            </View>

            {activeSessionFilters > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices}>
                {selectedDay && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setDay(null)} style={[styles.choice, styles.choiceSelected, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <Text style={styles.choiceTextSelected}>{dateLabel(selectedDay)}</Text>
                    <X size={12} color={palette.blue.ink} />
                  </TouchableOpacity>
                )}
                {selectedVenue && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setVenue(null)} style={[styles.choice, styles.choiceSelected, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <Text style={styles.choiceTextSelected}>{selectedVenue}</Text>
                    <X size={12} color={palette.blue.ink} />
                  </TouchableOpacity>
                )}
                {sessionSort !== 'time' && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setSessionSort('time')} style={[styles.choice, styles.choiceSelected, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <Text style={styles.choiceTextSelected}>Sort: {sortLabels[sessionSort]}</Text>
                    <X size={12} color={palette.blue.ink} />
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}

            <View style={[eventLayout.panel, styles.analyticsPanel]}>
              <View style={styles.sectionHeader}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>Sessions</Text>
                <Text style={styles.panelSummary}>{filteredSessions.length} of {sessions.length}</Text>
              </View>
              {filteredSessions.length ? <>
                <SessionRows sessions={showAllSessions ? filteredSessions : filteredSessions.slice(0, 8)} timezone={event.timezone} onPressSession={() => showSettings('event-day')} />
                {filteredSessions.length > 8 && (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setShowAllSessions(value => !value)} style={styles.showMoreBtn}>
                    <Text style={styles.heroLink}>
                      {showAllSessions ? 'Show fewer sessions' : `Show all ${filteredSessions.length} sessions`}
                    </Text>
                  </TouchableOpacity>
                )}
              </> : <Text style={styles.body}>{sessions.length ? 'No sessions match these filters.' : 'No sessions have been scheduled.'}</Text>}
            </View>

            <Modal visible={sessionFiltersOpen} transparent animationType="slide" onRequestClose={() => setSessionFiltersOpen(false)}>
              <View style={{ flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.72)', justifyContent: 'flex-end' }}>
                <View style={[eventLayout.panel, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, padding: 18, gap: 16, maxHeight: '80%' }]}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>Filter &amp; sort sessions</Text>
                    <TouchableOpacity accessibilityRole="button" onPress={() => setSessionFiltersOpen(false)}>
                      <Text style={styles.heroLink}>Done</Text>
                    </TouchableOpacity>
                  </View>
                  <ScrollView contentContainerStyle={{ gap: 16 }}>
                    {days.length > 1 && (
                      <FilterChoices label="Day" options={[{ key: null, label: 'All days' }, ...days.map(value => ({ key: value, label: dateLabel(value) }))]}
                        selected={selectedDay} onSelect={value => { setDay(value); setShowAllSessions(false); }} />
                    )}
                    {venues.length > 1 && (
                      <FilterChoices label="Venue" options={[{ key: null, label: 'All venues' }, ...venues.map(value => ({ key: value, label: value }))]}
                        selected={selectedVenue} onSelect={value => { setVenue(value); setShowAllSessions(false); }} />
                    )}
                    {sessions.length > 1 && (
                      <View style={styles.filter}>
                        <Text style={styles.filterLabel}>Sort by</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                          {(['time', 'fill', 'count', 'seats'] as const).map(key => {
                            const active = sessionSort === key;
                            return (
                              <TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
                                onPress={() => setSessionSort(key)} style={[styles.choice, active && styles.choiceSelected]}>
                                <Text style={[styles.choiceText, active && styles.choiceTextSelected]}>{sortLabels[key]}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    )}
                    {activeSessionFilters > 0 && (
                      <TouchableOpacity accessibilityRole="button" onPress={() => {
                        setStatusFilter('all'); setDay(null); setVenue(null); setSessionSort('time'); setShowAllSessions(false); setSessionFiltersOpen(false);
                      }} style={styles.resetFiltersBtn}>
                        <Text style={styles.resetFiltersText}>Reset all filters</Text>
                      </TouchableOpacity>
                    )}
                  </ScrollView>
                </View>
              </View>
            </Modal>
          </View>
        );
      })()}

      {!!dashboard && !home && analyticsTab === 'venues' && (() => {
        const avgFill = venueRollups.length
          ? Math.round(venueRollups.reduce((sum, item) => sum + item.fill, 0) / venueRollups.length)
          : 0;
        return (
          <View style={{ gap: 10 }}>
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Venues</Text>
              <Text style={styles.panelSummary}>{venueRollups.length} {venueRollups.length === 1 ? 'venue' : 'venues'} · {avgFill}% avg fill</Text>
            </View>
            {venueRollups.length ? venueRollups.map(item => {
              const color = capacityColor(item.fill);
              return (
                <TouchableOpacity
                  key={item.name}
                  accessibilityRole="button"
                  onPress={() => openDetail('sessions', { venue: item.name })}
                  style={[eventLayout.panel, { padding: 14, gap: 8 }]}
                >
                  <View style={styles.sessionTop}>
                    <Text style={[styles.rowTitle, styles.grow]} numberOfLines={1}>{item.name}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={[styles.percentPill, { color }]}>{item.fill}%</Text>
                      <ChevronRight size={16} color={palette.muted} />
                    </View>
                  </View>
                  <Text style={styles.metaSub}>
                    {item.sessions} {item.sessions === 1 ? 'session' : 'sessions'} · {item.count.toLocaleString()} / {item.capacity.toLocaleString()} check-ins
                  </Text>
                  <View style={styles.progress}><View style={[styles.fill, { width: `${item.fill}%`, backgroundColor: color }]} /></View>
                </TouchableOpacity>
              );
            }) : (
              <View style={[eventLayout.panel, styles.analyticsPanel]}>
                <Text style={styles.body}>No venues have been configured.</Text>
              </View>
            )}
          </View>
        );
      })()}

      {!!dashboard && !home && analyticsTab === 'reports' && (() => {
        const selectedExportSession = dashboard.sessions.find(s => s.id === exportSessionId) ?? null;
        return (
          <View style={{ gap: 14 }}>
            <View style={[eventLayout.panel, styles.analyticsPanel]}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Export reports</Text>
              {dashboard.sessions.length > 0 && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Choose export session scope"
                  onPress={() => setExportPickerOpen(true)}
                  style={[styles.searchBar, { justifyContent: 'space-between', paddingVertical: 10 }]}
                >
                  <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                    Scope: {selectedExportSession ? selectedExportSession.title : 'All sessions'}
                  </Text>
                  <ChevronRight size={16} color={palette.muted} />
                </TouchableOpacity>
              )}
              <View style={styles.quickExportsRow}>
                {([
                  { kind: 'participants', label: 'Participants' },
                  { kind: 'attendance', label: 'Attendance' },
                  { kind: 'feedback', label: 'Feedback' },
                ] as const).map(item => (
                  <TouchableOpacity key={item.kind} accessibilityRole="button" disabled={!!exportingKind}
                    onPress={() => void exportCsv(item.kind)}
                    style={[styles.quickExportBtn, { flexDirection: 'row', gap: 6 }, exportingKind === item.kind && { opacity: 0.6 }]}>
                    <Download size={14} color={palette.blue.ink} />
                    <Text style={styles.quickExportText}>
                      {exportingKind === item.kind ? 'Exporting…' : item.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={[eventLayout.panel, styles.analyticsPanel]}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Registrations by role</Text>
              {(() => {
                const roleTotal = dashboard.roles.reduce((sum, r) => sum + r.count, 0) || 1;
                return dashboard.roles.map(role => {
                  const share = Math.round((role.count / roleTotal) * 100);
                  return <View key={role.id} style={styles.roleRow}>
                    <View style={styles.sessionTop}>
                      <Text style={[styles.rowTitle, styles.grow]}>{role.name}</Text>
                      <Text style={styles.count}>{role.count.toLocaleString()} ({share}%)</Text>
                    </View>
                    <View style={styles.progress}><View style={[styles.fill, { width: `${share}%`, backgroundColor: palette.blue.ink }]} /></View>
                  </View>;
                });
              })()}
              {!dashboard.roles.length && <Text style={styles.body}>No participant roles have been added.</Text>}
            </View>

            <View style={[eventLayout.panel, styles.analyticsPanel]}>
              <View style={styles.sectionHeader}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>Recent check-ins</Text>
                <Text style={styles.panelSummary}>{Math.min(5, dashboard.recent.length)} of {dashboard.recent.length}</Text>
              </View>
              {dashboard.recent.slice(0, 5).map(scan => (
                <View key={scan.id} style={styles.dataRow}>
                  <Text style={[styles.rowTitle, styles.grow]} numberOfLines={1}>
                    {scan.name} <Text style={styles.body}>· {scan.role}</Text>
                  </Text>
                  <Text style={styles.count}>{new Date(scan.checkedInAt).toLocaleTimeString(undefined, { timeZone: event.timezone, hour: 'numeric', minute: '2-digit' })}</Text>
                </View>
              ))}
              {!dashboard.recent.length && <Text style={styles.body}>No check-ins recorded yet.</Text>}
            </View>

            <Modal visible={exportPickerOpen} transparent animationType="slide" onRequestClose={() => setExportPickerOpen(false)}>
              <View style={{ flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.72)', justifyContent: 'flex-end' }}>
                <View style={[eventLayout.panel, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, padding: 18, gap: 12, maxHeight: '75%' }]}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>Export session scope</Text>
                    <TouchableOpacity accessibilityRole="button" onPress={() => setExportPickerOpen(false)}>
                      <Text style={styles.heroLink}>Done</Text>
                    </TouchableOpacity>
                  </View>
                  <ScrollView contentContainerStyle={{ gap: 8 }}>
                    {[{ id: null, title: 'All sessions (entire event)' }, ...dashboard.sessions.map(s => ({ id: s.id, title: s.title }))].map(opt => {
                      const active = exportSessionId === opt.id;
                      return (
                        <TouchableOpacity
                          key={opt.id ?? 'all'}
                          accessibilityRole="button"
                          onPress={() => { setExportSessionId(opt.id); setExportPickerOpen(false); }}
                          style={[styles.choice, active && styles.choiceSelected, { paddingVertical: 12 }]}
                        >
                          <Text style={[styles.choiceText, active && styles.choiceTextSelected]}>{opt.title}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              </View>
            </Modal>
          </View>
        );
      })()}
    </ScrollView>
    <ExportFormatModal
      visible={!!exportPromptKind}
      title={
        exportPromptKind === 'participants'
          ? 'Export Participant Records'
          : exportPromptKind === 'attendance'
            ? 'Export Attendance Report'
            : exportPromptKind === 'feedback'
              ? 'Export Feedback Report'
              : 'Export Report'
      }
      subtitle={
        exportPromptKind === 'participants'
          ? 'Students are sorted alphabetically with their sections included.'
          : exportPromptKind === 'feedback'
            ? 'Export respondents from a specific session or all sessions.'
            : 'Choose a file format to download and share.'
      }
      contextBadge={
        exportPromptKind !== 'participants' && exportPromptKind !== 'feedback' && exportSessionId
          ? sessions.find(s => s.id === exportSessionId)?.title
          : undefined
      }
      filterConfig={
        exportPromptKind === 'participants'
          ? {
              sessions: sessions.map(s => ({ id: s.id, title: s.title })),
              roles: (dashboard?.roles ?? []).map(r => ({ id: r.id, name: r.name })),
              initial: { sessionId: exportSessionId || undefined },
            }
          : exportPromptKind === 'feedback'
            ? {
                sessions: sessions.map(s => ({ id: s.id, title: s.title })),
                initial: { sessionId: exportSessionId || undefined },
                showStatus: false,
                showSection: false,
                sessionLabel: 'Session',
                allSessionsLabel: 'All sessions',
                defaultBadge: 'All sessions',
              }
            : undefined
      }
      busy={!!exportingKind}
      loadingFormat={exportingFormat}
      onSelect={(format, chosenFilters) => void runExport(format, chosenFilters)}
      onClose={() => { if (!exportingKind) setExportPromptKind(null); }}
    />
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.canvas },
  content: { paddingTop: 12, paddingBottom: 28, gap: 18 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 48 },
  eventMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  date: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  badge: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden', fontWeight: '700', fontSize: 12 },
  draft: { backgroundColor: '#483514', color: '#fde5a4' },
  archived: { backgroundColor: '#25364f', color: '#e0e9f8' },
  published: { backgroundColor: '#143e35', color: '#b6f4da' },
  dateText: { flexShrink: 1, color: palette.secondary, fontSize: 14, fontWeight: '600' },
  heroLink: { color: palette.blue.ink, fontSize: 14, fontWeight: '700' },
  changeEvent: { minHeight: 48, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4 },
  bannerLink: { marginVertical: -8 },
  changeText: { color: '#bfdbfe', fontSize: 14, fontWeight: '700' },
  primary: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, gap: 8, backgroundColor: palette.primary, borderRadius: 12 },
  primaryText: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '700' },
  section: { gap: 12, marginTop: 4 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 },
  sectionTitle: eventLayout.sectionTitle,
  analyticsPanel: { padding: 16, gap: 12 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 40 },
  panelSummary: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  panelBody: { gap: 10 },
  roleRow: { paddingVertical: 8, gap: 6, borderBottomColor: palette.edge, borderBottomWidth: StyleSheet.hairlineWidth },
  showMoreBtn: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, marginTop: 4 },
  insightsCard: { padding: 16, gap: 12 },
  insightTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compositionBox: { gap: 6 },
  compositionLabels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  compLegend: { color: palette.secondary, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  compositionTrack: { flexDirection: 'row', height: 7, borderRadius: 4, backgroundColor: palette.canvas, overflow: 'hidden', gap: 2 },
  compositionSeg: { height: '100%' },
  alertStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  alertPill: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  alertPillActive: { borderWidth: 1.5 },
  alertRose: { backgroundColor: palette.rose.surface, borderColor: palette.rose.edge },
  alertAmber: { backgroundColor: palette.amber.surface, borderColor: palette.amber.edge },
  alertBlue: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  alertNeutral: { backgroundColor: palette.canvas, borderColor: palette.edge },
  alertPillText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  alertNeutralText: { color: palette.secondary, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  venueRollupRow: { padding: 10, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, gap: 6 },
  venueRollupActive: { borderColor: palette.blue.edge, backgroundColor: palette.blue.surface },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, backgroundColor: palette.canvas, borderColor: '#334155', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12 },
  searchInput: { flex: 1, color: palette.text, fontSize: 14, minHeight: 42, paddingVertical: 6 },
  clearBtn: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 4 },
  controlsBar: { gap: 8 },
  sortChip: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: palette.canvas, borderColor: '#334155', borderWidth: 1 },
  resetFiltersBtn: { alignSelf: 'flex-start', paddingVertical: 4 },
  resetFiltersText: { color: palette.rose.ink, fontSize: 13, fontWeight: '700' },
  quickExportsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickExportBtn: { flexGrow: 1, minHeight: 42, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: '#334155', alignItems: 'center', justifyContent: 'center' },
  quickExportText: { color: palette.blue.ink, fontSize: 13, fontWeight: '700' },
  segmentBar: { ...eventLayout.panel, flexDirection: 'row', padding: 4, gap: 4, borderRadius: 14 },
  segmentTab: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 6 },
  segmentTabActive: { backgroundColor: palette.blue.surface },
  segmentText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  segmentTextActive: { color: palette.blue.ink, fontWeight: '700' },
  hubList: { paddingHorizontal: 14, paddingVertical: 4 },
  hubRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 10 },
  hubDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.edge },
  hubSub: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'], marginTop: 2 },
  updatedText: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  compactContext: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, gap: 12 },
  compactEventName: { color: palette.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  compactDateText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  link: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  toolList: { paddingHorizontal: 14, paddingVertical: 4 },
  iconTile: { backgroundColor: '#203659', width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  linkTitle: { flex: 1, color: '#eaf2ff', fontSize: 15, fontWeight: '600' },
  body: eventLayout.body,
  metrics: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  metric: { width: '48.5%', padding: 14, gap: 6 },
  metricIconBox: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  metricAccent: { width: 16, height: 3, borderRadius: 2, marginBottom: 4 },
  metricLabel: { color: palette.secondary, fontSize: 13, fontWeight: '600' },
  metricSub: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  metricWide: { width: '100%' },
  metricQuarter: { width: '23.5%' },
  metricValue: { color: palette.text, fontWeight: '800', fontSize: 28, letterSpacing: -0.7, fontVariant: ['tabular-nums'] },
  menuGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  menuBtn: { width: '48.5%', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 14, minHeight: 58 },
  menuBtnText: { flex: 1, color: palette.text, fontSize: 14, fontWeight: '700' },
  funnelCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: palette.surface, borderRadius: 18, borderWidth: 1, borderColor: palette.edge, paddingVertical: 14, paddingHorizontal: 8 },
  funnelCell: { flex: 1, alignItems: 'center', gap: 2 },
  funnelValue: { color: palette.text, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  funnelLabel: { color: palette.muted, fontSize: 12, fontWeight: '600' },
  funnelDivider: { width: 1, height: 32, backgroundColor: palette.edge },
  chartRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  barLabel: { width: 96, color: palette.secondary, fontSize: 13, fontWeight: '600' },
  barBg: { flex: 1, height: 8, borderRadius: 4, backgroundColor: palette.canvas, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4 },
  barValue: { width: 74, textAlign: 'right', color: palette.text, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  evaluationCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: palette.surface, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(139, 92, 246, 0.28)', padding: 14 },
  evalIconContainer: { width: 42, height: 42, borderRadius: 12, backgroundColor: palette.violet.surface, alignItems: 'center', justifyContent: 'center' },
  evalTitle: { color: palette.text, fontSize: 15, fontWeight: '700' },
  evalSub: { color: palette.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  evalGoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: palette.violet.edge, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  evalGoText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  feedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  statusBadge: { backgroundColor: palette.emerald.surface, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  statusBadgeText: { color: palette.emerald.ink, fontSize: 11, fontWeight: '700' },
  errorBox: { padding: 10, borderRadius: 10, backgroundColor: '#2f202e' },
  error: { color: '#fecaca', fontSize: 14 },
  session: { paddingVertical: 13, gap: 7 },
  rowDivider: { borderTopColor: palette.edge, borderTopWidth: StyleSheet.hairlineWidth },
  sessionTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sessionMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  metaSub: { color: palette.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  percentPill: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  remainingText: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  cleanListPanel: { paddingHorizontal: 16, paddingVertical: 4 },
  venueListItem: { paddingVertical: 14, gap: 7 },
  changePill: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.edge },
  rowTitle: { color: '#eaf2ff', fontWeight: '600', fontSize: 15 },
  count: { color: '#bfdbfe', fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sessionStats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 6 },
  progress: { flex: 1, minWidth: 54, height: 5, borderRadius: 3, backgroundColor: '#293a53', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: palette.amber.ink, borderRadius: 3 },
  filter: { gap: 6 },
  filterLabel: { color: palette.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  choices: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  choice: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: palette.canvas, borderColor: '#334155', borderWidth: 1 },
  choiceSelected: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  choiceText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  choiceTextSelected: { color: palette.blue.ink, fontWeight: '700' },
  grow: { flex: 1, minWidth: 0, gap: 3 },
  dataRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 42, paddingVertical: 5, borderBottomColor: '#30415c', borderBottomWidth: StyleSheet.hairlineWidth },
});
