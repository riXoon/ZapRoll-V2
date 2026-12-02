import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ClipboardCheck, Filter, Star, Users } from 'lucide-react-native';
import { eventLayout, touchHitSlop } from '../components/eventLayout';
import { ExportFormatModal } from '../components/ExportFormatModal';
import { eventPalette as palette } from '../components/eventPalette';
import { getCachedWorkspace, workspaceRequest, type ParticipantExportFilters, type ScheduledDashboard } from '../lib/eventWorkspace';
import type { SelectedEvent } from '../lib/eventSelection';

export type AnalyticsSection = 'sessions' | 'venues' | 'roles' | 'exports';

type Session = ScheduledDashboard['sessions'][number];

function dateKey(date: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(date));
  return ['year', 'month', 'day'].map(part => parts.find(value => value.type === part)?.value).join('-');
}

function dateLabel(day: string) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function capacityColor(filled: number) {
  if (filled >= 95) return palette.rose.ink;
  if (filled >= 80) return palette.amber.ink;
  return palette.emerald.ink;
}

const SECTION_TITLES: Record<AnalyticsSection, string> = {
  sessions: 'Session attendance',
  venues: 'Venue utilization',
  roles: 'Audience & roles',
  exports: 'Check-ins & exports',
};

export default function ScheduledAnalyticsDetailScreen({ navigation, route }: any) {
  const event: SelectedEvent = route.params.event;
  const initialSection: AnalyticsSection = route.params.section || 'sessions';
  const initialVenue: string | null = route.params.venue ?? null;
  const initialStatus: 'all' | 'busy' | 'full' | 'low' = route.params.statusFilter ?? 'all';

  const { top, bottom } = useSafeAreaInsets();
  const cached = getCachedWorkspace?.<ScheduledDashboard>(`/${event.id}/dashboard`) ?? null;
  const [dashboard, setDashboard] = useState<ScheduledDashboard | null>(cached);
  const dashboardRef = useRef(dashboard);
  dashboardRef.current = dashboard;
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [section, setSection] = useState<AnalyticsSection>(initialSection);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [exportSessionId, setExportSessionId] = useState<string | null>(null);
  const [selectedVenue, setSelectedVenue] = useState<string | null>(initialVenue);
  const [statusFilter, setStatusFilter] = useState<'all' | 'busy' | 'full' | 'low'>(initialStatus);
  const [sessionSort, setSessionSort] = useState<'time' | 'fill' | 'count' | 'seats'>('time');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  const load = useCallback((isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (!dashboardRef.current) setLoading(true);
    setError('');
    workspaceRequest<ScheduledDashboard>(`/${event.id}/dashboard`)
      .then(data => setDashboard(data))
      .catch(() => setError('Could not load event analytics.'))
      .finally(() => { setLoading(false); setRefreshing(false); });
  }, [event.id]);

  useFocusEffect(useCallback(() => { load(false); }, [load]));

  const sessions = dashboard?.sessions ?? [];
  const sessionDay = (s: Session) => dateKey(s.startsAt, event.timezone);
  const sessionFill = (s: Session) => s.capacity > 0 ? Math.min(100, Math.round((s.count / s.capacity) * 100)) : 0;
  const days = [...new Set(sessions.map(sessionDay))].sort();
  const venues = [...new Set(sessions.map(s => s.venue).filter(Boolean))].sort();
  const activeDay = selectedDay && days.includes(selectedDay) ? selectedDay : null;
  const activeVenue = selectedVenue && venues.includes(selectedVenue) ? selectedVenue : null;
  const normalizedSearch = search.trim().toLowerCase();

  const filteredSessions = sessions
    .filter(s => {
      if (activeDay && sessionDay(s) !== activeDay) return false;
      if (activeVenue && s.venue !== activeVenue) return false;
      const fill = sessionFill(s);
      if (statusFilter === 'full' && !(s.capacity > 0 && s.count >= s.capacity)) return false;
      if (statusFilter === 'busy' && fill < 80) return false;
      if (statusFilter === 'low' && !(s.capacity > 0 && fill < 25)) return false;
      if (normalizedSearch && !s.title.toLowerCase().includes(normalizedSearch) && !(s.venue || '').toLowerCase().includes(normalizedSearch)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sessionSort === 'fill') return sessionFill(b) - sessionFill(a) || b.count - a.count;
      if (sessionSort === 'count') return b.count - a.count;
      if (sessionSort === 'seats') return (b.capacity - b.count) - (a.capacity - a.count);
      return Date.parse(a.startsAt) - Date.parse(b.startsAt);
    });

  const venueRollups = venues.map(name => {
    const group = sessions.filter(s => s.venue === name);
    const cap = group.reduce((sum, s) => sum + (s.capacity || 0), 0);
    const count = group.reduce((sum, s) => sum + (s.count || 0), 0);
    const fill = cap > 0 ? Math.min(100, Math.round((count / cap) * 100)) : 0;
    return { name, sessions: group.length, capacity: cap, count, fill };
  }).sort((a, b) => b.fill - a.fill || b.count - a.count);

  const walkIns = dashboard ? Math.max(0, dashboard.participants - dashboard.preRegistered) : 0;
  const preRegPct = dashboard && dashboard.participants > 0 ? Math.round((dashboard.preRegistered / dashboard.participants) * 100) : 0;
  const walkInPct = dashboard && dashboard.participants > 0 ? Math.max(0, 100 - preRegPct) : 0;
  const timeFmt = new Intl.DateTimeFormat(undefined, { timeZone: event.timezone, hour: 'numeric', minute: '2-digit' });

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

  return (
    <View style={[styles.page, { paddingTop: top }]}>
      <View style={[eventLayout.frame, eventLayout.detailHeader]}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={() => navigation.goBack()} style={eventLayout.iconButton}>
          <ArrowLeft size={20} color={palette.text} />
        </TouchableOpacity>
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={eventLayout.detailTitle} numberOfLines={1}>{SECTION_TITLES[section]}</Text>
          <Text style={styles.subtitle} numberOfLines={1}>{event.name}</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[eventLayout.frame, styles.content, { paddingBottom: Math.max(bottom, 20) + 16 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#a9caff" />}
      >
        {loading && !dashboard && <ActivityIndicator color="#a9caff" style={{ marginTop: 32 }} />}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}

        {dashboard && section === 'sessions' && (() => {
          const activeFilterCount = Number(Boolean(activeDay)) + Number(Boolean(activeVenue)) + Number(statusFilter !== 'all') + Number(sessionSort !== 'time');
          const sortLabels = { time: 'Time', fill: 'Most crowded', count: 'Most check-ins', seats: 'Most seats left' } as const;
          const statusLabels = { all: 'All', full: 'Full', busy: '≥80% full', low: '<25% turnout' } as const;

          return (
            <View style={styles.stack}>
              {/* Single compact Search + Filter button bar */}
              <View style={styles.topControlRow}>
                <View style={[styles.searchBar, { flex: 1 }]}>
                  <TextInput
                    accessibilityLabel="Search sessions"
                    placeholder="Search session or venue"
                    placeholderTextColor={palette.muted}
                    value={search}
                    onChangeText={setSearch}
                    style={styles.searchInput}
                    autoCorrect={false}
                  />
                  {!!search && (
                    <TouchableOpacity accessibilityRole="button" onPress={() => setSearch('')} style={styles.clearBtn}>
                      <Text style={styles.linkText}>Clear</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Filter and sort sessions"
                  onPress={() => setFiltersOpen(true)}
                  style={[styles.filterBtn, activeFilterCount > 0 && styles.chipActive]}
                >
                  <Filter size={15} color={activeFilterCount > 0 ? palette.blue.ink : palette.secondary} />
                  <Text style={[styles.filterBtnText, activeFilterCount > 0 && styles.chipTextActive]}>
                    {activeFilterCount > 0 ? `Filter (${activeFilterCount})` : 'Filter'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Active filter pills only — zero clutter when unfiltered */}
              {activeFilterCount > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  {activeDay && (
                    <TouchableOpacity onPress={() => setSelectedDay(null)} style={[styles.chip, styles.chipActive]}>
                      <Text style={styles.chipTextActive}>{dateLabel(activeDay)} ×</Text>
                    </TouchableOpacity>
                  )}
                  {activeVenue && (
                    <TouchableOpacity onPress={() => setSelectedVenue(null)} style={[styles.chip, styles.chipActive]}>
                      <Text style={styles.chipTextActive}>{activeVenue} ×</Text>
                    </TouchableOpacity>
                  )}
                  {statusFilter !== 'all' && (
                    <TouchableOpacity onPress={() => setStatusFilter('all')} style={[styles.chip, styles.chipActive]}>
                      <Text style={styles.chipTextActive}>{statusLabels[statusFilter]} ×</Text>
                    </TouchableOpacity>
                  )}
                  {sessionSort !== 'time' && (
                    <TouchableOpacity onPress={() => setSessionSort('time')} style={[styles.chip, styles.chipActive]}>
                      <Text style={styles.chipTextActive}>Sort: {sortLabels[sessionSort]} ×</Text>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              )}

              <Text accessibilityLiveRegion="polite" style={styles.resultMeta}>
                {filteredSessions.length} of {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
              </Text>

              <View style={[eventLayout.panel, styles.listPanel]}>
                {filteredSessions.length ? filteredSessions.map((s, idx) => {
                  const filled = sessionFill(s);
                  const color = capacityColor(filled);
                  const remaining = Math.max(0, s.capacity - s.count);
                  const subtitle = [dateLabel(sessionDay(s)), timeFmt.format(new Date(s.startsAt)), s.venue].filter(Boolean).join(' · ');
                  const countLabel = s.capacity > 0 ? `${s.count} / ${s.capacity}${remaining === 0 ? ' · Full' : ''}` : `${s.count}`;
                  return (
                    <View key={s.id} style={[styles.sessionRow, idx > 0 && styles.divider]}>
                      <View style={styles.rowTop}>
                        <Text style={[styles.rowTitle, styles.grow]} numberOfLines={2}>{s.title}</Text>
                        <Text style={[styles.pctText, { color }]}>{filled}%</Text>
                      </View>
                      <View style={styles.rowTop}>
                        <Text style={[styles.metaText, styles.grow]} numberOfLines={1}>{subtitle}</Text>
                        <Text style={[styles.countText, remaining === 0 && s.capacity > 0 && { color: palette.rose.ink }]}>{countLabel}</Text>
                      </View>
                      <View accessible accessibilityRole="progressbar" accessibilityLabel={`${s.title}: ${filled}% full, ${s.count} of ${s.capacity} checked in`} style={styles.track}>
                        <View style={[styles.fill, { width: `${filled}%`, backgroundColor: color }]} />
                      </View>
                    </View>
                  );
                }) : (
                  <Text style={styles.emptyText}>No sessions match these filters.</Text>
                )}
              </View>

              {/* Filter & Sort Bottom Sheet */}
              <Modal visible={filtersOpen} transparent animationType="slide" onRequestClose={() => setFiltersOpen(false)}>
                <View style={styles.sheetBackdrop}>
                  <View style={[styles.sheetCard, { paddingBottom: Math.max(bottom, 16) + 12 }]}>
                    <View style={styles.sheetHeader}>
                      <Text style={styles.cardTitle}>Filter &amp; sort sessions</Text>
                      <TouchableOpacity onPress={() => setFiltersOpen(false)} style={styles.clearBtn}>
                        <Text style={styles.linkText}>Done</Text>
                      </TouchableOpacity>
                    </View>
                    <ScrollView contentContainerStyle={styles.sheetBody}>
                      {days.length > 1 && (
                        <View style={styles.sheetGroup}>
                          <Text style={styles.resultMeta}>Day</Text>
                          <View style={styles.wrapChips}>
                            {[{ key: null, label: 'All days' }, ...days.map(d => ({ key: d, label: dateLabel(d) }))].map(opt => {
                              const active = opt.key === activeDay;
                              return (
                                <TouchableOpacity key={opt.key ?? 'all'} onPress={() => setSelectedDay(opt.key)} style={[styles.chip, active && styles.chipActive]}>
                                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      )}
                      {venues.length > 1 && (
                        <View style={styles.sheetGroup}>
                          <Text style={styles.resultMeta}>Venue</Text>
                          <View style={styles.wrapChips}>
                            {[{ key: null, label: 'All venues' }, ...venues.map(v => ({ key: v, label: v }))].map(opt => {
                              const active = opt.key === activeVenue;
                              return (
                                <TouchableOpacity key={opt.key ?? 'all'} onPress={() => setSelectedVenue(opt.key)} style={[styles.chip, active && styles.chipActive]}>
                                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      )}
                      <View style={styles.sheetGroup}>
                        <Text style={styles.resultMeta}>Status</Text>
                        <View style={styles.wrapChips}>
                          {(['all', 'full', 'busy', 'low'] as const).map(key => {
                            const active = statusFilter === key;
                            return (
                              <TouchableOpacity key={key} onPress={() => setStatusFilter(key)} style={[styles.chip, active && styles.chipActive]}>
                                <Text style={[styles.chipText, active && styles.chipTextActive]}>{statusLabels[key]}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                      <View style={styles.sheetGroup}>
                        <Text style={styles.resultMeta}>Sort by</Text>
                        <View style={styles.wrapChips}>
                          {(['time', 'fill', 'count', 'seats'] as const).map(key => {
                            const active = sessionSort === key;
                            return (
                              <TouchableOpacity key={key} onPress={() => setSessionSort(key)} style={[styles.chip, active && styles.chipActive]}>
                                <Text style={[styles.chipText, active && styles.chipTextActive]}>{sortLabels[key]}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    </ScrollView>
                    <View style={styles.sheetFooter}>
                      <TouchableOpacity onPress={() => { setSelectedDay(null); setSelectedVenue(null); setStatusFilter('all'); setSessionSort('time'); }} style={styles.sheetResetBtn}>
                        <Text style={styles.chipText}>Reset all</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => setFiltersOpen(false)} style={styles.sheetApplyBtn}>
                        <Text style={styles.sheetApplyText}>Show {filteredSessions.length} sessions</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              </Modal>
            </View>
          );
        })()}

        {dashboard && section === 'venues' && (
          <View style={styles.stack}>
            <Text style={styles.resultMeta}>Tap a venue to view its sessions</Text>
            <View style={[eventLayout.panel, styles.listPanel]}>
              {venueRollups.length ? venueRollups.map((v, idx) => {
                const color = capacityColor(v.fill);
                return (
                  <TouchableOpacity
                    key={v.name}
                    accessibilityRole="button"
                    onPress={() => { setSelectedVenue(v.name); setSection('sessions'); }}
                    style={[styles.sessionRow, idx > 0 && styles.divider]}
                  >
                    <View style={styles.rowTop}>
                      <Text style={[styles.rowTitle, styles.grow]} numberOfLines={1}>{v.name}</Text>
                      <Text style={[styles.pctText, { color }]}>{v.fill}%</Text>
                    </View>
                    <View style={styles.rowTop}>
                      <Text style={styles.metaText}>{v.sessions} {v.sessions === 1 ? 'session' : 'sessions'}</Text>
                      <Text style={styles.countText}>{v.count.toLocaleString()} / {v.capacity.toLocaleString()} check-ins</Text>
                    </View>
                    <View style={styles.track}><View style={[styles.fill, { width: `${v.fill}%`, backgroundColor: color }]} /></View>
                  </TouchableOpacity>
                );
              }) : (
                <Text style={styles.emptyText}>No venues configured for this event.</Text>
              )}
            </View>
          </View>
        )}

        {dashboard && section === 'roles' && (
          <View style={styles.stack}>
            <View style={[eventLayout.panel, styles.card]}>
              <Text style={styles.cardTitle}>Registration mix</Text>
              <View style={styles.rowTop}>
                <Text style={styles.metaText}><Text style={{ color: palette.emerald.ink }}>●</Text> Pre-reg {dashboard.preRegistered.toLocaleString()} ({preRegPct}%)</Text>
                <Text style={styles.metaText}><Text style={{ color: palette.amber.ink }}>●</Text> Walk-in {walkIns.toLocaleString()} ({walkInPct}%)</Text>
              </View>
              <View style={styles.mixTrack}>
                {preRegPct > 0 && <View style={{ width: `${preRegPct}%`, height: '100%', backgroundColor: palette.emerald.ink }} />}
                {walkInPct > 0 && <View style={{ width: `${walkInPct}%`, height: '100%', backgroundColor: palette.amber.ink }} />}
              </View>
            </View>

            <View style={[eventLayout.panel, styles.listPanel]}>
              {dashboard.roles.length ? (() => {
                const roleTotal = dashboard.roles.reduce((sum, r) => sum + r.count, 0) || 1;
                return dashboard.roles.map((r, idx) => {
                  const share = Math.round((r.count / roleTotal) * 100);
                  return (
                    <View key={r.id} style={[styles.sessionRow, idx > 0 && styles.divider]}>
                      <View style={styles.rowTop}>
                        <Text style={[styles.rowTitle, styles.grow]}>{r.name}</Text>
                        <Text style={styles.countText}>{r.count.toLocaleString()} ({share}%)</Text>
                      </View>
                      <View style={styles.track}><View style={[styles.fill, { width: `${share}%`, backgroundColor: palette.blue.ink }]} /></View>
                    </View>
                  );
                });
              })() : (
                <Text style={styles.emptyText}>No participant roles have been added.</Text>
              )}
            </View>
          </View>
        )}

        {dashboard && section === 'exports' && (
          <View style={styles.stack}>
            <View style={[eventLayout.panel, styles.card]}>
              <Text style={styles.cardTitle}>Export reports (Excel / PDF)</Text>
              {dashboard.sessions.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }} contentContainerStyle={{ gap: 6 }}>
                  {[{ id: null, title: 'All sessions' }, ...dashboard.sessions.map(s => ({ id: s.id, title: s.title }))].map(opt => {
                    const active = exportSessionId === opt.id;
                    return (
                      <TouchableOpacity key={opt.id ?? 'all'} accessibilityRole="button"
                        onPress={() => setExportSessionId(opt.id)}
                        style={[styles.chip, active && styles.chipActive]}>
                        <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                          {opt.title}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
              <View style={styles.exportGrid}>
                {([
                  { kind: 'participants', label: 'Participants', icon: Users, color: palette.blue.ink },
                  { kind: 'attendance', label: 'Attendance', icon: ClipboardCheck, color: palette.amber.ink },
                  { kind: 'feedback', label: 'Feedback', icon: Star, color: palette.violet.ink },
                ] as const).map(({ kind, label, icon: Icon, color }) => (
                  <TouchableOpacity key={kind} accessibilityRole="button" disabled={!!exportingKind}
                    onPress={() => void exportCsv(kind)}
                    style={[styles.exportBtn, exportingKind === kind && { opacity: 0.6 }]}>
                    <Icon size={17} color={color} />
                    <Text style={styles.exportBtnText}>{exportingKind === kind ? 'Exporting…' : label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <Text style={styles.resultMeta}>Recent check-ins ({dashboard.recent.length})</Text>
            <View style={[eventLayout.panel, styles.listPanel]}>
              {dashboard.recent.length ? dashboard.recent.map((scan, idx) => (
                <View key={scan.id} style={[styles.scanRow, idx > 0 && styles.divider]}>
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle}>{scan.name}</Text>
                    <Text style={styles.metaText}>{scan.role}</Text>
                  </View>
                  <Text style={styles.countText}>{timeFmt.format(new Date(scan.checkedInAt))}</Text>
                </View>
              )) : (
                <Text style={styles.emptyText}>No check-ins recorded yet.</Text>
              )}
            </View>
          </View>
        )}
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
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.canvas },
  content: { paddingTop: 8, gap: 14 },
  grow: { flex: 1, minWidth: 0 },
  subtitle: { color: palette.muted, fontSize: 13, fontWeight: '600', marginTop: 2 },
  stack: { gap: 12 },
  error: { color: palette.rose.ink, fontSize: 14 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, backgroundColor: palette.surface, borderColor: '#334155', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  searchInput: { flex: 1, color: palette.text, fontSize: 15, minHeight: 44, paddingVertical: 6 },
  clearBtn: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 4 },
  linkText: { color: palette.blue.ink, fontSize: 13, fontWeight: '700' },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: '#334155' },
  chipActive: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  chipText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: palette.blue.ink, fontWeight: '700' },
  resultMeta: { color: palette.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, fontVariant: ['tabular-nums'] },
  listPanel: { paddingHorizontal: 16, paddingVertical: 4 },
  card: { padding: 16, gap: 12 },
  cardTitle: { color: palette.text, fontSize: 16, fontWeight: '700' },
  sessionRow: { paddingVertical: 14, gap: 6 },
  scanRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.edge },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowTitle: { color: palette.text, fontSize: 15, fontWeight: '700' },
  pctText: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metaText: { color: palette.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  countText: { color: palette.blue.ink, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statsLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: palette.canvas, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  mixTrack: { flexDirection: 'row', height: 8, borderRadius: 4, backgroundColor: palette.canvas, overflow: 'hidden', gap: 2 },
  venueCard: { padding: 16, gap: 8 },
  exportGrid: { gap: 8 },
  exportBtn: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: '#334155' },
  exportBtnText: { color: palette.text, fontSize: 14, fontWeight: '700' },
  emptyText: { color: palette.muted, fontSize: 14, paddingVertical: 20, textAlign: 'center' },
  topControlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterBtn: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, borderRadius: 12, backgroundColor: palette.surface, borderWidth: 1, borderColor: '#334155' },
  filterBtnText: { color: palette.secondary, fontSize: 13, fontWeight: '700' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.78)', justifyContent: 'flex-end' },
  sheetCard: { backgroundColor: palette.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: palette.edge, maxHeight: '80%' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderColor: palette.edge },
  sheetBody: { paddingHorizontal: 20, paddingVertical: 16, gap: 16 },
  sheetGroup: { gap: 8 },
  wrapChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sheetFooter: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderColor: palette.edge },
  sheetResetBtn: { minHeight: 46, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: '#334155', justifyContent: 'center' },
  sheetApplyBtn: { flex: 1, minHeight: 46, borderRadius: 12, backgroundColor: palette.primary, justifyContent: 'center', alignItems: 'center' },
  sheetApplyText: { color: palette.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
