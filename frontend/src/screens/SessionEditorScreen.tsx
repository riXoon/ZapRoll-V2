import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { ArrowLeft, ChevronRight, Clock, Save } from 'lucide-react-native';
import { eventPalette as palette } from '../components/eventPalette';
import { eventLayout } from '../components/eventLayout';
import { styles as theme } from '../components/eventSettingsStyles';
import { calendarDay, newEventRequestId, workspaceRequest } from '../lib/eventWorkspace';

export type SessionEditorVenue = {
  id: string;
  name: string;
  capacity: number;
  role_caps: Record<string, number>;
};

export type SessionEditorRole = {
  id: string;
  name: string;
};

export type SessionEditorInitial = {
  id?: string;
  day: string;
  title: string;
  venue_id: string;
  capacity: string;
  reserved_students: string;
  attendance_url: string;
  feedback_url: string;
  starts_at: string;
  ends_at: string;
  checkin_opens_at: string;
  walkins_open_at: string;
  role_caps: Record<string, number>;
  checkedInCount?: number;
  reservedCount?: number;
};

export type SessionEditorParams = {
  eventId: string;
  eventName: string;
  isSetup: boolean;
  sharedVenueCapacity: boolean;
  venues: SessionEditorVenue[];
  savedRoles: SessionEditorRole[];
  otherAllocated: number;
  isEditing: boolean;
  initial: SessionEditorInitial;
};

function dayLabel(day: string) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}

function manilaInstant(value: string) {
  const clean = value.trim().replace(' ', 'T');
  return new Date(/([zZ]|[+-]\d\d:?\d\d)$/.test(clean) ? clean : `${clean}+08:00`).toISOString();
}

function parseCount(value: string) {
  return Math.max(0, Number.parseInt(value, 10) || 0);
}

