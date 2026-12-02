import { eventPalette as palette } from '../components/eventPalette';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { NavigationProp, ParamListBase, useFocusEffect } from '@react-navigation/native';
import { styles as theme } from '../components/eventSettingsStyles';
import { SettingsHeading } from '../components/SettingsHeading';
import { ExportFormatModal } from '../components/ExportFormatModal';
import { eventLayout, touchHitSlop } from '../components/eventLayout';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { Calendar, ChevronRight, Clock, LayoutDashboard, Users, Plus, Star, ClipboardCheck, Save, QrCode, MapPin, Pencil, Download, SlidersHorizontal, X, type LucideIcon } from 'lucide-react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { calendarDay, exportWorkspaceReport, getCachedWorkspace, newEventRequestId, workspaceRequest, type ParticipantExportFilters } from '../lib/eventWorkspace';
import { type SelectedEvent, useEventSelection } from '../lib/eventSelection';
import { matchesParticipantQuery } from '../utils/participantSearch';

type Role = {
  id: string; name: string; registration_capacity: number; student_priority: boolean;
  registration_url: string | null; required_fields: string[];
  registrations?: { count: number }[];
};
type Venue = { id: string; name: string; capacity: number; role_caps: Record<string, number> };
type Session = {
  id: string; title: string; venue_id: string; starts_at: string; ends_at: string;
  checkin_opens_at: string; walkins_open_at: string; capacity: number;
  reserved_students: number; role_caps: Record<string, number>; attendance_url: string | null; feedback_url: string | null;
  attendance_open_override?: boolean | null;
  feedback_open?: boolean;
  checkins?: { count: number }[];
  reservations?: { count: number }[];
  reserved?: number;
  attendance_qr_url: string | null; feedback_qr_url: string | null;
};
const summitOpeningMorningId = 'bde8d1a2-b528-483b-9542-d15fabff3cd5';
const summitOpeningAfternoonId = '9754bb37-ac85-46ab-8261-3ce97e6c488f';
type PersonSession = {
  id: string; title: string; starts_at?: string; rostered?: boolean; checked_in: boolean;
};
type Person = {
  id: string; full_name: string; email: string; role_id: string; source: string;
  student_number?: string | null;
  participant_category?: string | null; participant_category_other?: string | null;
  sessions?: PersonSession[];
};
type ParticipantPage = {
  people: Person[]; next: string | null; total?: number; categories?: string[]; categoryCounts?: Record<string, number>;
};

function participantCategoryLabel(category: string, counts?: Record<string, number>) {
  const total = counts?.[category];
  return total === undefined ? category : `${category} (${total.toLocaleString()})`;
}
type SettingsEvent = SelectedEvent & {
  pre_reg_manual?: boolean; pre_reg_open?: boolean; student_pre_registration_only?: boolean;
  shared_venue_capacity?: boolean; walkin_open?: boolean; evaluation_open?: boolean;
};
type Workspace = {
  event: SettingsEvent; roles: Role[]; venues: Venue[]; sessions: Session[];
  pre_registration_url?: string | null;
  walkin_url?: string | null;
  walkin_qr_url?: string | null;
  evaluation_url?: string | null;
  evaluation_qr_url?: string | null;
  evaluation_activities?: string[];
  google_forms_registration_url?: string;
  registration_categories?: string[];
};
type Editor = { action: 'settings' | 'role' | 'venue' | 'session' | 'feedback'; values: Record<string, string>; priority?: boolean };
type VenueResize = {
  role_caps: Venue['role_caps'];
  expected_venue: Omit<Venue, 'id'>;
  affected_sessions: Record<string, Pick<Session, 'capacity' | 'role_caps'>>;
};
type PickerMode = 'date' | 'datetime' | 'time';

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const shortDayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
const shortDayCache = new Map<string, string>();

function shortDayLabel(iso?: string) {
  if (!iso) return '';
  const cached = shortDayCache.get(iso);
  if (cached !== undefined) return cached;
  const formatted = shortDayFormatter.format(new Date(iso));
  shortDayCache.set(iso, formatted);
  return formatted;
}

function dayLabel(day: string) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}

