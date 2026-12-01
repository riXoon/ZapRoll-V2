import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  MessageSquare,
  Search,
  Star,
  Users,
  X,
} from 'lucide-react-native';
import { eventPalette as palette } from '../components/eventPalette';
import type { SelectedEvent } from '../lib/eventSelection';
import {
  getCachedWorkspace,
  workspaceRequest,
  type ScheduledFeedbackAnalytics,
  type ScheduledFeedbackResponse,
  type ScheduledFeedbackSession,
} from '../lib/eventWorkspace';

const LIKERT_COLORS = ['#ef4444', '#f59e0b', '#3b82f6', '#8b5cf6', '#10b981'];
const CHOICE_COLORS = ['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899', '#06b6d4'];

const LIKERT_SCALES: Record<string, string[]> = {
  agreement: ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree'],
  quality: ['Needs Improvement', 'Fair', 'Good', 'Very Good', 'Excellent'],
  frequency: ['Never', 'Rarely', 'Sometimes', 'Often', 'Always'],
  satisfaction: ['Very Dissatisfied', 'Dissatisfied', 'Neutral', 'Satisfied', 'Very Satisfied'],
};

type TemplateQuestion = {
  id: string;
  type: string;
  label?: string;
  statements?: string[];
  options?: string[];
  likertScaleType?: string;
  scaleType?: string;
};

function flattenQuestions(template: ScheduledFeedbackSession['feedbackTemplate']): TemplateQuestion[] {
  if (!template || !Array.isArray(template.questions)) return [];
  const list: TemplateQuestion[] = [];
  for (const entry of template.questions) {
    if (entry && Array.isArray(entry.questions)) {
      list.push(...entry.questions);
    } else if (entry && entry.id) {
      list.push(entry);
    }
  }
  return list;
}

function isPiiQuestion(q: TemplateQuestion): boolean {
  const label = (q.label || '').toLowerCase();
  return (
    label.includes('name') ||
    label.includes('email') ||
    label.includes('initial') ||
    label.includes('first') ||
    label.includes('last') ||
    label.includes('student number')
  );
}

function resolveLikertOptions(q: TemplateQuestion): string[] {
  if (Array.isArray(q.options) && q.options.length > 0) return q.options;
  const scaleKey = (q.likertScaleType || q.scaleType || '').toLowerCase();
  if (LIKERT_SCALES[scaleKey]) return LIKERT_SCALES[scaleKey];
  return ['1', '2', '3', '4', '5'];
}

function parseLikertValue(raw: unknown, options: string[]): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 1 && num <= 5) return Math.round(num);
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    const idx = options.findIndex(opt => opt.trim().toLowerCase() === trimmed);
    if (idx >= 0 && idx < 5) return idx + 1;
    const match = trimmed.match(/^([1-5])\b/);
    if (match) return Number(match[1]);
  }
  return null;
}

function parseRatingValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 1 && num <= 5) return Math.round(num);
  return null;
}

