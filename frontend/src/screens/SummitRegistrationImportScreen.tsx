import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArrowLeft, ExternalLink, FileSpreadsheet } from 'lucide-react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { eventLayout } from '../components/eventLayout';
import { eventPalette as palette } from '../components/eventPalette';
import { summitWorkbookMime, workspaceRequest, workspaceWorkbookRequest } from '../lib/eventWorkspace';

type ImportParams = { eventId: string; eventName: string; timeZone: string; registrationUrl: string };
type Props = NativeStackScreenProps<{ SummitRegistrationImport: ImportParams }, 'SummitRegistrationImport'>;
type RowStatus = 'ready' | 'correction' | 'skip' | 'review';
type PreviewFilter = RowStatus | 'all' | 'applied';
type ImportRow = {
  rowNumber: number; fullName: string; category: string; status: RowStatus; notes: string[]; sessions?: string[];
};
type ImportResult = {
  rows: ImportRow[];
  totals: Record<RowStatus, number>;
  previewToken: string;
  applied: number;
  appliedRows: number[];
  appliedAt: string | null;
};

const statuses = {
  ready: { label: 'Ready to import', ink: palette.emerald.ink },
  correction: { label: 'Correction', ink: palette.violet.ink },
  skip: { label: 'Already listed', ink: palette.muted },
  review: { label: 'Needs review', ink: palette.amber.ink },
  applied: { label: 'Applied', ink: palette.emerald.ink },
};
const previewFilters: PreviewFilter[] = ['all', 'ready', 'correction', 'skip', 'review'];
const resultFilters: PreviewFilter[] = ['all', 'applied', 'correction', 'skip', 'review'];
const reviewReasons: Record<string, string> = {
  invalid_name: 'Enter a valid full name.',
  email_mismatch: 'The two email columns disagree.',
  invalid_email: 'Enter a valid email address.',
  invalid_timestamp: 'The submission timestamp could not be read.',
  missing_category: 'Choose a participant category.',
  invalid_student_number: 'Check that the student number is valid and stored as text.',
  contact_number_not_text: 'Store the contact number as text to keep any leading zeros.',
  invalid_session_choice: 'A selected session is missing or could not be matched.',
  privacy_declined: 'The participant declined the privacy notice.',
  privacy_unrecognized: 'The privacy response could not be recognized.',
  conflicting_workbook_rows: 'Multiple responses for this participant have different details.',
  duplicate_workbook_row: 'The workbook already contains this response.',
  role_unavailable: 'The participant role is missing from the event setup.',
  overlapping_sessions: 'The selected sessions overlap.',
  identity_conflict: 'The response does not match the existing participant details.',
  existing_walk_in: 'This participant is already recorded as a walk-in.',
  existing_registration_differs: 'The existing registration has a different session roster.',
  cannot_remove_checked_in_session: 'This correction would remove a session the participant already attended.',
  registration_quota_full: 'The participant role has reached its registration quota.',
  session_full: 'At least one of the selected sessions is full.',
};
const maxWorkbookBytes = 3 * 1024 * 1024;
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = (clean.length * 3) / 4 - padding;
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_CHARS.indexOf(clean[i]);
    const b = BASE64_CHARS.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < byteLength) bytes[offset++] = (triple >> 16) & 255;
    if (offset < byteLength) bytes[offset++] = (triple >> 8) & 255;
    if (offset < byteLength) bytes[offset++] = triple & 255;
  }
  return bytes.buffer;
}

function readUriViaXhr(uri: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', uri, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      if (xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0) {
        resolve(xhr.response);
      } else {
        reject(new Error('Could not read the selected workbook.'));
      }
    };
    xhr.onerror = () => reject(new Error('Could not read the selected workbook.'));
    xhr.send();
  });
}

async function readPickedWorkbookBytes(asset: DocumentPicker.DocumentPickerAsset, localFile: File | null): Promise<ArrayBuffer> {
  if (asset.file) return await asset.file.arrayBuffer();
  try {
    const b64 = await LegacyFileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
    if (b64) return base64ToArrayBuffer(b64);
  } catch {
    // Fall back to XHR / File API if legacy FileSystem cannot read this URI.
  }
  try {
    return await readUriViaXhr(asset.uri);
  } catch {
    // Final fallback to expo-file-system File API.
  }
  if (localFile) return await localFile.arrayBuffer();
  throw new Error('Could not read the selected workbook.');
}