function localDateTime(value: string | null, timezone: string) {
  if (!value) return '';
  let formatter = dateTimeFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    dateTimeFormatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(new Date(value));
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${date.year}-${date.month}-${date.day} ${date.hour}:${date.minute}`;
}

function manilaInstant(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) {
    throw new Error('Enter date and time as YYYY-MM-DD HH:MM (Manila time).');
  }
  const date = new Date(value.replace(' ', 'T') + ':00+08:00');
  if (!Number.isFinite(date.getTime()) || localDateTime(date.toISOString(), 'Asia/Manila') !== value) {
    throw new Error('Enter a valid date and time.');
  }
  return date.toISOString();
}

function count(value?: string) {
  if (!value || !/^\d{1,9}$/.test(value)) throw new Error('Enter whole numbers for all capacity fields.');
  return Number(value);
}

function Action({ title, onPress, disabled, expanded, add }: { title: string; onPress: () => void; disabled?: boolean; expanded?: boolean; add?: boolean }) {
  return <TouchableOpacity accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled: !!disabled }}
    style={[registration.action, add && setupStyles.scheduleAdd, disabled && registration.inactive]} onPress={onPress} aria-expanded={expanded}>
    {add && <Plus color={palette.blue.ink} size={17} />}
    <Text style={registration.actionText}>{title}</Text>
    {!add && <ChevronRight color="#a0b4ce" size={17} style={expanded ? { transform: [{ rotate: '90deg' }] } : undefined} />}
  </TouchableOpacity>;
}

function Card({ title, summary, icon: Icon, children, add, tone = palette.blue, setup, collapsible, defaultCollapsed = false }: React.PropsWithChildren<{
  title: string; summary?: string; icon: LucideIcon; tone?: { ink: string; surface: string };
  add?: { label: string; run: () => void; disabled?: boolean };
  setup?: boolean; collapsible?: boolean; defaultCollapsed?: boolean;
}>) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const headerContent = (
    <View style={[registration.heading, setup && setupStyles.heading]}>
      <View style={[registration.headingIcon, { backgroundColor: tone.surface }]}><Icon color={tone.ink} size={17} /></View>
      <View style={registration.copy}>
        <Text accessibilityRole="header" style={[registration.headingText, setup && eventLayout.sectionTitle]}>{title}</Text>
        {!!summary && <Text style={setupStyles.cardSummary} numberOfLines={1}>{summary}</Text>}
      </View>
    </View>
  );
  return <View style={[registration.card, setup && setupStyles.card]}>
    <View style={[registration.cardHeader, collapsed && { marginBottom: 0 }]}>
      {collapsible ? (
        <TouchableOpacity accessibilityRole="button" aria-expanded={!collapsed} onPress={() => setCollapsed(value => !value)} style={setupStyles.collapseTrigger}>
          {headerContent}
          <ChevronRight color={palette.muted} size={18} style={!collapsed ? { transform: [{ rotate: '90deg' }] } : undefined} />
        </TouchableOpacity>
      ) : headerContent}
      {add && !collapsed && <TouchableOpacity accessibilityLabel={add.label} accessibilityRole="button"
        accessibilityState={{ disabled: !!add.disabled }} disabled={add.disabled}
        style={[registration.addButton, setup && setupStyles.addButton, add.disabled && registration.inactive]} onPress={add.run}>
        <Plus color={palette.blue.ink} size={15} />
        <Text style={registration.addText}>{add.label}</Text>
      </TouchableOpacity>}
    </View>
    {!collapsed && children}
  </View>;
}

function SetupEmpty({ children }: React.PropsWithChildren) {
  return <View style={setupStyles.empty}><Text style={setupStyles.description}>{children}</Text></View>;
}

const setupStyles = StyleSheet.create({
  card: { ...eventLayout.panel, padding: 16, marginBottom: 14 },
  heading: { flexBasis: 142 },
  collapseTrigger: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  cardSummary: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  description: { color: palette.secondary, fontSize: 14, lineHeight: 20 },
  addButton: { minHeight: 42, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10, backgroundColor: palette.blue.surface, borderWidth: 1, borderColor: palette.blue.edge },
  empty: { padding: 12, borderRadius: 12, backgroundColor: palette.canvas },
  quotaSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  quotaCell: { flexGrow: 1, flexBasis: 105, minWidth: 0, padding: 12, gap: 3, backgroundColor: palette.canvas, borderRadius: 12 },
  quotaNumber: { color: palette.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dateInput: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateValue: { flex: 1 },
  row: { minHeight: 56, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.edge },
  venue: { gap: 10, paddingVertical: 14 },
  capacitySummary: { gap: 6 },
  capacityTrack: { height: 7, backgroundColor: palette.edge, borderRadius: 6, overflow: 'hidden' },
  capacityFill: { height: '100%', borderRadius: 6 },
  editor: { gap: 12, padding: 12, backgroundColor: palette.canvas, borderRadius: 12, borderWidth: 1, borderColor: palette.blue.edge },
  dayTitle: { ...eventLayout.sectionTitle, fontSize: 16 },
  daySelected: { borderColor: palette.blue.edge, backgroundColor: palette.blue.surface },
  scheduleAdd: { marginBottom: 0, backgroundColor: palette.blue.surface, paddingVertical: 8 },
  session: { padding: 12, borderRadius: 12, backgroundColor: palette.canvas, gap: 8, borderWidth: 1, borderColor: palette.edge },
  sessionMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  statusBar: { ...eventLayout.panel, padding: 14, marginBottom: 18, gap: 10 },
  statusTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  status: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden', fontSize: 13, fontWeight: '700' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.78)', justifyContent: 'flex-end' },
  sheetContainer: { backgroundColor: palette.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: palette.edge, maxHeight: '90%' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: palette.edge },
  sheetTitle: { color: palette.text, fontSize: 19, fontWeight: '700' },
  sheetSub: { color: palette.muted, fontSize: 13, marginTop: 2 },
  sheetCloseBtn: { minHeight: 40, paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, justifyContent: 'center' },
  sheetCloseText: { color: palette.secondary, fontSize: 13, fontWeight: '700' },
  sheetBody: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20, gap: 14 },
  sheetFooter: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderColor: palette.edge, backgroundColor: palette.surface },
  sheetCancelBtn: { minHeight: 48, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: '#334155', justifyContent: 'center', alignItems: 'center' },
  sheetCancelText: { color: palette.secondary, fontSize: 15, fontWeight: '700' },
  sheetSaveBtn: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: palette.primary, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  sheetSaveText: { color: palette.text, fontSize: 15, fontWeight: '700' },
  twoCol: { flexDirection: 'row', gap: 10 },
  col: { flex: 1, minWidth: 0 },
  venueChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  venueChip: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 11, backgroundColor: palette.canvas, borderWidth: 1, borderColor: '#334155', justifyContent: 'center' },
  venueChipActive: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  venueChipText: { color: palette.secondary, fontSize: 14, fontWeight: '600' },
  venueChipTextActive: { color: palette.blue.ink, fontWeight: '700' },
  advancedToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: 12, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge },
  advancedTitle: { color: palette.text, fontSize: 14, fontWeight: '700' },
  advancedSub: { color: palette.muted, fontSize: 12, marginTop: 2 },
  advancedBody: { gap: 4, padding: 12, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge },
  allocPreview: { padding: 12, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, gap: 6 },
  venueSessions: { gap: 12, padding: 12, borderRadius: 10, backgroundColor: palette.canvas },
});

function CapacityMeter({ used, total, color }: { used: number; total: number; color: string }) {
  const percentage = total > 0 ? Math.min(100, Math.round(used / total * 100)) : 0;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={`${percentage}% used, ${used} of ${total}`} style={setupStyles.capacityTrack}>
    <View style={[setupStyles.capacityFill, { backgroundColor: color, width: `${percentage}%` }]} />
  </View>;
}

function SaveSettings({ onPress, disabled, title }: { onPress: () => void; disabled: boolean; title: string }) {
  return <TouchableOpacity accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }}
    style={[registration.primary, disabled && registration.inactive]} onPress={onPress}>
    <Save color="white" size={17} /><Text style={registration.primaryText}>{title}</Text>
  </TouchableOpacity>;
}

function FormLink({ value, label, qr, onPress }: {
  value: string | null; label: string; qr: string | null; onPress: (url: string) => void;
}) {
  if (!value) return <Text style={registration.detail}>No form link added</Text>;
  return qr ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={label + ' QR code'}
    onPress={() => onPress(qr)} style={registration.qrAction}>
    <QrCode size={18} color="#bfdbfe" />
    <Text style={registration.addText}>Show QR &amp; link</Text>
  </TouchableOpacity> : <Text selectable style={registration.detail}>{value}</Text>;
}

const registration = StyleSheet.create({
  card: { backgroundColor: palette.surface, borderColor: '#273750', borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 14 },
  cardHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 },
  heading: { flexDirection: 'row', flex: 1, minWidth: 136, alignItems: 'center', gap: 9 },
  headingIcon: { padding: 7, borderRadius: 9, backgroundColor: '#1c3150' },
  headingText: { flexShrink: 1, color: '#f8fafc', fontSize: 17, fontWeight: '700' },
  item: { gap: 10, marginBottom: 12 },
  panel: { padding: 12, backgroundColor: '#0b1424', borderColor: '#24354e', borderWidth: 1, borderRadius: 12 },
  compactRow: { minHeight: 58, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#2c3c54' },
  action: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: '#17253a', borderWidth: 1, borderColor: '#24354e', marginBottom: 8 },
  actionText: { flex: 1, color: '#eff6ff', fontSize: 14, fontWeight: '600' },
  inactive: { opacity: 0.5 },
  addButton: { minHeight: 42, alignItems: 'center', flexDirection: 'row', gap: 6, paddingHorizontal: 12 },
  addText: { color: '#bfdbfe', fontSize: 13, fontWeight: '700', flexShrink: 1 },
  primary: { marginTop: 8, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, backgroundColor: '#245dc2', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#ffffff', fontSize: 15, fontWeight: '700', flexShrink: 1 },
  qrAction: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, backgroundColor: palette.blue.surface, borderWidth: 1, borderColor: palette.blue.edge, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10 },
  exportPill: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, backgroundColor: palette.surface, borderWidth: 1, borderColor: '#334155', paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10 },
  exportPillText: { color: palette.secondary, fontSize: 13, fontWeight: '700' },
  sessionActionBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  venueFilterScroll: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 12 },
  venueFilterChip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: palette.canvas, borderWidth: 1, borderColor: '#334155' },
  venueFilterChipActive: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  venueFilterText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  venueFilterTextActive: { color: palette.blue.ink, fontWeight: '700' },
  statusRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10 },
  status: { color: '#e2e8f0', fontSize: 15, fontWeight: '700' },
  open: { color: '#86efac' },
  closed: { color: '#fcd796' },
  dayPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  dayButton: { minHeight: 42, paddingHorizontal: 12, paddingVertical: 8, justifyContent: 'center', borderWidth: 1, borderColor: '#344560', borderRadius: 10 },
  selectedDay: { borderColor: palette.amber.edge, backgroundColor: palette.amber.surface },
  notice: { padding: 12, borderRadius: 10, backgroundColor: '#19283d', marginBottom: 12, color: '#d3deec', fontSize: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  detail: { color: '#a8b7cc', fontSize: 13 },
  title: { color: '#f8fafc', fontSize: 15, fontWeight: '700' },
  iconButton: { minHeight: 42, minWidth: 42, borderRadius: 10, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, justifyContent: 'center', alignItems: 'center' },
  quotas: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpiStrip: { flexDirection: 'row', alignItems: 'center', backgroundColor: palette.surface, borderRadius: 16, borderWidth: 1, borderColor: palette.edge, paddingVertical: 14, paddingHorizontal: 8, marginBottom: 14 },
  kpiCell: { flex: 1, alignItems: 'center', gap: 2 },
  kpiVal: { color: palette.text, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  kpiLbl: { color: palette.muted, fontSize: 12, fontWeight: '600' },
  kpiDivider: { width: 1, height: 30, backgroundColor: palette.edge },
  statusBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  statusPill: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3 },
  statusPillOpen: { backgroundColor: palette.emerald.surface },
  statusPillClosed: { backgroundColor: palette.amber.surface },
  statusPillText: { fontSize: 12, fontWeight: '700' },
  formActionsStack: { gap: 8, marginTop: 8 },
  capRow: { paddingVertical: 10, gap: 7 },
  capRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.edge },
  capNumbers: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  capDenom: { color: palette.muted, fontWeight: '600' },
  capSub: { color: palette.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sessionCard: { padding: 14, borderRadius: 14, backgroundColor: palette.canvas, gap: 10, borderWidth: 1, borderColor: palette.edge },
  sessionMetricsBlock: { gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 11, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.edge },
  sessionMetricsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  miniStat: { flex: 1, gap: 1 },
  miniStatVal: { color: palette.text, fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  miniStatLbl: { color: palette.muted, fontSize: 11, fontWeight: '600' },
  dualTrack: { height: 6, borderRadius: 3, backgroundColor: '#1e293b', overflow: 'hidden', position: 'relative' },
  dualPreReg: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(59, 130, 246, 0.45)', borderRadius: 3 },
  dualCheckIn: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3 },
  staffPill: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, backgroundColor: palette.emerald.surface, borderWidth: 1, borderColor: palette.emerald.edge, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10 },
  ghostPill: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: 'transparent', borderWidth: 1, borderColor: palette.edge, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 9 },
  ghostPillText: { color: palette.muted, fontSize: 12, fontWeight: '600' },
  quota: { color: '#cbd5e1', backgroundColor: '#1e293b', paddingVertical: 5, paddingHorizontal: 9, borderRadius: 8 },
  day: { color: '#bfdbfe', fontSize: 14, fontWeight: '700', marginBottom: 10 },
  save: { flex: 1, minHeight: 48, borderRadius: 12, padding: 10, backgroundColor: '#2563eb', alignItems: 'center', justifyContent: 'center' },
  choice: { minHeight: 48, justifyContent: 'center', marginBottom: 6 },
  participantHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginTop: 8, marginBottom: 10 },
  participantCount: { color: palette.muted, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, backgroundColor: palette.canvas, borderColor: '#334155', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, marginBottom: 10 },
  searchInput: { flex: 1, color: palette.text, fontSize: 15, minHeight: 46, paddingVertical: 8 },
  clearSearch: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 6 },
  sourceChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  sourceChip: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge },
  sourceChipActive: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  sourceChipCheckedActive: { backgroundColor: palette.emerald.surface, borderColor: palette.emerald.edge },
  sourceChipPendingActive: { backgroundColor: palette.amber.surface, borderColor: palette.amber.edge },
  sourceChipText: { color: palette.muted, fontSize: 13, fontWeight: '600' },
  sourceChipTextActive: { color: palette.blue.ink, fontWeight: '700' },
  statusSummaryRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  statusSummaryCard: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge },
  statusSummaryLabel: { color: palette.muted, fontSize: 12, fontWeight: '600' },
  statusSummaryCount: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  personRow: { padding: 12, borderRadius: 14, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, borderLeftWidth: 4, borderLeftColor: '#475569', gap: 5, marginBottom: 10 },
  personRowPartial: { borderColor: '#1e3a5f', borderLeftColor: palette.blue.edge, backgroundColor: '#0a172b' },
  personRowChecked: { borderColor: '#134e4a', borderLeftColor: palette.emerald.edge, backgroundColor: '#071c19' },
  personTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  personName: { flex: 1, color: palette.text, fontSize: 15, fontWeight: '700' },
  personMeta: { color: palette.muted, fontSize: 13 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  statusBadgeChecked: { backgroundColor: palette.emerald.surface, borderColor: palette.emerald.edge },
  statusBadgePartial: { backgroundColor: palette.blue.surface, borderColor: palette.blue.edge },
  statusBadgePending: { backgroundColor: palette.amber.surface, borderColor: palette.amber.edge },
  statusBadgeText: { fontSize: 12, fontWeight: '700' },
  searchActionBtn: { minHeight: 36, paddingHorizontal: 10, borderRadius: 9, backgroundColor: palette.blue.surface, borderWidth: 1, borderColor: palette.blue.edge, justifyContent: 'center' },
  searchActionText: { color: palette.blue.ink, fontSize: 12, fontWeight: '700' },
  sessionBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  sessionBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: '#111d32', borderWidth: 1, borderColor: '#334155' },
  sessionBadgeChecked: { backgroundColor: palette.emerald.surface, borderColor: palette.emerald.edge },
  sessionBadgeText: { color: palette.secondary, fontSize: 11, fontWeight: '600' },
  sessionBadgeCheckedText: { color: palette.emerald.ink, fontWeight: '700' },
  fieldLabel: { color: palette.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
});

function EditControl({ label, onPress, disabled }: { label: string; onPress: () => void; disabled: boolean }) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    style={[registration.iconButton, disabled && { opacity: 0.45 }]} onPress={onPress}>
    <Pencil size={18} color="#60a5fa" />
  </TouchableOpacity>;
}

function ExportControl({ title, disabled, onPress }: { title: string; disabled: boolean; onPress: () => void }) {
  return <TouchableOpacity style={[registration.line, { minHeight: 48 }]} accessibilityRole="button" disabled={disabled} onPress={onPress}>
    <Download size={18} color="#60a5fa" /><Text style={[registration.copy, registration.detail]}>{title}</Text>
    <ChevronRight color="#94a3b8" size={16} />
  </TouchableOpacity>;
}

function FormBuilderCard({ title, summary, tone, action, prompt, empty, choices, disabled }: {
  tone: { ink: string; surface: string };
  title: string; summary?: string; action: string; prompt: string; empty: string; disabled?: boolean;
  choices: { id: string; label: string; open: () => void }[];
}) {
  const [expanded, setExpanded] = useState(false);
  return <Card collapsible title={title} summary={summary} tone={tone} icon={Pencil}>
    {choices.length ? <>
      <Action title={action} disabled={disabled} expanded={expanded} onPress={() => setExpanded(value => !value)} />
      {expanded && <>
        <Text style={[registration.detail, { marginBottom: 12 }]}>{prompt}</Text>
        {choices.map(choice => <Action key={choice.id} title={choice.label} disabled={disabled}
          onPress={() => {
            setExpanded(false);
            choice.open();
          }} />)}
      </>}
    </> : <Text style={registration.detail}>{empty}</Text>}
  </Card>;
}

type Props = {
  navigation: NavigationProp<ParamListBase>;
  event: SelectedEvent;
  activeTab: 'setup' | 'pre-reg' | 'event-day' | 'post-event';
  showParticipants?: boolean;
  scrollToTop?: () => void;
};

type AttendanceFilter = 'all' | 'checked-in' | 'pre-reg' | 'walk-in';
type AttendanceState = 'checked' | 'partial' | 'pending';

const ParticipantCardRow = React.memo(function ParticipantCardRow({
  person,
  categoryName,
  state,
  hasActiveSessionFilter,
  onPress,
}: {
  person: Person;
  categoryName?: string;
  state: AttendanceState;
  hasActiveSessionFilter: boolean;
  onPress: (person: Person, categoryName?: string, state?: AttendanceState) => void;
}) {
  const isWalkIn = (person.source || '').toLowerCase().includes('walk');
  const sessionsList = person.sessions ?? [];
  const checkedInCount = sessionsList.filter(s => s.checked_in).length;
  const statusLabel = state === 'checked'
    ? (!hasActiveSessionFilter && sessionsList.length > 1
      ? `✓ Checked in (${checkedInCount}/${sessionsList.length})`
      : '✓ Checked in')
    : state === 'partial'
      ? `◐ ${checkedInCount}/${sessionsList.length} checked in`
      : (isWalkIn ? '○ Walk-in' : '○ Pre-registered');
  const badgeStyle = state === 'checked'
    ? registration.statusBadgeChecked
    : state === 'partial'
      ? registration.statusBadgePartial
      : registration.statusBadgePending;
  const badgeColor = state === 'checked'
    ? palette.emerald.ink
    : state === 'partial'
      ? palette.blue.ink
      : palette.amber.ink;
  const rowAccent = state === 'checked'
    ? registration.personRowChecked
    : state === 'partial'
      ? registration.personRowPartial
      : undefined;
  const sourceTag = isWalkIn ? 'Walk-in' : 'Pre-reg';
  const primarySub = [person.student_number, categoryName || sourceTag].filter(Boolean).join(' · ');
  const sessionNote = sessionsList.length > 0
    ? `${sessionsList.length} ${sessionsList.length === 1 ? 'session' : 'sessions'}`
    : '';

  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={() => onPress(person, categoryName, state)}
      activeOpacity={0.75}
      style={[registration.personRow, rowAccent]}
    >
      <View style={registration.personTop}>
        <Text style={registration.personName} numberOfLines={1}>{person.full_name}</Text>
        <View style={[registration.statusBadge, badgeStyle]}>
          <Text style={[registration.statusBadgeText, { color: badgeColor }]}>
            {statusLabel}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={[registration.personMeta, { flex: 1 }]} numberOfLines={1}>
          {[primarySub, sessionNote].filter(Boolean).join(' · ')}
        </Text>
        <ChevronRight size={15} color={palette.muted} />
      </View>
    </TouchableOpacity>
  );
});

const ParticipantRosterModal = React.memo(function ParticipantRosterModal({
  participants,
  sessions,
  roles,
  busy,
  searching,
  onLoad,
  onExport,
  onClose,
}: {
  participants: ParticipantPage & { category?: string; sessionId?: string; query?: string; status?: AttendanceFilter };
  sessions: Session[];
  roles: Role[];
  busy: boolean;
  searching: boolean;
  onLoad: (after?: string, category?: string, sessionId?: string, q?: string, status?: AttendanceFilter) => void;
  onExport: (format: 'xlsx' | 'pdf', filters?: ParticipantExportFilters) => Promise<void> | void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(participants.query || '');
  const [filter, setFilter] = useState<AttendanceFilter>(participants.status || 'all');
  const [showFilters, setShowFilters] = useState(false);
  const [inspected, setInspected] = useState<{ person: Person; categoryName?: string; state: AttendanceState } | null>(null);

  const latestPropsRef = useRef({
    onLoad,
    category: participants.category,
    sessionId: participants.sessionId,
    query: participants.query,
    status: filter,
  });
  latestPropsRef.current = {
    onLoad,
    category: participants.category,
    sessionId: participants.sessionId,
    query: participants.query,
    status: filter,
  };

  // Auto-search the full database after a brief typing pause so records beyond
  // the first 50 loaded rows are always found without needing to tap Search.
  React.useEffect(() => {
    const trimmed = query.trim();
    const serverQuery = (latestPropsRef.current.query || '').trim();
    if (trimmed === serverQuery) return;
    const timer = setTimeout(() => {
      const current = latestPropsRef.current;
      if (trimmed !== (current.query || '').trim()) {
        current.onLoad(undefined, current.category, current.sessionId, trimmed, current.status);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const roleNameById = useMemo(
    () => new Map(roles.map(role => [role.id, role.name])),
    [roles],
  );
  const activeSessionFilter = useMemo(
    () => sessions.find(s => s.id === participants.sessionId),
    [sessions, participants.sessionId],
  );

  const getAttendanceState = useCallback((person: Person): AttendanceState => {
    const list = person.sessions ?? [];
    if (activeSessionFilter) {
      return list.some(s => s.id === activeSessionFilter.id && s.checked_in) ? 'checked' : 'pending';
    }
    const checkedCount = list.filter(s => s.checked_in).length;
    if (checkedCount === 0) return 'pending';
    if (list.length > 1 && checkedCount < list.length) return 'partial';
    return 'checked';
  }, [activeSessionFilter]);

  const trimmedQuery = query.trim();
  const serverMatched = (participants.query || '').trim().toLowerCase() === trimmedQuery.toLowerCase();
  const searchPending = Boolean(trimmedQuery && !serverMatched) || searching;

  const { decoratedPeople, fullCheckedTotal, partialTotal, checkedInTotal, pendingTotal } = useMemo(() => {
    const matched: { person: Person; state: AttendanceState; categoryName?: string }[] = [];
    let full = 0;
    let partial = 0;
    for (const person of participants.people) {
      const categoryName = person.participant_category ?? roleNameById.get(person.role_id);
      if (trimmedQuery && !serverMatched) {
        const hit = matchesParticipantQuery(trimmedQuery, {
          fullName: person.full_name,
          email: person.email,
          studentNumber: person.student_number,
          extras: [categoryName, person.participant_category_other],
        });
        if (!hit) continue;
      }
      const state = getAttendanceState(person);
      if (state === 'checked') full++;
      else if (state === 'partial') partial++;
      matched.push({ person, state, categoryName });
    }
    const checked = full + partial;
    return {
      decoratedPeople: matched,
      fullCheckedTotal: full,
      partialTotal: partial,
      checkedInTotal: checked,
      pendingTotal: matched.length - checked,
    };
  }, [participants.people, trimmedQuery, serverMatched, roleNameById, getAttendanceState]);

  const filteredPeople = useMemo(() => {
    if (filter === 'all') return decoratedPeople;
    return decoratedPeople.filter(({ person, state }) => {
      const sourceNorm = (person.source || '').toLowerCase();
      if (filter === 'checked-in') return state !== 'pending';
      if (filter === 'pre-reg') return state === 'pending' && !sourceNorm.includes('walk');
      return sourceNorm.includes('walk');
    });
  }, [decoratedPeople, filter]);

  const activeFilterCount = (filter !== 'all' ? 1 : 0)
    + (participants.sessionId ? 1 : 0)
    + (participants.category ? 1 : 0);

  const runServerSearch = useCallback(() => {
    setShowFilters(false);
    onLoad(undefined, participants.category, participants.sessionId, query, filter);
  }, [onLoad, participants.category, participants.sessionId, query, filter]);

  const applyStatusFilter = useCallback((nextStatus: AttendanceFilter) => {
    setFilter(nextStatus);
    if (participants.next || (participants.status && participants.status !== 'all')) {
      onLoad(undefined, participants.category, participants.sessionId, query, nextStatus);
    }
  }, [onLoad, participants.category, participants.next, participants.sessionId, participants.status, query]);

  const [showExportModal, setShowExportModal] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'pdf' | null>(null);

  const openExportPrompt = useCallback(() => {
    setShowExportModal(true);
  }, []);

  const handleSelectExportFormat = useCallback(async (format: 'xlsx' | 'pdf', chosenFilters?: ParticipantExportFilters) => {
    if (exportingFormat) return;
    setExportingFormat(format);
    try {
      await onExport(format, chosenFilters ?? {
        status: filter,
        sessionId: participants.sessionId,
        category: participants.category,
      });
    } finally {
      setExportingFormat(null);
      setShowExportModal(false);
    }
  }, [exportingFormat, filter, onExport, participants.sessionId, participants.category]);

  const handleInspect = useCallback((person: Person, categoryName?: string, state: AttendanceState = 'pending') => {
    setInspected({ person, categoryName, state });
  }, []);

  const renderItem = useCallback(({ item }: { item: { person: Person; state: AttendanceState; categoryName?: string } }) => (
    <ParticipantCardRow
      person={item.person}
      categoryName={item.categoryName}
      state={item.state}
      hasActiveSessionFilter={Boolean(activeSessionFilter)}
      onPress={handleInspect}
    />
  ), [activeSessionFilter, handleInspect]);

  const keyExtractor = useCallback((item: { person: Person }) => item.person.id, []);

  const statusLabels: Record<AttendanceFilter, string> = {
    all: 'All',
    'checked-in': 'Checked in',
    'pre-reg': 'Pre-registered',
    'walk-in': 'Walk-in',
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => !busy && onClose()}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={setupStyles.sheetBackdrop}>
        <View style={[setupStyles.sheetContainer, { maxHeight: '92%' }]}>
          <View style={setupStyles.sheetHeader}>
            <View style={registration.copy}>
              <Text accessibilityRole="header" style={setupStyles.sheetTitle}>
                {activeSessionFilter ? `${activeSessionFilter.title} roster` : 'Participant records'}
              </Text>
              <Text style={setupStyles.sheetSub}>
                {searching
                  ? 'Searching all records…'
                  : (
                    <>
                      {participants.total !== undefined
                        ? `${filteredPeople.length.toLocaleString()} of ${participants.total.toLocaleString()} shown`
                        : `${filteredPeople.length.toLocaleString()} shown`}
                      {decoratedPeople.length > 0 ? ` · ${checkedInTotal} checked in · ${pendingTotal} pending` : ''}
                      {participants.next ? ' · more available' : ''}
                    </>
                  )}
              </Text>
            </View>
            <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={onClose} style={setupStyles.sheetCloseBtn}>
              <Text style={setupStyles.sheetCloseText}>Back</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={filteredPeople}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={setupStyles.sheetBody}
            initialNumToRender={12}
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
            ListHeaderComponent={
              <View style={{ gap: 8, marginBottom: 4 }}>
                <View style={registration.searchBox}>
                  <TextInput
                    accessibilityLabel="Search participant records"
                    placeholder="Search name, email, or student number"
                    placeholderTextColor={palette.muted}
                    value={query}
                    onChangeText={setQuery}
                    onSubmitEditing={runServerSearch}
                    returnKeyType="search"
                    style={registration.searchInput}
                    autoCorrect={false}
                  />
                  {!!query && (
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => {
                      setQuery('');
                      if (participants.query) onLoad(undefined, participants.category, participants.sessionId, '', filter);
                    }} style={registration.clearSearch}>
                      <X size={16} color={palette.muted} />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Search server" disabled={busy}
                    onPress={runServerSearch} style={registration.searchActionBtn}>
                    {searching
                      ? <ActivityIndicator size="small" color="#fff" />
                      : <Text style={registration.searchActionText}>Search</Text>}
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Filters"
                    disabled={busy}
                    onPress={() => setShowFilters(true)}
                    style={[
                      registration.ghostPill,
                      {
                        flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10,
                        borderColor: activeFilterCount > 0 ? palette.blue.edge : palette.edge,
                        backgroundColor: activeFilterCount > 0 ? palette.blue.surface : palette.canvas,
                      },
                    ]}
                  >
                    <SlidersHorizontal size={15} color={activeFilterCount > 0 ? palette.blue.ink : palette.text} />
                    <Text style={[registration.ghostPillText, activeFilterCount > 0 && { color: palette.blue.ink }]}>
                      {activeFilterCount > 0 ? `Filters (${activeFilterCount})` : 'Filters'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Export records"
                    disabled={busy}
                    onPress={openExportPrompt}
                    style={[
                      registration.ghostPill,
                      { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10 },
                    ]}
                  >
                    <Download size={15} color={palette.blue.ink} />
                    <Text style={registration.ghostPillText}>Export</Text>
                  </TouchableOpacity>
                </View>

                {activeFilterCount > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                    {filter !== 'all' && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => applyStatusFilter('all')}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5,
                          borderRadius: 999, backgroundColor: palette.blue.surface, borderWidth: 1, borderColor: palette.blue.edge,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: palette.blue.ink }}>{statusLabels[filter]}</Text>
                        <X size={12} color={palette.blue.ink} />
                      </TouchableOpacity>
                    )}
                    {activeSessionFilter && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => onLoad(undefined, participants.category, undefined, query, filter)}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5,
                          borderRadius: 999, backgroundColor: palette.amber.surface, borderWidth: 1, borderColor: palette.amber.edge,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: palette.amber.ink }} numberOfLines={1}>
                          {activeSessionFilter.title}
                        </Text>
                        <X size={12} color={palette.amber.ink} />
                      </TouchableOpacity>
                    )}
                    {participants.category && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={() => onLoad(undefined, undefined, participants.sessionId, query, filter)}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5,
                          borderRadius: 999, backgroundColor: palette.violet.surface, borderWidth: 1, borderColor: palette.violet.edge,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '600', color: palette.violet.ink }} numberOfLines={1}>
                          {participantCategoryLabel(participants.category, participants.categoryCounts)}
                        </Text>
                        <X size={12} color={palette.violet.ink} />
                      </TouchableOpacity>
                    )}
                  </ScrollView>
                )}
              </View>
            }
            ListEmptyComponent={
              <Text style={[registration.detail, { paddingVertical: 20, textAlign: 'center' }]}>
                {searchPending
                  ? 'Searching all participant records…'
                  : participants.people.length
                    ? 'No loaded participants match this filter.'
                    : participants.query
                      ? 'No participants match that search.'
                      : participants.sessionId
                        ? 'No registrations in this session.'
                        : participants.category
                          ? 'No registrations in this category.'
                          : 'No registrations yet.'}
              </Text>
            }
            ListFooterComponent={
              participants.next ? (
                <Action title="Load more" disabled={busy || searching}
                  onPress={() => onLoad(participants.next!, participants.category, participants.sessionId, participants.query, participants.status)} />
              ) : null
            }
          />

          {/* Single Unified Filter Sheet */}
          <Modal visible={showFilters} transparent animationType="slide" onRequestClose={() => setShowFilters(false)}>
            <View style={setupStyles.sheetBackdrop}>
              <View style={[setupStyles.sheetContainer, { maxHeight: '82%' }]}>
                <View style={setupStyles.sheetHeader}>
                  <Text style={setupStyles.sheetTitle}>Filter participants</Text>
                  <TouchableOpacity accessibilityRole="button" onPress={() => setShowFilters(false)} style={setupStyles.sheetCloseBtn}>
                    <Text style={setupStyles.sheetCloseText}>Done</Text>
                  </TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={[setupStyles.sheetBody, { gap: 16 }]}>
                  <View style={{ gap: 8 }}>
                    <Text style={registration.fieldLabel}>Status</Text>
                    <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {(['all', 'checked-in', 'pre-reg', 'walk-in'] as const).map(key => {
                        const active = filter === key;
                        return (
                          <TouchableOpacity
                            key={key}
                            accessibilityRole="tab"
                            accessibilityState={{ selected: active }}
                            onPress={() => applyStatusFilter(key)}
                            style={[
                              registration.sourceChip,
                              { flex: undefined, paddingHorizontal: 14, paddingVertical: 8 },
                              active && registration.sourceChipActive,
                            ]}
                          >
                            <Text style={[registration.sourceChipText, active && { color: palette.blue.ink, fontWeight: '700' }]}>
                              {statusLabels[key]}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>

                  {!!sessions.length && (
                    <View style={{ gap: 8 }}>
                      <Text style={registration.fieldLabel}>Session</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {[{ id: undefined, title: 'All sessions' }, ...sessions.map(s => ({ id: s.id, title: s.title }))].map(item => {
                          const active = participants.sessionId === item.id;
                          return (
                            <TouchableOpacity
                              key={item.id ?? 'all-sessions'}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => {
                                onLoad(undefined, participants.category, item.id, query, filter);
                                setShowFilters(false);
                              }}
                              style={[
                                registration.sourceChip,
                                { flex: undefined, paddingHorizontal: 12, paddingVertical: 8 },
                                active && registration.sourceChipActive,
                              ]}
                            >
                              <Text style={[registration.sourceChipText, active && { color: palette.blue.ink, fontWeight: '700' }]}>
                                {item.title}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {!!participants.categories?.length && (
                    <View style={{ gap: 8 }}>
                      <Text style={registration.fieldLabel}>Participant category</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {[undefined, ...participants.categories].map(cat => {
                          const active = participants.category === cat;
                          const label = cat ? participantCategoryLabel(cat, participants.categoryCounts) : 'All categories';
                          return (
                            <TouchableOpacity
                              key={cat ?? 'all-categories'}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => {
                                onLoad(undefined, cat, participants.sessionId, query, filter);
                                setShowFilters(false);
                              }}
                              style={[
                                registration.sourceChip,
                                { flex: undefined, paddingHorizontal: 12, paddingVertical: 8 },
                                active && registration.sourceChipActive,
                              ]}
                            >
                              <Text style={[registration.sourceChipText, active && { color: palette.blue.ink, fontWeight: '700' }]}>
                                {label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {activeFilterCount > 0 && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => {
                        setFilter('all');
                        onLoad(undefined, undefined, undefined, query, 'all');
                        setShowFilters(false);
                      }}
                      style={[registration.ghostPill, { alignItems: 'center', paddingVertical: 12, borderColor: palette.rose.edge }]}
                    >
                      <Text style={[registration.ghostPillText, { color: palette.rose.ink }]}>Reset all filters</Text>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              </View>
            </View>
          </Modal>

          {/* Participant Detail Sheet (tap any row) */}
          <Modal visible={!!inspected} transparent animationType="slide" onRequestClose={() => setInspected(null)}>
            <View style={setupStyles.sheetBackdrop}>
              {inspected && (
                <View style={[setupStyles.sheetContainer, { maxHeight: '78%' }]}>
                  <View style={setupStyles.sheetHeader}>
                    <View style={registration.copy}>
                      <Text style={setupStyles.sheetTitle}>{inspected.person.full_name}</Text>
                      <Text style={setupStyles.sheetSub}>
                        {[(inspected.person.source || '').toLowerCase().includes('walk') ? 'Walk-in' : 'Pre-registered', inspected.categoryName].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <TouchableOpacity accessibilityRole="button" onPress={() => setInspected(null)} style={setupStyles.sheetCloseBtn}>
                      <Text style={setupStyles.sheetCloseText}>Close</Text>
                    </TouchableOpacity>
                  </View>
                  <ScrollView contentContainerStyle={[setupStyles.sheetBody, { gap: 12 }]}>
                    {!!inspected.person.student_number && (
                      <View style={{ gap: 2 }}>
                        <Text style={registration.fieldLabel}>Student number</Text>
                        <Text style={registration.personName}>{inspected.person.student_number}</Text>
                      </View>
                    )}
                    {!!inspected.person.email && (
                      <View style={{ gap: 2 }}>
                        <Text style={registration.fieldLabel}>Email</Text>
                        <Text style={registration.personMeta}>{inspected.person.email}</Text>
                      </View>
                    )}
                    {!!inspected.person.participant_category_other && (
                      <View style={{ gap: 2 }}>
                        <Text style={registration.fieldLabel}>Category note</Text>
                        <Text style={registration.personMeta}>{inspected.person.participant_category_other}</Text>
                      </View>
                    )}
                    <View style={{ gap: 8 }}>
                      <Text style={registration.fieldLabel}>
                        Sessions ({(inspected.person.sessions ?? []).length})
                      </Text>
                      {(inspected.person.sessions ?? []).length > 0 ? (
                        <View style={registration.sessionBadges}>
                          {(inspected.person.sessions ?? []).map(session => {
                            const dayPrefix = shortDayLabel(session.starts_at);
                            const label = dayPrefix ? `${dayPrefix} · ${session.title}` : session.title;
                            return (
                              <View key={session.id} style={[registration.sessionBadge, session.checked_in && registration.sessionBadgeChecked]}>
                                <Text style={[registration.sessionBadgeText, session.checked_in && registration.sessionBadgeCheckedText]}>
                                  {session.checked_in ? '✓ ' : '○ '}{label}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      ) : (
                        <Text style={registration.personMeta}>No session registrations recorded.</Text>
                      )}
                    </View>
                  </ScrollView>
                </View>
              )}
            </View>
          </Modal>

          <ExportFormatModal
            visible={showExportModal}
            title="Export Participant Records"
            subtitle="Customize filters below. Sorted alphabetically with sections."
            busy={exportingFormat !== null}
            loadingFormat={exportingFormat}
            filterConfig={{
              sessions: sessions.map(s => ({ id: s.id, title: s.title })),
              roles: roles.map(r => ({ id: r.id, name: r.name })),
              categories: participants.categories,
              initial: {
                status: filter,
                sessionId: participants.sessionId,
                category: participants.category,
              },
            }}
            onSelect={(format, chosenFilters) => void handleSelectExportFormat(format, chosenFilters)}
            onClose={() => { if (!exportingFormat) setShowExportModal(false); }}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

export default function ScheduledEventSettings({ navigation, event, activeTab, showParticipants, scrollToTop }: Props) {
  const { selectEvent } = useEventSelection();
  const isSetup = activeTab === 'setup';
  const styles = {
    section: theme.cardTitle, card: theme.card, label: theme.label, buttonText: theme.menuItemTitle,
    error: { color: '#fca5a5', paddingVertical: 8 },
    row: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const },
  };
  const [selected, setSelected] = useState<Workspace | null>(() => getCachedWorkspace?.<Workspace>(`/${event.id}`) ?? null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [identityChanges, setIdentityChanges] = useState<Record<string, string>>({});
  const [datePicker, setDatePicker] = useState<{ key: string; mode: PickerMode } | null>(null);
  const [addedDays, setAddedDays] = useState<string[]>([]);
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const [chosenVenueId, setChosenVenueId] = useState<string | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [participants, setParticipants] = useState<(ParticipantPage & { category?: string; sessionId?: string; query?: string; status?: AttendanceFilter }) | null>(null);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const participantLoadSeq = useRef(0);
  const [showSessionAdvanced, setShowSessionAdvanced] = useState(false);
  const [staffCheckin, setStaffCheckin] = useState<{
    session: Session; identity: string; error?: string; receipt?: string;
  } | null>(null);
  const [exportPrompt, setExportPrompt] = useState<{
    kind: 'participants' | 'attendance' | 'feedback' | 'event-evaluation' | 'student-colleges';
    sessionId?: string;
  } | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'xlsx' | 'pdf' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef(false);

  const perform = useCallback(async (task: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request failed.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setSelected(await workspaceRequest<Workspace>(`/${event.id}`));
  }, [event.id]);

  const loadParticipants = useCallback(async (
    after?: string,
    category?: string,
    sessionId?: string,
    q?: string,
    status?: AttendanceFilter,
  ) => {
    const seq = ++participantLoadSeq.current;
    setParticipantsLoading(true);
    setError('');
    try {
      const params: string[] = [];
      if (after) params.push(`after=${encodeURIComponent(after)}`);
      if (category) params.push(`category=${encodeURIComponent(category)}`);
      if (sessionId) params.push(`sessionId=${encodeURIComponent(sessionId)}`);
      const trimmedQuery = q?.trim();
      if (trimmedQuery) params.push(`q=${encodeURIComponent(trimmedQuery)}`);
      const activeStatus = status && status !== 'all' ? status : undefined;
      if (activeStatus) params.push(`status=${encodeURIComponent(activeStatus)}`);
      const query = params.join('&');
      const [page] = await Promise.all([
        workspaceRequest<ParticipantPage>(`/${event.id}/participants${query ? `?${query}` : ''}`),
        after || category || sessionId || trimmedQuery || activeStatus ? Promise.resolve() : refresh(),
      ]);
      if (seq !== participantLoadSeq.current) return;
      setParticipants(current => ({
        ...page, category, sessionId, query: trimmedQuery || undefined, status: activeStatus ?? 'all',
        people: after && current ? [...current.people, ...page.people] : page.people,
        categoryCounts: page.categoryCounts ?? current?.categoryCounts,
      }));
    } catch (cause) {
      if (seq !== participantLoadSeq.current) return;
      setError(cause instanceof Error ? cause.message : 'The request failed.');
    } finally {
      if (seq === participantLoadSeq.current) setParticipantsLoading(false);
    }
  }, [event.id, refresh]);

  useFocusEffect(useCallback(() => {
    if (showParticipants) {
      void loadParticipants();
    } else if (selectedRef.current) {
      void refresh().catch(() => {});
    } else {
      void perform(refresh);
    }
  }, [loadParticipants, perform, refresh, showParticipants]));

  React.useEffect(() => {
    setEditor(null);
    setDatePicker(null);
    if (!showParticipants) setParticipants(null);
  }, [activeTab, showParticipants]);
  const panel = editor?.action === 'session' || editor?.action === 'feedback' ? editor.action : participants ? 'participants' : null;
  React.useEffect(() => {
    if (panel) scrollToTop?.();
  }, [panel, scrollToTop]);

  const setValue = (key: string, value: string) => {
    setEditor(current => current && ({ ...current, values: { ...current.values, [key]: value } }));
  };

  const roleCaps = (values: Record<string, string>) => Object.fromEntries(
    (selected?.roles || []).filter(role => values[`cap-${role.id}`])
      .map(role => [role.id, count(values[`cap-${role.id}`])]),
  );

  const save = (entry: Editor, resize?: VenueResize) => perform(async () => {
    const { values: v, action } = entry;
    if (!selected) return;
    const body: Record<string, unknown> = { id: v.id || undefined };
    if (action === 'settings') Object.assign(body, {
      name: v.name, event_date: v.event_date,
      registration_opens_at: v.registration_opens_at ? manilaInstant(v.registration_opens_at) : null,
      pre_reg_deadline: v.pre_reg_deadline ? manilaInstant(v.pre_reg_deadline) : null,
    });
    if (action === 'role') Object.assign(body, {
      name: v.name, student_priority: Boolean(entry.priority), registration_capacity: count(v.registration_capacity),
      registration_url: selected.pre_registration_url || v.registration_url,
      required_fields: (v.required_fields || '').split(',').map(value => value.trim()).filter(Boolean),
    });
    if (action === 'venue') {
      const existingVenue = selected.venues.find(item => item.id === v.id);
      Object.assign(body, { name: v.name, capacity: count(v.capacity) },
        resize ?? {
          role_caps: roleCaps(v),
          ...(selected.event.shared_venue_capacity && existingVenue && {
            expected_venue: {
              name: existingVenue.name,
              capacity: existingVenue.capacity,
              role_caps: existingVenue.role_caps,
            },
          }),
        });
    }
    if (action === 'session') Object.assign(body, {
      title: v.title, venue_id: v.venue_id,
      ...(!selected.event.shared_venue_capacity && { capacity: count(v.capacity), role_caps: roleCaps(v) }),
      starts_at: manilaInstant(v.starts_at), ends_at: manilaInstant(v.ends_at),
      checkin_opens_at: manilaInstant(v.checkin_opens_at || v.starts_at),
      walkins_open_at: manilaInstant(v.walkins_open_at || v.ends_at),
      reserved_students: count(v.reserved_students), attendance_url: v.attendance_url, feedback_url: v.feedback_url,
    });
    if (action === 'feedback') body.feedback_url = v.feedback_url;
    const saved = await workspaceRequest<SelectedEvent>(`/${selected.event.id}/actions/${action === 'feedback' ? 'feedback-link' : action}`, body);
    if (action === 'settings') {
      selectEvent(saved);
      setSelected({ ...selected, event: saved });
      setIdentityChanges(pending => Object.fromEntries(Object.entries(pending).filter(([key, value]) => v[key] !== value)));
    }
    await refresh();
    if (action !== 'settings') setEditor(null);
  });

  const setLifecycle = (action: 'publish' | 'archive') => {
    if (!selected) return;
    const { id, name } = selected.event;
    const change = () => perform(async () => {
      const saved = await workspaceRequest<SelectedEvent>(`/${id}/actions/${action}`, {});
      selectEvent(saved);
      await refresh();
    });
    if (action === 'publish') {
      Alert.alert(`Publish ${name}?`, 'Check-in and feedback links will follow the event’s current settings.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Publish', onPress: change },
      ]);
    } else Alert.alert(`Archive ${name}?`, 'This closes registration, check-ins, and feedback. Reports remain available.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Archive', style: 'destructive', onPress: change },
    ]);
  };

  const showQr = (link: string, title: string, type?: string, sessionDayLabel?: string, sessionDayNumber?: number) => {
    if (!selected) return;
    navigation.navigate('QRGenerator', {
      url: link,
      title,
      eventName: selected.event.name,
      eventMode: 'scheduled',
      isOpen: true,
      type,
      ...(sessionDayLabel ? { sessionDay: sessionDayLabel } : {}),
      ...(sessionDayNumber ? { sessionDayNumber } : {}),
    });
  };

  const sessions = selected?.sessions ?? [];
  const openingMorning = sessions.find(session => session.id === summitOpeningMorningId);
  const openingAfternoon = sessions.find(session => session.id === summitOpeningAfternoonId);
  const sessionDay = (session: Session) => localDateTime(session.starts_at, 'Asia/Manila').slice(0, 10);
  const attendanceSessions = openingMorning && openingAfternoon && sessionDay(openingMorning) === sessionDay(openingAfternoon)
    ? sessions.flatMap(session => {
      if (session.id === openingMorning.id) return [session, openingAfternoon];
      return session.id === openingAfternoon.id ? [] : [session];
    })
    : sessions;

  const sessionFormChoices = (formType: 'attendance' | 'evaluation') => selected
    ? (formType === 'attendance' ? attendanceSessions : sessions).map(session => {
      const venue = selected.venues.find(item => item.id === session.venue_id)?.name;
      const slot = localDateTime(session.starts_at, selected.event.timezone);
      const label = [session.title, venue, slot].filter(Boolean).join(' · ');
      return {
        id: session.id,
        label,
        open: () => navigation.navigate('EvaluationForm', {
          eventId: event.id, eventName: event.name, sessionId: session.id, sessionTitle: label, formType,
        }),
      };
    })
    : [];

  const share = (kind: 'participants' | 'attendance' | 'feedback' | 'event-evaluation' | 'student-colleges', sessionId?: string) => {
    if (!selected) return;
    setExportPrompt({ kind, sessionId });
  };

  const runExport = async (format: 'xlsx' | 'pdf', chosenFilters?: ParticipantExportFilters) => {
    if (!selected || !exportPrompt || exportingFormat) return;
    const { kind, sessionId } = exportPrompt;
    const id = selected.event.id;
    setExportingFormat(format);
    try {
      const isEventEvaluation = kind === 'event-evaluation';
      const effectiveSessionId = isEventEvaluation
        ? undefined
        : (chosenFilters ? chosenFilters.sessionId : sessionId);
      await exportWorkspaceReport(id, kind, format, effectiveSessionId, chosenFilters?.category, {
        status: chosenFilters?.status,
        roleId: chosenFilters?.roleId,
        section: chosenFilters?.section,
        ...(isEventEvaluation && chosenFilters?.sessionId ? { activity: chosenFilters.sessionId } : {}),
      });
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Could not export report.';
      setError(msg);
      Alert.alert('Export failed', msg);
    } finally {
      setExportingFormat(null);
      setExportPrompt(null);
    }
  };

  const capacityValues = (caps: Record<string, number>) => Object.fromEntries(Object.entries(caps).map(([id, value]) => [`cap-${id}`, String(value)]));
  const editSession = (day: string, session?: Session) => {
    const initial = {
      id: session?.id || newEventRequestId(),
      day,
      title: session?.title || '',
      venue_id: session?.venue_id || '',
      capacity: session ? String(session.capacity) : '',
      reserved_students: String(session?.reserved_students ?? 0),
      attendance_url: session?.attendance_url || '',
      feedback_url: session?.feedback_url || '',
      starts_at: session ? localDateTime(session.starts_at, 'Asia/Manila') : '',
      ends_at: session ? localDateTime(session.ends_at, 'Asia/Manila') : '',
      checkin_opens_at: session ? localDateTime(session.checkin_opens_at, 'Asia/Manila') : '',
      walkins_open_at: session ? localDateTime(session.walkins_open_at, 'Asia/Manila') : '',
      role_caps: session?.role_caps || {},
      checkedInCount: session?.checkins?.[0]?.count ?? 0,
      reservedCount: session?.reserved ?? session?.reservations?.[0]?.count ?? 0,
    };
    if (selected && typeof navigation?.navigate === 'function') {
      const isSummitReg = Boolean(selected.registration_categories?.length);
      const isStudentOnly = !isSummitReg && selected.event.student_pre_registration_only === true;
      const visibleRoles = selected.roles.filter(role => !isStudentOnly || role.name.trim().toLowerCase() === 'student');
      const hiddenRoleCap = isStudentOnly
        ? selected.roles.filter(role => !visibleRoles.includes(role))
          .reduce((sum, role) => sum + Number(session?.role_caps?.[role.id] || 0), 0)
        : 0;
      navigation.navigate('SessionEditor', {
        eventId: selected.event.id,
        eventName: selected.event.name,
        isSetup,
        sharedVenueCapacity: selected.event.shared_venue_capacity === true,
        venues: selected.venues,
        savedRoles: visibleRoles.map(({ id, name }) => ({ id, name })),
        otherAllocated: hiddenRoleCap,
        isEditing: Boolean(session),
        initial,
      });
      return;
    }
    setShowSessionAdvanced(false);
    setEditor({
      action: 'session',
      values: {
        id: initial.id, day: initial.day, title: initial.title, venue_id: initial.venue_id,
        capacity: initial.capacity, reserved_students: initial.reserved_students,
        attendance_url: initial.attendance_url, feedback_url: initial.feedback_url,
        starts_at: initial.starts_at, ends_at: initial.ends_at,
        checkin_opens_at: initial.checkin_opens_at, walkins_open_at: initial.walkins_open_at,
        ...capacityValues(initial.role_caps),
      },
    });
  };
  const editable = selected?.event.lifecycle !== 'archived';
  const savedIdentity = {
    name: selected?.event.name || '', event_date: selected?.event.event_date || '',
    registration_opens_at: localDateTime(selected?.event.registration_opens_at ?? null, 'Asia/Manila'),
    pre_reg_deadline: localDateTime(selected?.event.pre_reg_deadline ?? null, 'Asia/Manila'),
  };
  const identity = { ...savedIdentity, ...identityChanges };
  const detailsChanged = identity.name !== savedIdentity.name || identity.event_date !== savedIdentity.event_date;
  const scheduleChanged = identity.registration_opens_at !== savedIdentity.registration_opens_at || identity.pre_reg_deadline !== savedIdentity.pre_reg_deadline;
  const inlineRole = editor?.action === 'role' ? editor : null;
  const values: Record<string, string> = editor && !inlineRole ? editor.values : identity;
  const updateField = (key: string, value: string) => {
    if (editor && !inlineRole) setValue(key, value);
    else setIdentityChanges(current => ({ ...current, [key]: value }));
  };
  const field = (key: string, label: string, numeric = false, eventDetail = false) => <View key={key} style={theme.inputGroup}>
    <Text style={theme.label}>{label}</Text>
    <TextInput accessibilityLabel={label} style={[theme.input, !editable && theme.disabledInput]}
      multiline={eventDetail} submitBehavior={eventDetail ? 'blurAndSubmit' : undefined}
      editable={editable && !busy && !(eventDetail && editor)} keyboardType={numeric ? 'number-pad' : 'default'}
      value={(eventDetail ? identity.name : values[key]) || ''}
      onChangeText={value => updateField(key, eventDetail ? value.replace(/[\r\n]+/g, ' ') : value)} />
  </View>;
  const dateField = (key: string, label: string, mode: PickerMode = 'datetime', emptyLabel?: string) => {
    const eventDateField = key === 'event_date';
    const value = eventDateField ? identity.event_date : values[key];
    const display = mode === 'time' && value?.startsWith(values.day + ' ') ? value.slice(11) : value;
    const prettyDate = isSetup && eventDateField && display ? dayLabel(display) : display;
    return <View style={theme.inputGroup}>
      <Text style={theme.label}>{label}</Text>
      <TouchableOpacity style={[theme.input, isSetup && setupStyles.dateInput, !editable && theme.disabledInput]} disabled={!editable || busy || (eventDateField && !!editor)}
        accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: prettyDate || emptyLabel || 'Unset' }}
        onPress={() => setDatePicker({ key, mode })}>
        {isSetup && (mode === 'time' ? <Clock size={17} color={palette.blue.ink} /> : <Calendar size={17} color={palette.blue.ink} />)}
        <Text style={[isSetup && setupStyles.dateValue, { color: display ? palette.text : '#94a3b8', fontSize: 16 }]}>
          {prettyDate || emptyLabel || (mode === 'date' ? 'Select Date' : mode === 'time' ? 'Select Time' : 'Select Date and Time')}
        </Text>
        {isSetup && editable && <ChevronRight size={16} color={palette.secondary} />}
      </TouchableOpacity>
    </View>;
  };
  const pickedValue = datePicker && values[datePicker.key];
  const sessionDays = [...new Set([
    selected?.event.event_date, ...addedDays,
    ...(selected?.sessions.map(session => localDateTime(session.starts_at, 'Asia/Manila').slice(0, 10)) ?? []),
  ].filter((day): day is string => !!day))].sort();
  const formatSessionDayBadge = (day: string) => {
    const dayIndex = sessionDays.indexOf(day);
    const formatted = dayLabel(day);
    return dayIndex >= 0 ? `Day ${dayIndex + 1} · ${formatted}` : formatted;
  };
  const nextDay = new Date((sessionDays.at(-1) || calendarDay(new Date())) + 'T12:00:00');
  nextDay.setDate(nextDay.getDate() + 1);
  const initialDate = datePicker?.key === 'add-day' ? nextDay : pickedValue
    ? new Date(pickedValue.includes(' ') ? pickedValue.replace(' ', 'T') : `${pickedValue}T12:00:00`)
    : new Date();

  const venueEditor = editor?.action === 'venue' ? editor : null;
  const sessionEditor = editor?.action === 'session' ? editor : null;
  const feedbackEditor = editor?.action === 'feedback' ? editor : null;
  const venueRows: Venue[] = selected?.venues ?? [];

  const summitRegistration = Boolean(selected?.registration_categories?.length);
  const studentOnly = !summitRegistration && selected?.event.student_pre_registration_only === true;
  const sharedVenueCapacity = selected?.event.shared_venue_capacity === true;
  const sessionVenue = selected?.venues.find(venue => venue.id === editor?.values.venue_id);
  const savedRoles = (selected?.roles ?? []).filter(role => !studentOnly || role.name.trim().toLowerCase() === 'student');
  const hiddenRoles = studentOnly ? (selected?.roles ?? []).filter(role => !savedRoles.includes(role)) : [];
  const otherAllocated = hiddenRoles.reduce((sum, role) => sum + Number(values[`cap-${role.id}`] || 0), 0);
  const current = selected?.event;
  const now = Date.now();
  const sessionsByDay = new Map<string, Session[]>();
  const sessionsByVenue = new Map<string, Session[]>();
  for (const session of attendanceSessions) {
    const day = sessionDay(session);
    const group = sessionsByDay.get(day) || [];
    group.push(session);
    sessionsByDay.set(day, group);
    const venueSessions = sessionsByVenue.get(session.venue_id) ?? [];
    venueSessions.push(session);
    sessionsByVenue.set(session.venue_id, venueSessions);
  }
  const visibleDays = isSetup ? sessionDays : sessionDays.filter(day => sessionsByDay.has(day));
  const today = localDateTime(new Date(now).toISOString(), 'Asia/Manila').slice(0, 10);
  const activeDay = chosenDay && visibleDays.includes(chosenDay) ? chosenDay
    : !isSetup && visibleDays.includes(today) ? today : visibleDays[0];
  const activeVenueId = chosenVenueId && (selected?.venues ?? []).some(venue => venue.id === chosenVenueId) ? chosenVenueId : null;
  const visibleSessions = (activeDay ? sessionsByDay.get(activeDay) ?? [] : [])
    .filter(session => !activeVenueId || session.venue_id === activeVenueId);
  const feedbackSessions = (activeDay ? sessions.filter(session => sessionDay(session) === activeDay) : sessions)
    .filter(session => !activeVenueId || session.venue_id === activeVenueId);
  const registrationOpen = !!current && editable && (current.pre_reg_manual ? !!current.pre_reg_open :
    current.lifecycle === 'active' && now >= Date.parse(current.registration_opens_at || '') && now < Date.parse(current.pre_reg_deadline || ''));
  const toggleRegistration = (open: boolean) => perform(async () => {
    const saved = await workspaceRequest<SettingsEvent>(`/${event.id}/actions/pre-reg-status`, { open });
    setSelected(workspace => workspace && ({ ...workspace, event: saved }));
  });
  const toggleWalkin = (open: boolean) => perform(async () => {
    const saved = await workspaceRequest<{ id: string; walkin_open: boolean }>(`/${event.id}/actions/walkin-status`, { open });
    setSelected(workspace => workspace && ({ ...workspace, event: { ...workspace.event, walkin_open: saved.walkin_open } }));
  });
  const toggleEventEvaluation = (open: boolean) => perform(async () => {
    const saved = await workspaceRequest<{ id: string; evaluation_open: boolean }>(`/${event.id}/actions/evaluation-status`, { open });
    setSelected(workspace => workspace && ({ ...workspace, event: { ...workspace.event, evaluation_open: saved.evaluation_open } }));
  });
  const toggleFeedback = (sessionId: string, open: boolean) => perform(async () => {
    const saved = await workspaceRequest<{ id: string; feedback_open: boolean }>(`/${event.id}/actions/feedback-status`, {
      session_id: sessionId, open,
    });
    setSelected(workspace => workspace && ({
      ...workspace,
      sessions: workspace.sessions.map(item => item.id === saved.id ? { ...item, feedback_open: saved.feedback_open } : item),
    }));
  });
  const enableRegistrationCategories = () => perform(async () => {
    const saved = await workspaceRequest<SettingsEvent>(`/${event.id}/actions/enable-registration-categories`, {});
    setSelected(workspace => workspace && ({ ...workspace, event: saved }));
  });
  const setAttendanceStatus = (id: string, open: boolean | null) => perform(async () => {
    const saved = await workspaceRequest<{ id: string; attendance_open_override: boolean | null }>(
      `/${event.id}/actions/attendance-status`, { id, open },
    );
    setSelected(workspace => workspace && ({
      ...workspace,
      sessions: workspace.sessions.map(session => session.id === saved.id ? { ...session, ...saved } : session),
    }));
  });
  const recordStaffCheckin = () => perform(async () => {
    if (!staffCheckin || !staffCheckin.identity.trim()) return;
    const identity = staffCheckin.identity.trim();
    const body = identity.includes('@') ? { email: identity } : { student_number: identity };
    try {
      const receipt = await workspaceRequest<{ created: boolean }>(
        `/${event.id}/sessions/${staffCheckin.session.id}/staff-checkin`, body,
      );
      setStaffCheckin({
        session: staffCheckin.session, identity: '',
        receipt: receipt.created ? 'Attendance recorded.' : 'This participant is already checked in.',
      });
      void refresh().catch(() => {});
    } catch (cause) {
      setStaffCheckin({ ...staffCheckin, error: cause instanceof Error ? cause.message : 'Could not record attendance.' });
    }
  });
  const roles: (Role | undefined)[] = [...savedRoles];
  if (inlineRole && !savedRoles.some(role => role.id === inlineRole.values.id)) roles.push(undefined);
  const quotaTotal = roles.reduce((total, role) => total + (inlineRole && (!role || inlineRole.values.id === role.id)
    ? Number(inlineRole.values.registration_capacity) || 0 : role?.registration_capacity || 0), 0);
  const usageKnown = savedRoles.every(role => role.registrations !== undefined);
  const usedTotal = savedRoles.reduce((total, role) => total + (role.registrations?.[0]?.count ?? 0), 0);

  const totalVenueSeats = (selected?.venues ?? []).reduce((sum, venue) => sum + venue.capacity, 0);
  const datePickerModal = (
    <DateTimePickerModal themeVariant="dark" isVisible={Boolean(datePicker)} mode={datePicker?.mode ?? 'date'} date={initialDate}
      onCancel={() => setDatePicker(null)} onConfirm={date => {
        if (!datePicker) return;
        setDatePicker(null);
        if (datePicker.key === 'add-day') {
          const day = calendarDay(date);
          if (!sessionDays.includes(day)) setAddedDays(current => [...current, day]);
          setChosenDay(day);
          return;
        }
        const time = [date.getHours(), date.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
        const day = datePicker.mode === 'time' ? (pickedValue || values.day).slice(0, 10) : calendarDay(date);
        updateField(datePicker.key, datePicker.mode === 'date' ? day : `${day} ${time}`);
      }} />
  );

  return <>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {busy && <ActivityIndicator color="#60a5fa" />}
    {!selected ? (
      !busy && <Action title="Retry loading event settings" onPress={() => void perform(refresh)} />
    ) : <>
      {selected.event.lifecycle === 'archived' && <Text style={registration.notice}>Archived event. Participant records and exports are available here.</Text>}
      {(isSetup || activeTab === 'pre-reg') && <>
        {isSetup && <Card setup collapsible defaultCollapsed={selected.event.lifecycle !== 'draft'}
          summary={[identity.name, identity.event_date ? dayLabel(identity.event_date) : ''].filter(Boolean).join(' · ')}
          title="Event details" icon={LayoutDashboard}>
          {field('name', 'Event Name', false, true)}
          {dateField('event_date', 'Event Date', 'date')}
          {editable && detailsChanged && <SaveSettings title="Save event details" disabled={busy || !!editor}
            onPress={() => save({ action: 'settings', values: { ...savedIdentity, name: identity.name, event_date: identity.event_date } })} />}
        </Card>}
        {!isSetup && (() => {
          const totalPreReg = selected.roles.reduce((sum, r) => sum + (r.registrations?.[0]?.count ?? 0), 0);
          const sessionCount = selected.sessions.length;
          const dayCount = visibleDays.length;
          const sessionsLabel = `${sessionCount === 1 ? 'Session' : 'Sessions'}${dayCount > 0 ? ` · ${dayCount} ${dayCount === 1 ? 'day' : 'days'}` : ''}`;
          return <View style={registration.kpiStrip}>
            <View style={registration.kpiCell}>
              <Text style={[registration.kpiVal, { color: palette.emerald.ink }]}>{totalPreReg.toLocaleString()}</Text>
              <Text style={registration.kpiLbl}>Pre-registered</Text>
            </View>
            <View style={registration.kpiDivider} />
            <View style={registration.kpiCell}>
              <Text style={[registration.kpiVal, { color: palette.blue.ink }]}>{sessionCount.toLocaleString()}</Text>
              <Text style={registration.kpiLbl}>{sessionsLabel}</Text>
            </View>
          </View>;
        })()}
        {!isSetup && <Card collapsible tone={palette.emerald}
          summary={`${registrationOpen ? 'Open' : 'Closed'} · ${current?.pre_reg_manual ? 'Manual' : 'Follows schedule'}`}
          title={summitRegistration ? 'ZapRoll registration status' : 'Pre-registration status'} icon={Clock}>
          <View style={registration.statusRow}>
            <View style={registration.copy}>
              <View style={registration.statusBadgeRow}>
                <View style={[registration.statusPill, registrationOpen ? registration.statusPillOpen : registration.statusPillClosed]}>
                  <Text style={[registration.statusPillText, registrationOpen ? registration.open : registration.closed]}>
                    {registrationOpen ? 'Open' : 'Closed'}
                  </Text>
                </View>
                <Text style={registration.detail}>{current?.pre_reg_manual ? 'Manual control' : 'Follows schedule'}</Text>
              </View>
            </View>
            <Switch accessibilityLabel="Pre-registration open" disabled={busy || !editable}
              value={registrationOpen} onValueChange={toggleRegistration} trackColor={{ false: '#334155', true: palette.emerald.edge }} />
          </View>
          {!current?.pre_reg_manual && <Action title="Registration schedule" expanded={showSchedule} disabled={busy}
            onPress={() => setShowSchedule(value => !value)} />}
          {!current?.pre_reg_manual && showSchedule && <View style={registration.panel}>
            {dateField('registration_opens_at', 'Opens (Manila time)')}
            {dateField('pre_reg_deadline', 'Closes (Manila time)')}
            {editable && <SaveSettings title="Save registration schedule" disabled={busy || !scheduleChanged}
              onPress={() => save({ action: 'settings', values: {
                ...savedIdentity, registration_opens_at: identity.registration_opens_at, pre_reg_deadline: identity.pre_reg_deadline,
              } })} />}
          </View>}
        </Card>}
        {!isSetup && selected.sessions.length > 0 && (() => {
          const totalReservedSeats = selected.sessions.reduce((sum, s) => sum + (s.reserved ?? s.reservations?.[0]?.count ?? 0), 0);
          const totalSessionSeats = selected.sessions.reduce((sum, s) => sum + (s.capacity ?? 0), 0);
          return <Card collapsible tone={palette.blue}
            summary={`${totalReservedSeats.toLocaleString()} / ${totalSessionSeats.toLocaleString()} seats reserved`}
            title="Pre-registered vs venue capacity" icon={MapPin}>
            {selected.sessions.map((session, idx) => {
              const capacity = session.capacity ?? 0;
              const reserved = session.reserved ?? session.reservations?.[0]?.count ?? 0;
              const pct = capacity > 0 ? Math.min(100, Math.round((reserved / capacity) * 100)) : 0;
              const isFull = capacity > 0 && reserved >= capacity;
              const barColor = isFull || pct >= 95 ? palette.rose.ink : pct >= 80 ? palette.amber.ink : palette.blue.edge;
              const venueName = selected.venues.find(v => v.id === session.venue_id)?.name;
              return <View key={session.id} style={[registration.capRow, idx > 0 && registration.capRowDivider]}>
                <View style={registration.line}>
                  <View style={registration.copy}>
                    <Text style={registration.title} numberOfLines={1}>{session.title}</Text>
                    {!!venueName && <Text style={registration.detail} numberOfLines={1}>{venueName}</Text>}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[registration.capNumbers, { color: isFull ? palette.rose.ink : palette.text }]}>
                      {reserved.toLocaleString()}<Text style={registration.capDenom}> / {capacity.toLocaleString()}</Text>
                    </Text>
                    <Text style={[registration.capSub, { color: isFull ? palette.rose.ink : palette.muted }]}>
                      {isFull ? 'Full' : `${Math.max(0, capacity - reserved).toLocaleString()} left · ${pct}%`}
                    </Text>
                  </View>
                </View>
                <CapacityMeter used={reserved} total={capacity} color={barColor} />
              </View>;
            })}
          </Card>;
        })()}
        {!isSetup && (editable || selected.pre_registration_url) &&
          <Card collapsible tone={palette.emerald}
            summary={selected.pre_registration_url ? 'QR & link ready' : 'Configure form'}
            title={summitRegistration ? 'ZapRoll pre-registration form' : 'Pre-Registration Form'} icon={Pencil}>
          {summitRegistration && <Text style={registration.detail}>
            Unified pre-registration form applied to all participant categories.
          </Text>}
          <View style={registration.formActionsStack}>
            {selected.pre_registration_url && <FormLink label="Pre-registration" value={selected.pre_registration_url}
              qr={editable ? selected.pre_registration_url : null} onPress={url => showQr(url, 'Pre-registration', 'pre-reg')} />}
            {summitRegistration && selected.event.student_pre_registration_only && editable &&
              <Action title="Enable all participant categories" disabled={busy} onPress={() => void enableRegistrationCategories()} />}
            {editable && (savedRoles.length ? <Action title="Design Pre-Registration Form" disabled={busy || !!inlineRole}
              onPress={() => navigation.navigate('EvaluationForm', {
                eventId: event.id, eventName: selected.event.name, formType: 'pre-registration',
                registrationRoles: savedRoles.map(({ id, name }) => ({ id, name })),
                ...(summitRegistration && {
                  registrationCategories: selected.registration_categories,
                  categoriesEnabled: !selected.event.student_pre_registration_only,
                }),
              })} /> : <Text style={registration.detail}>Add a participant role in Setup to design the pre-registration form.</Text>)}
          </View>
        </Card>}
        {!isSetup && selected.google_forms_registration_url && <Card collapsible tone={palette.emerald}
          summary="Optional Excel import" title="Google Forms registration" icon={Pencil}>
          <Text style={registration.detail}>Edit registration questions in Google Forms. Import the workbook if you collected responses there.</Text>
          <View style={registration.formActionsStack}>
            <FormLink label="Google Forms registration" value={selected.google_forms_registration_url}
              qr={editable ? selected.google_forms_registration_url : null} onPress={url => showQr(url, 'Pre-registration', 'pre-reg')} />
            {editable && <Action title="Import responses" disabled={busy} onPress={() => navigation.navigate('SummitRegistrationImport', {
              eventId: selected.event.id, eventName: selected.event.name, timeZone: selected.event.timezone,
              registrationUrl: selected.google_forms_registration_url,
            })} />}
          </View>
        </Card>}
        <Card setup={isSetup} collapsible defaultCollapsed={!isSetup}
          summary={isSetup
            ? (roles.length ? `${quotaTotal.toLocaleString()} slots${usageKnown ? ` · ${Math.max(0, quotaTotal - usedTotal).toLocaleString()} available` : ''}` : 'No roles yet')
            : `${roles.length} ${roles.length === 1 ? 'role' : 'roles'}${usageKnown ? ` · ${usedTotal.toLocaleString()} registered` : ''}`}
          tone={isSetup ? palette.emerald : palette.blue} title={isSetup ? studentOnly ? "Student quota" : "Role quotas" : studentOnly ? "Student registration settings" : "Role settings"} icon={Users} add={editable && isSetup && !studentOnly ? { label: 'Add role', disabled: !!editor || busy,
          run: () => setEditor({ action: 'role', values: { id: newEventRequestId() } }) } : undefined}>
          {isSetup && !!roles.length && <View style={setupStyles.quotaSummary}>
            <View style={setupStyles.quotaCell}><Text style={setupStyles.quotaNumber}>{quotaTotal.toLocaleString()}</Text><Text style={setupStyles.description}>Total slots</Text></View>
            <View style={setupStyles.quotaCell}><Text style={[setupStyles.quotaNumber, { color: palette.emerald.ink }]}>{usageKnown ? Math.max(0, quotaTotal - usedTotal).toLocaleString() : '—'}</Text><Text style={setupStyles.description}>Available</Text></View>
          </View>}
          {!roles.length && (studentOnly ? <SetupEmpty>Student registration is unavailable.</SetupEmpty> : isSetup ? <SetupEmpty>Add a participant role to allocate pre-registration slots.</SetupEmpty>
            : <Text style={registration.detail}>Add participant roles in Setup first.</Text>)}
          {roles.map(role => {
            const editing = !!inlineRole && (!role || role.id === inlineRole.values.id);
            const enabled = editable && !busy && (!editor || editing);
            const entry: Editor = editing ? inlineRole : { action: 'role', priority: role?.student_priority, values: {
              id: role!.id, name: role!.name, registration_capacity: String(role!.registration_capacity),
              registration_url: role!.registration_url || '', required_fields: role!.required_fields.join(', '),
            } };
            const change = (key: string, value: string) => setEditor({ ...entry, values: { ...entry.values, [key]: value } });
            const input = (key: string, label: string) => <TextInput accessibilityLabel={label} placeholder={label}
              placeholderTextColor="#94a3b8" editable={editing && enabled} style={[theme.input, { minWidth: 0, fontSize: 14 }]}
              autoCapitalize={key === 'name' ? 'words' : 'none'} keyboardType={key === 'registration_capacity' ? 'number-pad' : 'default'}
              value={entry.values[key] || ''} onChangeText={value => change(key, value)} />;
            const limit = Number(entry.values.registration_capacity) || 0;
            const used = role ? role.registrations?.[0]?.count ?? (role.registrations ? 0 : null) : 0;
            return <View key={entry.values.id} style={editing
              ? [registration.panel, registration.item, isSetup && setupStyles.editor]
              : isSetup ? setupStyles.row : registration.compactRow}>
              <View style={registration.line}>
                <View style={registration.copy}>
                  {!isSetup || !editing ? <Text style={registration.title}>{role?.name}</Text> : null}
                  {isSetup && !editing && <Text style={registration.detail}>{used ?? '—'} / {limit} registered</Text>}
                </View>
                {isSetup && !editing && used !== null && <Text style={[registration.detail, registration.open]}>{Math.max(0, limit - used)} left</Text>}
                {editable && !editing && role && <EditControl label={isSetup ? `Edit ${role.name} quota` : `Edit ${role.name} form settings`}
                  disabled={!enabled} onPress={() => setEditor(entry)} />}
              </View>
              {editing && <>
                {isSetup && <View style={[theme.roleRow, { gap: 8 }]}>
                  {!studentOnly && <View style={{ flex: 2 }}><Text style={theme.label}>Role</Text>{input('name', 'Role')}</View>}
                  <View style={{ flex: 1 }}><Text style={theme.label}>Slots</Text>{input('registration_capacity', 'Slots')}</View>
                </View>}
                {!isSetup && input('required_fields', 'Required form field keys (comma-separated)')}
                {isSetup && !studentOnly && <View style={styles.row}><Text style={[theme.controlSubtitle, { flex: 1 }]}>Eligible for protected student places</Text>
                  <Switch accessibilityLabel="Eligible for protected student places" disabled={!!role || busy}
                    value={!!entry.priority} onValueChange={priority => setEditor({ ...entry, priority })} /></View>}
                <SaveSettings title={isSetup ? studentOnly ? "Save student quota" : "Save role" : "Save form settings"} disabled={busy || !entry.values.name?.trim() || !/^\d{1,9}$/.test(entry.values.registration_capacity || '')}
                  onPress={() => save(entry)} />
                <Action title="Cancel" disabled={busy} onPress={() => setEditor(null)} />
              </>}
            </View>;
          })}
        </Card>
        {!isSetup && <Card collapsible summary="Records & CSV exports" title="Participant Data" icon={Users}>
        <Action title="View participant records" disabled={busy} onPress={() => void loadParticipants()} />
        <Action title="Export participant records" disabled={busy} onPress={() => void share('participants')} />
         {selected.roles.some(role => role.name.trim().toLowerCase() === 'student') &&
           <Action title="Export student counts by college" disabled={busy} onPress={() => void share('student-colleges')} />}
        </Card>}
      </>}
      {(isSetup || activeTab === 'event-day') && <>
        {isSetup && <Card setup collapsible
          summary={venueRows.length ? `${venueRows.length} ${venueRows.length === 1 ? 'venue' : 'venues'} · ${totalVenueSeats.toLocaleString()} seats` : 'No venues yet'}
          title={sharedVenueCapacity ? 'Venues and sessions' : 'Venue capacity'} icon={MapPin} tone={palette.violet} add={editable ? { label: 'Add venue', disabled: busy || !!editor || !savedRoles.length,
          run: () => setEditor({ action: 'venue', values: { id: newEventRequestId() } }) } : undefined}>
          {!venueRows.length && <SetupEmpty>{!editable ? 'No venues configured.' : savedRoles.length
            ? 'Add a venue to set its capacity.' : studentOnly ? 'Student registration is unavailable.' : 'Add a participant role before adding a venue.'}</SetupEmpty>}
          {venueRows.map(venue => {
            const allocated = Object.values(venue.role_caps).reduce((sum, seats) => sum + seats, 0);
            const held = hiddenRoles.reduce((sum, role) => sum + (venue.role_caps[role.id] ?? 0), 0);
            const linkedCount = (sessionsByVenue.get(venue.id) ?? []).length;
            return <View key={venue.id} style={[setupStyles.row, setupStyles.venue]}>
              <View style={registration.line}><View style={registration.copy}>
                <Text style={registration.title}>{venue.name}</Text>
                <View style={registration.quotas}>
                  <Text style={registration.detail}>{venue.capacity.toLocaleString()} seats total</Text>
                  {linkedCount > 0 && <Text style={registration.detail}>· {linkedCount} {linkedCount === 1 ? 'session' : 'sessions'}</Text>}
                </View>
              </View>
              {editable && <EditControl label={`Edit ${venue.name}`} disabled={busy || !!editor} onPress={() => setEditor({ action: 'venue', values: {
                id: venue.id, name: venue.name, capacity: String(venue.capacity), ...capacityValues(venue.role_caps),
              } })} />}</View>
              <View style={setupStyles.capacitySummary}>
                <View style={registration.quotas}>
                  <Text style={registration.detail}>{allocated.toLocaleString()} allocated</Text>
                  <Text style={registration.detail}>{Math.max(0, venue.capacity - allocated).toLocaleString()} unallocated</Text>
                </View>
                <CapacityMeter used={allocated} total={venue.capacity} color={palette.violet.ink} />
              </View>
              <View style={registration.quotas}>
                {savedRoles.filter(role => role.id in venue.role_caps).map(role =>
                  <Text key={role.id} style={registration.quota}>{role.name} · {venue.role_caps[role.id]}</Text>)}
                {held > 0 && <Text style={registration.quota}>Existing allocations · {held}</Text>}
              </View>
            </View>;
          })}
        </Card>}
        {!isSetup && visibleSessions.length > 0 && (() => {
          const openSessionsCount = visibleSessions.filter(s =>
            s.attendance_open_override ?? (
              selected.event.lifecycle === 'active' && now >= Date.parse(s.checkin_opens_at) && now < Date.parse(s.ends_at)
            )
          ).length;
          const dayCheckedIn = visibleSessions.reduce((sum, s) => sum + (s.checkins?.[0]?.count ?? 0), 0);
          const totalPreReg = selected.roles.reduce((sum, r) => sum + (r.registrations?.[0]?.count ?? 0), 0);
          return <View style={registration.kpiStrip}>
            <View style={registration.kpiCell}>
              <Text style={[registration.kpiVal, openSessionsCount > 0 && { color: palette.emerald.ink }]}>
                {openSessionsCount} / {visibleSessions.length}
              </Text>
              <Text style={registration.kpiLbl}>Sessions open</Text>
            </View>
            <View style={registration.kpiDivider} />
            <View style={registration.kpiCell}>
              <Text style={[registration.kpiVal, { color: palette.emerald.ink }]}>{dayCheckedIn.toLocaleString()}</Text>
              <Text style={registration.kpiLbl}>Total check-ins</Text>
            </View>
            <View style={registration.kpiDivider} />
            <View style={registration.kpiCell}>
              <Text style={[registration.kpiVal, { color: palette.blue.ink }]}>{totalPreReg.toLocaleString()}</Text>
              <Text style={registration.kpiLbl}>Event registrants</Text>
            </View>
          </View>;
        })()}
        <Card setup={isSetup} collapsible
          summary={selected.sessions.length ? `${visibleDays.length} ${visibleDays.length === 1 ? 'day' : 'days'} · ${selected.sessions.length} ${selected.sessions.length === 1 ? 'session' : 'sessions'}` : 'No sessions yet'}
          tone={palette.amber} title={isSetup ? "Event schedule" : "Attendance sessions"} icon={Calendar}>
          {!isSetup && !selected.sessions.length && <Text style={registration.detail}>Add sessions in Setup first.</Text>}
          {visibleDays.length > 1 && <View accessibilityRole="tablist" style={registration.dayPicker}>
            {visibleDays.map(day => <TouchableOpacity key={day} accessibilityRole="tab"
              accessibilityLabel={dayLabel(day)} accessibilityState={{ selected: day === activeDay }}
              style={[registration.dayButton, day === activeDay && (isSetup ? setupStyles.daySelected : registration.selectedDay)]}
              onPress={() => setChosenDay(day)}>
              <Text style={[registration.addText, day === activeDay && !isSetup && { color: palette.amber.ink }]}>{new Date(day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</Text>
            </TouchableOpacity>)}
          </View>}
          {selected.venues.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={registration.venueFilterScroll}>
              <TouchableOpacity hitSlop={touchHitSlop} accessibilityRole="button" accessibilityState={{ selected: !activeVenueId }}
                onPress={() => setChosenVenueId(null)}
                style={[registration.venueFilterChip, !activeVenueId && registration.venueFilterChipActive]}>
                <Text style={[registration.venueFilterText, !activeVenueId && registration.venueFilterTextActive]}>All venues</Text>
              </TouchableOpacity>
              {selected.venues.map(venue => {
                const active = activeVenueId === venue.id;
                return <TouchableOpacity key={venue.id} hitSlop={touchHitSlop} accessibilityRole="button" accessibilityState={{ selected: active }}
                  onPress={() => setChosenVenueId(venue.id)}
                  style={[registration.venueFilterChip, active && registration.venueFilterChipActive]}>
                  <Text style={[registration.venueFilterText, active && registration.venueFilterTextActive]}>{venue.name}</Text>
                </TouchableOpacity>;
              })}
            </ScrollView>
          )}
          {activeDay && <View style={registration.item}>
              <Text accessibilityRole="header" style={isSetup ? setupStyles.dayTitle : registration.day}>{dayLabel(activeDay)}</Text>
              {!visibleSessions.length && (isSetup ? <SetupEmpty>{!editable ? 'No sessions on this day.' : activeVenueId
                ? 'No sessions in this venue on this day.' : selected.venues.length
                ? 'No sessions on this day yet.' : 'Add a venue before scheduling a session.'}</SetupEmpty>
                : <Text style={registration.detail}>{activeVenueId ? 'No sessions in this venue on this day.' : 'No sessions configured.'}</Text>)}
              {visibleSessions.map(session => {
                const start = localDateTime(session.starts_at, 'Asia/Manila');
                const end = localDateTime(session.ends_at, 'Asia/Manila');
                const capacity = session.capacity ?? 0;
                const checkedIn = session.checkins?.[0]?.count ?? (session.checkins ? 0 : null);
                const reserved = session.reserved ?? session.reservations?.[0]?.count ?? 0;
                const full = checkedIn !== null && capacity > 0 && checkedIn >= capacity;
                const fillPct = checkedIn !== null && capacity > 0 ? Math.min(100, Math.round((checkedIn / capacity) * 100)) : 0;
                const reservedPct = capacity > 0 ? Math.min(100, Math.round((reserved / capacity) * 100)) : 0;
                const turnoutPct = checkedIn !== null && reserved > 0 ? Math.round((checkedIn / reserved) * 100) : null;
                const barColor = full || fillPct >= 95 ? palette.rose.ink : fillPct >= 80 ? palette.amber.ink : palette.emerald.ink;
                const venueName = selected.venues.find(venue => venue.id === session.venue_id)?.name;
                 const manualAttendance = session.attendance_open_override != null;
                 const attendanceOpen = session.attendance_open_override ?? (
                   selected.event.lifecycle === 'active' && now >= Date.parse(session.checkin_opens_at) && now < Date.parse(session.ends_at)
                 );
                return (
                  <View key={session.id} style={registration.sessionCard}>
                    <View style={registration.line}>
                      <View style={registration.copy}>
                        <Text style={registration.title}>{session.title}</Text>
                        <Text style={registration.detail} numberOfLines={1}>
                          {[venueName, `${start.slice(11)} – ${end.startsWith(activeDay) ? end.slice(11) : end}`].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      {isSetup && editable && <EditControl label={`Edit ${session.title}`} disabled={busy || !!editor} onPress={() => editSession(activeDay, session)} />}
                      {!isSetup && editable && (
                        <Switch accessibilityLabel={`Attendance for ${session.title}`}
                          accessibilityState={{ disabled: busy || session.attendance_open_override === undefined, checked: attendanceOpen }}
                          disabled={busy || session.attendance_open_override === undefined}
                          value={attendanceOpen} onValueChange={open => setAttendanceStatus(session.id, open)}
                          trackColor={{ false: '#334155', true: palette.emerald.edge }} />
                      )}
                    </View>
                    {!isSetup && editable && (
                      <View style={registration.statusBadgeRow}>
                        <View style={[registration.statusPill, attendanceOpen ? registration.statusPillOpen : registration.statusPillClosed]}>
                          <Text style={[registration.statusPillText, attendanceOpen ? registration.open : registration.closed]}>
                            {selected.event.lifecycle === 'draft' && attendanceOpen ? 'Opens when published' : attendanceOpen ? 'Open' : 'Closed'}
                            {' · '}{manualAttendance ? 'Manual control' : 'Follows schedule'}
                          </Text>
                        </View>
                        {turnoutPct !== null && <Text style={[registration.capSub, { color: palette.emerald.ink }]}>{turnoutPct}% turnout</Text>}
                      </View>
                    )}
                    {!isSetup && editable && session.attendance_open_override === undefined && (
                      <Text style={registration.detail}>This session follows its schedule. Manual controls require a backend update.</Text>
                    )}
                    {checkedIn === null ? (capacity > 0 && <Text style={registration.detail}>
                      {reserved > 0 ? `${reserved.toLocaleString()} pre-reg · ` : ''}{capacity.toLocaleString()} session seats
                    </Text>) : <View style={registration.sessionMetricsBlock}>
                      <View style={registration.sessionMetricsRow}>
                        <View style={registration.miniStat}>
                          <Text style={[registration.miniStatVal, { color: barColor }]}>{checkedIn.toLocaleString()}</Text>
                          <Text style={registration.miniStatLbl}>Checked in</Text>
                        </View>
                        <View style={registration.miniStat}>
                          <Text style={[registration.miniStatVal, { color: palette.blue.ink }]}>{reserved.toLocaleString()}</Text>
                          <Text style={registration.miniStatLbl}>Pre-reg</Text>
                        </View>
                        <View style={registration.miniStat}>
                          <Text style={registration.miniStatVal}>{capacity.toLocaleString()}</Text>
                          <Text style={registration.miniStatLbl}>Venue cap</Text>
                        </View>
                        <View style={[registration.miniStat, { alignItems: 'flex-end' }]}>
                          <Text style={[registration.miniStatVal, { fontSize: 13, color: full ? palette.rose.ink : palette.emerald.ink }]}>
                            {full ? 'Full' : `${Math.max(0, capacity - checkedIn).toLocaleString()} seats left`}
                          </Text>
                          <Text style={registration.miniStatLbl}>{full ? 'Capacity' : 'Available'}</Text>
                        </View>
                      </View>
                      <View style={registration.dualTrack}>
                        {reservedPct > 0 && <View style={[registration.dualPreReg, { width: `${reservedPct}%` }]} />}
                        {fillPct > 0 && <View style={[registration.dualCheckIn, { width: `${fillPct}%`, backgroundColor: barColor }]} />}
                      </View>
                    </View>}
                    <View style={registration.sessionActionBar}>
                      {editable && <FormLink label="Attendance form" value={session.attendance_url} qr={session.attendance_qr_url} onPress={url => {
                        const day = sessionDay(session);
                        const dayIdx = sessionDays.indexOf(day);
                        showQr(url, session.title, 'session-attendance', formatSessionDayBadge(day), dayIdx >= 0 ? dayIdx + 1 : undefined);
                      }} />}
                      {!isSetup && editable && selected.google_forms_registration_url &&
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Staff check-in for ${session.title}`}
                          style={[registration.staffPill, (busy || !attendanceOpen || selected.event.lifecycle !== 'active') && registration.inactive]}
                          disabled={busy || !attendanceOpen || selected.event.lifecycle !== 'active'}
                          onPress={() => setStaffCheckin({ session, identity: '' })}>
                          <ClipboardCheck size={15} color={palette.emerald.ink} />
                          <Text style={[registration.exportPillText, { color: palette.emerald.ink }]}>Staff check-in</Text>
                        </TouchableOpacity>}
                      {!isSetup && (
                        <TouchableOpacity style={registration.ghostPill} accessibilityRole="button" accessibilityLabel={`View roster for ${session.title}`} disabled={busy}
                          onPress={() => void loadParticipants(undefined, undefined, session.id)}>
                          <Users size={14} color={palette.blue.ink} />
                          <Text style={[registration.ghostPillText, { color: palette.blue.ink }]}>Roster</Text>
                        </TouchableOpacity>
                      )}
                      {!isSetup && (
                        <TouchableOpacity style={registration.ghostPill} accessibilityRole="button" disabled={busy} onPress={() => void share('attendance', session.id)}>
                          <Download size={14} color={palette.muted} />
                          <Text style={registration.ghostPillText}>Export session attendance</Text>
                        </TouchableOpacity>
                      )}
                      {!isSetup && editable && manualAttendance && (
                        <TouchableOpacity style={registration.ghostPill} accessibilityRole="button" disabled={busy} onPress={() => setAttendanceStatus(session.id, null)}>
                          <Text style={registration.ghostPillText}>Use schedule</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
              {isSetup && editable && <Action add title={`Add session to Day ${sessionDays.indexOf(activeDay) + 1}`} disabled={busy || !!editor || !selected.venues.length}
                onPress={() => editSession(activeDay)} />}
            </View>}
          {isSetup && editable && <Action add title="Add event day" disabled={busy || !!editor}
            onPress={() => setDatePicker({ key: 'add-day', mode: 'date' })} />}
        </Card>
        {!isSetup && (selected.walkin_url || selected.event.walkin_open !== undefined) && (() => {
          const walkinOpen = Boolean(selected.event.walkin_open);
          return <Card collapsible tone={palette.emerald}
            summary={`${walkinOpen ? 'Open' : 'Closed'} · 1 event-wide QR`}
            title="Walk-in Check-in" icon={QrCode}>
            <View style={registration.statusRow}>
              <View style={registration.copy}>
                <View style={registration.statusBadgeRow}>
                  <View style={[registration.statusPill, walkinOpen ? registration.statusPillOpen : registration.statusPillClosed]}>
                    <Text style={[registration.statusPillText, walkinOpen ? registration.open : registration.closed]}>
                      {walkinOpen ? 'Open' : 'Closed'}
                    </Text>
                  </View>
                  <Text style={registration.detail}>
                    {walkinOpen ? 'Accepting walk-ins for open sessions' : 'Turn on to accept walk-ins'}
                  </Text>
                </View>
              </View>
              <Switch accessibilityLabel="Walk-in check-in open"
                disabled={busy || !editable || selected.event.lifecycle !== 'active'}
                value={walkinOpen} onValueChange={toggleWalkin}
                trackColor={{ false: '#334155', true: palette.emerald.edge }} />
            </View>
            <Text style={registration.detail}>
              One QR code for the registration desk. Walk-ins pick an open session with available seats and check in immediately.
            </Text>
            {editable && selected.walkin_url && (
              <View style={{ marginTop: 8 }}>
                <FormLink label="Walk-in check-in" value={selected.walkin_url}
                  qr={selected.walkin_qr_url || selected.walkin_url}
                  onPress={url => showQr(url, `${selected.event.name} Walk-in Check-in`, 'walkin')} />
              </View>
            )}
            {editable && (
              <View style={{ marginTop: 8 }}>
                <Action title="Design Walk-in Form" disabled={busy}
                  onPress={() => navigation.navigate('EvaluationForm', {
                    eventId: event.id, eventName: event.name, formType: 'walk-in',
                  })} />
              </View>
            )}
          </Card>;
        })()}
        {!isSetup && editable && <Card collapsible tone={palette.amber}
          summary={attendanceSessions.length ? `Applies to all ${attendanceSessions.length} ${attendanceSessions.length === 1 ? 'session' : 'sessions'}` : 'Add a session in Setup'}
          title="Attendance Form Builder" icon={Pencil}>
          <Text style={registration.detail}>
            Design one attendance form for all sessions. Use {'{{session_title}}'} and {'{{venue}}'} in headers to keep each session QR dynamic.
          </Text>
          <View style={{ marginTop: 8 }}>
            <Action title="Design Attendance Form" disabled={busy || !attendanceSessions.length}
              onPress={() => navigation.navigate('EvaluationForm', {
                eventId: event.id, eventName: event.name, formType: 'attendance', sessionCount: attendanceSessions.length,
              })} />
          </View>
        </Card>}
        {!isSetup && <Card collapsible summary="Lookup & CSV export" tone={palette.amber} title="Attendance Records" icon={ClipboardCheck}>
          <Action title="Help-desk participant lookup" disabled={busy} onPress={() => void loadParticipants()} />
          <ExportControl title="Export all attendance" disabled={busy} onPress={() => void share('attendance')} />
        </Card>}
      </>}
      {activeTab === 'post-event' && <>
        {(() => {
          const eventEvalOpen = Boolean(selected.event.evaluation_open);
          return <Card collapsible tone={palette.violet}
            summary={eventEvalOpen ? 'Open · Whole-event evaluation QR' : 'Closed · Turn on to accept evaluations'}
            title="Event Evaluation Form" icon={Star}>
            <View style={registration.statusRow}>
              <View style={registration.statusBadgeRow}>
                <View style={[registration.statusPill, eventEvalOpen ? registration.statusPillOpen : registration.statusPillClosed]}>
                  <Text style={[registration.statusPillText, eventEvalOpen ? registration.open : registration.closed]}>
                    {eventEvalOpen ? 'Open' : 'Closed'}
                  </Text>
                </View>
                <Text style={registration.detail}>
                  {eventEvalOpen ? 'Accepting whole-event evaluations' : 'Turn on to accept evaluations'}
                </Text>
              </View>
              <Switch accessibilityLabel="Event evaluation form open"
                disabled={busy || !editable || selected.event.lifecycle !== 'active'}
                value={eventEvalOpen} onValueChange={toggleEventEvaluation}
                trackColor={{ false: '#334155', true: palette.violet.edge }} />
            </View>
            <Text style={registration.detail}>
              Single evaluation form for the whole event with day and activity branching. Attendees submit one response per activity or seminar attended.
            </Text>
            {editable && selected.evaluation_url && (
              <View style={{ marginTop: 8 }}>
                <FormLink label="Event evaluation" value={selected.evaluation_url}
                  qr={selected.evaluation_qr_url || selected.evaluation_url}
                  onPress={url => showQr(url, `${selected.event.name} Evaluation Form`, 'session-eval')} />
              </View>
            )}
            <View style={{ marginTop: 8, gap: 8 }}>
              {editable && (
                <Action title="Design Event Evaluation Form" disabled={busy}
                  onPress={() => navigation.navigate('EvaluationForm', {
                    eventId: event.id, eventName: event.name, formType: 'event-evaluation',
                  })} />
              )}
              <ExportControl title="Export event evaluation" disabled={busy} onPress={() => void share('event-evaluation')} />
            </View>
          </Card>;
        })()}
        {editable && <FormBuilderCard tone={palette.violet} title="Eval Form Builder"
          summary={`${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}`}
          action="Design Evaluation Form"
          prompt="Choose a session" empty="Add a session in Setup to design its evaluation form."
          choices={sessionFormChoices('evaluation')} />}
        <Card collapsible summary={`${sessions.filter(s => s.feedback_url).length} of ${sessions.length} linked`} tone={palette.violet} title="Evaluation Forms" icon={Star}>
        {!selected.sessions.length && <Text style={styles.label}>Add a session in Setup to configure its feedback form.</Text>}
        {visibleDays.length > 1 && <View accessibilityRole="tablist" style={registration.dayPicker}>
          {visibleDays.map(day => <TouchableOpacity key={day} accessibilityRole="tab"
            accessibilityLabel={dayLabel(day)} accessibilityState={{ selected: day === activeDay }}
            style={[registration.dayButton, day === activeDay && { borderColor: palette.violet.edge, backgroundColor: palette.violet.surface }]}
            onPress={() => setChosenDay(day)}>
            <Text style={[registration.addText, day === activeDay && { color: palette.violet.ink }]}>{new Date(day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</Text>
          </TouchableOpacity>)}
        </View>}
        {selected.venues.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={registration.venueFilterScroll}>
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: !activeVenueId }}
              onPress={() => setChosenVenueId(null)}
              style={[registration.venueFilterChip, !activeVenueId && registration.venueFilterChipActive]}>
              <Text style={[registration.venueFilterText, !activeVenueId && registration.venueFilterTextActive]}>All venues</Text>
            </TouchableOpacity>
            {selected.venues.map(venue => {
              const active = activeVenueId === venue.id;
              return <TouchableOpacity key={venue.id} accessibilityRole="button" accessibilityState={{ selected: active }}
                onPress={() => setChosenVenueId(venue.id)}
                style={[registration.venueFilterChip, active && registration.venueFilterChipActive]}>
                <Text style={[registration.venueFilterText, active && registration.venueFilterTextActive]}>{venue.name}</Text>
              </TouchableOpacity>;
            })}
          </ScrollView>
        )}
        <View style={registration.item}>
          {feedbackSessions.map(session => {
            const venueName = selected.venues.find(venue => venue.id === session.venue_id)?.name;
            const start = localDateTime(session.starts_at, 'Asia/Manila');
            const feedbackOpen = session.feedback_open !== false;
            return <View key={session.id} style={setupStyles.session}>
              <View style={registration.line}>
                <View style={registration.copy}>
                  <Text style={registration.title}>{session.title}</Text>
                  <Text style={registration.detail}>{[venueName, start.slice(11)].filter(Boolean).join(' · ')}</Text>
                </View>
                {editable && <EditControl label={`Edit ${session.title} feedback link`} disabled={busy || !!editor} onPress={() => setEditor({ action: 'feedback', values: {
                  id: session.id, feedback_url: session.feedback_url || '',
                } })} />}
              </View>
              <View style={registration.statusRow}>
                <View style={registration.statusBadgeRow}>
                  <View style={[registration.statusPill, feedbackOpen ? registration.statusPillOpen : registration.statusPillClosed]}>
                    <Text style={[registration.statusPillText, feedbackOpen ? registration.open : registration.closed]}>
                      {feedbackOpen ? 'Open' : 'Closed'}
                    </Text>
                  </View>
                  <Text style={registration.detail}>
                    {feedbackOpen ? 'Accepting evaluation responses' : 'Evaluation form closed'}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={`${session.title} evaluation form open`}
                  disabled={busy || !editable || selected.event.lifecycle !== 'active'}
                  value={feedbackOpen}
                  onValueChange={value => void toggleFeedback(session.id, value)}
                  trackColor={{ false: '#334155', true: palette.violet.edge }}
                />
              </View>
              <View style={registration.sessionActionBar}>
                <FormLink label="Optional feedback form" value={session.feedback_url} qr={editable ? session.feedback_qr_url : null} onPress={url => showQr(url, session.title + ' feedback', 'session-eval')} />
                <TouchableOpacity style={registration.ghostPill} accessibilityRole="button" accessibilityLabel={`Export feedback for ${session.title}`} disabled={busy} onPress={() => void share('feedback', session.id)}>
                  <Download size={14} color={palette.muted} />
                  <Text style={registration.ghostPillText}>Export session feedback</Text>
                </TouchableOpacity>
              </View>
            </View>;
          })}
          {!!selected.sessions.length && !feedbackSessions.length && (
            <Text style={registration.detail}>No sessions match this day and venue.</Text>
          )}
        </View>
        </Card>
        <Card collapsible summary="Export CSV" tone={palette.violet} title="Feedback responses" icon={Download}>
        <Action title="Export feedback" disabled={busy} onPress={() => void share('feedback')} />
        </Card>
      </>}
      {isSetup && editable && <View style={setupStyles.statusBar}>
        <View style={setupStyles.statusTop}>
          <Text accessibilityRole="header" style={eventLayout.sectionTitle}>Event status</Text>
          <Text style={[setupStyles.status, selected.event.lifecycle === 'draft'
            ? { color: palette.amber.ink, backgroundColor: palette.amber.surface }
            : { color: palette.emerald.ink, backgroundColor: palette.emerald.surface }]}>
            {selected.event.lifecycle === 'draft' ? 'Draft' : 'Published'}
          </Text>
        </View>
        {selected.event.lifecycle === 'draft'
          ? <><Text style={setupStyles.description}>Publishing makes the scheduled check-in and feedback forms available during their windows.</Text>
            <SaveSettings title="Publish event" disabled={busy || !!editor} onPress={() => setLifecycle('publish')} /></>
          : <Action title="Archive event" disabled={busy || !!editor} onPress={() => setLifecycle('archive')} />}
      </View>}
    </>}

      {staffCheckin && <Modal visible transparent animationType="slide" onRequestClose={() => !busy && setStaffCheckin(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={setupStyles.sheetBackdrop}>
          <View style={setupStyles.sheetContainer} accessibilityViewIsModal>
            <View style={setupStyles.sheetHeader}>
              <View style={registration.copy}>
                <Text accessibilityRole="header" style={setupStyles.sheetTitle}>Staff check-in</Text>
                <Text style={setupStyles.sheetSub}>{staffCheckin.session.title}</Text>
              </View>
              <TouchableOpacity accessibilityRole="button" disabled={busy}
                onPress={() => setStaffCheckin(null)} style={setupStyles.sheetCloseBtn}>
                <Text style={setupStyles.sheetCloseText}>Close</Text>
              </TouchableOpacity>
            </View>
            <View style={setupStyles.sheetBody}>
              <Text style={registration.detail}>Confirm the participant’s identity in person.</Text>
              <TextInput accessibilityLabel="Student number or registration email" placeholder="Student number or registration email"
                placeholderTextColor={palette.muted} editable={!busy} autoCapitalize="none" autoCorrect={false} maxLength={254}
                style={theme.input} value={staffCheckin.identity} onChangeText={identity =>
                  setStaffCheckin({ session: staffCheckin.session, identity })} />
              {!!staffCheckin.error && <Text accessibilityRole="alert" style={styles.error}>{staffCheckin.error}</Text>}
              {!!staffCheckin.receipt && <Text accessibilityRole="alert" style={[registration.detail, registration.open]}>
                {staffCheckin.receipt}
              </Text>}
              <SaveSettings title="Record check-in" disabled={busy || !staffCheckin.identity.trim()}
                onPress={() => void recordStaffCheckin()} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>}

      {/* Focused Venue Editor Sheet */}
      {venueEditor && (() => {
        const venue = selected?.venues.find(item => item.id === venueEditor.values.id);
        const total = Number(venueEditor.values.capacity) || 0;
        const studentLimit = Math.max(0, total - otherAllocated);
        const studentSeats = savedRoles.reduce((sum, role) => sum + Number(venueEditor.values[`cap-${role.id}`] || 0), 0);
        const studentId = studentOnly && savedRoles.length === 1 ? savedRoles[0].id : undefined;
        const allStudentSeats = sharedVenueCapacity && studentId && otherAllocated === 0
          && (!venue || venue.role_caps[studentId] === venue.capacity);
        const exceedsCapacity = !allStudentSeats && studentOnly && total > 0 && studentSeats > studentLimit;
        const affected = total > 0
          ? (sessionsByVenue.get(venueEditor.values.id) ?? []).filter(session => session.capacity > total) : [];
        const canResize = !sharedVenueCapacity && venue && studentId && otherAllocated === 0 && studentSeats > 0
          && /^\d{1,9}$/.test(venueEditor.values[`cap-${studentId}`] || '')
          && /^\d{1,9}$/.test(venueEditor.values.capacity)
          && affected.length > 0 && affected.every(session =>
            Object.keys(session.role_caps ?? {}).length === 1 && (session.role_caps[studentId] ?? 0) > 0);
        const studentTarget = Math.min(studentSeats, studentLimit);
        const resize: VenueResize | undefined = canResize ? {
          role_caps: { [studentId]: studentTarget },
          expected_venue: { name: venue.name, capacity: venue.capacity, role_caps: venue.role_caps },
          affected_sessions: Object.fromEntries(affected.map(({ id, capacity, role_caps }) => [id, { capacity, role_caps }])),
        } : undefined;
        const linkedSessions = venue ? (sessionsByVenue.get(venue.id) ?? []) : [];
        const sessionOccupancy = linkedSessions.map(session => {
          const reserved = session.reserved ?? session.reservations?.[0]?.count ?? 0;
          const checkedIn = session.checkins?.[0]?.count ?? 0;
          return { session, reserved, checkedIn, occupied: Math.max(reserved, checkedIn) };
        });
        const belowOccupancy = sharedVenueCapacity && total > 0
          ? sessionOccupancy.find(item => total < item.occupied)
          : undefined;
        const largerSession = affected[0];
        const cannotSave = busy || Boolean(belowOccupancy) || (!resize && (exceedsCapacity || (!sharedVenueCapacity && !!largerSession)));
        const liveAllocated = (allStudentSeats ? total : studentSeats) + otherAllocated;
        const overTotal = total > 0 && liveAllocated > total;

        return (
          <Modal visible transparent animationType="slide" onRequestClose={() => !busy && setEditor(null)}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={setupStyles.sheetBackdrop}>
              <View style={setupStyles.sheetContainer}>
                <View style={setupStyles.sheetHeader}>
                  <View style={registration.copy}>
                    <Text accessibilityRole="header" style={setupStyles.sheetTitle}>{venue ? `Edit ${venue.name}` : 'Add venue'}</Text>
                    <Text style={setupStyles.sheetSub}>Set total seating and role allocations</Text>
                  </View>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close venue editor" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCloseBtn}>
                    <Text style={setupStyles.sheetCloseText}>Close</Text>
                  </TouchableOpacity>
                </View>

                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={setupStyles.sheetBody}>
                  {field('name', 'Venue name')}
                  {field('capacity', 'Total venue capacity', true)}

                  {total > 0 && (
                    <View style={setupStyles.allocPreview}>
                      <View style={registration.quotas}>
                        <Text style={registration.detail}>{liveAllocated.toLocaleString()} allocated</Text>
                        <Text style={[registration.detail, { color: overTotal ? palette.rose.ink : palette.emerald.ink }]}>
                          {overTotal ? `${(liveAllocated - total).toLocaleString()} over limit` : `${Math.max(0, total - liveAllocated).toLocaleString()} unallocated`}
                        </Text>
                      </View>
                      <CapacityMeter used={liveAllocated} total={total} color={overTotal ? palette.rose.ink : palette.violet.ink} />
                    </View>
                  )}

                  {!studentOnly && <SettingsHeading icon={Users} title="Role capacities" />}
                  {!allStudentSeats && savedRoles.map(role => field(`cap-${role.id}`, `${role.name} capacity`, true))}
                  {otherAllocated > 0 && <Text style={registration.detail}>{otherAllocated} seats in existing allocations</Text>}
                  {sharedVenueCapacity && <Text style={registration.detail}>
                    {allStudentSeats ? 'Each session in this venue uses this seat limit for students.' : 'Each session in this venue uses these seat and role limits.'}
                  </Text>}
                  {sharedVenueCapacity && sessionOccupancy.length > 0 && <View style={setupStyles.allocPreview}>
                    <Text style={theme.label}>Linked sessions ({sessionOccupancy.length})</Text>
                    {sessionOccupancy.map(({ session, reserved, checkedIn, occupied }) => {
                      const conflict = total > 0 && total < occupied;
                      return <Text key={session.id} style={conflict ? styles.error : registration.detail}>
                        {session.title} · {reserved.toLocaleString()} reserved · {checkedIn.toLocaleString()} checked in
                        {conflict ? ` (needs at least ${occupied.toLocaleString()})` : ''}
                      </Text>;
                    })}
                  </View>}
                  {belowOccupancy && <Text accessibilityRole="alert" style={styles.error}>
                    Capacity cannot be lower than {belowOccupancy.occupied.toLocaleString()} seats already reserved or checked in for {belowOccupancy.session.title}.
                  </Text>}
                  {studentOnly && total > 0 && !resize && !allStudentSeats && <Text accessibilityRole={exceedsCapacity ? 'alert' : undefined}
                    style={exceedsCapacity ? styles.error : registration.detail}>
                    {exceedsCapacity ? `Student capacity cannot exceed ${studentLimit.toLocaleString()} seats.`
                      : `Up to ${studentLimit.toLocaleString()} seats can be allocated to students.`}
                  </Text>}
                  {resize && <View style={setupStyles.allocPreview}>
                    <Text style={registration.detail}>Saving will set the venue’s Student allocation to {studentTarget.toLocaleString()} seats and lower these session limits.</Text>
                    {affected.map(session => <Text key={session.id} style={registration.detail}>
                      {session.title} · {session.capacity.toLocaleString()} → {total.toLocaleString()} seats
                    </Text>)}
                  </View>}
                  {largerSession && !resize && !sharedVenueCapacity && <Text accessibilityRole="alert" style={styles.error}>
                    In Event schedule, lower {largerSession.title} from {largerSession.capacity.toLocaleString()} to {total.toLocaleString()} seats or fewer before saving this venue.
                  </Text>}
                </ScrollView>

                <View style={setupStyles.sheetFooter}>
                  <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCancelBtn}>
                    <Text style={setupStyles.sheetCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: cannotSave }}
                    style={[setupStyles.sheetSaveBtn, cannotSave && registration.inactive]}
                    disabled={cannotSave} onPress={() => save(allStudentSeats ? {
                      ...venueEditor, values: { ...venueEditor.values, [`cap-${studentId}`]: venueEditor.values.capacity },
                    } : venueEditor, resize)}>
                    <Save color="white" size={17} />
                    <Text style={setupStyles.sheetSaveText}>{resize ? 'Save venue and sessions' : 'Save venue'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </KeyboardAvoidingView>
          </Modal>
        );
      })()}

      {/* Fallback Inline Session Editor (dedicated SessionEditor stack screen is used when navigation is present) */}
      {sessionEditor && (() => {
        const existingSession = selected?.sessions.find(session => session.id === sessionEditor.values.id);
        const checkedInCount = existingSession?.checkins?.[0]?.count ?? 0;
        const advSummary = [
          sessionEditor.values.checkin_opens_at ? `Check-in ${sessionEditor.values.checkin_opens_at.slice(11)}` : 'Check-in at start',
          sessionEditor.values.walkins_open_at ? `Walk-ins ${sessionEditor.values.walkins_open_at.slice(11)}` : 'No walk-ins',
          Number(sessionEditor.values.reserved_students) > 0 ? `${sessionEditor.values.reserved_students} reserved` : null,
          sessionEditor.values.attendance_url ? 'Custom form link' : null,
        ].filter(Boolean).join(' · ');

        return (
          <View style={setupStyles.editor}>
            <View style={setupStyles.sheetHeader}>
              <View style={registration.copy}>
                <Text accessibilityRole="header" style={setupStyles.sheetTitle}>{existingSession ? 'Edit session' : 'New session'}</Text>
                <Text style={setupStyles.sheetSub}>{dayLabel(sessionEditor.values.day)} · Manila time</Text>
              </View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close session editor" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCloseBtn}>
                <Text style={setupStyles.sheetCloseText}>Close</Text>
              </TouchableOpacity>
            </View>

            <View style={setupStyles.sheetBody}>
              {isSetup && <>
                {field('title', 'Session title')}
                <View>
                  <Text style={theme.label}>Venue</Text>
                  <View style={setupStyles.venueChips}>
                    {selected?.venues.map(venue => {
                      const chosen = sessionEditor.values.venue_id === venue.id;
                      return <TouchableOpacity key={venue.id} accessibilityRole="radio" accessibilityState={{ checked: chosen }}
                        disabled={busy} style={[setupStyles.venueChip, chosen && setupStyles.venueChipActive]}
                        onPress={() => !chosen && setEditor({ ...sessionEditor, values: {
                          ...Object.fromEntries(Object.entries(sessionEditor.values).filter(([key]) => !key.startsWith('cap-'))),
                          venue_id: venue.id, capacity: String(venue.capacity),
                          ...capacityValues(Object.fromEntries(savedRoles.filter(role => role.id in venue.role_caps)
                            .map(role => [role.id, venue.role_caps[role.id]]))),
                        } })}>
                        <Text style={[setupStyles.venueChipText, chosen && setupStyles.venueChipTextActive]}>
                          {chosen ? '✓ ' : ''}{venue.name}
                        </Text>
                      </TouchableOpacity>;
                    })}
                  </View>
                </View>
              </>}

              <View style={setupStyles.twoCol}>
                <View style={setupStyles.col}>{dateField('starts_at', 'Session starts', 'time')}</View>
                <View style={setupStyles.col}>{dateField('ends_at', 'Session ends', 'time')}</View>
              </View>

              {isSetup && (
                <View style={setupStyles.allocPreview}>
                  <View style={registration.quotas}>
                    <Text style={theme.label}>{sharedVenueCapacity ? 'Session seating' : 'Session capacity'}</Text>
                    <Text style={registration.detail}>Checked in: {checkedInCount}</Text>
                  </View>
                  {sharedVenueCapacity ? <Text style={registration.detail}>
                    {sessionVenue ? `${sessionVenue.capacity.toLocaleString()} seats from ${sessionVenue.name}` : 'Choose a venue to set the seat limit.'}
                  </Text> : <>
                    {field('capacity', 'Total capacity', true)}
                    {savedRoles.map(role => field(`cap-${role.id}`, `${role.name} capacity`, true))}
                    {otherAllocated > 0 && <Text style={registration.detail}>{otherAllocated} seats in existing allocations</Text>}
                  </>}
                </View>
              )}

              <TouchableOpacity accessibilityRole="button" aria-expanded={showSessionAdvanced}
                onPress={() => setShowSessionAdvanced(value => !value)} style={setupStyles.advancedToggle}>
                <View style={registration.copy}>
                  <Text style={setupStyles.advancedTitle}>Advanced check-in &amp; links</Text>
                  <Text style={setupStyles.advancedSub} numberOfLines={1}>{advSummary}</Text>
                </View>
                <ChevronRight color={palette.muted} size={18} style={showSessionAdvanced ? { transform: [{ rotate: '90deg' }] } : undefined} />
              </TouchableOpacity>

              {showSessionAdvanced && (
                <View style={setupStyles.advancedBody}>
                  <View style={setupStyles.twoCol}>
                    <View style={setupStyles.col}>{dateField('checkin_opens_at', 'Check-in opens', 'time', 'At start')}</View>
                    <View style={setupStyles.col}>{dateField('walkins_open_at', 'Walk-ins open', 'time', 'No walk-ins')}</View>
                  </View>
                  {isSetup && field('reserved_students', 'Seats protected for pre-registered students', true)}
                  {field('attendance_url', 'Attendance form URL (optional)')}
                </View>
              )}
            </View>

            <View style={setupStyles.sheetFooter}>
              <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCancelBtn}>
                <Text style={setupStyles.sheetCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: busy || (sharedVenueCapacity && !sessionVenue) }}
                disabled={busy || (sharedVenueCapacity && !sessionVenue)}
                style={[setupStyles.sheetSaveBtn, (busy || (sharedVenueCapacity && !sessionVenue)) && registration.inactive]}
                onPress={() => save(sessionEditor)}>
                <Save color="white" size={17} />
                <Text style={setupStyles.sheetSaveText}>Save session</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })()}

      {/* Focused Feedback Link Editor Sheet */}
      {feedbackEditor && (
        <Modal visible transparent animationType="slide" onRequestClose={() => !busy && setEditor(null)}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={setupStyles.sheetBackdrop}>
            <View style={setupStyles.sheetContainer}>
              <View style={setupStyles.sheetHeader}>
                <View style={registration.copy}>
                  <Text accessibilityRole="header" style={setupStyles.sheetTitle}>Session feedback</Text>
                  <Text style={setupStyles.sheetSub}>Set or update the feedback form link</Text>
                </View>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close feedback editor" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCloseBtn}>
                  <Text style={setupStyles.sheetCloseText}>Close</Text>
                </TouchableOpacity>
              </View>
              <View style={setupStyles.sheetBody}>
                {field('feedback_url', 'Optional feedback form URL')}
              </View>
              <View style={setupStyles.sheetFooter}>
                <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setEditor(null)} style={setupStyles.sheetCancelBtn}>
                  <Text style={setupStyles.sheetCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" disabled={busy} style={[setupStyles.sheetSaveBtn, busy && registration.inactive]} onPress={() => save(feedbackEditor)}>
                  <Save color="white" size={17} />
                  <Text style={setupStyles.sheetSaveText}>Save feedback link</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {/* Focused Participant Records & Help-Desk Roster Sheet (isolated + virtualized FlatList) */}
      {participants && (activeTab === 'pre-reg' || activeTab === 'event-day') && (
        <ParticipantRosterModal
          participants={participants}
          sessions={selected?.sessions ?? []}
          roles={selected?.roles ?? []}
          busy={busy}
          searching={participantsLoading}
          onLoad={(after, category, sessionId, q, status) => void loadParticipants(after, category, sessionId, q, status)}
          onExport={async (format, chosenFilters) => {
            if (!selected) return;
            try {
              await exportWorkspaceReport(
                selected.event.id,
                'participants',
                format,
                chosenFilters?.sessionId,
                chosenFilters?.category,
                {
                  status: chosenFilters?.status,
                  roleId: chosenFilters?.roleId,
                  section: chosenFilters?.section,
                },
              );
            } catch (cause) {
              const msg = cause instanceof Error ? cause.message : 'Could not export participant records.';
              setError(msg);
              Alert.alert('Export failed', msg);
            }
          }}
          onClose={() => {
            setParticipants(null);
            if (typeof navigation?.setParams === 'function') {
              navigation.setParams({ showParticipants: false });
            }
          }}
        />
      )}

      {datePickerModal}

      <ExportFormatModal
        visible={!!exportPrompt}
        title={
          exportPrompt?.kind === 'participants'
            ? 'Export Participant Records'
            : exportPrompt?.kind === 'attendance'
              ? 'Export Attendance Report'
              : exportPrompt?.kind === 'feedback'
                ? 'Export Feedback Report'
                : exportPrompt?.kind === 'event-evaluation'
                  ? 'Export Event Evaluation'
                  : exportPrompt?.kind === 'student-colleges'
                    ? 'Export Student Colleges'
                    : 'Export Format'
        }
        subtitle={
          exportPrompt?.kind === 'participants'
            ? 'Students are sorted alphabetically with their sections included.'
            : exportPrompt?.kind === 'feedback' || exportPrompt?.kind === 'event-evaluation'
              ? 'Export respondents from a specific session or all sessions.'
              : 'Choose a file format to download and share.'
        }
        contextBadge={
          exportPrompt?.kind !== 'participants'
            && exportPrompt?.kind !== 'feedback'
            && exportPrompt?.kind !== 'event-evaluation'
            && exportPrompt?.sessionId
            ? selected?.sessions.find(s => s.id === exportPrompt.sessionId)?.title
            : undefined
        }
        filterConfig={
          exportPrompt?.kind === 'participants'
            ? {
                sessions: (selected?.sessions ?? []).map(s => ({ id: s.id, title: s.title })),
                roles: (selected?.roles ?? []).map(r => ({ id: r.id, name: r.name })),
                categories: selected?.registration_categories,
                initial: { sessionId: exportPrompt.sessionId },
              }
            : exportPrompt?.kind === 'feedback'
              ? {
                  sessions: (selected?.sessions ?? []).map(s => ({ id: s.id, title: s.title })),
                  initial: { sessionId: exportPrompt.sessionId },
                  showStatus: false,
                  showSection: false,
                  sessionLabel: 'Session',
                  allSessionsLabel: 'All sessions',
                  defaultBadge: 'All sessions',
                }
              : exportPrompt?.kind === 'event-evaluation' && (selected?.evaluation_activities?.length ?? 0) > 0
                ? {
                    sessions: (selected?.evaluation_activities ?? []).map(act => ({ id: act, title: act })),
                    initial: {},
                    showStatus: false,
                    showSection: false,
                    sessionLabel: 'Session / Activity',
                    allSessionsLabel: 'All sessions',
                    defaultBadge: 'All sessions',
                  }
                : undefined
        }
        busy={exportingFormat !== null}
        loadingFormat={exportingFormat}
        onSelect={(format, chosenFilters) => void runExport(format, chosenFilters)}
        onClose={() => { if (!exportingFormat) setExportPrompt(null); }}
      />
  </>;
}