export default function SessionEditorScreen({ route, navigation }: {
  route: { params: SessionEditorParams };
  navigation: { goBack: () => void };
}) {
  const {
    eventId,
    isSetup,
    sharedVenueCapacity,
    venues,
    savedRoles,
    otherAllocated,
    isEditing,
    initial,
  } = route.params;
  const { top, bottom } = useSafeAreaInsets();

  const [values, setValues] = useState<Record<string, string>>(() => ({
    id: initial.id || newEventRequestId(),
    day: initial.day,
    title: initial.title,
    venue_id: initial.venue_id,
    capacity: initial.capacity,
    reserved_students: initial.reserved_students,
    attendance_url: initial.attendance_url,
    feedback_url: initial.feedback_url,
    starts_at: initial.starts_at,
    ends_at: initial.ends_at,
    checkin_opens_at: initial.checkin_opens_at,
    walkins_open_at: initial.walkins_open_at,
    ...Object.fromEntries(
      Object.entries(initial.role_caps || {}).map(([roleId, cap]) => [`cap-${roleId}`, String(cap)]),
    ),
  }));
  const [datePickerKey, setDatePickerKey] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sessionVenue = venues.find(v => v.id === values.venue_id);
  const checkedInCount = initial.checkedInCount ?? 0;
  const reservedCount = initial.reservedCount ?? 0;

  const setField = (key: string, value: string) => {
    setValues(current => ({ ...current, [key]: value }));
  };

  const roleCapsFromValues = () => Object.fromEntries(
    savedRoles
      .filter(role => values[`cap-${role.id}`])
      .map(role => [role.id, parseCount(values[`cap-${role.id}`])]),
  );

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const body: Record<string, unknown> = {
        id: values.id || undefined,
        title: values.title,
        venue_id: values.venue_id,
        ...(!sharedVenueCapacity && { capacity: parseCount(values.capacity), role_caps: roleCapsFromValues() }),
        starts_at: manilaInstant(values.starts_at),
        ends_at: manilaInstant(values.ends_at),
        checkin_opens_at: manilaInstant(values.checkin_opens_at || values.starts_at),
        walkins_open_at: manilaInstant(values.walkins_open_at || values.ends_at),
        reserved_students: parseCount(values.reserved_students),
        attendance_url: values.attendance_url,
        feedback_url: values.feedback_url,
      };
      await workspaceRequest(`/${eventId}/actions/session`, body);
      navigation.goBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save session.');
    } finally {
      setBusy(false);
    }
  };

  const pickedValue = datePickerKey ? values[datePickerKey] : undefined;
  const initialDate = pickedValue
    ? new Date(pickedValue.includes(' ') ? pickedValue.replace(' ', 'T') : `${pickedValue}T12:00:00`)
    : new Date(`${values.day}T08:00:00`);

  const advSummary = [
    values.checkin_opens_at ? `Check-in ${values.checkin_opens_at.slice(11)}` : 'Check-in at start',
    values.walkins_open_at ? `Walk-ins ${values.walkins_open_at.slice(11)}` : 'No walk-ins',
    Number(values.reserved_students) > 0 ? `${values.reserved_students} reserved` : null,
    values.attendance_url ? 'Custom form link' : null,
  ].filter(Boolean).join(' · ');

  const renderField = (key: string, label: string, numeric = false) => (
    <View key={key} style={theme.inputGroup}>
      <Text style={theme.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={theme.input}
        editable={!busy}
        keyboardType={numeric ? 'number-pad' : 'default'}
        value={values[key] || ''}
        onChangeText={text => setField(key, text)}
      />
    </View>
  );

  const renderTimeField = (key: string, label: string, emptyLabel?: string) => {
    const value = values[key];
    const display = value?.startsWith(values.day + ' ') ? value.slice(11) : value;
    return (
      <View style={theme.inputGroup}>
        <Text style={theme.label}>{label}</Text>
        <TouchableOpacity
          style={[theme.input, styles.dateInput]}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityValue={{ text: display || emptyLabel || 'Unset' }}
          onPress={() => setDatePickerKey(key)}
        >
          <Clock size={17} color={palette.blue.ink} />
          <Text style={[styles.dateValue, { color: display ? palette.text : '#94a3b8' }]}>
            {display || emptyLabel || 'Select Time'}
          </Text>
          <ChevronRight size={16} color={palette.secondary} />
        </TouchableOpacity>
      </View>
    );
  };

  const cannotSave = busy || (sharedVenueCapacity && !sessionVenue);

  return (
    <View style={[styles.page, { paddingTop: top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          disabled={busy}
          onPress={() => navigation.goBack()}
          style={eventLayout.iconButton}
        >
          <ArrowLeft size={20} color={palette.text} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.title}>
            {isEditing ? 'Edit session' : 'New session'}
          </Text>
          <Text style={styles.subtitle}>{dayLabel(values.day)} · Manila time</Text>
        </View>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.grow}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[eventLayout.frame, styles.body]}
        >
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          {busy && <ActivityIndicator color="#60a5fa" />}

          {isSetup && (
            <>
              {renderField('title', 'Session title')}
              <View style={styles.section}>
                <Text style={theme.label}>Venue</Text>
                <View style={styles.venueChips}>
                  {venues.map(venue => {
                    const chosen = values.venue_id === venue.id;
                    return (
                      <TouchableOpacity
                        key={venue.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: chosen }}
                        disabled={busy}
                        style={[styles.venueChip, chosen && styles.venueChipActive]}
                        onPress={() => {
                          if (chosen) return;
                          setValues(current => ({
                            ...Object.fromEntries(Object.entries(current).filter(([k]) => !k.startsWith('cap-'))),
                            venue_id: venue.id,
                            capacity: String(venue.capacity),
                            ...Object.fromEntries(
                              savedRoles
                                .filter(role => role.id in venue.role_caps)
                                .map(role => [`cap-${role.id}`, String(venue.role_caps[role.id])]),
                            ),
                          }));
                        }}
                      >
                        <Text style={[styles.venueChipText, chosen && styles.venueChipTextActive]}>
                          {chosen ? '✓ ' : ''}{venue.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </>
          )}

          <View style={styles.twoCol}>
            <View style={styles.col}>{renderTimeField('starts_at', 'Session starts')}</View>
            <View style={styles.col}>{renderTimeField('ends_at', 'Session ends')}</View>
          </View>

          {isSetup && (
            <View style={styles.allocPreview}>
              <View style={styles.quotas}>
                <Text style={theme.label}>{sharedVenueCapacity ? 'Session seating' : 'Session capacity'}</Text>
                <Text style={styles.detail}>
                  {reservedCount > 0 ? `Reserved: ${reservedCount} · ` : ''}Checked in: {checkedInCount}
                </Text>
              </View>
              {sharedVenueCapacity ? (
                <Text style={styles.detail}>
                  {sessionVenue
                    ? `${sessionVenue.capacity.toLocaleString()} seats from ${sessionVenue.name}`
                    : 'Choose a venue to set the seat limit.'}
                </Text>
              ) : (
                <>
                  {renderField('capacity', 'Total capacity', true)}
                  {savedRoles.map(role => renderField(`cap-${role.id}`, `${role.name} capacity`, true))}
                  {otherAllocated > 0 && (
                    <Text style={styles.detail}>{otherAllocated} seats in existing allocations</Text>
                  )}
                </>
              )}
            </View>
          )}

          <TouchableOpacity
            accessibilityRole="button"
            aria-expanded={showAdvanced}
            onPress={() => setShowAdvanced(value => !value)}
            style={styles.advancedToggle}
          >
            <View style={styles.headerCopy}>
              <Text style={styles.advancedTitle}>Advanced check-in &amp; links</Text>
              <Text style={styles.advancedSub} numberOfLines={1}>{advSummary}</Text>
            </View>
            <ChevronRight
              color={palette.muted}
              size={18}
              style={showAdvanced ? { transform: [{ rotate: '90deg' }] } : undefined}
            />
          </TouchableOpacity>

          {showAdvanced && (
            <View style={styles.advancedBody}>
              <View style={styles.twoCol}>
                <View style={styles.col}>{renderTimeField('checkin_opens_at', 'Check-in opens', 'At start')}</View>
                <View style={styles.col}>{renderTimeField('walkins_open_at', 'Walk-ins open', 'No walk-ins')}</View>
              </View>
              {isSetup && renderField('reserved_students', 'Seats protected for pre-registered students', true)}
              {renderField('attendance_url', 'Attendance form URL (optional)')}
            </View>
          )}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: Math.max(bottom, 16) }]}>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={busy}
            onPress={() => navigation.goBack()}
            style={styles.cancelBtn}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: cannotSave }}
            disabled={cannotSave}
            style={[styles.saveBtn, cannotSave && styles.inactive]}
            onPress={() => void handleSave()}
          >
            <Save color="white" size={17} />
            <Text style={styles.saveText}>Save session</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <DateTimePickerModal
        themeVariant="dark"
        isVisible={Boolean(datePickerKey)}
        mode="time"
        date={initialDate}
        onCancel={() => setDatePickerKey(null)}
        onConfirm={date => {
          if (!datePickerKey) return;
          const key = datePickerKey;
          setDatePickerKey(null);
          const time = [date.getHours(), date.getMinutes()].map(v => String(v).padStart(2, '0')).join(':');
          const day = (values[key] || values.day || calendarDay(date)).slice(0, 10);
          setField(key, `${day} ${time}`);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.canvas },
  grow: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: palette.edge,
    backgroundColor: palette.surface,
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { color: palette.text, fontSize: 19, fontWeight: '700' },
  subtitle: { color: palette.muted, fontSize: 13 },
  body: { padding: 16, gap: 14, paddingBottom: 32 },
  error: { color: '#fca5a5', paddingVertical: 6, fontSize: 14 },
  section: { gap: 8 },
  venueChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  venueChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.edge,
    backgroundColor: palette.surface,
    justifyContent: 'center',
  },
  venueChipActive: { borderColor: palette.blue.edge, backgroundColor: palette.blue.surface },
  venueChipText: { color: palette.secondary, fontSize: 14, fontWeight: '600' },
  venueChipTextActive: { color: palette.blue.ink, fontWeight: '700' },
  twoCol: { flexDirection: 'row', gap: 10 },
  col: { flex: 1 },
  dateInput: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateValue: { flex: 1, fontSize: 15 },
  allocPreview: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  quotas: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  detail: { color: palette.muted, fontSize: 13 },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
  },
  advancedTitle: { color: palette.text, fontSize: 14, fontWeight: '700' },
  advancedSub: { color: palette.muted, fontSize: 12 },
  advancedBody: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
    gap: 12,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: palette.edge,
    backgroundColor: palette.surface,
  },
  cancelBtn: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.edge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: palette.secondary, fontSize: 15, fontWeight: '600' },
  saveBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: palette.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  saveText: { color: 'white', fontSize: 15, fontWeight: '700' },
  inactive: { opacity: 0.45 },
});