function Button({ label, onPress, disabled, primary }: {
  label: string; onPress: () => void; disabled?: boolean; primary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={[styles.button, primary && styles.primary, disabled && styles.disabled]}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}

export default function SummitRegistrationImportScreen({ route, navigation }: Props) {
  const { eventId, eventName, timeZone: eventTimeZone, registrationUrl } = route.params;
  const path = `/${eventId}/registration-import`;
  const [timeZone, setTimeZone] = useState(eventTimeZone);
  const [workbook, setWorkbook] = useState<{ name: string; bytes: ArrayBuffer } | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [approved, setApproved] = useState<number[]>([]);
  const [filter, setFilter] = useState<PreviewFilter>('all');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'reading' | 'preview' | 'apply' | null>(null);
  const [error, setError] = useState('');
  const [lastImportedAt, setLastImportedAt] = useState<string | null>();
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const inFlight = useRef(false);
  const pickerVersion = useRef(0);

  useEffect(() => {
    let active = true;
    workspaceRequest<{ lastImportedAt: string | null }>(path).then(history => {
      if (active) setLastImportedAt(current => current ?? history.lastImportedAt);
    }).catch(() => { if (active) setHistoryUnavailable(true); });
    return () => { active = false; };
  }, [path]);

  async function perform(operation: NonNullable<typeof busy>, task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(operation);
    setError('');
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request failed. Try again.');
    } finally {
      setBusy(null);
      inFlight.current = false;
    }
  }

  function clearPreview() {
    setPreview(null);
    setResult(null);
    setApproved([]);
    setFilter('all');
    setConfirming(false);
  }

  async function chooseWorkbook() {
    if (inFlight.current) return;
    setError('');
    const request = ++pickerVersion.current;
    try {
      const selection = await DocumentPicker.getDocumentAsync({
        type: [summitWorkbookMime, 'application/octet-stream', '*/*'],
        // On Android in Expo Go, copyToCacheDirectory: true writes outside ExperienceData/ where FileSystem blocks reads.
        // Keeping copyToCacheDirectory: false on Android returns a readable content:// URI via ContentResolver.
        copyToCacheDirectory: Platform.OS === 'ios',
        base64: false,
      });
      if (request !== pickerVersion.current || selection.canceled) return;
      const asset = selection.assets[0];
      await perform('reading', async () => {
        const localFile = asset.file ? null : new File(asset.uri);
        try {
          if (!/\.xlsx$/i.test(asset.name)) throw new Error('Choose an Excel .xlsx workbook.');
          if ((asset.size ?? asset.file?.size ?? 0) > maxWorkbookBytes) {
            throw new Error('Choose an Excel workbook of 3 MB or less.');
          }
          const bytes = await readPickedWorkbookBytes(asset, localFile);
          if (!bytes?.byteLength) throw new Error('The selected workbook is empty.');
          if (bytes.byteLength > maxWorkbookBytes) throw new Error('Choose an Excel workbook of 3 MB or less.');
          setWorkbook({ name: asset.name, bytes });
          clearPreview();
        } finally {
          if (localFile?.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/'))) {
            try { localFile.delete(); } catch { /* The system may already have cleared the cache. */ }
          }
        }
      });
    } catch {
      if (request === pickerVersion.current) setError('Could not open the file picker. Try again.');
    }
  }

  const query = `?timeZone=${encodeURIComponent(timeZone.trim())}`;
  const previewWorkbook = () => perform('preview', async () => {
    if (!workbook) return;
    const data = await workspaceWorkbookRequest<ImportResult>(`${path}/preview${query}`, workbook.bytes);
    clearPreview();
    setPreview(data);
  });
  const applyWorkbook = () => perform('apply', async () => {
    if (!workbook || !preview) return;
    const data = await workspaceWorkbookRequest<ImportResult>(`${path}/apply${query}`, workbook.bytes, {
      'X-ZapRoll-Import-Preview': preview.previewToken,
      ...(approved.length && { 'X-ZapRoll-Import-Corrections': approved.join(',') }),
    });
    setResult(data);
    setFilter('all');
    setConfirming(false);
    if (data.appliedAt) {
      setLastImportedAt(data.appliedAt);
      setHistoryUnavailable(false);
    }
  });

  const view = result ?? preview;
  const applyCount = (preview?.totals.ready ?? 0) + approved.length;
  const appliedRows = new Set(result?.appliedRows ?? []);
  const previewRows = view?.rows.map(row => ({
    ...row, displayStatus: appliedRows.has(row.rowNumber) ? 'applied' as const : row.status,
  })) ?? [];
  const rows = previewRows.filter(row => filter === 'all' || row.displayStatus === filter);
  const lastImport = lastImportedAt ? new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: eventTimeZone,
  }).format(new Date(lastImportedAt)) : historyUnavailable ? 'Import history unavailable' :
    lastImportedAt === null ? 'No successful imports yet' : 'Loading import history…';

  const header = <View style={styles.header}>
    <Pressable accessibilityRole="link" style={styles.link}
      onPress={() => void Linking.openURL(registrationUrl).catch(() => setError('Could not open the Google Form.'))}>
      <ExternalLink color={palette.blue.ink} size={18} />
      <Text style={styles.linkText}>Open Google Form</Text>
    </Pressable>
    <View style={[eventLayout.panel, styles.panel]}>
      <Text style={styles.label}>Last successful import</Text>
      <Text style={eventLayout.body}>{lastImport}</Text>
      <View style={styles.file}>
        <FileSpreadsheet color={palette.emerald.ink} size={21} />
        <Text style={styles.fileName}>{workbook?.name ?? 'Google Forms Excel export'}</Text>
      </View>
      <Button label={workbook ? 'Choose another workbook' : 'Choose Excel workbook'} disabled={!!busy}
        primary={!workbook} onPress={() => void chooseWorkbook()} />
      <Text style={styles.label}>Response sheet time zone</Text>
      <TextInput accessibilityLabel="Response sheet time zone" editable={!busy} value={timeZone}
        autoCapitalize="none" autoCorrect={false} autoComplete="off" style={styles.input}
        placeholder="Asia/Manila" placeholderTextColor={palette.muted} onChangeText={value => {
          setTimeZone(value);
          setError('');
          clearPreview();
        }} />
      <Text style={eventLayout.body}>Use the time zone set in the Google response sheet.</Text>
      {workbook && <Button label={preview ? 'Preview again' : 'Preview workbook'} disabled={!!busy || !timeZone.trim()}
        primary={!preview} onPress={() => void previewWorkbook()} />}
    </View>
    {busy && <View style={styles.activity}>
      <ActivityIndicator color={palette.blue.ink} />
      <Text accessibilityLiveRegion="polite" style={eventLayout.body}>
        {busy === 'reading' ? 'Reading workbook…' : busy === 'preview' ? 'Checking responses…' : 'Applying import…'}
      </Text>
    </View>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {!!view && <>
      <Text accessibilityRole="header" style={eventLayout.sectionTitle}>{result ? 'Import results' : 'Preview results'}</Text>
      {!!result && <Text accessibilityRole="alert" style={styles.success}>
        {result.applied === 1 ? '1 response applied' : `${result.applied} responses applied`}
      </Text>}
      <View style={styles.filters} accessibilityRole="tablist" accessibilityLabel="Filter preview rows">
        {(result ? resultFilters : previewFilters).map(status => <Pressable key={status} accessibilityRole="tab"
          accessibilityState={{ selected: filter === status }} onPress={() => setFilter(status)}
          style={[styles.filter, filter === status && styles.selected]}>
          <Text style={eventLayout.body}>{status === 'all' ? 'All' : statuses[status].label}
            {' · '}{status === 'all' ? previewRows.length : previewRows.filter(row => row.displayStatus === status).length}</Text>
        </Pressable>)}
      </View>
    </>}
  </View>;

  return <SafeAreaView style={styles.screen}>
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[eventLayout.frame, eventLayout.detailHeader]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to registration" onPress={navigation.goBack}
          disabled={busy === 'apply'} style={eventLayout.iconButton}>
          <ArrowLeft color={palette.text} size={21} />
        </Pressable>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={eventLayout.detailTitle}>Import responses</Text>
          <Text style={eventLayout.body}>{eventName}</Text>
        </View>
      </View>
      <FlatList data={rows} keyExtractor={row => String(row.rowNumber)} ListHeaderComponent={header}
        style={styles.list} contentContainerStyle={[eventLayout.frame, styles.listContent]} keyboardShouldPersistTaps="handled"
        ListEmptyComponent={view ? <Text style={eventLayout.body}>No responses to show.</Text> : null}
        renderItem={({ item }) => {
          const status = statuses[item.displayStatus];
          const checked = approved.includes(item.rowNumber);
          return <View style={[eventLayout.panel, styles.panel, styles.row]}>
            <Text style={[styles.status, { color: status.ink }]}>{status.label} · Row {item.rowNumber}</Text>
            <Text style={styles.label}>{item.fullName || 'Unnamed response'}</Text>
            <Text style={eventLayout.body}>{item.category}</Text>
            {!!item.sessions?.length && <Text style={eventLayout.body}>{item.sessions.join(' · ')}</Text>}
            {item.notes.map(note => <Text key={note} style={eventLayout.body}>{reviewReasons[note] ?? 'Review this row in the workbook.'}</Text>)}
            {item.status === 'correction' && !result && <Pressable accessibilityRole="checkbox"
              accessibilityLabel={`Approve correction for row ${item.rowNumber}`}
              accessibilityState={{ checked, disabled: !!busy || confirming }} disabled={!!busy || confirming}
              onPress={() => setApproved(current => checked
                ? current.filter(number => number !== item.rowNumber) : [...current, item.rowNumber])}
              style={[styles.button, checked && styles.selected]}>
              <Text style={styles.buttonText}>{checked ? 'Correction approved' : 'Approve correction'}</Text>
            </Pressable>}
          </View>;
        }} />
      {!!preview && !result && <View style={[eventLayout.frame, styles.footer]}>
        {confirming ? <>
          <Text style={eventLayout.body}>{applyCount} {applyCount === 1 ? 'response' : 'responses'} will be applied to {eventName}.</Text>
          <View style={styles.footerActions}>
            <Button label="Cancel" disabled={!!busy} onPress={() => setConfirming(false)} />
            <Button label="Confirm import" primary disabled={!!busy} onPress={() => void applyWorkbook()} />
          </View>
        </> : <Button label={applyCount === 1 ? 'Import 1 response' : `Import ${applyCount} responses`}
          primary disabled={!applyCount || !!busy} onPress={() => setConfirming(true)} />}
      </View>}
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.canvas },
  heading: { flex: 1, gap: 2 },
  list: { flex: 1 },
  listContent: { paddingBottom: 24 },
  header: { gap: 14, marginBottom: 12 },
  panel: { padding: 16, gap: 8 },
  row: { marginBottom: 10 },
  label: { color: palette.text, fontSize: 15, fontWeight: '600' },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  fileName: { flex: 1, color: palette.text, fontSize: 15, fontWeight: '600' },
  input: {
    minHeight: 48, color: palette.text, backgroundColor: palette.canvas, borderColor: palette.edge,
    borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontSize: 16,
  },
  button: {
    minHeight: 48, borderRadius: 12, borderColor: palette.edge, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8,
  },
  buttonText: { color: palette.text, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  primary: { backgroundColor: palette.primary, borderColor: palette.primary },
  disabled: { opacity: 0.45 },
  link: { minHeight: 48, gap: 8, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  linkText: { color: palette.blue.ink, fontSize: 15, fontWeight: '600' },
  activity: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  error: { color: palette.rose.ink, fontSize: 15 },
  success: { color: palette.emerald.ink, fontSize: 16, fontWeight: '600' },
  status: { fontSize: 14, fontWeight: '600' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: {
    minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 10,
    borderWidth: 1, borderColor: palette.edge, backgroundColor: palette.surface,
  },
  selected: { borderColor: palette.blue.edge, backgroundColor: palette.blue.surface },
  footer: { paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.edge, gap: 8 },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
