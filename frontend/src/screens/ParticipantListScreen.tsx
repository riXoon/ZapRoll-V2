import React, { useState, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, TextInput, FlatList, ScrollView, ActivityIndicator, RefreshControl, useWindowDimensions, Modal } from 'react-native';
import { reportCache } from '../lib/reportCache';
import { FeedbackModal } from '../components/FeedbackModal';
import { 
  ArrowLeft, 
  Search, 
  FileDown, 
  FileSpreadsheet, 
  Filter,
  GraduationCap,
  Briefcase,
  Users,
  ChevronDown,
  UserPlus,
  X,
  Check,
  Download,
  FileText,
  Table as TableIcon
} from 'lucide-react-native';
import { exportRegistryToPDF, exportRegistryToExcel } from '../utils/exportUtils';
import Animated, { FadeInDown, Layout } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { API_URL } from '../config/api';
import { useIsFocused } from '@react-navigation/native';
import { eventLayout, touchHitSlop } from '../components/eventLayout';
import { eventPalette as palette } from '../components/eventPalette';
import { matchesParticipantQuery } from '../utils/participantSearch';

const CACHE_KEY = '@participant_registry_cache';
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function loadRegistryRows<T>(loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await loadPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

const getDisplayRole = (item: any) => {
  const baseRole = item.role || 'Participant';
  if (baseRole.toLowerCase() === 'student') {
    const studentRole = item.metadata?.studentRole;
    if (studentRole) {
      if (Array.isArray(studentRole)) {
        return `Student • ${studentRole.join(', ')}`;
      }
      return `Student • ${studentRole}`;
    }
  }
  return baseRole;
};

const ParticipantRow = React.memo(({ 
  item, 
  activeTab, 
  selectedStudentType, 
  isCompact, 
  styles, 
}: any) => {
  const isCheckedIn = item.status === 'In';
  const isWalkIn = item.reg_type === 'walk-in';

  if (isCompact) {
    const metaParts: string[] = [getDisplayRole(item)];
    if (activeTab === 'Employee') {
      if (item.department && item.department !== '-') metaParts.push(item.department);
    } else if (activeTab === 'Guest') {
      if (item.guestCategory && item.guestCategory !== '-') metaParts.push(item.guestCategory);
    } else if (activeTab === 'Student' && selectedStudentType === 'Poster Presenter') {
      if (item.section && item.section !== '-') metaParts.push(item.section);
      if (item.metadata?.groupNumber) metaParts.push(`Grp ${item.metadata.groupNumber}`);
    } else {
      if (item.year && item.year !== '-') metaParts.push(item.year);
      if (item.section && item.section !== '-') metaParts.push(item.section);
      const info = activeTab === 'Student' ? item.studentId : item.extraInfo;
      if (info && info !== '-') metaParts.push(String(info));
    }

    return (
      <View style={styles.compactRow}>
        <View style={styles.compactTop}>
          <Text style={styles.nameText} numberOfLines={1}>{item.full_name}</Text>
          <View style={styles.badgeGroup}>
            {isWalkIn && (
              <View style={styles.walkInBadge}>
                <Text style={styles.walkInText}>Walk-in</Text>
              </View>
            )}
            <View style={[styles.statusBadge, isCheckedIn ? styles.statusCheckedIn : styles.statusPending]}>
              <Text style={[styles.statusText, { color: isCheckedIn ? palette.emerald.ink : palette.muted }]}>
                {isCheckedIn ? 'Checked-in' : 'Pending'}
              </Text>
            </View>
          </View>
        </View>
        <Text style={styles.compactMeta} numberOfLines={1}>{metaParts.join(' · ')}</Text>
      </View>
    );
  }

  return (
    <View style={styles.tableRow}>
      <View style={[styles.column, { flex: 2 }]}>
        <Text style={styles.nameText} numberOfLines={1}>{item.full_name}</Text>
        <Text style={styles.roleText} numberOfLines={1}>{getDisplayRole(item)}</Text>
      </View>
  
      {(activeTab === 'All' || (activeTab === 'Student' && selectedStudentType !== 'Poster Presenter')) && (
        <>
          <View style={[styles.column, { flex: 0.8 }]}>
            <Text style={styles.detailsText} numberOfLines={1}>{item.year}</Text>
          </View>
          <View style={[styles.column, { flex: 1.2 }]}>
            <Text style={styles.detailsText} numberOfLines={1}>{item.section}</Text>
          </View>
          <View style={[styles.column, { flex: 1.2 }]}>
            <Text style={styles.detailsText} numberOfLines={1}>
              {activeTab === 'Student' ? item.studentId : item.extraInfo}
            </Text>
          </View>
        </>
      )}
  
      {activeTab === 'Employee' && (
        <View style={[styles.column, { flex: 2 }]}>
          <Text style={styles.detailsText} numberOfLines={1}>{item.department}</Text>
        </View>
      )}
  
      {activeTab === 'Guest' && (
        <View style={[styles.column, { flex: 2 }]}>
          <Text style={styles.detailsText} numberOfLines={1}>{item.guestCategory}</Text>
        </View>
      )}

      {activeTab === 'Student' && selectedStudentType === 'Poster Presenter' && (
        <>
          <View style={[styles.column, { flex: 1.2 }]}>
            <Text style={styles.detailsText} numberOfLines={1}>{item.section}</Text>
          </View>
          <View style={[styles.column, { flex: 1.2 }]}>
            <Text style={styles.detailsText} numberOfLines={1}>{item.metadata?.groupNumber || '-'}</Text>
          </View>
        </>
      )}
  
      <View style={[styles.column, { flex: 1, alignItems: 'flex-end' }]}>
        <View style={[styles.statusBadge, isCheckedIn ? styles.statusCheckedIn : styles.statusPending]}>
          <Text style={[styles.statusText, { color: isCheckedIn ? palette.emerald.ink : palette.muted }]}>
            {isCheckedIn ? 'Checked-in' : 'Pending'}
          </Text>
        </View>
      </View>
    </View>
  );
});

// Memoized List Component to prevent unnecessary flat list rebuilds
const RegistryListView = React.memo(({
  data,
  tabRole,
  selectedStudentType,
  isCompact,
  refreshing,
  onRefresh,
  isLoading,
  renderSkeletonRow,
  styles
}: any) => {
  const renderItem = React.useCallback(({ item }: { item: any }) => (
    <ParticipantRow 
      item={item} 
      activeTab={tabRole} 
      selectedStudentType={selectedStudentType}
      isCompact={isCompact}
      styles={styles}
    />
  ), [tabRole, selectedStudentType, isCompact, styles]);

  return (
    <FlatList
      data={isLoading && !refreshing ? Array(10).fill({}) : data}
      renderItem={isLoading && !refreshing ? renderSkeletonRow : renderItem}
      keyExtractor={(item, index) => isLoading && !refreshing ? `skeleton-${index}` : item.id}
      contentContainerStyle={styles.listContent}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#3b82f6" />
      }
      initialNumToRender={15}
      maxToRenderPerBatch={10}
      windowSize={11}
      removeClippedSubviews={true}
      ListEmptyComponent={
        !isLoading ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>No results found for these filters.</Text>
          </View>
        ) : null
      }
    />
  );
});

