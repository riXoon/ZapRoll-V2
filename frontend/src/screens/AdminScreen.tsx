import { eventPalette as palette } from '../components/eventPalette';
import React, { useState, useEffect, useRef } from 'react';
import { 
  View, 
  Text, 
  ScrollView, 
  TextInput, 
  TouchableOpacity, 

  Platform, 
  KeyboardAvoidingView,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Switch,
  Modal,
  useWindowDimensions
} from 'react-native';
import { 
  Settings, 
  Users, 
  Calendar, 
  Plus, 
  Trash2, 
  ChevronRight,
  LayoutDashboard,
  QrCode,
  Globe,
  Sun,
  Moon,
  Clock,
  Lock,
  Unlock,
  Edit3,
  CheckCircle,
  UserPlus,
  ClipboardCheck,
  Star,
  Award,
  Briefcase,
  Save,
  Activity,
  UserCheck,
  TrendingUp,
  ArrowRight,
  LogOut,
  Info,
  ShieldCheck
} from 'lucide-react-native';
import Animated, { FadeInDown, Layout, withRepeat, withTiming, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePickerModal from "react-native-modal-datetime-picker";
import { supabase } from '../lib/supabase';
import { API_URL } from '../config/api';
import { FeedbackModal } from '../components/FeedbackModal';
import { TourTarget } from '../lib/appTour';
import { styles } from '../components/eventSettingsStyles';
import { SettingsHeading } from '../components/SettingsHeading';
import { eventLayout } from '../components/eventLayout';
import ScheduledEventSettings from './ScheduledEventSettings';
import { type SelectedEvent, useEventSelection } from '../lib/eventSelection';
import { workspaceRequest } from '../lib/eventWorkspace';

const SkeletonItem = ({ width, height, borderRadius = 8, style }: any) => {
  const opacity = useSharedValue(0.3);

  useEffect(() => {
    opacity.value = withRepeat(
      withTiming(0.7, { duration: 800 }),
      -1,
      true
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={[
      { width, height, borderRadius, backgroundColor: '#1e293b' },
      animatedStyle,
      style
    ]} />
  );
};

const scheduledTabs = [
  { key: 'setup', tone: palette.blue, label: 'Setup', icon: Settings },
  { key: 'pre-reg', tone: palette.emerald, label: 'Pre-Reg', icon: UserPlus },
  { key: 'event-day', tone: palette.amber, label: 'Check-in', icon: ClipboardCheck },
  { key: 'post-event', tone: palette.violet, label: 'Feedback', icon: Star },
] as const;

const workspaceHeader = StyleSheet.create({
  header: { ...eventLayout.frame, paddingTop: 12, paddingBottom: 14, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  context: { color: palette.secondary, fontSize: 14, fontWeight: '600' },
  contextButton: { minHeight: 48, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tabsFrame: { marginBottom: 16 },
  tabs: { ...eventLayout.panel, flexDirection: 'row', padding: 4, gap: 4, borderRadius: 14 },
  tab: { flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, paddingHorizontal: 2, gap: 4, borderRadius: 10 },
  tabLabel: { color: palette.secondary, textAlign: 'center', fontSize: 12, fontWeight: '600' },
  content: { paddingBottom: 26 },
});

const AdminScreen = ({ navigation, route, selectedEvent }: any) => {
  const scheduled = selectedEvent?.event_mode === 'scheduled';
  const { selectEvent } = useEventSelection();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  
  // Responsive Breakpoints
  const isSmallScreen = screenWidth < 420;
  const isExtraSmall = screenWidth < 370;

  const [activeTab, setActiveTab] = useState<'setup' | 'pre-reg' | 'event-day' | 'post-event'>(scheduled ? 'setup' : 'pre-reg');
  const settingsScroll = useRef<ScrollView>(null);
  const scrollSettingsToTop = React.useCallback(() => settingsScroll.current?.scrollTo({ y: 0, animated: false }), []);
  useEffect(() => {
    if (scheduled) scrollSettingsToTop();
  }, [activeTab, scheduled, route.params?.showParticipants, scrollSettingsToTop]);
  useEffect(() => {
    const section = route.params?.section;
    if (section === 'pre-reg' || section === 'event-day' || section === 'post-event') setActiveTab(section);
    if (section === 'setup') setActiveTab(scheduled ? 'setup' : 'pre-reg');
  }, [route.params?.section, route.params?.showParticipants, scheduled]);
  const [isLocked, setIsLocked] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [eventId, setEventId] = useState<string | null>(null);
  const [isArchived, setIsArchived] = useState(false);
  
  // State for Event Settings
  const [eventName, setEventName] = useState('Synergy 2026');
  const [venue, setVenue] = useState('Auditorium');
  const [totalCapacity, setTotalCapacity] = useState('500');
  const [eventDate, setEventDate] = useState(new Date('2026-05-20'));
  const [preRegOpen, setPreRegOpen] = useState(true);
  const [preRegDeadline, setPreRegDeadline] = useState(new Date());
  const [stats, setStats] = useState({ total_registrations: 0, total_pre_reg: 0, total_attended: 0, total_pending: 0, colloquium_registered: 0, poster_presenters_registered: 0 });
  const [evalStats, setEvalStats] = useState({ total: 0, amTotal: 0, pmTotal: 0, avgRating: 0 });
  
  // State for Evaluation Links
  const [amEvalLink, setAmEvalLink] = useState('');
  const [pmEvalLink, setPmEvalLink] = useState('');
  const [posterClearanceLink, setPosterClearanceLink] = useState('');
  const [evaluationBaseUrl, setEvaluationBaseUrl] = useState('');
  const [isAmEvalOpen, setIsAmEvalOpen] = useState(false);
  const [isPmEvalOpen, setIsPmEvalOpen] = useState(false);
  const [isPosterClearanceOpen, setIsPosterClearanceOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bulkIdInput, setBulkIdInput] = useState('');
  const [showEvalSessionModal, setShowEvalSessionModal] = useState(false);
  
  // Registration Links and Counters for Event Day
  const [studentAmLink, setStudentAmLink] = useState('');
  const [studentPmLink, setStudentPmLink] = useState('');
  const [employeeRegLink, setEmployeeRegLink] = useState('');
  const [guestRegLink, setGuestRegLink] = useState('');
  const [studentAmCount, setStudentAmCount] = useState(0);
  const [studentPmCount, setStudentPmCount] = useState(0);
  const [employeeRegCount, setEmployeeRegCount] = useState(0);
  const [guestRegCount, setGuestRegCount] = useState(0);
  const [posterAttendanceLink, setPosterAttendanceLink] = useState('');
  const [isPosterAttendanceOpen, setIsPosterAttendanceOpen] = useState(false);
  const [posterAttendanceCount, setPosterAttendanceCount] = useState(0);

  // Feedback Modal State
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [feedbackConfig, setFeedbackConfig] = useState<{
    title: string;
    message: string;
    type: 'success' | 'error' | 'info' | 'confirm';
    onConfirm?: () => void;
    confirmLabel?: string;
  }>({
    title: '',
    message: '',
    type: 'info'
  });

  const showAlert = (
    title: string, 
    message: string, 
    type: 'success' | 'error' | 'info' | 'confirm' = 'info',
    onConfirm?: () => void,
    confirmLabel?: string
  ) => {
    setFeedbackConfig({ title, message, type, onConfirm, confirmLabel });
    setFeedbackVisible(true);
  };

  // State for Session Status (Kill Switch)
  const [isStudentAmOpen, setIsStudentAmOpen] = useState(false);
  const [isStudentPmOpen, setIsStudentPmOpen] = useState(false);
  const [isEmployeeRegOpen, setIsEmployeeRegOpen] = useState(false);
  const [isGuestRegOpen, setIsGuestRegOpen] = useState(false);
  const [isWalkinRegOpen, setIsWalkinRegOpen] = useState(false);
  
  // State for Roles
  const [roles, setRoles] = useState([
    { id: '1', name: 'Student', capacity: '350', registration_url: '', used_capacity: 0, is_open: true },
    { id: '2', name: 'Employee', capacity: '100', registration_url: '', used_capacity: 0, is_open: true },
    { id: '3', name: 'Guest', capacity: '50', registration_url: '', used_capacity: 0, is_open: true },
  ]);

  const addRole = () => {
    const newId = (roles.length + 1).toString();
    setRoles([...roles, { id: newId, name: 'New Role', capacity: '0', registration_url: '', used_capacity: 0, is_open: true }]);
  };

  const removeRole = (id: string) => {
    setRoles(roles.filter(role => role.id !== id));
  };

  const updateRole = (id: string, name: string, capacity: string, registration_url: string = '', used_capacity: number = 0, is_open: boolean = true) => {
    setRoles(roles.map(role => role.id === id ? { ...role, name, capacity, registration_url, used_capacity, is_open } : role));
  };

  // Capacity Computations
  const totalAssigned = roles.reduce((sum, role) => {
    // Exclude roles that have "Poster Presenter" in the name from the main venue capacity count
    if (role.name.toLowerCase().includes('poster presenter')) return sum;
    return sum + (parseInt(role.capacity) || 0);
  }, 0);
  const totalVenue = parseInt(totalCapacity) || 0;
  const remainingSlots = totalVenue - totalAssigned;
  const isOverCapacity = remainingSlots < 0;

  const handleSaveEvent = async () => {
    try {
      setIsSaving(true);
      const { data: { session } } = await supabase.auth.getSession();
      
      if (!session) {
        showAlert('Error', 'You must be logged in to save events.', 'error');
        return;
      }

      if (!(eventDate instanceof Date) || isNaN(eventDate.getTime())) {
        showAlert('Error', 'Please select a valid event date.', 'error');
        return;
      }

      const eventData = {
        name: eventName,
        venue: venue,
        event_date: eventDate.toISOString(),
        total_capacity: parseInt(totalCapacity) || 0,
        quotas: roles.map(role => ({
          id: role.id,
          name: role.name,
          capacity: parseInt(role.capacity),
          registration_url: role.registration_url,
          is_open: role.is_open
        })),
        pre_reg_open: preRegOpen,
        pre_reg_deadline: preRegDeadline.toISOString(),
        is_locked: isLocked
      };

      const url = eventId ? `${API_URL}/api/events/${eventId}` : `${API_URL}/api/events`;
      const method = eventId ? 'PATCH' : 'POST';

      const response = await fetch(url, {
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify(eventData)
      });

      const result = await response.json();

      if (result.status === 'success') {
        const savedEvent = result.data;
        if (!eventId && savedEvent.id) {
          setEventId(savedEvent.id);
        }
        setStats(savedEvent.stats || { total_registrations: 0, total_attended: 0, total_pending: 0 });
        
        // IMPORTANT: Sync local roles with database UUIDs
        if (savedEvent.event_quotas && savedEvent.event_quotas.length > 0) {
          setRoles(savedEvent.event_quotas.map((q: any) => ({
            id: q.id,
            name: q.name || q.role_name || '',
            capacity: q.capacity.toString(),
            registration_url: q.registration_url || '',
            used_capacity: q.used_capacity || 0,
            is_open: q.is_open !== undefined ? q.is_open : true
          })));
        }

        showAlert('Success', `Event Settings ${eventId ? 'updated' : 'saved'} successfully!`, 'success');
        setIsLocked(true);
      } else {
        throw new Error(result.message || 'Failed to save event');
      }
  } catch (err: any) {
    showAlert('Error', err.message, 'error');
  } finally {
    setIsSaving(false);
  }
};

const handleSaveRegistrationSettings = async () => {
  if (!eventId) return;
  
  try {
    setIsSaving(true);
    const { data: { session } } = await supabase.auth.getSession();
    
    if (!session) {
      showAlert('Error', 'You must be logged in to save settings.', 'error');
      return;
    }

    const response = await fetch(`${API_URL}/api/events/${eventId}/registration-settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({
        student_am_link: studentAmLink,
        student_pm_link: studentPmLink,
        employee_reg_link: employeeRegLink,
        guest_reg_link: guestRegLink,
        student_am_open: isStudentAmOpen,
        student_pm_open: isStudentPmOpen,
        employee_reg_open: isEmployeeRegOpen,
        guest_reg_open: isGuestRegOpen,
        am_eval_link: amEvalLink,
        pm_eval_link: pmEvalLink,
        is_am_eval_open: isAmEvalOpen,
        is_pm_eval_open: isPmEvalOpen,
        poster_clearance_link: posterClearanceLink,
        poster_clearance_open: isPosterClearanceOpen,
        poster_attendance_link: posterAttendanceLink,
        poster_attendance_open: isPosterAttendanceOpen
      })
    });

    // Also update evaluation_base_url on the event itself
    await fetch(`${API_URL}/api/events/${eventId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ evaluation_base_url: evaluationBaseUrl })
    });

    const result = await response.json();

    if (result.status === 'success') {
      showAlert('Success', 'Registration settings updated successfully!', 'success');
    } else {
      throw new Error(result.message || 'Failed to update settings');
    }
  } catch (err: any) {
    showAlert('Error', err.message, 'error');
  } finally {
    setIsSaving(false);
  }
};

const handleToggleSessionStatus = async (type: string, newValue: boolean) => {
  if (!eventId) return;
  
  // Optimistic UI update
  if (type === 'am-reg' || type === 'poster-attendance') {
    setIsStudentAmOpen(newValue);
    setIsPosterAttendanceOpen(newValue);
  } else {
    if (type === 'pm-reg') setIsStudentPmOpen(newValue);
    if (type === 'employee-reg') setIsEmployeeRegOpen(newValue);
    if (type === 'walkin-guest') setIsGuestRegOpen(newValue);
    if (type === 'walkin-reg') setIsWalkinRegOpen(newValue);
    if (type === 'poster-clearance') setIsPosterClearanceOpen(newValue);
    if (type === 'am-eval') setIsAmEvalOpen(newValue);
    if (type === 'pm-eval') setIsPmEvalOpen(newValue);
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    if (type === 'am-reg' || type === 'poster-attendance') {
      // Toggle both sessions to the same value in parallel
      const typesToToggle = ['am-reg', 'poster-attendance'];
      await Promise.all(typesToToggle.map(async (t) => {
        const response = await fetch(`${API_URL}/api/events/${eventId}/sessions/${t}/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ is_open: newValue })
        });
        const result = await response.json();
        if (result.status !== 'success') {
          throw new Error(result.message || `Failed to update status for ${t}`);
        }
      }));
    } else {
      const response = await fetch(`${API_URL}/api/events/${eventId}/sessions/${type}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ is_open: newValue })
      });

      const result = await response.json();
      if (result.status !== 'success') {
        throw new Error(result.message || 'Failed to update status');
      }
    }
  } catch (err: any) {
    showAlert('Error', err.message, 'error');
    // Revert UI on failure
    if (type === 'am-reg' || type === 'poster-attendance') {
      setIsStudentAmOpen(!newValue);
      setIsPosterAttendanceOpen(!newValue);
    } else {
      if (type === 'pm-reg') setIsStudentPmOpen(!newValue);
      if (type === 'employee-reg') setIsEmployeeRegOpen(!newValue);
      if (type === 'walkin-guest') setIsGuestRegOpen(!newValue);
      if (type === 'walkin-reg') setIsWalkinRegOpen(!newValue);
      if (type === 'poster-clearance') setIsPosterClearanceOpen(!newValue);
      if (type === 'am-eval') setIsAmEvalOpen(!newValue);
      if (type === 'pm-eval') setIsPmEvalOpen(!newValue);
    }
  }
};

const handleToggleLockStatus = async (newValue: boolean) => {
  setIsLocked(newValue);
  if (!eventId) return;

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    const response = await fetch(`${API_URL}/api/events/${eventId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ is_locked: newValue })
    });

    const result = await response.json();
    if (result.status !== 'success') throw new Error(result.message);
  } catch (err: any) {
    showAlert('Error', 'Failed to update lock status', 'error');
    setIsLocked(!newValue);
  }
};

const handleTogglePreRegStatus = async (newValue: boolean) => {
  setPreRegOpen(newValue);
  if (!eventId) return;

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    const response = await fetch(`${API_URL}/api/events/${eventId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ pre_reg_open: newValue })
    });

    const result = await response.json();
    if (result.status !== 'success') throw new Error(result.message);
  } catch (err: any) {
    showAlert('Error', 'Failed to update pre-registration status', 'error');
    setPreRegOpen(!newValue);
  }
};

  const onRefresh = React.useCallback(() => {
    setRefreshing(true);
    fetchInitialData().finally(() => setRefreshing(false));
  }, []);

  const fetchInitialData = async () => {
    if (scheduled) return;
    try {
      setIsLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setIsLoading(false);
        return;
      }

      console.log('Fetching event data from:', `${API_URL}/api/events`);
      const path = selectedEvent ? `/api/events/${selectedEvent.id}` : '/api/events';
      const response = await fetch(`${API_URL}${path}`, {
        headers: { 'Authorization': `Bearer ${session.access_token}` }
      });
      
      if (!response.ok) throw new Error('Network response was not ok');
      
      const result = await response.json();

      const latestEvent = selectedEvent ? result.data : result.data?.[0];
      if (result.status === 'success' && latestEvent) {
        console.log('Syncing existing event:', latestEvent.id);
        
        setEventId(latestEvent.id);
        setIsArchived(latestEvent.lifecycle === 'archived');
        setIsLocked(latestEvent.is_locked || false);
        setEventName(latestEvent.name);
        setVenue(latestEvent.venue);
        setTotalCapacity(latestEvent.total_capacity?.toString() ?? '');
        setEventDate(new Date(latestEvent.event_date));
        setPreRegOpen(latestEvent.pre_reg_open !== undefined ? latestEvent.pre_reg_open : true);
        setPreRegDeadline(latestEvent.pre_reg_deadline ? new Date(latestEvent.pre_reg_deadline) : new Date());
        setEvaluationBaseUrl(latestEvent.evaluation_base_url || '');
        
        // Map Normalized Sessions
        const amSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'am-reg');
        const pmSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'pm-reg');
        const empSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'employee-reg');
        const guestSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'walkin-guest');
        const walkinSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'walkin-reg');
        const posterAttendanceSession = (latestEvent.sessions || []).find((s: any) => s.session_type === 'poster-attendance');

        // Map Post-Event Settings (New Table)
        const amEval = (latestEvent.post_event_settings || []).find((s: any) => s.session_type === 'am-eval');
        const pmEval = (latestEvent.post_event_settings || []).find((s: any) => s.session_type === 'pm-eval');
        const posterClearance = (latestEvent.post_event_settings || []).find((s: any) => s.session_type === 'poster-clearance');

        setStudentAmLink(amSession?.registration_link || '');
        setStudentPmLink(pmSession?.registration_link || '');
        setEmployeeRegLink(empSession?.registration_link || '');
        setGuestRegLink(guestSession?.registration_link || '');
        setPosterAttendanceLink(posterAttendanceSession?.registration_link || '');
        
        setAmEvalLink(amEval?.registration_link || '');
        setPmEvalLink(pmEval?.registration_link || '');
        setPosterClearanceLink(posterClearance?.registration_link || '');
        
        setIsStudentAmOpen(amSession?.is_open || false);
        setIsStudentPmOpen(pmSession?.is_open || false);
        setIsEmployeeRegOpen(empSession?.is_open || false);
        setIsGuestRegOpen(guestSession?.is_open || false);
        setIsWalkinRegOpen(walkinSession?.is_open || false);
        setIsPosterAttendanceOpen(posterAttendanceSession?.is_open || false);

        setIsAmEvalOpen(amEval?.is_open || false);
        setIsPmEvalOpen(pmEval?.is_open || false);
        setIsPosterClearanceOpen(posterClearance?.is_open || false);

        setStudentAmCount(latestEvent.student_am_count || 0);
        setStudentPmCount(latestEvent.student_pm_count || 0);
        setEmployeeRegCount(latestEvent.employee_reg_count || 0);
        setGuestRegCount(latestEvent.guest_reg_count || 0);
        setPosterAttendanceCount(latestEvent.stats?.poster_attended_count || 0);
        setStats(latestEvent.stats || { total_registrations: 0, total_pre_reg: 0, total_attended: 0, total_pending: 0, colloquium_registered: 0, poster_presenters_registered: 0 });
        
        // Fetch Evaluation Stats
        const { data: evalData, error: evalError } = await supabase
          .schema('legacy')
          .from('v_evaluation_analytics')
          .select('*')
          .eq('event_id', latestEvent.id);
        
        if (!evalError && evalData) {
          let totalRating = 0;
          let ratingCount = 0;
          let evalCount = 0;
          let amEvalCount = 0;
          let pmEvalCount = 0;

          evalData.forEach(r => {
            const amRes = r.am_eval_responses || {};
            const pmRes = r.pm_eval_responses || {};
            
            if (r.am_eval_submitted_at) {
              evalCount++;
              amEvalCount++;
            }
            if (r.pm_eval_submitted_at) {
              evalCount++;
              pmEvalCount++;
            }

            // Simple heuristic to find rating values (1-5)
            Object.values(amRes).forEach((val: any) => {
              if (typeof val === 'string' && !isNaN(parseInt(val))) {
                const n = parseInt(val);
                if (n >= 1 && n <= 5) {
                  totalRating += n;
                  ratingCount++;
                }
              }
            });
            Object.values(pmRes).forEach((val: any) => {
              if (typeof val === 'string' && !isNaN(parseInt(val))) {
                const n = parseInt(val);
                if (n >= 1 && n <= 5) {
                  totalRating += n;
                  ratingCount++;
                }
              }
            });
          });

          setEvalStats({
            total: evalCount,
            amTotal: amEvalCount,
            pmTotal: pmEvalCount,
            avgRating: ratingCount > 0 ? parseFloat((totalRating / ratingCount).toFixed(1)) : 0
          });
        }

        if (latestEvent.event_quotas && latestEvent.event_quotas.length > 0) {
          setRoles(latestEvent.event_quotas.map((q: any) => ({
            id: q.id || q.quota_id,
            name: q.name || q.quota_name,
            capacity: q.capacity.toString(),
            registration_url: q.registration_url || '',
            used_capacity: q.used_capacity || 0,
            attended_count: q.attended_count || 0,
            is_open: q.is_open !== undefined ? q.is_open : true
          })));
        }
        
        setIsLocked(true);
      } else {
        console.log('No existing event found, starting fresh.');
        setIsLocked(false);
      }
    } catch (error) {
      console.error('Error fetching initial data:', error);
      showAlert('Sync Error', 'Could not connect to the server. Please check your network.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const [isEventDatePickerVisible, setEventDatePickerVisibility] = useState(false);
  const [isDeadlinePickerVisible, setDeadlinePickerVisibility] = useState(false);

  const isLockedRef = useRef(isLocked);
  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    if (scheduled) return;
    fetchInitialData();

    // 🚀 Enable Real-Time Sync
    const subscription = supabase
      .channel('schema-db-changes')
      .on(
        'postgres_changes',
        {
          event: '*', 
          schema: 'public',
          table: 'registrations'
        },
        (payload) => {
          // Only refresh if we are NOT in edit mode (locked)
          if (isLockedRef.current) {
            console.log('Real-time registration update detected!', payload);
            fetchInitialData();
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE', 
          schema: 'public',
          table: 'events'
        },
        (payload) => {
          // Only refresh if we are NOT in edit mode (locked)
          if (isLockedRef.current) {
            console.log('Real-time event update detected!', payload);
            fetchInitialData();
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*', 
          schema: 'public',
          table: 'attendance'
        },
        (payload) => {
          // Only refresh if we are NOT in edit mode (locked)
          if (isLockedRef.current) {
            console.log('Real-time attendance update detected!', payload);
            fetchInitialData();
          }
        }
      )
      .subscribe();

    // Cleanup subscription on unmount
    return () => {
      supabase.removeChannel(subscription);
    };
  }, []);

  // Picker Handlers
  const handleEventDateConfirm = (date: Date) => {
    setEventDate(date);
    setEventDatePickerVisibility(false);
  };

  const handleDeadlineConfirm = (date: Date) => {
    setPreRegDeadline(date);
    setDeadlinePickerVisibility(false);
  };

  const handleLogout = async () => {
    showAlert(
      'Sign Out',
      'Are you sure you want to sign out from the admin session?',
      'confirm',
      async () => {
        const { error } = await supabase.auth.signOut();
        if (error) showAlert('Error', error.message, 'error');
      },
      'Sign Out'
    );
  };

  const archiveLegacyEvent = () => {
    if (!eventId) return;
    showAlert('Archive event', `Close ${eventName} and keep its reports available?`, 'confirm', async () => {
      try {
        selectEvent(await workspaceRequest<SelectedEvent>(`/${eventId}/actions/archive`, {}));
        setIsArchived(true);
      } catch (cause) {
        showAlert('Archive failed', cause instanceof Error ? cause.message : 'Please try again.', 'error');
      }
    }, 'Archive');
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      {scheduled ? <View style={workspaceHeader.header}>
        <View style={workspaceHeader.row}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Choose another event"
            style={workspaceHeader.contextButton} onPress={() => navigation.navigate('Events')}>
            <Calendar size={16} color={palette.blue.ink} />
            <Text style={[workspaceHeader.context, { color: palette.blue.ink, flexShrink: 1 }]}>Change event</Text>
            <ChevronRight size={14} color={palette.blue.ink} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sign out"
            style={eventLayout.iconButton} onPress={handleLogout}>
            <LogOut size={19} color={palette.secondary} />
          </TouchableOpacity>
        </View>
        <Text accessibilityRole="header" style={eventLayout.title}>Event settings</Text>
        <Text style={workspaceHeader.context} numberOfLines={2}>
          {selectedEvent.name} · {selectedEvent.lifecycle === 'draft' ? 'Draft' : selectedEvent.lifecycle === 'archived' ? 'Archived' : 'Published'}
        </Text>
      </View> : <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={styles.headerTitle}>Event settings</Text>
            <Text style={styles.headerSubtitle} numberOfLines={2}>{selectedEvent?.name || 'System administration'}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: isSmallScreen ? 8 : 12 }}>
          <TouchableOpacity 
            accessibilityRole="button" accessibilityLabel="Sign out" style={styles.logoutButton}
            onPress={handleLogout}
          >
            <LogOut color={palette.secondary} size={19} />
          </TouchableOpacity>
        </View>
      </View>}

      {/* Tab Switcher */}
      <TourTarget id="settings-tabs" style={[eventLayout.frame, workspaceHeader.tabsFrame]}>
      {scheduled ? <View accessibilityRole="tablist" style={workspaceHeader.tabs}>
        {scheduledTabs.map(({ key, label, tone, icon: Icon }) => {
          const selected = activeTab === key;
          return <TouchableOpacity key={key} accessibilityRole="tab" accessibilityState={{ selected }}
            style={[workspaceHeader.tab, selected && { backgroundColor: tone.surface }]}
            onPress={() => {
              setActiveTab(key);
              navigation.setParams({ section: key, showParticipants: false });
            }}>
            <Icon size={17} color={selected ? tone.ink : palette.secondary} />
            <Text style={[workspaceHeader.tabLabel, selected && { color: tone.ink }]}>{label}</Text>
          </TouchableOpacity>;
        })}
      </View> : <View accessibilityRole="tablist" style={[styles.tabBar, { marginHorizontal: 0, marginBottom: 0 }]}>
        <TouchableOpacity 
          accessibilityRole="tab" accessibilityState={{ selected: activeTab === 'pre-reg' }}
          onPress={() => { setActiveTab('pre-reg'); navigation.setParams({ section: 'pre-reg', showParticipants: false }); }}
          style={[styles.tab, activeTab === 'pre-reg' && styles.activeTab, isSmallScreen && { paddingVertical: 8 }]}
        >
          <Text style={[styles.tabText, activeTab === 'pre-reg' && styles.activeTabText, isSmallScreen && { fontSize: 11 }]}>Pre-Reg</Text>
        </TouchableOpacity>
        <TouchableOpacity 
          accessibilityRole="tab" accessibilityState={{ selected: activeTab === 'event-day' }}
          onPress={() => { setActiveTab('event-day'); navigation.setParams({ section: 'event-day', showParticipants: false }); }}
          style={[styles.tab, activeTab === 'event-day' && styles.activeTab, isSmallScreen && { paddingVertical: 8 }]}
        >
          <Text style={[styles.tabText, activeTab === 'event-day' && styles.activeTabText, isSmallScreen && { fontSize: 11 }]}>Registration</Text>
        </TouchableOpacity>
        <TouchableOpacity 
          accessibilityRole="tab" accessibilityState={{ selected: activeTab === 'post-event' }}
          onPress={() => { setActiveTab('post-event'); navigation.setParams({ section: 'post-event', showParticipants: false }); }}
          style={[styles.tab, activeTab === 'post-event' && styles.activeTab, isSmallScreen && { paddingVertical: 8 }]}
        >
          <Text style={[styles.tabText, activeTab === 'post-event' && styles.activeTabText, isSmallScreen && { fontSize: 11 }]}>Post-Event</Text>
        </TouchableOpacity>
      </View>}
      </TourTarget>

      <TourTarget id="settings-content" style={{ flex: 1 }}>
      <ScrollView 
        ref={settingsScroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[eventLayout.frame, workspaceHeader.content]}
        showsVerticalScrollIndicator={false}
        refreshControl={scheduled ? undefined :
          <RefreshControl 
            refreshing={refreshing} 
            onRefresh={onRefresh} 
            tintColor="#3b82f6"
            colors={["#3b82f6"]}
          />
        }
      >
        {!scheduled && !isArchived && !isLoading && activeTab === 'post-event' && eventId && (
          <TouchableOpacity style={styles.menuItem} onPress={archiveLegacyEvent}>
            <Text style={styles.menuItemTitle}>Archive event</Text>
          </TouchableOpacity>
        )}
        {scheduled ? (
          <ScheduledEventSettings navigation={navigation} event={selectedEvent} activeTab={activeTab}
            showParticipants={route.params?.showParticipants} scrollToTop={scrollSettingsToTop} />
        ) : isArchived ? (
          <View style={styles.card}>
            <Text style={styles.headerTitle}>{eventName} is archived</Text>
            {[
              ['Participant records', 'ParticipantList'], ['Evaluations', 'EvaluationAnalytics'],
              ['Certificate eligibility', 'Whitelist'], ['Poster clearance', 'PosterWhitelist'],
            ].map(([label, screen]) => <TouchableOpacity key={screen} style={styles.menuItem}
              onPress={() => navigation.navigate(screen, { eventId })}>
              <Text style={styles.menuItemTitle}>{label}</Text>
            </TouchableOpacity>)}
          </View>
        ) : isLoading && !refreshing ? (
          <Animated.View entering={FadeInDown.delay(100)}>
            <SkeletonItem width="100%" height={300} borderRadius={24} style={{ marginBottom: 24, marginTop: 16 }} />
            <SkeletonItem width="100%" height={200} borderRadius={24} style={{ marginBottom: 24 }} />
            <SkeletonItem width="100%" height={200} borderRadius={24} style={{ marginBottom: 24 }} />
          </Animated.View>
        ) : (
          <>
            {activeTab === 'pre-reg' && (
          /* PHASE 1: PRE-REGISTRATION TAB */
          <Animated.View>
            {/* Event Details Card */}
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 12 }]}>
                <SettingsHeading icon={LayoutDashboard} title="Event Identity" />
                
                <View style={[styles.headerActions, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  {/* Current Status Badge */}
                  <View style={[styles.statusBadge, isLocked ? styles.statusBadgeLocked : styles.statusBadgeEdit, isSmallScreen && { paddingHorizontal: 8 }]}>
                    <View style={[styles.statusDot, { backgroundColor: isLocked ? '#10b981' : '#3b82f6' }]} />
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#3b82f6' }, isSmallScreen && { fontSize: 9 }]}>
                      {isLocked ? 'FINALIZED' : 'DRAFT'}
                    </Text>
                  </View>

                  {/* Action Button */}
                  <TouchableOpacity 
                    onPress={() => handleToggleLockStatus(!isLocked)}
                    style={[styles.actionToggle, isLocked ? styles.actionToggleUnlock : styles.actionToggleLock, isSmallScreen && { paddingHorizontal: 8 }]}
                  >
                    {isLocked ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Unlock color="#3b82f6" size={isSmallScreen ? 12 : 14} />
                        <Text style={[styles.actionToggleTextBlue, isSmallScreen && { fontSize: 11 }]}>Unlock</Text>
                      </View>
                    ) : (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Lock color="#10b981" size={isSmallScreen ? 12 : 14} />
                        <Text style={[styles.actionToggleTextGreen, isSmallScreen && { fontSize: 11 }]}>Lock</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Event Name</Text>
                <TextInput 
                  style={[styles.input, isLocked && styles.disabledInput]} 
                  value={eventName} 
                  onChangeText={setEventName} 
                  editable={!isLocked}
                />
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Venue</Text>
                <TextInput 
                  style={[styles.input, isLocked && styles.disabledInput]} 
                  value={venue} 
                  onChangeText={setVenue} 
                  editable={!isLocked}
                />
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Event Date</Text>
                <TouchableOpacity 
                  onPress={() => setEventDatePickerVisibility(true)}
                  disabled={isLocked}
                  style={[styles.input, isLocked && styles.disabledInput, { justifyContent: 'center' }]}
                >
                  <Text style={{ color: isLocked ? '#475569' : 'white', fontSize: 16 }}>
                    {eventDate instanceof Date && !isNaN(eventDate.getTime()) 
                      ? eventDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
                      : 'Select Date'}
                  </Text>
                </TouchableOpacity>
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Total Venue Capacity</Text>
                <TextInput 
                  style={[styles.input, isLocked && styles.disabledInput]} 
                  value={totalCapacity} 
                  onChangeText={setTotalCapacity} 
                  keyboardType="numeric" 
                  editable={!isLocked}
                />
              </View>
            </View>

            {/* PRE-REGISTRATION EXECUTION RULES */}
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 12 }]}>
                <SettingsHeading icon={Clock} title="Execution Rules" />
                <View style={[styles.statusBadge, { backgroundColor: preRegOpen ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)' }, isSmallScreen && { paddingHorizontal: 8 }]}>
                  <Text style={[styles.statusBadgeText, { color: preRegOpen ? '#10b981' : '#ef4444' }, isSmallScreen && { fontSize: 9 }]}>
                    {preRegOpen ? 'OPEN' : 'CLOSED'}
                  </Text>
                </View>
              </View>

              <View style={[styles.controlRow, isSmallScreen && { padding: 12 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.controlLabel, isSmallScreen && { fontSize: 13 }]}>Pre-Registration Status</Text>
                  <Text style={[styles.controlSubtitle, isSmallScreen && { fontSize: 11 }]}>Manual open/close status</Text>
                </View>
                <Switch
                  value={preRegOpen}
                  onValueChange={handleTogglePreRegStatus}
                  trackColor={{ false: "#1e293b", true: "#3b82f6" }}
                  thumbColor={preRegOpen ? "#ffffff" : "#64748b"}
                  style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 1 }] } : {}}
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Automatic Closing Deadline</Text>
                <TouchableOpacity 
                  onPress={() => setDeadlinePickerVisibility(true)}
                  style={[styles.input, { justifyContent: 'center' }, isSmallScreen && { paddingVertical: 10 }]}
                >
                  <Text style={{ color: 'white', fontSize: isSmallScreen ? 14 : 16 }}>
                    {preRegDeadline instanceof Date && !isNaN(preRegDeadline.getTime()) 
                      ? `${preRegDeadline.toLocaleDateString()} at ${preRegDeadline.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : 'Select Deadline'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Logic Notice */}
              <View style={styles.rulesInfoBox}>
                <Info color="#3b82f6" size={16} />
                <Text style={styles.rulesInfoText}>
                  Logic: Deadline will only trigger if capacity is full. If not full, pre-registration remains open.
                </Text>
              </View>
            </View>


            {/* DateTime Pickers */}
            <DateTimePickerModal
              isVisible={isEventDatePickerVisible}
              mode="date"
              onConfirm = {handleEventDateConfirm}
              onCancel={() => setEventDatePickerVisibility(false)}
              themeVariant="dark"
            />

            <DateTimePickerModal
              isVisible={isDeadlinePickerVisible}
              mode="datetime"
              onConfirm={handleDeadlineConfirm}
              onCancel={() => setDeadlinePickerVisibility(false)}
              themeVariant="dark"
            />

            {/* Live Pre-Reg Analytics Shortcut Card */}
            <TouchableOpacity 
              onPress={() => navigation.navigate('TurnoutDashboard')}
              style={[styles.card, { backgroundColor: 'rgba(59, 130, 246, 0.05)', borderColor: 'rgba(59, 130, 246, 0.2)', marginBottom: 20, padding: isSmallScreen ? 16 : 24 }]}
            >
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <TrendingUp color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Live Pre-Reg Analytics</Text>
                </View>
                <ArrowRight color="#3b82f6" size={isSmallScreen ? 18 : 20} />
              </View>
              
              <View style={[styles.analyticsPreview, { backgroundColor: 'transparent', padding: 0, marginTop: 12 }]}>
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: 'white' }, isSmallScreen && { fontSize: 18 }]}>
                    {stats.total_pre_reg || 0}
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>PRE-REG</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: 'white' }, isSmallScreen && { fontSize: 18 }]}>
                    {Math.max(0, Math.ceil((new Date(preRegDeadline).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)))}
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>DAYS LEFT</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: '#3b82f6' }, isSmallScreen && { fontSize: 18 }]}>
                    {Math.min(100, Math.round(((stats.total_pre_reg || 0) / (parseInt(totalCapacity) || 1)) * 100))}%
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>FILL RATE</Text>
                </View>
              </View>
              
              {/* Role Quick Breakdown */}
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
                <View style={{ flex: 1, backgroundColor: 'rgba(59, 130, 246, 0.1)', padding: 8, borderRadius: 10 }}>
                  <Text style={{ color: '#94a3b8', fontSize: 10, fontWeight: 'bold' }}>COLLOQUIUM</Text>
                  <Text style={{ color: 'white', fontSize: 14, fontWeight: 'bold' }}>{stats.colloquium_registered || 0}</Text>
                </View>
                <View style={{ flex: 1, backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: 8, borderRadius: 10 }}>
                  <Text style={{ color: '#94a3b8', fontSize: 10, fontWeight: 'bold' }}>POSTERS</Text>
                  <Text style={{ color: 'white', fontSize: 14, fontWeight: 'bold' }}>{stats.poster_presenters_registered || 0}</Text>
                </View>
              </View>
              
              <Text style={[styles.analyticsTapText, { color: '#3b82f6', marginTop: 12 }, isSmallScreen && { fontSize: 11 }]}>Tap to view detailed breakdown →</Text>
            </TouchableOpacity>

            {/* Role Capacities Card */}
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={styles.cardHeaderRow}>
                <SettingsHeading icon={Users} title="Role Quotas" />
                {!isLocked && (
                  <TouchableOpacity onPress={addRole} style={[styles.addButton, isSmallScreen && { width: 32, height: 32 }]}>
                    <Plus color="#3b82f6" size={isSmallScreen ? 16 : 18} />
                  </TouchableOpacity>
                )}
              </View>

              {/* Overall Event Progress Card (Static for design consistency) */}
              <View style={[styles.card, styles.preRegShortcut, { marginBottom: 16 }, isSmallScreen && { padding: 12 }]}>
                <View style={styles.cardHeaderRow}>
                  <View style={styles.cardHeaderLeft}>
                    <Info color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                    <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Registration Rules</Text>
                  </View>
                </View>
                <Text style={{ color: '#64748b', fontSize: 12, marginTop: 8 }}>
                  Define the maximum capacity for each student role. These quotas ensure the venue is not overbooked.
                </Text>
              </View>

              {/* Capacity Computation Summary */}
              <View style={[styles.summaryBox, isOverCapacity && styles.summaryBoxError, isSmallScreen && { padding: 12 }]}>
                <View style={styles.summaryItem}>
                  <Text style={[styles.summaryLabel, isSmallScreen && { fontSize: 8 }]}>TOTAL ROLES ASSIGNED</Text>
                  <Text style={[styles.summaryValue, isSmallScreen && { fontSize: 16 }]}>{totalAssigned}</Text>
                </View>
                <View style={styles.summaryDivider} />
                <View style={styles.summaryItem}>
                  <Text style={[styles.summaryLabel, isSmallScreen && { fontSize: 8 }]}>UNALLOCATED SLOTS</Text>
                  <Text style={[styles.summaryValue, isOverCapacity ? { color: '#ef4444' } : { color: '#10b981' }, isSmallScreen && { fontSize: 16 }]}>
                    {remainingSlots}
                  </Text>
                </View>
              </View>

              {roles.map((role) => (
                <View key={role.id} style={[styles.roleCard, { marginBottom: 12 }, isSmallScreen && { padding: 10 }]}>
                  <View style={[styles.roleRow, isSmallScreen && { flexWrap: 'wrap' }]}>
                    <TextInput 
                      style={[
                        styles.input, 
                        { flex: isSmallScreen ? 0 : 2, width: isSmallScreen ? '65%' : 'auto', marginRight: 8, fontSize: isSmallScreen ? 14 : 16 }, 
                        isLocked && styles.disabledInput
                      ]} 
                      value={role.name} 
                      onChangeText={(text) => updateRole(role.id, text, role.capacity, role.registration_url, role.used_capacity)} 
                      editable={!isLocked}
                      placeholder="Role"
                    />
                    <TextInput 
                      style={[
                        styles.input, 
                        { flex: isSmallScreen ? 0 : 1, width: isSmallScreen ? '30%' : 'auto', marginRight: isSmallScreen ? 0 : 8, fontSize: isSmallScreen ? 14 : 16 }, 
                        isLocked && styles.disabledInput
                      ]} 
                      value={role.capacity} 
                      onChangeText={(text) => updateRole(role.id, role.name, text, role.registration_url, role.used_capacity)} 
                      keyboardType="numeric" 
                      editable={!isLocked}
                      placeholder="Slots"
                    />
                    <View style={[styles.usageInfo, isSmallScreen && { flex: 0, width: '100%', marginLeft: 0, marginTop: 12 }]}>
                      <View style={styles.usageHeader}>
                        <Text style={styles.usageLabel}>CAPACITY USAGE</Text>
                        <Text style={[styles.usageRemaining, parseInt(role.capacity) - role.used_capacity <= 5 && { color: '#ef4444' }]}>
                          {Math.max(0, parseInt(role.capacity) - role.used_capacity)} left
                        </Text>
                      </View>
                      <View style={styles.progressBarBg}>
                        <View 
                          style={[
                            styles.progressBarFill, 
                            { 
                              width: `${Math.min(100, (role.used_capacity / (parseInt(role.capacity) || 1)) * 100)}%`,
                              backgroundColor: (role.used_capacity / (parseInt(role.capacity) || 1)) >= 0.9 ? '#ef4444' : '#10b981'
                            }
                          ]} 
                        />
                      </View>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={[styles.roleUsageStats, { flex: 1, textAlign: 'left' }]}>
                          {role.used_capacity} / {role.capacity} registered
                        </Text>
                        {!isLocked && (
                          <TouchableOpacity onPress={() => removeRole(role.id)} style={[styles.deleteBtn, { height: 30, width: 30 }]}>
                            <Trash2 color="#ef4444" size={18} />
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                  
                  <View style={[styles.roleRow, { marginTop: 8 }]}>
                    <TextInput 
                      style={[styles.input, { flex: 1, marginRight: 8, fontSize: 12, paddingVertical: 8 }, isLocked && styles.disabledInput]} 
                      value={role.registration_url} 
                      onChangeText={(text) => updateRole(role.id, role.name, role.capacity, text, role.used_capacity)} 
                      placeholder="Registration Link (Optional)"
                      editable={!isLocked}
                    />
                    <TouchableOpacity 
                      onPress={() => {
                        const baseUrl = role.registration_url;
                        const finalUrl = baseUrl 
                          ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}quota_id=${role.id}`
                          : null;

                        // Determine dynamic type based on pre-reg role name
                        const roleLower = (role.name || '').toLowerCase();
                        let resolvedType = role.registration_url ? 'external-reg' : 'pre-reg';
                        if (roleLower.includes('employee') || roleLower.includes('faculty') || roleLower.includes('staff')) {
                          resolvedType = 'pre-reg-employee';
                        } else if (roleLower.includes('guest') || roleLower.includes('speaker') || roleLower.includes('visitor') || roleLower.includes('external')) {
                          resolvedType = 'pre-reg-guest';
                        }

                        navigation.navigate('QRGenerator', { 
                          roleName: role.name, 
                          url: finalUrl,
                          type: resolvedType,
                          isPreReg: true,
                          showControls: !role.registration_url,
                          capacity: role.capacity,
                          eventName,
                          venue,
                          eventDate: eventDate.toLocaleDateString(),
                          isOpen: isLocked
                        });
                      }}
                      style={[
                        styles.qrIconBtn, 
                        { 
                          width: 36, 
                          height: 36, 
                          backgroundColor: (() => {
                            if (role.registration_url) return 'rgba(16, 185, 129, 0.1)';
                            const roleLower = (role.name || '').toLowerCase();
                            if (roleLower.includes('employee') || roleLower.includes('faculty') || roleLower.includes('staff')) {
                              return 'rgba(16, 185, 129, 0.1)';
                            }
                            if (roleLower.includes('guest') || roleLower.includes('speaker') || roleLower.includes('visitor') || roleLower.includes('external')) {
                              return 'rgba(245, 158, 11, 0.1)';
                            }
                            return 'rgba(59, 130, 246, 0.1)';
                          })()
                        }
                      ]}
                    >
                      <QrCode 
                        color={(() => {
                          if (role.registration_url) return '#10b981';
                          const roleLower = (role.name || '').toLowerCase();
                          if (roleLower.includes('employee') || roleLower.includes('faculty') || roleLower.includes('staff')) {
                            return '#10b981';
                          }
                          if (roleLower.includes('guest') || roleLower.includes('speaker') || roleLower.includes('visitor') || roleLower.includes('external')) {
                            return '#f59e0b';
                          }
                          return '#3b82f6';
                        })()} 
                        size={18} 
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>

            {/* Save Button */}
            {!isLocked && (
              <TouchableOpacity 
                onPress={handleSaveEvent}
                style={[styles.saveButton, isSaving && styles.saveButtonDisabled, isSmallScreen && { paddingVertical: 14, borderRadius: 14 }]}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <>
                    <ClipboardCheck color="white" size={isSmallScreen ? 18 : 20} />
                    <Text style={[styles.saveButtonText, isSmallScreen && { fontSize: 14 }]}>Save Configuration</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </Animated.View>
        )}

        {activeTab === 'event-day' && (
          /* PHASE 2: EVENT DAY REGISTRATION TAB */
          <Animated.View>
            
            {/* Live Analytics Shortcut Card */}
            {/* Live Analytics Shortcut Card */}
            <TouchableOpacity 
              onPress={() => navigation.navigate('TurnoutDashboard')}
              style={[styles.card, styles.analyticsShortcut, isSmallScreen && { padding: 16 }]}
            >
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <TrendingUp color="#10b981" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Live Event Analytics</Text>
                </View>
                <ArrowRight color="#10b981" size={isSmallScreen ? 18 : 20} />
              </View>
              <View style={[styles.analyticsPreview, isSmallScreen && { padding: 12, marginTop: 12 }]}>
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, isSmallScreen && { fontSize: 18 }]}>{stats.total_attended}</Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>ARRIVED</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, isSmallScreen && { fontSize: 18 }]}>
                    {stats.total_registrations > 0 ? Math.round((stats.total_attended / stats.total_registrations) * 100) : 0}%
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>TURNOUT</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, isSmallScreen && { fontSize: 18 }]}>{stats.total_pending}</Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>PENDING</Text>
                </View>
              </View>
              <Text style={[styles.analyticsTapText, isSmallScreen && { fontSize: 11 }]}>Tap to view detailed breakdown →</Text>
            </TouchableOpacity>

            {/* Session QRs Section */}
            <Text style={styles.sectionLabel}>Event Day QR Outputs</Text>
            
            {/* Student AM Session Card */}
            <View style={[styles.roleCard, { marginBottom: 16, borderColor: 'rgba(59, 130, 246, 0.2)' }, isSmallScreen && { padding: 12 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Sun color="#3b82f6" size={isSmallScreen ? 16 : 18} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Student AM Session</Text>
                </View>
                <View style={[styles.cardHeaderRight, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  <View style={[styles.statusBadge, { backgroundColor: isLocked ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)', marginRight: isExtraSmall ? 0 : 10 }, isSmallScreen && { paddingHorizontal: 6 }]}>
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#3b82f6' }, isSmallScreen && { fontSize: 9 }]}>
                      {studentAmCount} SCANS
                    </Text>
                  </View>
                  <Switch
                    value={isStudentAmOpen}
                    onValueChange={(val) => handleToggleSessionStatus('am-reg', val)}
                    trackColor={{ false: "#1e293b", true: "#3b82f6" }}
                    thumbColor={isStudentAmOpen ? "#ffffff" : "#64748b"}
                    style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 0.9 }] } : {}}
                  />
                </View>
              </View>

              <View style={[styles.roleRow, { marginTop: 8 }]}>
                <TextInput 
                  style={[styles.input, { flex: 1, marginRight: 8, fontSize: 11, paddingVertical: 8 }]} 
                  value={studentAmLink} 
                  onChangeText={setStudentAmLink} 
                  placeholder="Paste Student AM Form Link"
                  placeholderTextColor="#475569"
                />
                <TouchableOpacity 
                  onPress={() => navigation.navigate('QRGenerator', { 
                    roleName: 'Student AM Session', 
                    url: studentAmLink,
                    isWalkIn: false,
                    showControls: true,
                    type: 'am-reg',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    isOpen: isLocked
                  })}
                  disabled={!studentAmLink}
                  style={[styles.qrIconBtn, { width: 36, height: 36, backgroundColor: studentAmLink ? 'rgba(59, 130, 246, 0.1)' : 'rgba(30, 41, 59, 0.5)', opacity: studentAmLink ? 1 : 0.5 }]}
                >
                  <QrCode color={studentAmLink ? "#3b82f6" : "#64748b"} size={18} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Student PM Session Card */}
            <View style={[styles.roleCard, { marginBottom: 16, borderColor: 'rgba(139, 92, 246, 0.2)' }, isSmallScreen && { padding: 12 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Moon color="#8b5cf6" size={isSmallScreen ? 16 : 18} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Student PM Session</Text>
                </View>
                <View style={[styles.cardHeaderRight, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  <View style={[styles.statusBadge, { backgroundColor: isLocked ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)', marginRight: isExtraSmall ? 0 : 10 }, isSmallScreen && { paddingHorizontal: 6 }]}>
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#3b82f6' }, isSmallScreen && { fontSize: 9 }]}>
                      {studentPmCount} SCANS
                    </Text>
                  </View>
                  <Switch
                    value={isStudentPmOpen}
                    onValueChange={(val) => handleToggleSessionStatus('pm-reg', val)}
                    trackColor={{ false: "#1e293b", true: "#8b5cf6" }}
                    thumbColor={isStudentPmOpen ? "#ffffff" : "#64748b"}
                    style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 0.9 }] } : {}}
                  />
                </View>
              </View>

              <View style={[styles.roleRow, { marginTop: 8 }]}>
                <TextInput 
                  style={[styles.input, { flex: 1, marginRight: 8, fontSize: 11, paddingVertical: 8 }]} 
                  value={studentPmLink} 
                  onChangeText={setStudentPmLink} 
                  placeholder="Paste Student PM Form Link"
                  placeholderTextColor="#475569"
                />
                <TouchableOpacity 
                  onPress={() => navigation.navigate('QRGenerator', { 
                    roleName: 'Student PM Session', 
                    url: studentPmLink,
                    isWalkIn: false,
                    showControls: true,
                    type: 'pm-reg',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    isOpen: isLocked
                  })}
                  disabled={!studentPmLink}
                  style={[styles.qrIconBtn, { width: 36, height: 36, backgroundColor: studentPmLink ? 'rgba(139, 92, 246, 0.1)' : 'rgba(30, 41, 59, 0.5)', opacity: studentPmLink ? 1 : 0.5 }]}
                >
                  <QrCode color={studentPmLink ? "#8b5cf6" : "#64748b"} size={18} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Employee Registration Card */}
            <View style={[styles.roleCard, { marginBottom: 16, borderColor: 'rgba(16, 185, 129, 0.2)' }, isSmallScreen && { padding: 12 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Briefcase color="#10b981" size={isSmallScreen ? 16 : 18} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Employee Registration</Text>
                </View>
                <View style={[styles.cardHeaderRight, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  <View style={[styles.statusBadge, { backgroundColor: isLocked ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)', marginRight: isExtraSmall ? 0 : 10 }, isSmallScreen && { paddingHorizontal: 6 }]}>
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#3b82f6' }, isSmallScreen && { fontSize: 9 }]}>
                      {employeeRegCount} SCANS
                    </Text>
                  </View>
                  <Switch
                    value={isEmployeeRegOpen}
                    onValueChange={(val) => handleToggleSessionStatus('employee-reg', val)}
                    trackColor={{ false: "#1e293b", true: "#10b981" }}
                    thumbColor={isEmployeeRegOpen ? "#ffffff" : "#64748b"}
                    style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 0.9 }] } : {}}
                  />
                </View>
              </View>

              <View style={[styles.roleRow, { marginTop: 8 }]}>
                <TextInput 
                  style={[styles.input, { flex: 1, marginRight: 8, fontSize: 11, paddingVertical: 8 }]} 
                  value={employeeRegLink} 
                  onChangeText={setEmployeeRegLink} 
                  placeholder="Paste Employee Registration Link"
                  placeholderTextColor="#475569"
                />
                <TouchableOpacity 
                  onPress={() => navigation.navigate('QRGenerator', { 
                    roleName: 'Employee Registration', 
                    url: employeeRegLink,
                    isWalkIn: false,
                    showControls: true,
                    type: 'employee-reg',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    isOpen: isLocked
                  })}
                  disabled={!employeeRegLink}
                  style={[styles.qrIconBtn, { width: 36, height: 36, backgroundColor: employeeRegLink ? 'rgba(16, 185, 129, 0.1)' : 'rgba(30, 41, 59, 0.5)', opacity: employeeRegLink ? 1 : 0.5 }]}
                >
                  <QrCode color={employeeRegLink ? "#10b981" : "#64748b"} size={18} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Guest Registration Card */}
            <View style={[styles.roleCard, { marginBottom: 16, borderColor: 'rgba(245, 158, 11, 0.2)' }, isSmallScreen && { padding: 12 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Users color="#f59e0b" size={isSmallScreen ? 16 : 18} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Guest Registration</Text>
                </View>
                <View style={[styles.cardHeaderRight, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  <View style={[styles.statusBadge, { backgroundColor: isLocked ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)', marginRight: isExtraSmall ? 0 : 10 }, isSmallScreen && { paddingHorizontal: 6 }]}>
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#3b82f6' }, isSmallScreen && { fontSize: 9 }]}>
                      {guestRegCount} SCANS
                    </Text>
                  </View>
                  <Switch
                    value={isGuestRegOpen}
                    onValueChange={(val) => handleToggleSessionStatus('walkin-guest', val)}
                    trackColor={{ false: "#1e293b", true: "#f59e0b" }}
                    thumbColor={isGuestRegOpen ? "#ffffff" : "#64748b"}
                    style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 0.9 }] } : {}}
                  />
                </View>
              </View>

              <View style={[styles.roleRow, { marginTop: 8 }]}>
                <TextInput 
                  style={[styles.input, { flex: 1, marginRight: 8, fontSize: 11, paddingVertical: 8 }]} 
                  value={guestRegLink} 
                  onChangeText={setGuestRegLink} 
                  placeholder="Paste Guest Registration Link"
                  placeholderTextColor="#475569"
                />
                <TouchableOpacity 
                  onPress={() => navigation.navigate('QRGenerator', { 
                    roleName: 'Guest Registration', 
                    url: guestRegLink,
                    isWalkIn: false,
                    showControls: true,
                    type: 'walkin-guest',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    isOpen: isLocked
                  })}
                  disabled={!guestRegLink}
                  style={[styles.qrIconBtn, { width: 36, height: 36, backgroundColor: guestRegLink ? 'rgba(245, 158, 11, 0.1)' : 'rgba(30, 41, 59, 0.5)', opacity: guestRegLink ? 1 : 0.5 }]}
                >
                  <QrCode color={guestRegLink ? "#f59e0b" : "#64748b"} size={18} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Poster Attendance Card */}
            <View style={[styles.roleCard, { marginBottom: 16, borderColor: 'rgba(236, 72, 153, 0.2)' }, isSmallScreen && { padding: 12 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Award color="#ec4899" size={isSmallScreen ? 16 : 18} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 15 }]}>Poster Attendance</Text>
                </View>
                <View style={[styles.cardHeaderRight, isExtraSmall && { width: '100%', justifyContent: 'space-between' }]}>
                  <View style={[styles.statusBadge, { backgroundColor: isLocked ? 'rgba(16, 185, 129, 0.1)' : 'rgba(236, 72, 153, 0.1)', marginRight: isExtraSmall ? 0 : 10 }, isSmallScreen && { paddingHorizontal: 6 }]}>
                    <Text style={[styles.statusBadgeText, { color: isLocked ? '#10b981' : '#ec4899' }, isSmallScreen && { fontSize: 9 }]}>
                      {posterAttendanceCount} SCANS
                    </Text>
                  </View>
                  <Switch
                    value={isPosterAttendanceOpen}
                    onValueChange={(val) => handleToggleSessionStatus('poster-attendance', val)}
                    trackColor={{ false: "#1e293b", true: "#ec4899" }}
                    thumbColor={isPosterAttendanceOpen ? "#ffffff" : "#64748b"}
                    style={Platform.OS === 'ios' ? { transform: [{ scale: isSmallScreen ? 0.8 : 0.9 }] } : {}}
                  />
                </View>
              </View>

              <View style={[styles.roleRow, { marginTop: 8 }]}>
                <TextInput 
                  style={[styles.input, { flex: 1, marginRight: 8, fontSize: 11, paddingVertical: 8 }]} 
                  value={posterAttendanceLink} 
                  onChangeText={setPosterAttendanceLink} 
                  placeholder="Paste Poster Attendance Link"
                  placeholderTextColor="#475569"
                />
                <TouchableOpacity 
                  onPress={() => navigation.navigate('QRGenerator', { 
                    roleName: 'Poster Attendance', 
                    url: posterAttendanceLink,
                    isWalkIn: false,
                    showControls: true,
                    type: 'poster-attendance',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    isOpen: isLocked
                  })}
                  disabled={!posterAttendanceLink}
                  style={[styles.qrIconBtn, { width: 36, height: 36, backgroundColor: posterAttendanceLink ? 'rgba(236, 72, 153, 0.1)' : 'rgba(30, 41, 59, 0.5)', opacity: posterAttendanceLink ? 1 : 0.5 }]}
                >
                  <QrCode color={posterAttendanceLink ? "#ec4899" : "#64748b"} size={18} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Public Walk-in Setup Section */}
            <Text style={[styles.sectionLabel, { marginTop: 12 }]}>Walk-In Management</Text>
            <TouchableOpacity 
              onPress={() => navigation.navigate('WalkInConfig')}
              style={styles.menuItem}
            >
              <View style={styles.menuItemLeft}>
                <View style={[styles.menuIcon, { backgroundColor: 'rgba(245, 158, 11, 0.1)' }]}>
                  <QrCode color="#f59e0b" size={20} />
                </View>
                <View>
                  <Text style={styles.menuItemTitle}>Public Walk-in Setup</Text>
                  <Text style={styles.menuItemSubtitle}>Configure Student, Employee & Guest links</Text>
                </View>
              </View>
              <ChevronRight color="#f59e0b" size={20} />
            </TouchableOpacity>

            {/* Manual Entry Section */}
            <Text style={[styles.sectionLabel, { marginTop: 12 }]}>Staff Manual Entry</Text>
            <TouchableOpacity 
              onPress={() => navigation.navigate('WalkInSelection')}
              style={styles.menuItem}
            >
              <View style={styles.menuItemLeft}>
                <View style={[styles.menuIcon, { backgroundColor: 'rgba(16, 185, 129, 0.1)' }]}>
                  <UserPlus color="#10b981" size={20} />
                </View>
                <View>
                  <Text style={styles.menuItemTitle}>Manual Walk-In Registration</Text>
                  <Text style={styles.menuItemSubtitle}>Register participants without internet</Text>
                </View>
              </View>
              <ChevronRight color="#10b981" size={20} />
            </TouchableOpacity>

            {/* Save Settings Button */}
            <TouchableOpacity 
              style={[styles.saveButton, { marginTop: 24, backgroundColor: '#0f172a' }]}
              onPress={handleSaveRegistrationSettings}
              disabled={isSaving || !eventId}
            >
              {isSaving ? (
                <ActivityIndicator color="white" />
              ) : (
                <>
                  <Save color="white" size={20} />
                  <Text style={styles.saveButtonText}>Save Registration Settings</Text>
                </>
              )}
            </TouchableOpacity>

          </Animated.View>
        )}

        {activeTab === 'post-event' && (
          /* PHASE 3: POST-EVENT TAB */
          <Animated.View entering={FadeInDown.duration(400)}>
            
            {/* Live Evaluation Analytics Shortcut Card */}
            <TouchableOpacity 
              onPress={() => navigation.navigate('EvaluationAnalytics', { eventId })}
              style={[styles.card, { backgroundColor: 'rgba(139, 92, 246, 0.05)', borderColor: 'rgba(139, 92, 246, 0.2)', marginBottom: 20, padding: isSmallScreen ? 16 : 24 }]}
            >
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <Star color="#8b5cf6" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Evaluation Pulse</Text>
                </View>
                <ArrowRight color="#8b5cf6" size={isSmallScreen ? 18 : 20} />
              </View>
              
              <View style={[styles.analyticsPreview, { backgroundColor: 'transparent', padding: 0, marginTop: 12 }]}>
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: '#3b82f6' }, isSmallScreen && { fontSize: 18 }]}>
                    {evalStats.amTotal}
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>AM RESPONSES</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: '#8b5cf6' }, isSmallScreen && { fontSize: 18 }]}>
                    {evalStats.pmTotal}
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>PM RESPONSES</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: '#fbbf24' }, isSmallScreen && { fontSize: 18 }]}>
                    {evalStats.avgRating}
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>AVG RATING</Text>
                </View>
                <View style={styles.previewDivider} />
                <View style={styles.previewItem}>
                  <Text style={[styles.previewValue, { color: '#10b981' }, isSmallScreen && { fontSize: 18 }]}>
                    {Math.round((evalStats.total / (stats.total_attended || 1)) * 100)}%
                  </Text>
                  <Text style={[styles.previewLabel, isSmallScreen && { fontSize: 8 }]}>ENGAGEMENT</Text>
                </View>
              </View>
              
              <Text style={[styles.analyticsTapText, { color: '#8b5cf6', marginTop: 12 }, isSmallScreen && { fontSize: 11 }]}>Tap to view detailed insights →</Text>
            </TouchableOpacity>
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <ClipboardCheck color="#10b981" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Participant Data</Text>
                </View>
              </View>

              <TouchableOpacity 
                onPress={() => navigation.navigate('Whitelist', { eventId })}
                style={[styles.menuItem, isSmallScreen && { padding: 12 }, { marginBottom: 0 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(16, 185, 129, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <Users color="#10b981" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Certificate Whitelist</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>View eligible participants</Text>
                  </View>
                </View>
                <ChevronRight color="#10b981" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>

              {/* Poster Clearance Whitelist */}
              <TouchableOpacity 
                onPress={() => navigation.navigate('PosterWhitelist', { eventId })}
                style={[styles.menuItem, isSmallScreen && { padding: 12 }, { marginBottom: 0, marginTop: 12, borderTopWidth: 1, borderTopColor: '#0f172a', paddingTop: 12 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(59, 130, 246, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <Award color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Poster Cleared Whitelist</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>View cleared poster presenters</Text>
                  </View>
                </View>
                <ChevronRight color="#3b82f6" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>
            </View>

            {/* Evaluation Form Design */}
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  <Edit3 color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Eval Form Builder</Text>
                </View>
              </View>
              
              <TouchableOpacity 
                onPress={() => setShowEvalSessionModal(true)}
                style={[styles.menuItem, isSmallScreen && { padding: 12 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(59, 130, 246, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <Plus color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Design Evaluation Form</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>Create questions</Text>
                  </View>
                </View>
                <ChevronRight color="#3b82f6" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>
            </View>

            {/* Evaluation Session Selection Modal */}
            <Modal
              visible={showEvalSessionModal}
              transparent
              animationType="fade"
              onRequestClose={() => setShowEvalSessionModal(false)}
            >
              <View style={styles.modalOverlay}>
                <View style={styles.modalContent}>
                  <Text style={styles.modalTitle}>Choose Session</Text>
                  <Text style={styles.modalSubtitle}>Which evaluation form would you like to design?</Text>
                  
                  <View style={styles.sessionGrid}>
                    <TouchableOpacity 
                      style={styles.sessionChoice}
                      onPress={() => {
                        setShowEvalSessionModal(false);
                        navigation.navigate('EvaluationForm', { eventId, sessionType: 'am-eval' });
                      }}
                    >
                      <View style={[styles.sessionIcon, { backgroundColor: 'rgba(59, 130, 246, 0.1)' }]}>
                        <Sun color="#3b82f6" size={24} />
                      </View>
                      <Text style={styles.sessionName}>AM Session</Text>
                    </TouchableOpacity>

                    <TouchableOpacity 
                      style={styles.sessionChoice}
                      onPress={() => {
                        setShowEvalSessionModal(false);
                        navigation.navigate('EvaluationForm', { eventId, sessionType: 'pm-eval' });
                      }}
                    >
                      <View style={[styles.sessionIcon, { backgroundColor: 'rgba(139, 92, 246, 0.1)' }]}>
                        <Moon color="#8b5cf6" size={24} />
                      </View>
                      <Text style={styles.sessionName}>PM Session</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity 
                    style={styles.cancelModalBtn}
                    onPress={() => setShowEvalSessionModal(false)}
                  >
                    <Text style={styles.cancelModalBtnText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>


            {/* Link Configuration Card */}
            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Sun color={isAmEvalOpen ? "#3b82f6" : "#64748b"} size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>AM Evaluation</Text>
                </View>
                <View style={[styles.statusBadge, { backgroundColor: isAmEvalOpen ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)' }, isSmallScreen && { paddingHorizontal: 8 }]}>
                  <Text style={[styles.statusBadgeText, { color: isAmEvalOpen ? '#10b981' : '#ef4444' }, isSmallScreen && { fontSize: 9 }]}>
                    {isAmEvalOpen ? 'OPEN' : 'CLOSED'}
                  </Text>
                </View>
              </View>

              <View style={[styles.controlRow, isSmallScreen && { padding: 12 }]}>
                <View>
                  <Text style={[styles.controlLabel, isSmallScreen && { fontSize: 13 }]}>Accept Submissions</Text>
                  <Text style={[styles.controlSubtitle, isSmallScreen && { fontSize: 11 }]}>Manual open/close</Text>
                </View>
                <TouchableOpacity 
                  onPress={() => handleToggleSessionStatus('am-eval', !isAmEvalOpen)}
                  style={[styles.toggleBtn, { backgroundColor: isAmEvalOpen ? '#3b82f6' : '#1e293b' }, isSmallScreen && { width: 36, height: 20 }]}
                >
                  <View style={[styles.toggleCircle, { transform: [{ translateX: isAmEvalOpen ? (isSmallScreen ? 16 : 20) : 0 }], width: isSmallScreen ? 16 : 20, height: isSmallScreen ? 16 : 20 }]} />
                </TouchableOpacity>
              </View>
              
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Paste Evaluation URL</Text>
                <TextInput 
                  style={[styles.input, isSmallScreen && { fontSize: 13, paddingVertical: 10 }]} 
                  value={amEvalLink} 
                  onChangeText={setAmEvalLink} 
                  placeholder="https://yourschool.edu/eval?session=am"
                />
              </View>

              <TouchableOpacity 
                onPress={() => {
                  const finalUrl = amEvalLink || (evaluationBaseUrl 
                    ? `${evaluationBaseUrl}${evaluationBaseUrl.includes('?') ? '&' : '?'}eventId=${eventId}&session=am-eval`
                    : null);
                  
                  navigation.navigate('QRGenerator', { 
                    roleName: 'AM Evaluation', 
                    url: finalUrl,
                    isOpen: isAmEvalOpen,
                    type: 'am-eval',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString()
                  });
                }}
                disabled={!amEvalLink && !evaluationBaseUrl}
                style={[styles.menuItem, { borderBottomWidth: 0, marginBottom: 0, opacity: (amEvalLink || evaluationBaseUrl) ? 1 : 0.4 }, isSmallScreen && { padding: 12 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(59, 130, 246, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <QrCode color="#3b82f6" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Generate AM QR</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>Link must be provided</Text>
                  </View>
                </View>
                <ChevronRight color="#3b82f6" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>
            </View>

            <View style={[styles.card, isSmallScreen && { padding: 16 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Moon color={isPmEvalOpen ? "#8b5cf6" : "#64748b"} size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>PM Evaluation</Text>
                </View>
                <View style={[styles.statusBadge, { backgroundColor: isPmEvalOpen ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)' }, isSmallScreen && { paddingHorizontal: 8 }]}>
                  <Text style={[styles.statusBadgeText, { color: isPmEvalOpen ? '#10b981' : '#ef4444' }, isSmallScreen && { fontSize: 9 }]}>
                    {isPmEvalOpen ? 'OPEN' : 'CLOSED'}
                  </Text>
                </View>
              </View>

              <View style={[styles.controlRow, isSmallScreen && { padding: 12 }]}>
                <View>
                  <Text style={[styles.controlLabel, isSmallScreen && { fontSize: 13 }]}>Accept Submissions</Text>
                  <Text style={[styles.controlSubtitle, isSmallScreen && { fontSize: 11 }]}>Manual open/close</Text>
                </View>
                <TouchableOpacity 
                  onPress={() => handleToggleSessionStatus('pm-eval', !isPmEvalOpen)}
                  style={[styles.toggleBtn, { backgroundColor: isPmEvalOpen ? '#8b5cf6' : '#1e293b' }, isSmallScreen && { width: 36, height: 20 }]}
                >
                  <View style={[styles.toggleCircle, { transform: [{ translateX: isPmEvalOpen ? (isSmallScreen ? 16 : 20) : 0 }], width: isSmallScreen ? 16 : 20, height: isSmallScreen ? 16 : 20 }]} />
                </TouchableOpacity>
              </View>
              
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Paste Evaluation URL</Text>
                <TextInput 
                  style={[styles.input, isSmallScreen && { fontSize: 13, paddingVertical: 10 }]} 
                  value={pmEvalLink} 
                  onChangeText={setPmEvalLink} 
                  placeholder="https://yourschool.edu/eval?session=pm"
                />
              </View>

              <TouchableOpacity 
                onPress={() => {
                  const finalUrl = pmEvalLink || (evaluationBaseUrl 
                    ? `${evaluationBaseUrl}${evaluationBaseUrl.includes('?') ? '&' : '?'}eventId=${eventId}&session=pm-eval`
                    : null);
                  
                  navigation.navigate('QRGenerator', { 
                    roleName: 'PM Evaluation', 
                    url: finalUrl,
                    isOpen: isPmEvalOpen,
                    type: 'pm-eval',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString()
                  });
                }}
                disabled={!pmEvalLink && !evaluationBaseUrl}
                style={[styles.menuItem, { borderBottomWidth: 0, marginBottom: 0, opacity: (pmEvalLink || evaluationBaseUrl) ? 1 : 0.4 }, isSmallScreen && { padding: 12 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(139, 92, 246, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <QrCode color="#8b5cf6" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Generate PM QR</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>Link must be provided</Text>
                  </View>
                </View>
                <ChevronRight color="#8b5cf6" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>
            </View>

            {/* Poster Participant Clearance QR */}
            <View style={[styles.card, { borderColor: 'rgba(236, 72, 153, 0.2)' }, isSmallScreen && { padding: 16 }]}>
              <View style={[styles.cardHeaderRow, isExtraSmall && { flexDirection: 'column', alignItems: 'flex-start', gap: 10 }]}>
                <View style={styles.cardHeaderLeft}>
                  <Award color={isPosterClearanceOpen ? "#ec4899" : "#64748b"} size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.cardTitle, isSmallScreen && { fontSize: 16 }]}>Poster Clearance</Text>
                </View>
                <View style={[styles.statusBadge, { backgroundColor: isPosterClearanceOpen ? 'rgba(236, 72, 153, 0.1)' : 'rgba(239, 68, 68, 0.1)' }, isSmallScreen && { paddingHorizontal: 8 }]}>
                  <Text style={[styles.statusBadgeText, { color: isPosterClearanceOpen ? '#ec4899' : '#ef4444' }, isSmallScreen && { fontSize: 9 }]}>
                    {isPosterClearanceOpen ? 'OPEN' : 'CLOSED'}
                  </Text>
                </View>
              </View>

              <View style={[styles.controlRow, isSmallScreen && { padding: 12 }]}>
                <View>
                  <Text style={[styles.controlLabel, isSmallScreen && { fontSize: 13 }]}>Accept Clearance Scans</Text>
                  <Text style={[styles.controlSubtitle, isSmallScreen && { fontSize: 11 }]}>Poster Certificates</Text>
                </View>
                <TouchableOpacity 
                  onPress={() => handleToggleSessionStatus('poster-clearance', !isPosterClearanceOpen)}
                  style={[styles.toggleBtn, { backgroundColor: isPosterClearanceOpen ? '#ec4899' : '#1e293b' }, isSmallScreen && { width: 36, height: 20 }]}
                >
                  <View style={[styles.toggleCircle, { transform: [{ translateX: isPosterClearanceOpen ? (isSmallScreen ? 16 : 20) : 0 }], width: isSmallScreen ? 16 : 20, height: isSmallScreen ? 16 : 20 }]} />
                </TouchableOpacity>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Poster Clearance URL</Text>
                <TextInput 
                  style={[styles.input, isSmallScreen && { fontSize: 13, paddingVertical: 10 }]} 
                  value={posterClearanceLink} 
                  onChangeText={setPosterClearanceLink} 
                  placeholder="https://yourschool.edu/poster-clearance"
                  placeholderTextColor="#475569"
                />
              </View>

              <TouchableOpacity 
                onPress={() => {
                  const finalUrl = posterClearanceLink || (evaluationBaseUrl 
                    ? `${evaluationBaseUrl}${evaluationBaseUrl.includes('?') ? '&' : '?'}eventId=${eventId}&session=poster_clearance`
                    : null);
                  
                  navigation.navigate('QRGenerator', { 
                    roleName: 'Poster Clearance', 
                    url: finalUrl,
                    isOpen: isPosterClearanceOpen,
                    type: 'poster-clearance',
                    eventName,
                    venue,
                    eventDate: eventDate.toLocaleDateString(),
                    showControls: true
                  });
                }}
                disabled={!posterClearanceLink && !evaluationBaseUrl}
                style={[styles.menuItem, { borderBottomWidth: 0, marginBottom: 0, opacity: (posterClearanceLink || evaluationBaseUrl) ? 1 : 0.4 }, isSmallScreen && { padding: 12 }]}
              >
                <View style={styles.menuItemLeft}>
                  <View style={[styles.menuIcon, { backgroundColor: 'rgba(236, 72, 153, 0.1)' }, isSmallScreen && { width: 36, height: 36, marginRight: 12 }]}>
                    <QrCode color="#ec4899" size={isSmallScreen ? 18 : 20} />
                  </View>
                  <View>
                    <Text style={[styles.menuItemTitle, isSmallScreen && { fontSize: 14 }]}>Generate Clearance QR</Text>
                    <Text style={[styles.menuItemSubtitle, isSmallScreen && { fontSize: 11 }]}>Link must be provided</Text>
                  </View>
                </View>
                <ChevronRight color="#ec4899" size={isSmallScreen ? 18 : 20} />
              </TouchableOpacity>
            </View>

            {/* Save Post-Event Settings Button */}
            <TouchableOpacity 
              style={[styles.saveButton, { marginTop: 24, backgroundColor: '#0f172a' }, isSmallScreen && { paddingVertical: 14, borderRadius: 14 }]}
              onPress={handleSaveRegistrationSettings}
              disabled={isSaving || !eventId}
            >
              {isSaving ? (
                <ActivityIndicator color="white" />
              ) : (
                <>
                  <Save color="white" size={isSmallScreen ? 18 : 20} />
                  <Text style={[styles.saveButtonText, isSmallScreen && { fontSize: 14 }]}>Save Post-Event Settings</Text>
                </>
              )}
            </TouchableOpacity>

          </Animated.View>
        )}

        <View style={styles.footerCredits}>
          <Text style={styles.devLabel}>ZapRoll Developed by:</Text>
          <Text style={styles.devNames}>Adrian Frivaldo • Erickson Guhilde</Text>
        </View>

        <View style={{ height: 100 }} />
          </>
        )}
      </ScrollView>
      </TourTarget>

      <FeedbackModal
        visible={feedbackVisible}
        title={feedbackConfig.title}
        message={feedbackConfig.message}
        type={feedbackConfig.type}
        onConfirm={feedbackConfig.onConfirm}
        confirmLabel={feedbackConfig.confirmLabel}
        onClose={() => setFeedbackVisible(false)}
      />
    </View>
  );
};

export default AdminScreen;
