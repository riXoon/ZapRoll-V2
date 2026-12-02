import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react-native';
import { eventPalette as palette } from './eventPalette';
import type { ParticipantExportFilters, ParticipantExportStatus } from '../lib/eventWorkspace';

export interface ExportFilterConfig {
  sessions?: Array<{ id: string; title: string }>;
  roles?: Array<{ id: string; name: string }>;
  categories?: string[];
  initial?: ParticipantExportFilters;
  showStatus?: boolean;
  showSection?: boolean;
  sessionLabel?: string;
  allSessionsLabel?: string;
  defaultBadge?: string;
}

export interface ExportFormatModalProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  contextBadge?: string;
  busy?: boolean;
  /** The specific format currently being generated, to display live loading feedback. */
  loadingFormat?: 'xlsx' | 'pdf' | null;
  /** Optional interactive filter controls (status, session, category/role, section). */
  filterConfig?: ExportFilterConfig;
  /** Render as an absolute overlay instead of a native Modal. */
  inline?: boolean;
  onSelect: (format: 'xlsx' | 'pdf', filters?: ParticipantExportFilters) => void;
  onClose: () => void;
}

const STATUS_OPTIONS: Array<{ value: ParticipantExportStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'checked-in', label: 'Checked in' },
  { value: 'pre-reg', label: 'Pre-registered' },
  { value: 'walk-in', label: 'Walk-in' },
];