const ParticipantListScreen = ({ navigation, route }: any) => {
  const requestedEventId = route.params?.eventId;
  const { width } = useWindowDimensions();
  const isCompact = width < 680;
  const isSmallScreen = width < 420;
  
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [activeTab, setActiveTab] = useState<'All' | 'Student' | 'Employee' | 'Guest'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [localSearchQuery, setLocalSearchQuery] = useState('');
  const [isFiltersSheetVisible, setIsFiltersSheetVisible] = useState(false);

  // Lazy loading states for tabs
  const [studentMounted, setStudentMounted] = useState(false);
  const [employeeMounted, setEmployeeMounted] = useState(false);
  const [guestMounted, setGuestMounted] = useState(false);

  React.useEffect(() => {
    if (activeTab === 'Student') setStudentMounted(true);
    if (activeTab === 'Employee') setEmployeeMounted(true);
    if (activeTab === 'Guest') setGuestMounted(true);
  }, [activeTab]);

  // Debounced search logic to maintain 60 FPS typing speed
  React.useEffect(() => {
    const handler = setTimeout(() => {
      setSearchQuery(localSearchQuery);
    }, 180);

    return () => clearTimeout(handler);
  }, [localSearchQuery]);

  // Sync back search query changes (e.g. on external resets)
  React.useEffect(() => {
    setLocalSearchQuery(searchQuery);
  }, [searchQuery]);

  const [isExporting, setIsExporting] = useState(false);

  // Feedback Modal State
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [feedbackConfig, setFeedbackConfig] = useState<{
    title: string;
    message: string;
    type: 'success' | 'error' | 'info' | 'confirm';
    onConfirm?: () => void;
  }>({
    title: '',
    message: '',
    type: 'info'
  });

  const showAlert = React.useCallback((title: string, message: string, type: 'success' | 'error' | 'info' | 'confirm' = 'info', onConfirm?: () => void) => {
    setFeedbackConfig({ title, message, type, onConfirm });
    setFeedbackVisible(true);
  }, []);
  
  // Status Filter
  const [selectedStatus, setSelectedStatus] = useState('All Statuses');
  
  // Student Filters
  const [selectedYear, setSelectedYear] = useState('All Years');
  const [selectedSection, setSelectedSection] = useState('All Sections');
  const [selectedStudentType, setSelectedStudentType] = useState('All Types');
  const [selectedColloquiumType, setSelectedColloquiumType] = useState('All Roles');
  
  // Employee Filters
  const [selectedDept, setSelectedDept] = useState('All Depts');

  // Selection Modal State
  const [isFilterModalVisible, setIsFilterModalVisible] = useState(false);
  const [filterSearchQuery, setFilterSearchQuery] = useState('');
  const [filterModalData, setFilterModalData] = useState({
    title: '',
    options: [] as string[],
    current: '',
    setter: (v: string) => {}
  });

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeEvent, setActiveEvent] = useState<any>(null);
  const [registrations, setRegistrations] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);

  const fetchData = async (forceRefresh = false) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const cacheKey = `${CACHE_KEY}:${session.user.id}:${requestedEventId || 'legacy'}`;
      // 1. Check Cache
      if (!requestedEventId && !forceRefresh) {
        try {
          const cached = JSON.parse(reportCache.getItem(cacheKey) ?? 'null');
          if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
            setActiveEvent(cached.event);
            setRegistrations(cached.regs || []);
            setAttendance(cached.att || []);
            return;
          }
        } catch {
          // A full or unreadable local cache must not block live records.
        }
      }

      // 2. Fetch Latest Event
      const eventPath = requestedEventId ? `/api/events/${encodeURIComponent(requestedEventId)}` : '/api/events';
      const eventRes = await fetch(`${API_URL}${eventPath}`, {
        headers: { 'Authorization': `Bearer ${session.access_token}` }
      });
      const eventData = await eventRes.json();
      if (!eventRes.ok || eventData.status !== 'success') {
        throw new Error(eventData.message || 'The event could not be loaded.');
      }
      const event = requestedEventId ? eventData.data : eventData.data[0];
      if (event) {

        const [regs, att] = await Promise.all([
          loadRegistryRows((from, to) => supabase
            .schema('legacy')
            .from('registrations')
            .select('*, quota:event_quotas(name)')
            .eq('event_id', event.id)
            .order('id')
            .range(from, to)),
          loadRegistryRows((from, to) => supabase
            .schema('legacy')
            .from('attendance')
            .select('*')
            .eq('event_id', event.id)
            .order('id')
            .range(from, to)),
        ]);
        const eventSummary = { id: event.id, name: event.name, lifecycle: event.lifecycle };
        setActiveEvent(eventSummary);
        setRegistrations(regs);
        setAttendance(att);

        if (!requestedEventId) {
          reportCache.setItem(cacheKey, JSON.stringify({
            timestamp: Date.now(), event: eventSummary, regs, att,
          }));
        }
      } else {
        setActiveEvent(null);
        setRegistrations([]);
        setAttendance([]);
      }
    } catch (error) {
      console.error('Participant Registry Fetch Error:', error);
      showAlert('Could not load participant records', error instanceof Error ? error.message : 'Please try again.', 'error');
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  React.useEffect(() => {
    if (isFocused) {
      fetchData();
    }
  }, [isFocused, requestedEventId]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData(true); // Force refresh ignores cache
  };

  // Dynamic Filter Options
  const years = useMemo(() => {
    const set = new Set(registrations
      .filter(r => (r.metadata?.category === 'student' || r.quota?.name === 'Student'))
      .map(r => {
        const val = r.metadata?.yearLevel || r.metadata?.year;
        return typeof val === 'string' ? val.trim() : val;
      })
      .filter(Boolean));
    return ['All Years', ...Array.from(set)].sort();
  }, [registrations]);

  const departments = useMemo(() => {
    const set = new Set(registrations
      .filter(r => (r.metadata?.category === 'employee' || r.quota?.name === 'Employee'))
      .map(r => r.metadata?.department?.trim())
      .filter(Boolean));
    return ['All Depts', ...Array.from(set)].sort();
  }, [registrations]);

  const attendanceSet = useMemo(() => new Set(attendance.map(a => a.registration_id)), [attendance]);

  const processedRegistrations = useMemo(() => {
    return registrations.map(reg => {
      const isAttended = attendanceSet.has(reg.id);
      const role = reg.metadata?.category || reg.quota?.name || 'Participant';
      const isStudent = role.toLowerCase().includes('student');
      const isEmployee = role.toLowerCase().includes('employee');
      const isGuest = role.toLowerCase().includes('guest');

      // Format Year & Section (e.g. "3rd Year - SBIT-3G")
      const yr = reg.metadata?.yearLevel || reg.metadata?.year || '';
      const sec = reg.metadata?.section || reg.metadata?.yearSection || '';
      const yearSec = isStudent ? `${yr} - ${sec}`.trim() : '-';

      return {
        ...reg,
        status: isAttended ? 'In' : 'Pending',
        role,
        yearSection: yearSec.startsWith('-') ? yearSec.substring(2) : (yearSec.endsWith('-') ? yearSec.slice(0, -2) : yearSec) || '-',
        studentId: reg.metadata?.studentId || '-',
        department: reg.metadata?.department || '-',
        guestCategory: reg.metadata?.guestType || '-',
        extraInfo: isStudent ? reg.metadata?.studentId : 
                   isEmployee ? reg.metadata?.department :
                   isGuest ? reg.metadata?.guestType : '-',
        year: (reg.metadata?.yearLevel || reg.metadata?.year || '').trim() || '-',
        section: (reg.metadata?.section || reg.metadata?.yearSection || '').trim() || '-',
        dept: reg.metadata?.department?.trim() || '-'
      };
    });
  }, [registrations, attendanceSet]);

  const sections = useMemo(() => {
    const set = new Set<string>();
    processedRegistrations.forEach(p => {
      const isStudent = p.role === 'student' || p.role === 'Student';
      if (!isStudent) return;

      // Filter by Year
      if (selectedYear !== 'All Years' && p.year !== selectedYear) return;

      // Filter by Student Type (Poster Presenter / Colloquium) if selectedYear is 4th Year
      if (selectedYear === '4th Year' && selectedStudentType !== 'All Types') {
        const role = p.metadata?.studentRole;
        const hasRole = (targetRole: string) => {
          if (!role) return false;
          const normalizedTarget = targetRole.toLowerCase().trim();
          const checkSingle = (roleStr: string) => {
            const s = roleStr.toLowerCase().trim();
            if (s === normalizedTarget) return true;
            if (normalizedTarget.includes('poster') && s.includes('poster')) return true;
            if (normalizedTarget.includes('presenter') && s.includes('presenter') && !s.includes('poster') && !normalizedTarget.includes('poster')) return true;
            if (normalizedTarget.includes('participant') && s.includes('participant')) return true;
            return false;
          };
          if (Array.isArray(role)) {
            return role.some(r => checkSingle(String(r)));
          }
          return checkSingle(String(role));
        };

        const isPoster = hasRole('Poster Presenter');
        const isColloquiumPresenter = hasRole('Colloquium Presenter');
        const isColloquiumParticipant = hasRole('Colloquium Participant');
        const isColloquium = isColloquiumPresenter || isColloquiumParticipant;

        if (selectedStudentType === 'Poster Presenter' && !isPoster) return;
        if (selectedStudentType === 'Colloquium') {
          if (selectedColloquiumType === 'All Roles' && !isColloquium) return;
          if (selectedColloquiumType === 'Colloquium Presenter' && !isColloquiumPresenter) return;
          if (selectedColloquiumType === 'Colloquium Participant' && !isColloquiumParticipant) return;
        }
      }

      if (p.section && p.section !== '-') {
        set.add(p.section);
      }
    });

    return ['All Sections', ...Array.from(set)].sort();
  }, [processedRegistrations, selectedYear, selectedStudentType, selectedColloquiumType]);

  React.useEffect(() => {
    if (selectedSection !== 'All Sections' && !sections.includes(selectedSection)) {
      setSelectedSection('All Sections');
    }
  }, [sections, selectedSection]);

  const matchesParticipant = React.useCallback((p: any, q: string) => matchesParticipantQuery(q, {
    fullName: p.full_name,
    email: p.email,
    studentNumber: p.studentId !== '-' ? p.studentId : p.external_id,
    extras: [
      p.section !== '-' ? p.section : undefined,
      p.yearSection !== '-' ? p.yearSection : undefined,
      p.dept !== '-' ? p.dept : undefined,
      p.guestCategory !== '-' ? p.guestCategory : undefined,
      p.role,
    ],
  }), []);

  // Tab-specific isolated filters
  const filteredAll = useMemo(() => {
    return processedRegistrations.filter(p => {
      const matchesSearch = matchesParticipant(p, searchQuery);
      
      let matchesStatus = true;
      if (selectedStatus === 'Pre-Registered') {
        matchesStatus = p.status === 'Pending';
      } else if (selectedStatus === 'Checked-in') {
        matchesStatus = p.status === 'In';
      } else if (selectedStatus === 'Walk-in') {
        matchesStatus = p.reg_type === 'walk-in';
      }
      return matchesSearch && matchesStatus;
    });
  }, [processedRegistrations, searchQuery, selectedStatus, matchesParticipant]);

  const filteredStudent = useMemo(() => {
    return processedRegistrations.filter(p => {
      const isStudent = p.role === 'student' || p.role === 'Student';
      if (!isStudent) return false;

      const matchesSearch = matchesParticipant(p, searchQuery);
      
      let matchesStatus = true;
      if (selectedStatus === 'Pre-Registered') {
        matchesStatus = p.status === 'Pending';
      } else if (selectedStatus === 'Checked-in') {
        matchesStatus = p.status === 'In';
      } else if (selectedStatus === 'Walk-in') {
        matchesStatus = p.reg_type === 'walk-in';
      }
      
      let matchesSub = true;
      if (selectedYear !== 'All Years') matchesSub = matchesSub && p.year === selectedYear;
      if (selectedSection !== 'All Sections') matchesSub = matchesSub && p.section === selectedSection;
      
      if (selectedYear === '4th Year' && selectedStudentType !== 'All Types') {
        const role = p.metadata?.studentRole;
        const hasRole = (targetRole: string) => {
          if (!role) return false;
          const normalizedTarget = targetRole.toLowerCase().trim();
          const checkSingle = (roleStr: string) => {
            const s = roleStr.toLowerCase().trim();
            if (s === normalizedTarget) return true;
            if (normalizedTarget.includes('poster') && s.includes('poster')) return true;
            if (normalizedTarget.includes('presenter') && s.includes('presenter') && !s.includes('poster') && !normalizedTarget.includes('poster')) return true;
            if (normalizedTarget.includes('participant') && s.includes('participant')) return true;
            return false;
          };
          if (Array.isArray(role)) {
            return role.some(r => checkSingle(String(r)));
          }
          return checkSingle(String(role));
        };

        const isPoster = hasRole('Poster Presenter');
        const isColloquiumPresenter = hasRole('Colloquium Presenter');
        const isColloquiumParticipant = hasRole('Colloquium Participant');
        const isColloquium = isColloquiumPresenter || isColloquiumParticipant;

        if (selectedStudentType === 'Poster Presenter') {
          matchesSub = matchesSub && isPoster;
        } else if (selectedStudentType === 'Colloquium') {
          if (selectedColloquiumType === 'All Roles') {
            matchesSub = matchesSub && isColloquium;
          } else if (selectedColloquiumType === 'Colloquium Presenter') {
            matchesSub = matchesSub && isColloquiumPresenter;
          } else if (selectedColloquiumType === 'Colloquium Participant') {
            matchesSub = matchesSub && isColloquiumParticipant;
          }
        }
      }

      return matchesSearch && matchesStatus && matchesSub;
    });
  }, [processedRegistrations, searchQuery, selectedStatus, selectedYear, selectedSection, selectedStudentType, selectedColloquiumType, matchesParticipant]);

  const filteredEmployee = useMemo(() => {
    return processedRegistrations.filter(p => {
      const isEmployee = p.role === 'employee' || p.role === 'Employee';
      if (!isEmployee) return false;

      const matchesSearch = matchesParticipant(p, searchQuery);
      
      let matchesStatus = true;
      if (selectedStatus === 'Pre-Registered') {
        matchesStatus = p.status === 'Pending';
      } else if (selectedStatus === 'Checked-in') {
        matchesStatus = p.status === 'In';
      } else if (selectedStatus === 'Walk-in') {
        matchesStatus = p.reg_type === 'walk-in';
      }
      
      let matchesSub = true;
      if (selectedDept !== 'All Depts') matchesSub = matchesSub && p.dept === selectedDept;

      return matchesSearch && matchesStatus && matchesSub;
    });
  }, [processedRegistrations, searchQuery, selectedStatus, selectedDept, matchesParticipant]);

  const filteredGuest = useMemo(() => {
    return processedRegistrations.filter(p => {
      const isGuest = p.role === 'guest' || p.role === 'Guest';
      if (!isGuest) return false;

      const matchesSearch = matchesParticipant(p, searchQuery);
      
      let matchesStatus = true;
      if (selectedStatus === 'Pre-Registered') {
        matchesStatus = p.status === 'Pending';
      } else if (selectedStatus === 'Checked-in') {
        matchesStatus = p.status === 'In';
      } else if (selectedStatus === 'Walk-in') {
        matchesStatus = p.reg_type === 'walk-in';
      }

      return matchesSearch && matchesStatus;
    });
  }, [processedRegistrations, searchQuery, selectedStatus, matchesParticipant]);

  // Keep filteredData definition for 100% backward compatibility
  const filteredData = useMemo(() => {
    if (activeTab === 'All') return filteredAll;
    if (activeTab === 'Student') return filteredStudent;
    if (activeTab === 'Employee') return filteredEmployee;
    return filteredGuest;
  }, [activeTab, filteredAll, filteredStudent, filteredEmployee, filteredGuest]);

  const filteredLength = filteredData.length;

  const scannedCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < filteredLength; i++) {
      if (filteredData[i].status === 'In') {
        count++;
      }
    }
    return count;
  }, [filteredData, filteredLength]);

  const showPicker = (title: string, options: string[], current: string, setter: (v: string) => void) => {
    setFilterModalData({ title, options, current, setter });
    setFilterSearchQuery('');
    setIsFilterModalVisible(true);
  };

  const handleExport = async (format: string) => {
    if (filteredData.length === 0) {
      showAlert("No Data", "There are no records to export for the current filters.", "info");
      return;
    }

    try {
      setIsExporting(true);
      const eventName = activeEvent?.name || 'Event';
      if (format === 'PDF') {
        await exportRegistryToPDF(filteredData, eventName, activeTab);
      } else {
        await exportRegistryToExcel(filteredData, eventName, activeTab);
      }
      
      showAlert(
        "Export Successful", 
        "To download this to your phone, please select 'Save to Files' or 'Save to Device' from the share menu.", 
        "success"
      );
    } catch (error: any) {
      console.error('Export Error:', error);
      showAlert("Export Failed", error.message || "An unexpected error occurred during export.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const activeContextualFilterCount = useMemo(() => {
    if (activeTab === 'Student') {
      let count = 0;
      if (selectedYear !== 'All Years') count++;
      if (selectedSection !== 'All Sections') count++;
      if (selectedYear === '4th Year' && selectedStudentType !== 'All Types') count++;
      if (selectedYear === '4th Year' && selectedStudentType === 'Colloquium' && selectedColloquiumType !== 'All Roles') count++;
      return count;
    }
    if (activeTab === 'Employee' && selectedDept !== 'All Depts') return 1;
    return 0;
  }, [activeTab, selectedYear, selectedSection, selectedStudentType, selectedColloquiumType, selectedDept]);

  const resetAllFilters = () => {
    setSelectedStatus('All Statuses');
    setSelectedYear('All Years');
    setSelectedSection('All Sections');
    setSelectedStudentType('All Types');
    setSelectedColloquiumType('All Roles');
    setSelectedDept('All Depts');
    setSearchQuery('');
    setLocalSearchQuery('');
  };

  const turnoutRate = filteredLength > 0 ? Math.round((scannedCount / filteredLength) * 100) : 0;

  const renderSkeletonRow = ({ index }: { index: number }) => (
    isCompact ? (
      <View style={styles.compactRow}>
        <View style={styles.compactTop}>
          <View style={[styles.skeletonTextLarge, { width: '55%', marginBottom: 0 }]} />
          <View style={styles.skeletonBadge} />
        </View>
        <View style={[styles.skeletonTextSmall, { width: '72%', marginTop: 8 }]} />
      </View>
    ) : (
      <View style={styles.tableRow}>
        <View style={[styles.column, { flex: 2 }]}>
          <View style={styles.skeletonTextLarge} />
          <View style={styles.skeletonTextSmall} />
        </View>
        <View style={[styles.column, { flex: 0.8 }]}>
          <View style={styles.skeletonTextMedium} />
        </View>
        <View style={[styles.column, { flex: 1.2 }]}>
          <View style={styles.skeletonTextMedium} />
        </View>
        <View style={[styles.column, { flex: 1.2 }]}>
          <View style={styles.skeletonTextMedium} />
        </View>
        <View style={[styles.column, { flex: 1, alignItems: 'flex-end' }]}>
          <View style={styles.skeletonBadge} />
        </View>
      </View>
    )
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={[eventLayout.frame, eventLayout.detailHeader, styles.header]}>
        <View style={styles.headerLeft}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back"
            onPress={() => navigation.goBack()} style={eventLayout.iconButton}>
            <ArrowLeft color={palette.text} size={20} />
          </TouchableOpacity>
          <Text accessibilityRole="header" style={eventLayout.detailTitle}>Participants</Text>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity 
            accessibilityRole="button" accessibilityLabel="Export Excel" accessibilityState={{ disabled: isExporting }}
            onPress={() => handleExport('Excel')} 
            disabled={isExporting}
            style={styles.exportTab}
          >
            <FileSpreadsheet color={palette.emerald.ink} size={15} />
            <Text style={[styles.exportTabText, { color: palette.emerald.ink }]}>Excel</Text>
          </TouchableOpacity>
          <TouchableOpacity 
            accessibilityRole="button" accessibilityLabel="Export PDF" accessibilityState={{ disabled: isExporting }}
            onPress={() => handleExport('PDF')} 
            disabled={isExporting}
            style={styles.exportTab}
          >
            <FileDown color={palette.violet.ink} size={15} />
            <Text style={[styles.exportTabText, { color: palette.violet.ink }]}>PDF</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Role Switcher Tabs */}
      <ScrollView 
        horizontal 
        showsHorizontalScrollIndicator={false} 
        style={{ flexGrow: 0, marginBottom: 16 }}
        contentContainerStyle={[styles.tabContainer, { marginBottom: 0, alignItems: 'center' }, isSmallScreen && { paddingHorizontal: 16 }]}
      >
        {(['All', 'Student', 'Employee', 'Guest'] as const).map((tab) => (
          <TouchableOpacity 
            key={tab} 
            accessibilityRole="tab" accessibilityState={{ selected: activeTab === tab }}
            onPress={() => setActiveTab(tab)}
            style={[styles.tab, activeTab === tab && styles.activeTab, isSmallScreen && { paddingHorizontal: 12, paddingVertical: 6 }]}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.activeTabText, isSmallScreen && { fontSize: 12 }]}>{tab}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Contextual Filters */}
      <View style={[styles.filterSection, isSmallScreen && { paddingHorizontal: 16 }]}>
        <View style={styles.searchRow}>
          <View style={[styles.searchBar, { flex: 1, marginBottom: 0 }, isSmallScreen && { paddingHorizontal: 12 }]}>
            <Search color={palette.blue.ink} size={18} />
            <TextInput 
              accessibilityLabel="Search participants"
              placeholder="Search name or email"
              placeholderTextColor={palette.muted}
              style={[styles.searchInput, isSmallScreen && { paddingVertical: 8, fontSize: 14 }]}
              value={localSearchQuery}
              onChangeText={setLocalSearchQuery}
            />
            {localSearchQuery.length > 0 && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setLocalSearchQuery('')} style={styles.clearBtn}>
                <X color={palette.muted} size={16} />
              </TouchableOpacity>
            )}
          </View>
          {(activeTab === 'Student' || activeTab === 'Employee') && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Open filters"
              onPress={() => setIsFiltersSheetVisible(true)}
              style={[styles.filterTriggerBtn, activeContextualFilterCount > 0 && styles.filterTriggerBtnActive]}
            >
              <Filter size={16} color={activeContextualFilterCount > 0 ? palette.blue.ink : palette.secondary} />
              <Text style={[styles.filterTriggerText, activeContextualFilterCount > 0 && { color: palette.blue.ink }]}>
                {activeContextualFilterCount > 0 ? `Filters (${activeContextualFilterCount})` : 'Filters'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Single Horizontal Status & Active-Filter Chip Strip */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
          {(['All Statuses', 'Checked-in', 'Pre-Registered', 'Walk-in'] as const).map((status) => {
            const active = selectedStatus === status;
            return (
              <TouchableOpacity
                key={status}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setSelectedStatus(status)}
                style={[styles.statusChip, active && styles.statusChipActive]}
              >
                <Text style={[styles.statusChipText, active && styles.statusChipTextActive]}>
                  {status === 'All Statuses' ? 'All' : status}
                </Text>
              </TouchableOpacity>
            );
          })}
          {activeTab === 'Student' && selectedYear !== 'All Years' && (
            <TouchableOpacity onPress={() => setSelectedYear('All Years')} style={styles.activeFilterPill}>
              <Text style={styles.activeFilterPillText}>{selectedYear}</Text>
              <X size={13} color={palette.blue.ink} />
            </TouchableOpacity>
          )}
          {activeTab === 'Student' && selectedSection !== 'All Sections' && (
            <TouchableOpacity onPress={() => setSelectedSection('All Sections')} style={styles.activeFilterPill}>
              <Text style={styles.activeFilterPillText}>{selectedSection}</Text>
              <X size={13} color={palette.blue.ink} />
            </TouchableOpacity>
          )}
          {activeTab === 'Student' && selectedYear === '4th Year' && selectedStudentType !== 'All Types' && (
            <TouchableOpacity onPress={() => { setSelectedStudentType('All Types'); setSelectedColloquiumType('All Roles'); }} style={styles.activeFilterPill}>
              <Text style={styles.activeFilterPillText}>{selectedStudentType}</Text>
              <X size={13} color={palette.blue.ink} />
            </TouchableOpacity>
          )}
          {activeTab === 'Employee' && selectedDept !== 'All Depts' && (
            <TouchableOpacity onPress={() => setSelectedDept('All Depts')} style={styles.activeFilterPill}>
              <Text style={styles.activeFilterPillText}>{selectedDept}</Text>
              <X size={13} color={palette.blue.ink} />
            </TouchableOpacity>
          )}
          {(selectedStatus !== 'All Statuses' || activeContextualFilterCount > 0 || searchQuery.length > 0) && (
            <TouchableOpacity onPress={resetAllFilters} style={styles.resetChip}>
              <Text style={styles.resetChipText}>Reset</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {/* Table Header (Wide viewports only) */}
      {!isCompact && (
        <View style={styles.tableHeader}>
          <Text style={[styles.columnHeader, { flex: 2 }]}>NAME & ROLE</Text>
          
          {activeTab === 'All' && (
            <>
              <Text style={[styles.columnHeader, { flex: 0.8 }]}>YR</Text>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>SEC</Text>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>INFO</Text>
            </>
          )}
          
          {activeTab === 'Student' && selectedStudentType !== 'Poster Presenter' && (
            <>
              <Text style={[styles.columnHeader, { flex: 0.8 }]}>YEAR</Text>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>SECTION</Text>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>STUDENT ID</Text>
            </>
          )}
          
          {activeTab === 'Employee' && (
            <Text style={[styles.columnHeader, { flex: 2 }]}>DEPARTMENT</Text>
          )}
          
          {activeTab === 'Guest' && (
            <Text style={[styles.columnHeader, { flex: 2 }]}>CATEGORY</Text>
          )}

          {activeTab === 'Student' && selectedStudentType === 'Poster Presenter' && (
            <>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>SECTION</Text>
              <Text style={[styles.columnHeader, { flex: 1.2 }]}>GROUP</Text>
            </>
          )}

          <Text style={[styles.columnHeader, { flex: 1, textAlign: 'right' }]}>STATUS</Text>
        </View>
      )}

      {/* Table List */}
      <View style={{ flex: 1 }}>
        <View style={[styles.tabContentContainer, activeTab !== 'All' && styles.hiddenContent]}>
          <RegistryListView 
            data={filteredAll}
            tabRole="All"
            selectedStudentType={selectedStudentType}
            isCompact={isCompact}
            refreshing={refreshing}
            onRefresh={onRefresh}
            isLoading={isLoading}
            renderSkeletonRow={renderSkeletonRow}
            styles={styles}
          />
        </View>
        
        {studentMounted && (
          <View style={[styles.tabContentContainer, activeTab !== 'Student' && styles.hiddenContent]}>
            <RegistryListView 
              data={filteredStudent}
              tabRole="Student"
              selectedStudentType={selectedStudentType}
              isCompact={isCompact}
              refreshing={refreshing}
              onRefresh={onRefresh}
              isLoading={isLoading}
              renderSkeletonRow={renderSkeletonRow}
              styles={styles}
            />
          </View>
        )}

        {employeeMounted && (
          <View style={[styles.tabContentContainer, activeTab !== 'Employee' && styles.hiddenContent]}>
            <RegistryListView 
              data={filteredEmployee}
              tabRole="Employee"
              selectedStudentType={selectedStudentType}
              isCompact={isCompact}
              refreshing={refreshing}
              onRefresh={onRefresh}
              isLoading={isLoading}
              renderSkeletonRow={renderSkeletonRow}
              styles={styles}
            />
          </View>
        )}

        {guestMounted && (
          <View style={[styles.tabContentContainer, activeTab !== 'Guest' && styles.hiddenContent]}>
            <RegistryListView 
              data={filteredGuest}
              tabRole="Guest"
              selectedStudentType={selectedStudentType}
              isCompact={isCompact}
              refreshing={refreshing}
              onRefresh={onRefresh}
              isLoading={isLoading}
              renderSkeletonRow={renderSkeletonRow}
              styles={styles}
            />
          </View>
        )}
      </View>

      {/* Result Summary Footer */}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }, isSmallScreen && { paddingHorizontal: 16, paddingTop: 12 }]}>
        <View style={styles.footerInfo} accessibilityLiveRegion="polite">
          <Text style={styles.footerCount}>{filteredLength.toLocaleString()}</Text>
          <Text style={styles.footerLabel}>Participants Listed</Text>
        </View>
        <View style={styles.footerStatus}>
          <Text style={styles.footerStatusText}>
            {scannedCount.toLocaleString()} Checked-in · {turnoutRate}%
          </Text>
        </View>
      </View>

      {/* Filters Bottom Sheet */}
      <Modal
        visible={isFiltersSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setIsFiltersSheetVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContainer, { height: 'auto', maxHeight: '75%', paddingBottom: Math.max(insets.bottom, 20) + 12 }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{activeTab} Filters</Text>
                <Text style={styles.modalSubtitle}>Narrow down the participant list</Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close filters"
                onPress={() => setIsFiltersSheetVisible(false)}
                style={styles.modalCloseBtn}
              >
                <X color={palette.secondary} size={20} />
              </TouchableOpacity>
            </View>

            <View style={{ paddingHorizontal: 24, gap: 12 }}>
              {activeTab === 'Student' && (
                <>
                  <TouchableOpacity
                    onPress={() => { setIsFiltersSheetVisible(false); showPicker("Select Year Level", years, selectedYear, setSelectedYear); }}
                    style={[styles.dropdown, selectedYear !== 'All Years' && styles.dropdownActive, { flex: 0 }]}
                  >
                    <View style={styles.dropdownLeft}>
                      <Filter size={14} color={selectedYear !== 'All Years' ? palette.blue.ink : palette.muted} />
                      <Text style={[styles.dropdownText, selectedYear !== 'All Years' && styles.dropdownTextActive]}>{selectedYear}</Text>
                    </View>
                    <ChevronDown color={selectedYear !== 'All Years' ? palette.blue.ink : palette.muted} size={16} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => { setIsFiltersSheetVisible(false); showPicker("Select Section", sections, selectedSection, setSelectedSection); }}
                    style={[styles.dropdown, selectedSection !== 'All Sections' && styles.dropdownActive, { flex: 0 }]}
                  >
                    <View style={styles.dropdownLeft}>
                      <Filter size={14} color={selectedSection !== 'All Sections' ? palette.blue.ink : palette.muted} />
                      <Text style={[styles.dropdownText, selectedSection !== 'All Sections' && styles.dropdownTextActive]}>{selectedSection}</Text>
                    </View>
                    <ChevronDown color={selectedSection !== 'All Sections' ? palette.blue.ink : palette.muted} size={16} />
                  </TouchableOpacity>

                  {selectedYear === '4th Year' && (
                    <>
                      <TouchableOpacity
                        onPress={() => {
                          setIsFiltersSheetVisible(false);
                          showPicker("Select Role Type", ['All Types', 'Poster Presenter', 'Colloquium'], selectedStudentType, (val) => {
                            setSelectedStudentType(val);
                            setSelectedColloquiumType('All Roles');
                          });
                        }}
                        style={[styles.dropdown, selectedStudentType !== 'All Types' && styles.dropdownActive, { flex: 0 }]}
                      >
                        <View style={styles.dropdownLeft}>
                          <GraduationCap size={15} color={selectedStudentType !== 'All Types' ? palette.blue.ink : palette.muted} />
                          <Text style={[styles.dropdownText, selectedStudentType !== 'All Types' && styles.dropdownTextActive]}>{selectedStudentType}</Text>
                        </View>
                        <ChevronDown color={selectedStudentType !== 'All Types' ? palette.blue.ink : palette.muted} size={16} />
                      </TouchableOpacity>

                      {selectedStudentType === 'Colloquium' && (
                        <TouchableOpacity
                          onPress={() => {
                            setIsFiltersSheetVisible(false);
                            showPicker("Select Colloquium Role", ['All Roles', 'Colloquium Presenter', 'Colloquium Participant'], selectedColloquiumType, setSelectedColloquiumType);
                          }}
                          style={[styles.dropdown, selectedColloquiumType !== 'All Roles' && styles.dropdownActive, { flex: 0 }]}
                        >
                          <View style={styles.dropdownLeft}>
                            <Users size={15} color={selectedColloquiumType !== 'All Roles' ? palette.violet.ink : palette.muted} />
                            <Text style={[styles.dropdownText, selectedColloquiumType !== 'All Roles' && styles.dropdownTextActive]}>{selectedColloquiumType}</Text>
                          </View>
                          <ChevronDown color={selectedColloquiumType !== 'All Roles' ? palette.violet.ink : palette.muted} size={16} />
                        </TouchableOpacity>
                      )}
                    </>
                  )}
                </>
              )}

              {activeTab === 'Employee' && (
                <TouchableOpacity
                  onPress={() => { setIsFiltersSheetVisible(false); showPicker("Select Department", departments, selectedDept, setSelectedDept); }}
                  style={[styles.dropdown, selectedDept !== 'All Depts' && styles.dropdownActive, { flex: 0 }]}
                >
                  <View style={styles.dropdownLeft}>
                    <Filter size={14} color={selectedDept !== 'All Depts' ? palette.blue.ink : palette.muted} />
                    <Text style={[styles.dropdownText, selectedDept !== 'All Depts' && styles.dropdownTextActive]}>{selectedDept}</Text>
                  </View>
                  <ChevronDown color={selectedDept !== 'All Depts' ? palette.blue.ink : palette.muted} size={16} />
                </TouchableOpacity>
              )}

              <View style={styles.sheetActions}>
                <TouchableOpacity onPress={resetAllFilters} style={styles.sheetResetBtn}>
                  <Text style={styles.sheetResetText}>Reset all</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setIsFiltersSheetVisible(false)} style={styles.sheetDoneBtn}>
                  <Text style={styles.sheetDoneText}>Show {filteredLength.toLocaleString()} results</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
  
      {/* Selection Modal */}
      <Modal
        visible={isFilterModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setIsFilterModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>{filterModalData.title}</Text>
                <Text style={styles.modalSubtitle}>Choose one from the list</Text>
              </View>
              <TouchableOpacity 
                onPress={() => setIsFilterModalVisible(false)}
                style={styles.modalCloseBtn}
              >
                <X color="#64748b" size={20} />
              </TouchableOpacity>
            </View>
  
            <View style={styles.modalSearchContainer}>
              <Search color="#64748b" size={16} />
              <TextInput 
                placeholder="Search options..."
                placeholderTextColor="#64748b"
                style={styles.modalSearchInput}
                value={filterSearchQuery}
                onChangeText={setFilterSearchQuery}
              />
              {filterSearchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setFilterSearchQuery('')}>
                  <X color="#64748b" size={16} />
                </TouchableOpacity>
              )}
            </View>
  
            <FlatList
              data={filterModalData.options.filter(opt => 
                opt.toLowerCase().includes(filterSearchQuery.toLowerCase())
              )}
              keyExtractor={item => item}
              renderItem={({ item }) => (
                <TouchableOpacity 
                  onPress={() => {
                    filterModalData.setter(item);
                    setIsFilterModalVisible(false);
                  }}
                  style={[
                    styles.optionItem,
                    item === filterModalData.current && styles.optionItemActive
                  ]}
                >
                  <Text style={[
                    styles.optionText,
                    item === filterModalData.current && styles.optionTextActive,
                    { flex: 1 }
                  ]}>{item}</Text>
                  {item === filterModalData.current && (
                    <Check color="#3b82f6" size={18} />
                  )}
                </TouchableOpacity>
              )}
              contentContainerStyle={styles.modalListContent}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <View style={styles.modalEmptyState}>
                  <Text style={styles.modalEmptyText}>No matching options found</Text>
                </View>
              }
            />
          </View>
        </View>
      </Modal>

      <FeedbackModal
        visible={feedbackVisible}
        title={feedbackConfig.title}
        message={feedbackConfig.message}
        type={feedbackConfig.type}
        onConfirm={feedbackConfig.onConfirm}
        onClose={() => setFeedbackVisible(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  tabContentContainer: {
    flex: 1,
  },
  hiddenContent: {
    display: 'none',
  },
  container: {
    flex: 1,
    backgroundColor: '#020617',
  },
  header: {
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    gap: 10,
  },
  tabContainer: {
    flexDirection: 'row',
    paddingHorizontal: 24,
    marginBottom: 16,
    gap: 8,
  },
  tab: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  activeTab: {
    backgroundColor: palette.blue.surface,
    borderColor: palette.blue.edge,
  },
  tabText: {
    color: palette.secondary,
    fontSize: 13,
    fontWeight: 'bold',
  },
  activeTabText: {
    color: palette.blue.ink,
  },
  filterSection: {
    paddingHorizontal: 24,
    marginBottom: 10,
    gap: 10,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clearBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterTriggerBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: '#334155',
  },
  filterTriggerBtnActive: {
    backgroundColor: palette.blue.surface,
    borderColor: palette.blue.edge,
  },
  filterTriggerText: {
    color: palette.secondary,
    fontSize: 13,
    fontWeight: '700',
  },
  chipStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  statusChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
  },
  statusChipActive: {
    backgroundColor: palette.blue.surface,
    borderColor: palette.blue.edge,
  },
  statusChipText: {
    color: palette.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  statusChipTextActive: {
    color: palette.blue.ink,
    fontWeight: '700',
  },
  activeFilterPill: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: palette.blue.surface,
    borderWidth: 1,
    borderColor: palette.blue.edge,
  },
  activeFilterPillText: {
    color: palette.blue.ink,
    fontSize: 12,
    fontWeight: '700',
  },
  resetChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  resetChipText: {
    color: palette.rose.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  compactRow: {
    paddingVertical: 14,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.edge,
  },
  compactTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  badgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  walkInBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: palette.amber.surface,
  },
  walkInText: {
    color: palette.amber.ink,
    fontSize: 12,
    fontWeight: '700',
  },
  statusCheckedIn: {
    backgroundColor: palette.emerald.surface,
  },
  statusPending: {
    backgroundColor: palette.edge,
  },
  compactMeta: {
    color: palette.muted,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  sheetActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  sheetResetBtn: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  sheetResetText: {
    color: palette.secondary,
    fontSize: 14,
    fontWeight: '700',
  },
  sheetDoneBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: palette.primary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  sheetDoneText: {
    color: palette.text,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    color: 'white',
    fontSize: 14,
    paddingVertical: 12,
    marginLeft: 10,
  },
  subFilterRow: {
    flexDirection: 'row',
    gap: 12,
  },
  dropdown: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  dropdownActive: {
    borderColor: 'rgba(59, 130, 246, 0.5)',
    backgroundColor: 'rgba(59, 130, 246, 0.05)',
  },
  dropdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  dropdownText: {
    color: palette.secondary,
    fontSize: 12,
    fontWeight: '500',
    flex: 1,
  },
  dropdownTextActive: {
    color: 'white',
    fontWeight: 'bold',
  },
  tableHeader: {
    flexDirection: 'row',
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: '#0f172a',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#1e293b',
  },
  columnHeader: {
    fontSize: 12,
    fontWeight: 'bold',
    color: palette.muted,
    letterSpacing: 1,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 16,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.edge,
  },
  column: {
    justifyContent: 'center',
  },
  nameText: {
    color: palette.text,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  roleText: {
    color: palette.blue.ink,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  detailsText: {
    color: palette.muted,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  skeletonTextLarge: {
    width: '70%',
    height: 16,
    backgroundColor: '#1e293b',
    borderRadius: 4,
    marginBottom: 8,
  },
  skeletonTextMedium: {
    width: '60%',
    height: 14,
    backgroundColor: '#1e293b',
    borderRadius: 4,
  },
  skeletonTextSmall: {
    width: '40%',
    height: 12,
    backgroundColor: '#1e293b',
    borderRadius: 4,
  },
  skeletonBadge: {
    width: 60,
    height: 24,
    backgroundColor: '#1e293b',
    borderRadius: 8,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  timeText: {
    color: palette.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  emptyState: {
    paddingTop: 60,
    alignItems: 'center',
  },
  emptyText: {
    color: palette.muted,
    fontSize: 15,
  },
  footer: {
    backgroundColor: palette.surface,
    paddingHorizontal: 20,
    paddingTop: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderColor: palette.edge,
  },
  footerInfo: {
    alignItems: 'flex-start',
  },
  footerCount: {
    color: palette.text,
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  footerLabel: {
    color: palette.muted,
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  footerStatus: {
    backgroundColor: palette.emerald.surface,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  footerStatusText: {
    color: palette.emerald.ink,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  topExportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 12,
    gap: 12,
  },
  exportLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  exportActions: {
    flexDirection: 'row',
    gap: 8,
  },
  miniExportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
  },
  miniExportText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  manualCheckBtn: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.3)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginBottom: 4,
  },
  manualCheckText: {
    color: '#3b82f6',
    fontSize: 12,
    fontWeight: 'bold',
  },
  quickAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#3b82f6',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 6,
  },
  quickAddText: {
    color: 'white',
    fontSize: 12,
    fontWeight: 'bold',
  },
  headerRight: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  exportTab: {
    ...eventLayout.panel,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 9,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 5,
  },
  exportTabText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: '#0f172a',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    height: '80%',
    paddingTop: 24,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: 'white',
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 40,
    height: 40,
    backgroundColor: '#1e293b',
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#020617',
    borderRadius: 16,
    marginHorizontal: 24,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 16,
  },
  modalSearchInput: {
    flex: 1,
    color: 'white',
    fontSize: 14,
    paddingVertical: 12,
    marginLeft: 10,
  },
  modalListContent: {
    paddingHorizontal: 24,
    paddingBottom: 40,
  },
  optionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
  },
  optionItemActive: {
    borderBottomColor: '#3b82f6',
  },
  optionText: {
    fontSize: 16,
    color: '#94a3b8',
  },
  optionTextActive: {
    color: 'white',
    fontWeight: 'bold',
  },
  modalEmptyState: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  modalEmptyText: {
    color: '#64748b',
    fontSize: 15,
  }
});

export default ParticipantListScreen;