function formatKeyLabel(key: string): string {
  return key
    .replace(/^q_/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

type RatingStat = {
  type: 'rating';
  id: string;
  label: string;
  avg: string;
  total: number;
  breakdown: number[];
};

type LikertStat = {
  type: 'likert';
  id: string;
  label: string;
  scaleType: string;
  options: string[];
  data: { label: string; counts: number[] }[];
};

type ChoiceStat = {
  type: 'choice';
  id: string;
  label: string;
  total: number;
  options: { label: string; count: number; pct: number }[];
};

type TextStat = {
  type: 'text';
  id: string;
  label: string;
  allComments: { text: string; name: string; submittedAt: string }[];
  samples: { text: string; name: string; submittedAt: string }[];
};

type QuestionStat = RatingStat | LikertStat | ChoiceStat | TextStat;

export function buildFeedbackStats(
  responses: ScheduledFeedbackResponse[],
  templates: (ScheduledFeedbackSession['feedbackTemplate'])[],
): { stats: QuestionStat[]; overallAvg: string; totalResponses: number } | null {
  if (responses.length === 0) return null;

  // Merge unique questions across active template(s) preserving order.
  const seenIds = new Set<string>();
  const questions: TemplateQuestion[] = [];
  for (const tpl of templates) {
    for (const q of flattenQuestions(tpl)) {
      if (!q?.id || seenIds.has(q.id)) continue;
      if (q.type === 'header' || q.type === 'privacy' || q.type === 'signature') continue;
      if (isPiiQuestion(q)) continue;
      seenIds.add(q.id);
      questions.push(q);
    }
  }

  const stats: QuestionStat[] = [];
  let totalRating = 0;
  let ratingCount = 0;

  if (questions.length > 0) {
    for (const q of questions) {
      if (q.type === 'rating') {
        let sum = 0;
        let count = 0;
        const breakdown = [0, 0, 0, 0, 0];
        for (const r of responses) {
          const numericVal = parseRatingValue(r.answers?.[q.id]);
          if (numericVal !== null) {
            sum += numericVal;
            count++;
            totalRating += numericVal;
            ratingCount++;
            breakdown[numericVal - 1]++;
          }
        }
        stats.push({
          type: 'rating',
          id: q.id,
          label: q.label || 'Rating',
          avg: count > 0 ? (sum / count).toFixed(1) : '0.0',
          total: count,
          breakdown,
        });
      } else if (q.type === 'likert' && Array.isArray(q.statements) && q.statements.length > 0) {
        const options = resolveLikertOptions(q);
        const data = q.statements.map((stmt, sIdx) => {
          const counts = [0, 0, 0, 0, 0];
          for (const r of responses) {
            const nested = r.answers?.[q.id];
            const raw =
              (nested && typeof nested === 'object' ? nested[sIdx] ?? nested[String(sIdx)] ?? nested[stmt] : undefined) ??
              r.answers?.[`${q.id}_s${sIdx}`];
            const val = parseLikertValue(raw, options);
            if (val !== null) {
              counts[val - 1]++;
              totalRating += val;
              ratingCount++;
            }
          }
          return { label: stmt, counts };
        });
        stats.push({
          type: 'likert',
          id: q.id,
          label: q.label || 'Evaluation',
          scaleType: q.likertScaleType || q.scaleType || 'Standard',
          options,
          data,
        });
      } else if (q.type === 'choice' || q.type === 'checkbox') {
        const counts = new Map<string, number>();
        for (const opt of q.options || []) {
          counts.set(opt, 0);
        }
        let totalAnswered = 0;
        for (const r of responses) {
          const raw = r.answers?.[q.id];
          if (raw === undefined || raw === null || raw === '') continue;
          const values = Array.isArray(raw) ? raw : [raw];
          let hadAny = false;
          for (const v of values) {
            const label = String(v).trim();
            if (!label) continue;
            hadAny = true;
            counts.set(label, (counts.get(label) || 0) + 1);
          }
          if (hadAny) totalAnswered++;
        }
        const denom = totalAnswered || 1;
        const optionList = Array.from(counts.entries())
          .map(([label, count]) => ({
            label,
            count,
            pct: totalAnswered > 0 ? Math.round((count / denom) * 100) : 0,
          }))
          .sort((a, b) => b.count - a.count);
        stats.push({
          type: 'choice',
          id: q.id,
          label: q.label || 'Selection',
          total: totalAnswered,
          options: optionList,
        });
      } else if (q.type === 'text') {
        const allComments = responses
          .map(r => ({
            text: typeof r.answers?.[q.id] === 'string' ? r.answers[q.id].trim() : '',
            name: r.fullName || 'Anonymous',
            submittedAt: r.submittedAt,
          }))
          .filter(item => item.text.length > 0);
        stats.push({
          type: 'text',
          id: q.id,
          label: q.label || 'Comments',
          allComments,
          samples: allComments.slice(0, 3),
        });
      }
    }
  } else {
    // Fallback when no feedback_template is configured: infer graphs from answer keys.
    const keys = new Set<string>();
    for (const r of responses) {
      for (const k of Object.keys(r.answers || {})) {
        if (!isPiiQuestion({ id: k, type: 'text', label: k })) keys.add(k);
      }
    }
    for (const key of keys) {
      const vals = responses
        .map(r => ({ raw: r.answers?.[key], name: r.fullName, submittedAt: r.submittedAt }))
        .filter(item => item.raw !== undefined && item.raw !== null && item.raw !== '');
      if (vals.length === 0) continue;

      const allRatings = vals.every(v => parseRatingValue(v.raw) !== null);
      if (allRatings) {
        let sum = 0;
        const breakdown = [0, 0, 0, 0, 0];
        for (const v of vals) {
          const num = parseRatingValue(v.raw)!;
          sum += num;
          totalRating += num;
          ratingCount++;
          breakdown[num - 1]++;
        }
        stats.push({
          type: 'rating',
          id: key,
          label: formatKeyLabel(key),
          avg: (sum / vals.length).toFixed(1),
          total: vals.length,
          breakdown,
        });
      } else {
        const uniqueValues = new Set(vals.map(v => String(v.raw).trim()));
        if (uniqueValues.size <= 8 && vals.every(v => String(v.raw).length <= 60)) {
          const counts = new Map<string, number>();
          for (const v of vals) {
            const label = String(v.raw).trim();
            counts.set(label, (counts.get(label) || 0) + 1);
          }
          stats.push({
            type: 'choice',
            id: key,
            label: formatKeyLabel(key),
            total: vals.length,
            options: Array.from(counts.entries())
              .map(([label, count]) => ({ label, count, pct: Math.round((count / vals.length) * 100) }))
              .sort((a, b) => b.count - a.count),
          });
        } else {
          const allComments = vals.map(v => ({
            text: typeof v.raw === 'object' ? JSON.stringify(v.raw) : String(v.raw),
            name: v.name || 'Anonymous',
            submittedAt: v.submittedAt,
          }));
          stats.push({
            type: 'text',
            id: key,
            label: formatKeyLabel(key),
            allComments,
            samples: allComments.slice(0, 3),
          });
        }
      }
    }
  }

  return {
    stats,
    overallAvg: ratingCount > 0 ? (totalRating / ratingCount).toFixed(1) : '—',
    totalResponses: responses.length,
  };
}

export default function ScheduledFeedbackAnalyticsScreen({ navigation, route }: any) {
  const event: SelectedEvent = route.params.event;
  const initialSessionId: string | undefined = route.params?.sessionId;
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const isSmallScreen = screenWidth < 380;

  const cachePath = `/${event.id}/feedback-analytics`;
  const cached = getCachedWorkspace<ScheduledFeedbackAnalytics>(cachePath) ?? null;
  const [data, setData] = useState<ScheduledFeedbackAnalytics | null>(cached);
  const dataRef = useRef(data);
  dataRef.current = data;

  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialSessionId || 'all');
  const [activeTab, setActiveTab] = useState<'Summary' | 'Responses'>('Summary');
  const [searchQuery, setSearchQuery] = useState('');
  const [commentsModal, setCommentsModal] = useState<TextStat | null>(null);
  const [detailResponse, setDetailResponse] = useState<ScheduledFeedbackResponse | null>(null);

  const load = useCallback(
    (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else if (!dataRef.current) setLoading(true);
      setError('');
      workspaceRequest<ScheduledFeedbackAnalytics>(cachePath)
        .then(result => {
          setData(result);
          if (!initialSessionId && result.sessions.length === 1) {
            setSelectedSessionId(result.sessions[0].id);
          }
        })
        .catch(() => setError('Could not load feedback responses.'))
        .finally(() => {
          setLoading(false);
          setRefreshing(false);
        });
    },
    [cachePath, initialSessionId],
  );

  useFocusEffect(
    useCallback(() => {
      load(false);
    }, [load]),
  );

  const sessions = data?.sessions ?? [];
  const allResponses = data?.responses ?? [];
  const sessionById = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);

  const activeResponses = useMemo(() => {
    if (selectedSessionId === 'all') return allResponses;
    return allResponses.filter(r => r.sessionId === selectedSessionId);
  }, [allResponses, selectedSessionId]);

  const activeTemplates = useMemo(() => {
    if (selectedSessionId === 'all') {
      return sessions.map(s => s.feedbackTemplate).filter(Boolean);
    }
    const found = sessionById.get(selectedSessionId);
    return found?.feedbackTemplate ? [found.feedbackTemplate] : [];
  }, [selectedSessionId, sessions, sessionById]);

  const analytics = useMemo(
    () => buildFeedbackStats(activeResponses, activeTemplates),
    [activeResponses, activeTemplates],
  );

  const filteredResponses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeResponses;
    return activeResponses.filter(
      r =>
        r.fullName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.role.toLowerCase().includes(q),
    );
  }, [activeResponses, searchQuery]);

  // Reset search when switching sessions.
  useEffect(() => {
    setSearchQuery('');
  }, [selectedSessionId]);

  const maxSessionCount = useMemo(
    () => Math.max(1, ...sessions.map(s => s.responseCount)),
    [sessions],
  );

  const renderResponseRow = useCallback(
    ({ item }: { item: ScheduledFeedbackResponse }) => {
      const sess = sessionById.get(item.sessionId);
      const dateStr = item.submittedAt ? new Date(item.submittedAt).toLocaleDateString() : '';
      return (
        <TouchableOpacity
          accessibilityRole="button"
          style={styles.responseItem}
          onPress={() => setDetailResponse(item)}
        >
          <View style={styles.respInfo}>
            <Text style={styles.respName}>{item.fullName || 'Anonymous'}</Text>
            <Text style={styles.respMeta} numberOfLines={1}>
              {[item.email || item.role, selectedSessionId === 'all' ? sess?.title : null, dateStr]
                .filter(Boolean)
                .join(' • ')}
            </Text>
          </View>
          <ChevronRight color="#64748b" size={20} />
        </TouchableOpacity>
      );
    },
    [selectedSessionId, sessionById],
  );

  const detailSession = detailResponse ? sessionById.get(detailResponse.sessionId) : null;
  const detailQuestions = useMemo(
    () => (detailSession ? flattenQuestions(detailSession.feedbackTemplate) : []),
    [detailSession],
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
        >
          <ArrowLeft color="white" size={22} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={styles.headerTitle}>
            Feedback Insights
          </Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {event.name}
          </Text>
        </View>
      </View>

      {/* Session Filter Bar */}
      {sessions.length > 0 && (
        <View style={styles.sessionBarWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sessionBar}
          >
            {sessions.length > 1 && (
              <TouchableOpacity
                accessibilityRole="tab"
                accessibilityState={{ selected: selectedSessionId === 'all' }}
                onPress={() => setSelectedSessionId('all')}
                style={[styles.sessionTab, selectedSessionId === 'all' && styles.activeSessionTab]}
              >
                <Text
                  style={[
                    styles.sessionTabText,
                    selectedSessionId === 'all' && styles.activeSessionTabText,
                  ]}
                >
                  All Sessions ({allResponses.length})
                </Text>
              </TouchableOpacity>
            )}
            {sessions.map(session => {
              const active = selectedSessionId === session.id;
              return (
                <TouchableOpacity
                  key={session.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedSessionId(session.id)}
                  style={[styles.sessionTab, active && styles.activeSessionTab]}
                >
                  <Text
                    style={[styles.sessionTabText, active && styles.activeSessionTabText]}
                    numberOfLines={1}
                  >
                    {session.title} ({session.responseCount})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Tab Selector */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'Summary' }}
          onPress={() => setActiveTab('Summary')}
          style={[styles.tab, activeTab === 'Summary' && styles.activeTab]}
        >
          <BarChart3 color={activeTab === 'Summary' ? '#3b82f6' : '#64748b'} size={18} />
          <Text style={[styles.tabText, activeTab === 'Summary' && styles.activeTabText]}>
            Summary
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'Responses' }}
          onPress={() => setActiveTab('Responses')}
          style={[styles.tab, activeTab === 'Responses' && styles.activeTab]}
        >
          <MessageSquare color={activeTab === 'Responses' ? '#3b82f6' : '#64748b'} size={18} />
          <Text style={[styles.tabText, activeTab === 'Responses' && styles.activeTabText]}>
            Responses
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        {loading && !data ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color="#3b82f6" />
          </View>
        ) : error && !data ? (
          <View style={styles.emptyState}>
            <AlertCircle color="#f43f5e" size={44} />
            <Text accessibilityRole="alert" style={styles.emptyText}>
              {error}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => load(true)}
              style={styles.retryBtn}
            >
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : activeTab === 'Summary' ? (
          !analytics ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#3b82f6" />
              }
            >
              <View style={styles.emptyState}>
                <AlertCircle color="#475569" size={48} />
                <Text style={styles.emptyText}>No feedback responses found for this selection.</Text>
              </View>
            </ScrollView>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 20 }}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#3b82f6" />
              }
            >
              {/* Top Stats Row (Synergy reference) */}
              <View style={[styles.metricsRow, isSmallScreen && { flexDirection: 'column' }]}>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Total Responses</Text>
                  <Text style={[styles.metricValue, isSmallScreen && { fontSize: 28 }]}>
                    {analytics.totalResponses}
                  </Text>
                  <View style={styles.metricBadge}>
                    <BarChart3 color="#3b82f6" size={12} />
                    <Text style={styles.metricBadgeText}>Responses</Text>
                  </View>
                </View>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Average Rating</Text>
                  <Text style={[styles.metricValue, isSmallScreen && { fontSize: 28 }]}>
                    {analytics.overallAvg}
                  </Text>
                  <View
                    style={[
                      styles.metricBadge,
                      {
                        backgroundColor: 'rgba(245, 158, 11, 0.08)',
                        borderColor: 'rgba(245, 158, 11, 0.1)',
                      },
                    ]}
                  >
                    <Star color="#f59e0b" size={12} fill="#f59e0b" />
                    <Text style={[styles.metricBadgeText, { color: '#f59e0b' }]}>Stars</Text>
                  </View>
                </View>
              </View>

              {/* Responses by Session Graph (when viewing All Sessions) */}
              {selectedSessionId === 'all' && sessions.length > 1 && (
                <View style={styles.sectionCard}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleWrapper}>
                      <View style={styles.sectionIconBox}>
                        <BarChart3 color="#3b82f6" size={16} />
                      </View>
                      <Text style={styles.sectionTitle}>Responses by Session</Text>
                    </View>
                  </View>
                  <View style={styles.breakdownContainer}>
                    {sessions.map(session => {
                      const pct = Math.round((session.responseCount / maxSessionCount) * 100);
                      return (
                        <TouchableOpacity
                          key={session.id}
                          accessibilityRole="button"
                          onPress={() => setSelectedSessionId(session.id)}
                          style={styles.choiceBarItem}
                        >
                          <View style={styles.choiceBarTop}>
                            <Text style={styles.choiceLabel} numberOfLines={1}>
                              {session.title}
                            </Text>
                            <Text style={styles.choiceCount}>{session.responseCount}</Text>
                          </View>
                          <View style={styles.breakdownBarBg}>
                            <View
                              style={[
                                styles.breakdownBarFill,
                                { width: `${pct}%`, backgroundColor: '#3b82f6' },
                              ]}
                            />
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Per-Question Graphs (Synergy reference) */}
              {analytics.stats.map(item => {
                if (item.type === 'rating') {
                  const avgNum = parseFloat(item.avg) || 0;
                  return (
                    <View key={item.id} style={styles.sectionCard}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.sectionTitleWrapper}>
                          <View style={styles.sectionIconBox}>
                            <Star color="#f59e0b" size={16} fill="#f59e0b" />
                          </View>
                          <Text style={styles.sectionTitle}>{item.label}</Text>
                        </View>
                      </View>
                      <View style={styles.ratingBox}>
                        <View
                          style={[
                            styles.ratingMain,
                            isSmallScreen && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 },
                          ]}
                        >
                          <Text style={[styles.ratingLarge, isSmallScreen && { fontSize: 44 }]}>
                            {item.avg}
                          </Text>
                          <View style={styles.starsColumn}>
                            <View style={styles.starsRow}>
                              {[1, 2, 3, 4, 5].map(s => (
                                <Star
                                  key={s}
                                  size={isSmallScreen ? 16 : 18}
                                  color={s <= Math.round(avgNum) ? '#f59e0b' : '#1e293b'}
                                  fill={s <= Math.round(avgNum) ? '#f59e0b' : 'transparent'}
                                />
                              ))}
                            </View>
                            <Text style={styles.ratingTotal}>Overall Average</Text>
                          </View>
                        </View>

                        {/* Star Breakdown Bar Graph */}
                        <View style={styles.breakdownContainer}>
                          {[5, 4, 3, 2, 1].map(s => {
                            const count = item.breakdown[s - 1];
                            const percentage = item.total > 0 ? (count / item.total) * 100 : 0;
                            return (
                              <View key={s} style={styles.breakdownRow}>
                                <Text style={styles.breakdownStar}>{s} ★</Text>
                                <View style={styles.breakdownBarBg}>
                                  <View style={[styles.breakdownBarFill, { width: `${percentage}%` }]} />
                                </View>
                                <Text style={styles.breakdownCount}>{count}</Text>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    </View>
                  );
                }

                if (item.type === 'likert') {
                  return (
                    <View key={item.id} style={styles.sectionCard}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.sectionTitleWrapper}>
                          <View style={styles.sectionIconBox}>
                            <BarChart3 color="#8b5cf6" size={16} />
                          </View>
                          <Text style={styles.sectionTitle}>{item.label}</Text>
                        </View>
                        <View style={styles.scaleTypeBadge}>
                          <Text style={styles.scaleTypeText}>{item.scaleType}</Text>
                        </View>
                      </View>

                      <View style={styles.likertLegend}>
                        {item.options.map((opt, oIdx) => (
                          <View key={oIdx} style={styles.legendItem}>
                            <View
                              style={[
                                styles.legendDot,
                                { backgroundColor: LIKERT_COLORS[oIdx % LIKERT_COLORS.length] },
                              ]}
                            />
                            <Text style={styles.legendText}>{opt}</Text>
                          </View>
                        ))}
                      </View>

                      {item.data.map((stmt, sIdx) => {
                        const rawTotal = stmt.counts.reduce((a, b) => a + b, 0);
                        const total = rawTotal || 1;
                        const weightedSum = stmt.counts.reduce(
                          (acc, val, idx) => acc + val * (idx + 1),
                          0,
                        );
                        const mean = rawTotal > 0 ? (weightedSum / rawTotal).toFixed(1) : '0.0';

                        return (
                          <View key={sIdx} style={styles.likertRow}>
                            <View
                              style={[
                                styles.likertRowHeader,
                                isSmallScreen && { flexDirection: 'column', gap: 6 },
                              ]}
                            >
                              <Text style={styles.likertLabel}>{stmt.label}</Text>
                              <View style={styles.meanBadge}>
                                <Text style={styles.meanText}>{mean} avg</Text>
                              </View>
                            </View>
                            <View style={styles.likertBarContainer}>
                              {stmt.counts.map((count, cIdx) => {
                                const percentage = (count / total) * 100;
                                if (percentage === 0) return <View key={cIdx} />;
                                return (
                                  <View
                                    key={cIdx}
                                    style={[
                                      styles.likertSegment,
                                      {
                                        width: `${percentage}%`,
                                        backgroundColor: LIKERT_COLORS[cIdx % LIKERT_COLORS.length],
                                      },
                                    ]}
                                  >
                                    {percentage > 15 && (
                                      <Text style={styles.segmentText}>{count}</Text>
                                    )}
                                  </View>
                                );
                              })}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  );
                }

                if (item.type === 'choice') {
                  return (
                    <View key={item.id} style={styles.sectionCard}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.sectionTitleWrapper}>
                          <View style={styles.sectionIconBox}>
                            <CheckCircle2 color="#10b981" size={16} />
                          </View>
                          <Text style={styles.sectionTitle}>{item.label}</Text>
                        </View>
                      </View>
                      <View style={styles.breakdownContainer}>
                        {item.options.map((opt, oIdx) => (
                          <View key={opt.label} style={styles.choiceBarItem}>
                            <View style={styles.choiceBarTop}>
                              <Text style={styles.choiceLabel} numberOfLines={2}>
                                {opt.label}
                              </Text>
                              <Text style={styles.choiceCount}>
                                {opt.pct}% ({opt.count})
                              </Text>
                            </View>
                            <View style={styles.breakdownBarBg}>
                              <View
                                style={[
                                  styles.breakdownBarFill,
                                  {
                                    width: `${opt.pct}%`,
                                    backgroundColor: CHOICE_COLORS[oIdx % CHOICE_COLORS.length],
                                  },
                                ]}
                              />
                            </View>
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                }

                if (item.type === 'text') {
                  return (
                    <View key={item.id} style={styles.sectionCard}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.sectionTitleWrapper}>
                          <View style={styles.sectionIconBox}>
                            <MessageSquare color="#3b82f6" size={16} />
                          </View>
                          <Text style={styles.sectionTitle}>{item.label}</Text>
                        </View>
                      </View>
                      <View style={styles.sampleGrid}>
                        {item.samples.map((s, sIdx) => (
                          <View key={sIdx} style={styles.sampleCard}>
                            <Text style={styles.sampleText}>"{s.text}"</Text>
                          </View>
                        ))}
                        {item.samples.length === 0 && (
                          <Text style={styles.noFeedback}>No comments shared yet.</Text>
                        )}
                      </View>
                      {item.allComments.length > 0 && (
                        <TouchableOpacity
                          accessibilityRole="button"
                          style={styles.viewAllCommentsBtn}
                          onPress={() => setCommentsModal(item)}
                        >
                          <Text style={styles.viewAllCommentsText}>
                            View All Comments ({item.allComments.length})
                          </Text>
                          <ChevronRight color="#3b82f6" size={16} />
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                }

                return null;
              })}
            </ScrollView>
          )
        ) : (
          <View style={{ flex: 1 }}>
            <View style={styles.searchBar}>
              <Search color="#64748b" size={20} />
              <TextInput
                accessibilityLabel="Search participants"
                style={styles.searchInput}
                placeholder="Search participants..."
                placeholderTextColor="#475569"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
            </View>
            <FlatList
              data={filteredResponses}
              keyExtractor={item => item.id}
              renderItem={renderResponseRow}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 16 }}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#3b82f6" />
              }
              ListEmptyComponent={
                <View style={styles.emptySearch}>
                  <Users color="#334155" size={40} />
                  <Text style={styles.emptySearchText}>No responses found.</Text>
                </View>
              }
            />
          </View>
        )}
      </View>

      {/* All Comments Modal */}
      <Modal
        visible={!!commentsModal}
        transparent
        animationType="slide"
        onRequestClose={() => setCommentsModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={2}>
                {commentsModal?.label}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close comments"
                onPress={() => setCommentsModal(null)}
                style={styles.closeBtn}
              >
                <X color="#94a3b8" size={20} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {commentsModal?.allComments.map((c, idx) => (
                <View key={idx} style={styles.sampleCard}>
                  <Text style={styles.sampleName}>
                    {c.name}
                    {c.submittedAt ? ` • ${new Date(c.submittedAt).toLocaleDateString()}` : ''}
                  </Text>
                  <Text style={styles.sampleText}>"{c.text}"</Text>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Individual Response Detail Modal */}
      <Modal
        visible={!!detailResponse}
        transparent
        animationType="slide"
        onRequestClose={() => setDetailResponse(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {detailResponse?.fullName || 'Anonymous'}
                </Text>
                <Text style={styles.respMeta} numberOfLines={1}>
                  {[detailResponse?.email, detailResponse?.role, detailSession?.title]
                    .filter(Boolean)
                    .join(' • ')}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close response"
                onPress={() => setDetailResponse(null)}
                style={styles.closeBtn}
              >
                <X color="#94a3b8" size={20} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {detailResponse &&
                (detailQuestions.length > 0
                  ? detailQuestions
                      .filter(q => q.type !== 'header' && q.type !== 'privacy' && q.type !== 'signature')
                      .map(q => {
                        if (q.type === 'likert' && Array.isArray(q.statements)) {
                          const nested = detailResponse.answers?.[q.id];
                          const rows = q.statements.map((stmt, idx) => ({
                            stmt,
                            val:
                              (nested && typeof nested === 'object'
                                ? nested[idx] ?? nested[String(idx)] ?? nested[stmt]
                                : undefined) ?? detailResponse.answers?.[`${q.id}_s${idx}`],
                          }));
                          return (
                            <View key={q.id} style={styles.detailCard}>
                              <Text style={styles.detailLabel}>{q.label}</Text>
                              {rows.map((r, i) => (
                                <View key={i} style={styles.detailLikertRow}>
                                  <Text style={styles.detailLikertStmt}>{r.stmt}</Text>
                                  <View style={styles.detailBadge}>
                                    <Text style={styles.detailBadgeText}>{r.val ?? '—'}</Text>
                                  </View>
                                </View>
                              ))}
                            </View>
                          );
                        }
                        const val = detailResponse.answers?.[q.id];
                        if (val === undefined || val === null || val === '') return null;
                        return (
                          <View key={q.id} style={styles.detailCard}>
                            <Text style={styles.detailLabel}>{q.label}</Text>
                            <Text style={styles.detailAnswer}>
                              {Array.isArray(val) ? val.join(', ') : String(val)}
                            </Text>
                          </View>
                        );
                      })
                  : Object.entries(detailResponse.answers || {}).map(([key, val]) => (
                      <View key={key} style={styles.detailCard}>
                        <Text style={styles.detailLabel}>{formatKeyLabel(key)}</Text>
                        <Text style={styles.detailAnswer}>
                          {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                        </Text>
                      </View>
                    )))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.canvas,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    gap: 14,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  backBtn: {
    width: 44,
    height: 44,
    backgroundColor: '#0f172a',
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: 'white',
  },
  headerSub: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 2,
  },
  sessionBarWrap: {
    marginBottom: 14,
  },
  sessionBar: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    gap: 10,
  },
  sessionTab: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
    maxWidth: 240,
  },
  activeSessionTab: {
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    borderColor: '#3b82f6',
  },
  sessionTabText: {
    color: '#94a3b8',
    fontSize: 13,
    fontWeight: '600',
  },
  activeSessionTabText: {
    color: '#3b82f6',
  },
  tabContainer: {
    flexDirection: 'row',
    marginHorizontal: 20,
    backgroundColor: '#0f172a',
    borderRadius: 16,
    padding: 6,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 18,
    maxWidth: 720,
    alignSelf: 'center',
    width: '90%',
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 12,
    gap: 8,
  },
  activeTab: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
  },
  tabText: {
    color: '#94a3b8',
    fontWeight: 'bold',
    fontSize: 14,
  },
  activeTabText: {
    color: '#3b82f6',
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 14,
    marginBottom: 20,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#0f172a',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  metricLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  metricValue: {
    color: 'white',
    fontSize: 32,
    fontWeight: 'bold',
    marginBottom: 12,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  metricBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.1)',
  },
  metricBadgeText: {
    color: '#3b82f6',
    fontSize: 12,
    fontWeight: 'bold',
  },
  sectionCard: {
    backgroundColor: '#0f172a',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 18,
    gap: 12,
  },
  sectionTitleWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  sectionIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -2,
  },
  sectionTitle: {
    color: 'white',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.3,
    lineHeight: 22,
    flex: 1,
  },
  scaleTypeBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.2)',
  },
  scaleTypeText: {
    color: '#8b5cf6',
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  ratingBox: {
    paddingVertical: 4,
  },
  ratingMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    marginBottom: 20,
  },
  ratingLarge: {
    fontSize: 52,
    fontWeight: '900',
    color: 'white',
    letterSpacing: -2,
    fontVariant: ['tabular-nums'],
  },
  starsColumn: {
    gap: 4,
  },
  starsRow: {
    flexDirection: 'row',
    gap: 4,
  },
  ratingTotal: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '500',
  },
  breakdownContainer: {
    gap: 12,
    backgroundColor: 'rgba(2, 6, 23, 0.45)',
    padding: 16,
    borderRadius: 18,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  breakdownStar: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '700',
    width: 28,
  },
  breakdownBarBg: {
    flex: 1,
    height: 7,
    backgroundColor: '#1e293b',
    borderRadius: 4,
    overflow: 'hidden',
  },
  breakdownBarFill: {
    height: '100%',
    backgroundColor: '#f59e0b',
    borderRadius: 4,
  },
  breakdownCount: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: 'bold',
    width: 24,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  choiceBarItem: {
    gap: 6,
  },
  choiceBarTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  choiceLabel: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  choiceCount: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  likertLegend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 20,
    backgroundColor: 'rgba(2, 6, 23, 0.45)',
    padding: 14,
    borderRadius: 18,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  likertRow: {
    marginBottom: 22,
  },
  likertRowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
    gap: 12,
  },
  likertLabel: {
    color: '#e2e8f0',
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
    flex: 1,
  },
  meanBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.2)',
  },
  meanText: {
    color: '#10b981',
    fontSize: 12,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  likertBarContainer: {
    height: 24,
    backgroundColor: '#020617',
    borderRadius: 12,
    flexDirection: 'row',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  likertSegment: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  segmentText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '900',
    opacity: 0.9,
  },
  sampleGrid: {
    gap: 10,
  },
  sampleCard: {
    backgroundColor: '#020617',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  sampleName: {
    color: '#3b82f6',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  sampleText: {
    color: '#e2e8f0',
    fontSize: 14,
    fontStyle: 'italic',
    lineHeight: 20,
  },
  noFeedback: {
    color: '#94a3b8',
    textAlign: 'center',
    fontStyle: 'italic',
    padding: 16,
  },
  viewAllCommentsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.2)',
  },
  viewAllCommentsText: {
    color: '#3b82f6',
    fontSize: 13,
    fontWeight: '700',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 16,
    gap: 12,
  },
  searchInput: {
    flex: 1,
    color: 'white',
    fontSize: 15,
    minHeight: 36,
  },
  responseItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 10,
    gap: 14,
  },
  respInfo: {
    flex: 1,
  },
  respName: {
    color: 'white',
    fontSize: 15,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  respMeta: {
    color: '#94a3b8',
    fontSize: 12,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
    gap: 14,
    paddingHorizontal: 24,
  },
  emptyText: {
    color: '#94a3b8',
    fontSize: 15,
    textAlign: 'center',
  },
  retryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: palette.primary,
  },
  retryText: {
    color: 'white',
    fontWeight: '700',
    fontSize: 14,
  },
  emptySearch: {
    alignItems: 'center',
    paddingTop: 64,
    gap: 12,
  },
  emptySearchText: {
    color: '#64748b',
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#0f172a',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#1e293b',
    maxHeight: '82%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: '#1e293b',
  },
  modalTitle: {
    color: 'white',
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalList: {
    padding: 20,
    gap: 12,
  },
  detailCard: {
    backgroundColor: '#020617',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    gap: 8,
  },
  detailLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '700',
  },
  detailAnswer: {
    color: 'white',
    fontSize: 14,
    lineHeight: 20,
  },
  detailLikertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  detailLikertStmt: {
    color: '#e2e8f0',
    fontSize: 13,
    flex: 1,
  },
  detailBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  detailBadgeText: {
    color: '#c4b5fd',
    fontSize: 12,
    fontWeight: '700',
  },
});