export function ExportFormatModal({
  visible,
  title = 'Export Report',
  subtitle = 'Choose a file format to download and share.',
  contextBadge,
  busy = false,
  loadingFormat = null,
  filterConfig,
  inline = false,
  onSelect,
  onClose,
}: ExportFormatModalProps) {
  const [status, setStatus] = useState<ParticipantExportStatus>('all');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [roleId, setRoleId] = useState<string | undefined>(undefined);
  const [section, setSection] = useState('');

  useEffect(() => {
    if (!visible) return;
    setStatus(filterConfig?.initial?.status || 'all');
    setSessionId(filterConfig?.initial?.sessionId);
    setCategory(filterConfig?.initial?.category);
    setRoleId(filterConfig?.initial?.roleId);
    setSection(filterConfig?.initial?.section || '');
  }, [
    visible,
    filterConfig?.initial?.status,
    filterConfig?.initial?.sessionId,
    filterConfig?.initial?.category,
    filterConfig?.initial?.roleId,
    filterConfig?.initial?.section,
  ]);

  const isExporting = busy || loadingFormat !== null;
  const excelLoading = loadingFormat === 'xlsx' || (busy && !loadingFormat);
  const pdfLoading = loadingFormat === 'pdf';
  const statusLabel =
    loadingFormat === 'pdf'
      ? 'Generating PDF report…'
      : 'Preparing Excel workbook…';

  const sessions = filterConfig?.sessions ?? [];
  const categories = filterConfig?.categories ?? [];
  const roles = filterConfig?.roles ?? [];
  const showStatus = filterConfig?.showStatus !== false;
  const showSection = filterConfig?.showSection !== false;
  const sessionLabel = filterConfig?.sessionLabel || 'Session';
  const allSessionsLabel = filterConfig?.allSessionsLabel || 'All sessions';
  const defaultBadge = filterConfig?.defaultBadge || 'All participant records';
  const sessionOnlyMode = Boolean(
    filterConfig && !showStatus && !showSection && categories.length === 0 && roles.length <= 1,
  );

  const activeFilters: ParticipantExportFilters | undefined = filterConfig
    ? {
        ...(showStatus ? { status } : {}),
        sessionId,
        category,
        roleId,
        ...(showSection ? { section: section.trim() || undefined } : {}),
      }
    : undefined;

  const hasActiveFilter = Boolean(
    filterConfig && ((showStatus && status !== 'all') || sessionId || category || roleId || (showSection && section.trim())),
  );

  const computedBadge = (() => {
    if (!filterConfig) return contextBadge;
    const parts: string[] = [];
    const statusText = STATUS_OPTIONS.find(o => o.value === status)?.label;
    if (showStatus && status !== 'all' && statusText) parts.push(statusText);
    if (sessionId) {
      const s = sessions.find(item => item.id === sessionId);
      if (s) parts.push(s.title);
    }
    if (category) parts.push(category);
    if (roleId) {
      const r = roles.find(item => item.id === roleId);
      if (r) parts.push(r.name);
    }
    if (showSection && section.trim()) parts.push(`Section: ${section.trim()}`);
    return parts.length ? parts.join(' · ') : defaultBadge;
  })();

  const resetFilters = () => {
    setStatus('all');
    setSessionId(undefined);
    setCategory(undefined);
    setRoleId(undefined);
    setSection('');
  };

  const content = visible ? (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.backdrop, inline && styles.inlineBackdrop]}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => { if (!isExporting) onClose(); }}
        accessibilityLabel="Dismiss export modal"
      />
      <View style={styles.card} accessibilityViewIsModal>
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIcon}>
              <Download size={18} color={palette.blue.ink} />
            </View>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title} numberOfLines={1}>{title}</Text>
              <Text style={styles.subtitle}>{subtitle}</Text>
            </View>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close export modal"
            disabled={isExporting}
            onPress={onClose}
            style={[styles.closeBtn, isExporting && styles.disabled]}
          >
            <X size={18} color={palette.muted} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {!!computedBadge && (
            <View style={styles.badgeRow}>
              <View style={styles.badge}>
                <Text style={styles.badgeText} numberOfLines={2}>{computedBadge}</Text>
              </View>
              {hasActiveFilter && !isExporting && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Reset export filters"
                  onPress={resetFilters}
                  style={styles.resetBtn}
                >
                  <Text style={styles.resetText}>Reset</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {filterConfig && (
            <View style={[styles.filterSection, isExporting && styles.disabled]}>
              {showStatus && (
                <>
                  <Text style={styles.filterLabel}>Attendance status</Text>
                  <View style={styles.chipWrap}>
                    {STATUS_OPTIONS.map(opt => {
                      const active = status === opt.value;
                      return (
                        <TouchableOpacity
                          key={opt.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          disabled={isExporting}
                          onPress={() => setStatus(opt.value)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              {sessions.length > 0 && (
                <>
                  <Text style={styles.filterLabel}>{sessionLabel}</Text>
                  {sessionOnlyMode ? (
                    <ScrollView
                      nestedScrollEnabled
                      style={styles.sessionList}
                      contentContainerStyle={styles.sessionListContent}
                    >
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected: !sessionId }}
                        disabled={isExporting}
                        onPress={() => setSessionId(undefined)}
                        style={[styles.sessionRow, !sessionId && styles.sessionRowActive]}
                      >
                        <View style={[styles.radioDot, !sessionId && styles.radioDotActive]} />
                        <Text style={[styles.sessionRowText, !sessionId && styles.sessionRowTextActive]}>
                          {allSessionsLabel}
                        </Text>
                      </TouchableOpacity>
                      {sessions.map(s => {
                        const active = sessionId === s.id;
                        return (
                          <TouchableOpacity
                            key={s.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            disabled={isExporting}
                            onPress={() => setSessionId(active ? undefined : s.id)}
                            style={[styles.sessionRow, active && styles.sessionRowActive]}
                          >
                            <View style={[styles.radioDot, active && styles.radioDotActive]} />
                            <Text style={[styles.sessionRowText, active && styles.sessionRowTextActive]} numberOfLines={2}>
                              {s.title}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  ) : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.chipRow}
                    >
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected: !sessionId }}
                        disabled={isExporting}
                        onPress={() => setSessionId(undefined)}
                        style={[styles.chip, !sessionId && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, !sessionId && styles.chipTextActive]}>
                          {allSessionsLabel}
                        </Text>
                      </TouchableOpacity>
                      {sessions.map(s => {
                        const active = sessionId === s.id;
                        return (
                          <TouchableOpacity
                            key={s.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            disabled={isExporting}
                            onPress={() => setSessionId(active ? undefined : s.id)}
                            style={[styles.chip, active && styles.chipActive]}
                          >
                            <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                              {s.title}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}
                </>
              )}

              {categories.length > 0 && (
                <>
                  <Text style={styles.filterLabel}>Participant category</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chipRow}
                  >
                    <TouchableOpacity
                      accessibilityRole="button"
                      disabled={isExporting}
                      onPress={() => setCategory(undefined)}
                      style={[styles.chip, !category && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, !category && styles.chipTextActive]}>
                        All categories
                      </Text>
                    </TouchableOpacity>
                    {categories.map(cat => {
                      const active = category === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          accessibilityRole="button"
                          disabled={isExporting}
                          onPress={() => setCategory(active ? undefined : cat)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                            {cat}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {categories.length === 0 && roles.length > 1 && (
                <>
                  <Text style={styles.filterLabel}>Role</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chipRow}
                  >
                    <TouchableOpacity
                      accessibilityRole="button"
                      disabled={isExporting}
                      onPress={() => setRoleId(undefined)}
                      style={[styles.chip, !roleId && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, !roleId && styles.chipTextActive]}>
                        All roles
                      </Text>
                    </TouchableOpacity>
                    {roles.map(r => {
                      const active = roleId === r.id;
                      return (
                        <TouchableOpacity
                          key={r.id}
                          accessibilityRole="button"
                          disabled={isExporting}
                          onPress={() => setRoleId(active ? undefined : r.id)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                            {r.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {showSection && (
                <>
                  <Text style={styles.filterLabel}>Section (optional)</Text>
                  <View style={styles.sectionInputWrap}>
                    <TextInput
                      accessibilityLabel="Filter by section"
                      editable={!isExporting}
                      value={section}
                      onChangeText={setSection}
                      placeholder="e.g. SBIT-4F, BSCS-3A"
                      placeholderTextColor={palette.muted}
                      autoCapitalize="characters"
                      style={styles.sectionInput}
                    />
                    {!!section && !isExporting && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel="Clear section filter"
                        onPress={() => setSection('')}
                        style={styles.clearInputBtn}
                      >
                        <X size={14} color={palette.muted} />
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              )}
            </View>
          )}

          {isExporting && (
            <View style={styles.loadingBanner} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={palette.blue.ink} />
              <View style={styles.loadingTextWrap}>
                <Text style={styles.loadingTitle}>{statusLabel}</Text>
                <Text style={styles.loadingSub}>Fetching records and preparing your file…</Text>
              </View>
            </View>
          )}

          <View style={styles.options}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Excel (.xlsx)"
              disabled={isExporting}
              activeOpacity={0.8}
              onPress={() => onSelect('xlsx', activeFilters)}
              style={[
                styles.optionCard,
                styles.excelCard,
                excelLoading && styles.excelCardActive,
                isExporting && !excelLoading && styles.disabled,
              ]}
            >
              <View style={[styles.optionIcon, styles.excelIcon]}>
                <FileSpreadsheet size={22} color={palette.emerald.ink} />
              </View>
              <View style={styles.optionBody}>
                <View style={styles.optionTitleRow}>
                  <Text style={styles.optionTitle}>Excel (.xlsx)</Text>
                  <View style={styles.recommendedPill}>
                    <Text style={styles.recommendedText}>Recommended</Text>
                  </View>
                </View>
                <Text style={styles.optionDesc}>
                  {excelLoading
                    ? 'Building spreadsheet…'
                    : 'Spreadsheet ready for Excel, Google Sheets, and filtering'}
                </Text>
              </View>
              {excelLoading ? (
                <ActivityIndicator size="small" color={palette.emerald.ink} />
              ) : (
                <ChevronRight size={18} color={palette.muted} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="PDF (.pdf)"
              disabled={isExporting}
              activeOpacity={0.8}
              onPress={() => onSelect('pdf', activeFilters)}
              style={[
                styles.optionCard,
                styles.pdfCard,
                pdfLoading && styles.pdfCardActive,
                isExporting && !pdfLoading && styles.disabled,
              ]}
            >
              <View style={[styles.optionIcon, styles.pdfIcon]}>
                <FileText size={22} color={palette.rose.ink} />
              </View>
              <View style={styles.optionBody}>
                <Text style={styles.optionTitle}>PDF (.pdf)</Text>
                <Text style={styles.optionDesc}>
                  {pdfLoading
                    ? 'Rendering print-ready PDF…'
                    : 'Print-ready document with formatted headers and page numbers'}
                </Text>
              </View>
              {pdfLoading ? (
                <ActivityIndicator size="small" color={palette.rose.ink} />
              ) : (
                <ChevronRight size={18} color={palette.muted} />
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          disabled={isExporting}
          onPress={onClose}
          style={[styles.cancelBtn, isExporting && styles.disabled]}
        >
          <Text style={styles.cancelText}>{isExporting ? 'Exporting…' : 'Cancel'}</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  ) : null;

  if (inline) {
    return content;
  }

  return (
    <Modal
      transparent
      statusBarTranslucent
      visible={visible}
      animationType="fade"
      onRequestClose={() => { if (!isExporting) onClose(); }}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 24,
  },
  inlineBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 50,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '90%',
    backgroundColor: palette.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: palette.edge,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 16,
  },
  scrollArea: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingBottom: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: palette.blue.surface,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    color: palette.text,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  subtitle: {
    color: palette.muted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(30, 41, 59, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(37, 99, 235, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.25)',
  },
  badgeText: {
    color: palette.blue.ink,
    fontSize: 12,
    fontWeight: '600',
  },
  resetBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(30, 41, 59, 0.8)',
    borderWidth: 1,
    borderColor: palette.edge,
  },
  resetText: {
    color: palette.secondary,
    fontSize: 12,
    fontWeight: '700',
  },
  filterSection: {
    marginTop: 14,
    padding: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(2, 6, 23, 0.5)',
    borderWidth: 1,
    borderColor: palette.edge,
    gap: 8,
  },
  filterLabel: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 2,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 6,
    paddingRight: 8,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
    maxWidth: 220,
  },
  chipActive: {
    backgroundColor: palette.blue.surface,
    borderColor: palette.blue.edge,
  },
  chipText: {
    color: palette.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: palette.blue.ink,
    fontWeight: '700',
  },
  sectionInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  sectionInput: {
    flex: 1,
    color: palette.text,
    fontSize: 13,
    paddingVertical: 8,
  },
  clearInputBtn: {
    padding: 4,
  },
  loadingBanner: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(37, 99, 235, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  loadingTextWrap: {
    flex: 1,
  },
  loadingTitle: {
    color: palette.text,
    fontSize: 13,
    fontWeight: '700',
  },
  loadingSub: {
    color: palette.secondary,
    fontSize: 11,
    marginTop: 1,
  },
  options: {
    marginTop: 14,
    gap: 10,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    borderWidth: 1,
  },
  excelCard: {
    borderColor: 'rgba(16, 185, 129, 0.32)',
  },
  excelCardActive: {
    borderColor: palette.emerald.edge,
    backgroundColor: 'rgba(6, 78, 59, 0.28)',
  },
  pdfCard: {
    borderColor: 'rgba(244, 63, 94, 0.28)',
  },
  pdfCardActive: {
    borderColor: palette.rose.edge,
    backgroundColor: 'rgba(76, 5, 25, 0.28)',
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  excelIcon: {
    backgroundColor: palette.emerald.surface,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  pdfIcon: {
    backgroundColor: palette.rose.surface,
    borderWidth: 1,
    borderColor: 'rgba(244, 63, 94, 0.35)',
  },
  optionBody: {
    flex: 1,
  },
  optionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  optionTitle: {
    color: palette.text,
    fontSize: 15,
    fontWeight: '700',
  },
  recommendedPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  recommendedText: {
    color: palette.emerald.ink,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  optionDesc: {
    color: palette.muted,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 3,
  },
  cancelBtn: {
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(30, 41, 59, 0.65)',
    borderWidth: 1,
    borderColor: palette.edge,
    alignItems: 'center',
  },
  cancelText: {
    color: palette.secondary,
    fontSize: 14,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.55,
  },
  sessionList: {
    maxHeight: 220,
  },
  sessionListContent: {
    gap: 6,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
  },
  sessionRowActive: {
    backgroundColor: palette.blue.surface,
    borderColor: palette.blue.edge,
  },
  radioDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: palette.muted,
  },
  radioDotActive: {
    borderColor: palette.blue.ink,
    backgroundColor: palette.blue.ink,
  },
  sessionRowText: {
    flex: 1,
    color: palette.secondary,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  sessionRowTextActive: {
    color: palette.blue.ink,
    fontWeight: '700',
  },
});
