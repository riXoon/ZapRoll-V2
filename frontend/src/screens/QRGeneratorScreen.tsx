import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { FeedbackModal } from '../components/FeedbackModal';
import {
  ArrowLeft,
  Award,
  Briefcase,
  Calendar,
  ClipboardCheck,
  Download,
  Globe,
  Lock,
  Moon,
  QrCode,
  Share2,
  Star,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import ViewShot, { type ViewShotRef } from 'react-native-view-shot';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import { eventLayout } from '../components/eventLayout';
import { eventPalette as palette } from '../components/eventPalette';

const saveQrToFiles =
  Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

type ToneConfig = {
  ink: string;
  surface: string;
  edge: string;
  solid: string;
  headerTint: string;
  label: string;
  cta: string;
  instruction: string;
};

type DayToneSwatch = Pick<ToneConfig, 'ink' | 'surface' | 'edge' | 'solid' | 'headerTint'>;

const SESSION_DAY_TONES: DayToneSwatch[] = [
  {
    ...palette.amber,
    solid: '#d97706',
    headerTint: 'rgba(245, 158, 11, 0.08)',
  },
  {
    ...palette.blue,
    solid: '#2563eb',
    headerTint: 'rgba(59, 130, 246, 0.09)',
  },
  {
    ...palette.violet,
    solid: '#7c3aed',
    headerTint: 'rgba(139, 92, 246, 0.09)',
  },
  {
    ink: '#22d3ee',
    surface: '#083344',
    edge: '#06b6d4',
    solid: '#0891b2',
    headerTint: 'rgba(6, 182, 212, 0.09)',
  },
  {
    ink: '#f9a8d4',
    surface: '#500724',
    edge: '#ec4899',
    solid: '#db2777',
    headerTint: 'rgba(236, 72, 153, 0.09)',
  },
  {
    ...palette.emerald,
    solid: '#059669',
    headerTint: 'rgba(16, 185, 129, 0.08)',
  },
];

function resolveSessionDayNumber(sessionDayNumber?: number, sessionDay?: string): number | null {
  if (typeof sessionDayNumber === 'number' && Number.isFinite(sessionDayNumber) && sessionDayNumber >= 1) {
    return Math.floor(sessionDayNumber);
  }
  if (typeof sessionDay === 'string') {
    const match = sessionDay.match(/\bday\s+(\d+)\b/i);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
  }
  return null;
}

function resolveQrTone(
  type: string | undefined,
  isPreReg: boolean | undefined,
  isWalkIn: boolean | undefined,
  scheduled: boolean,
  dayNumber?: number | null,
): ToneConfig {
  if (isPreReg || type === 'pre-reg') {
    return {
      ...palette.emerald,
      solid: '#059669',
      headerTint: 'rgba(16, 185, 129, 0.08)',
      label: 'PRE-REGISTRATION',
      cta: 'SCAN TO PRE-REGISTER',
      instruction: scheduled
        ? 'Note: This is only a pre-registration to reserve your slot — you still need to fill out the attendance form on event day.'
        : 'Note: This is only a pre-registration to reserve your slot — you still need to fill out the attendance form on event day.',
    };
  }
  if (type === 'walkin' || isWalkIn) {
    return {
      ...palette.emerald,
      solid: '#059669',
      headerTint: 'rgba(16, 185, 129, 0.08)',
      label: 'WALK-IN CHECK-IN',
      cta: 'SCAN FOR WALK-IN CHECK-IN',
      instruction: 'Scan at the registration desk, choose an open session with available seats, and check in immediately.',
    };
  }
  if (type === 'session-attendance' || type === 'student-checkin') {
    const daySwatch = dayNumber && dayNumber >= 1
      ? SESSION_DAY_TONES[(dayNumber - 1) % SESSION_DAY_TONES.length]
      : SESSION_DAY_TONES[0];
    return {
      ...daySwatch,
      label: 'SESSION ATTENDANCE',
      cta: 'SCAN TO CHECK IN',
      instruction: type === 'student-checkin'
        ? 'Scan and enter your student number to check in for your selected session.'
        : 'Scan to confirm your attendance for this session.',
    };
  }
  if (type === 'session-eval' || type?.includes('eval')) {
    return {
      ...palette.violet,
      solid: '#7c3aed',
      headerTint: 'rgba(139, 92, 246, 0.09)',
      label: 'SESSION EVALUATION',
      cta: 'SCAN TO EVALUATE SESSION',
      instruction: 'Scan to submit your feedback and evaluation for this session.',
    };
  }
  if (type?.includes('pm')) {
    return {
      ...palette.violet,
      solid: '#7c3aed',
      headerTint: 'rgba(139, 92, 246, 0.09)',
      label: 'PM SESSION',
      cta: 'SCAN FOR PM SESSION',
      instruction: 'Scan this QR code to access the afternoon session form.',
    };
  }
  if (type?.includes('employee')) {
    return {
      ...palette.emerald,
      solid: '#059669',
      headerTint: 'rgba(16, 185, 129, 0.08)',
      label: 'FACULTY / STAFF',
      cta: 'SCAN TO REGISTER',
      instruction: 'Scan this QR code to access the faculty and staff registration form.',
    };
  }
  if (type?.includes('guest')) {
    return {
      ...palette.amber,
      solid: '#d97706',
      headerTint: 'rgba(245, 158, 11, 0.08)',
      label: 'GUEST ACCESS',
      cta: 'SCAN TO REGISTER',
      instruction: 'Scan this QR code to access the guest registration form.',
    };
  }
  if (type?.includes('poster')) {
    return {
      ink: '#f9a8d4',
      surface: '#500724',
      edge: '#ec4899',
      solid: '#db2777',
      headerTint: 'rgba(236, 72, 153, 0.09)',
      label: 'POSTER PRESENTER',
      cta: 'SCAN FOR POSTER ACCESS',
      instruction: 'Scan this QR code to access the poster presenter form.',
    };
  }
  return {
    ...palette.blue,
    solid: palette.primary,
    headerTint: 'rgba(59, 130, 246, 0.08)',
    label: 'EVENT ACCESS',
    cta: 'SCAN WITH CAMERA',
    instruction: 'Scan this QR code to open the event form in your mobile browser.',
  };
}

function PurposeIcon({ type, isPreReg, isWalkIn, color, size = 18 }: {
  type?: string; isPreReg?: boolean; isWalkIn?: boolean; color: string; size?: number;
}) {
  if (isPreReg || type === 'pre-reg') return <UserPlus color={color} size={size} />;
  if (type === 'walkin' || isWalkIn) return <QrCode color={color} size={size} />;
  if (type === 'session-attendance' || type === 'student-checkin') return <ClipboardCheck color={color} size={size} />;
  if (type === 'session-eval' || type?.includes('eval')) return <Star color={color} size={size} />;
  if (type?.includes('pm')) return <Moon color={color} size={size} />;
  if (type?.includes('employee')) return <Briefcase color={color} size={size} />;
  if (type?.includes('guest')) return <Users color={color} size={size} />;
  if (type?.includes('poster')) return <Award color={color} size={size} />;
  if (type === 'external-reg') return <Globe color={color} size={size} />;
  return <Sun color={color} size={size} />;
}

const QRGeneratorScreen = ({ route, navigation }: any) => {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const qrRef = useRef<any>(null);
  const viewShotRef = useRef<ViewShotRef>(null);
  const {
    roleName,
    title,
    capacity,
    url,
    type,
    eventName,
    isPreReg,
    isWalkIn,
    sessionDay,
    sessionDayNumber,
  } = route.params || { roleName: 'General', capacity: '100', eventName: 'Synergy 2026' };

  const isUrlMode = Boolean(url);
  const scheduled = route.params?.eventMode === 'scheduled';
  const isOpen = route.params?.isOpen !== false;
  const isPreRegCard = Boolean(isPreReg || type === 'pre-reg');
  const isAttendanceCard = type === 'session-attendance' || type === 'student-checkin';
  const qrSize = Math.min(220, Math.max(170, width - 120));
  const resolvedDayNumber = resolveSessionDayNumber(sessionDayNumber, sessionDay);
  const tone = resolveQrTone(type, isPreReg, isWalkIn, scheduled, resolvedDayNumber);
  const baseTitle = (title || roleName || eventName || 'Event Access').trim();
  const displayTitle = isAttendanceCard && !/attendance\s*form/i.test(baseTitle)
    ? `${baseTitle} — Attendance Form`
    : baseTitle;

  const [isDownloading, setIsDownloading] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [feedbackConfig, setFeedbackConfig] = useState<{
    title: string;
    message: string;
    type: 'success' | 'error' | 'info' | 'confirm';
    onConfirm?: () => void;
  }>({
    title: '',
    message: '',
    type: 'info',
  });

  const showAlert = (
    alertTitle: string,
    message: string,
    alertType: 'success' | 'error' | 'info' | 'confirm' = 'info',
    onConfirm?: () => void,
  ) => {
    setFeedbackConfig({ title: alertTitle, message, type: alertType, onConfirm });
    setFeedbackVisible(true);
  };

  const qrData = isUrlMode ? url : JSON.stringify({
    role: roleName,
    type,
    eventId: 'SYNERGY_2026',
    timestamp: new Date().toISOString(),
  });

  const handleShare = async () => {
    try {
      await Share.share({
        message: isUrlMode
          ? [eventName, displayTitle !== eventName ? displayTitle : null, sessionDay || null, url].filter(Boolean).join('\n')
          : `ZapRoll Event Access Code for ${displayTitle}. Scan this code during registration.`,
      });
    } catch (error) {
      console.log(error);
    }
  };

  const handleDownload = async () => {
    if (!isOpen) {
      showAlert('Access Restricted', 'Enable this session first before downloading the QR code.', 'error');
      return;
    }

    try {
      setIsDownloading(true);

      if (saveQrToFiles) {
        const storage = FileSystem.StorageAccessFramework;
        const permission = await storage.requestDirectoryPermissionsAsync();
        if (!permission.granted) return;

        const uri = await viewShotRef.current?.capture?.();
        if (!uri) throw new Error('Unable to capture the QR image.');

        const encoding = FileSystem.EncodingType.Base64;
        const image = await FileSystem.readAsStringAsync(uri, { encoding });
        const fileBase = sessionDay ? `${sessionDay}-${displayTitle}` : displayTitle;
        const safeName = `ZapRoll-${fileBase.replace(/[^a-zA-Z0-9-_]+/g, '-').slice(0, 50)}`;
        const destination = await storage.createFileAsync(permission.directoryUri, safeName, 'image/png');
        await storage.writeAsStringAsync(destination, image, { encoding });
        showAlert('Saved to Files', 'The printable QR card has been saved to your selected folder.', 'success');
        return;
      }

      const MediaLibrary = await import('expo-media-library/legacy');
      const { status } = await MediaLibrary.requestPermissionsAsync(false, ['photo']);
      if (status !== 'granted') {
        showAlert('Permission Required', 'Please allow photo library access to save the QR code.', 'error');
        return;
      }

      const uri = await viewShotRef.current?.capture?.();
      if (!uri) throw new Error('Unable to capture the QR image.');

      const asset = await MediaLibrary.createAssetAsync(uri);
      await MediaLibrary.createAlbumAsync('ZapRoll QRs', asset, false);

      showAlert(
        'Saved to Gallery',
        `The ${displayTitle} QR card has been saved to your "ZapRoll QRs" album.`,
        'success',
      );
    } catch (error) {
      console.log(error);
      showAlert('Download Error', 'Something went wrong while saving the QR image.', 'error');
    } finally {
      setIsDownloading(false);
    }
  };

  const exportHeadline = (() => {
    const upperBase = displayTitle.toUpperCase();
    if (isPreReg || type === 'pre-reg') {
      if (upperBase.endsWith('PRE-REGISTRATION')) return upperBase;
      if (upperBase.endsWith('REGISTRATION')) return upperBase.replace(/REGISTRATION$/, 'PRE-REGISTRATION');
      return upperBase;
    }
    return upperBase;
  })();

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Top Navigation Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={eventLayout.iconButton}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft color={palette.text} size={20} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.headerTitle}>Access QR code</Text>
          {!!eventName && <Text style={styles.headerSub} numberOfLines={1}>{eventName}</Text>}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.content}>
          {/* Main Pass Card */}
          <Animated.View
            entering={FadeInUp.duration(260)}
            style={[styles.passCard, { borderColor: isOpen ? tone.edge : '#7f1d1d' }]}
          >
            {/* Top Accent Ribbon */}
            <View style={[styles.topAccentRibbon, { backgroundColor: isOpen ? tone.edge : palette.rose.edge }]} />

            {/* Tinted Header Section */}
            <View style={[styles.passHeaderBand, { backgroundColor: isOpen ? tone.headerTint : 'rgba(244, 63, 94, 0.08)' }]}>
              <View style={styles.passTopBar}>
                <View style={[styles.purposePill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                  <PurposeIcon type={type} isPreReg={isPreReg} isWalkIn={isWalkIn} color={tone.ink} size={14} />
                  <Text style={[styles.purposeText, { color: tone.ink }]}>{tone.label}</Text>
                </View>
                <View style={[styles.livePill, isOpen ? styles.livePillOpen : styles.livePillClosed]}>
                  <View style={[styles.liveDot, { backgroundColor: isOpen ? palette.emerald.ink : palette.rose.ink }]} />
                  <Text style={[styles.liveText, { color: isOpen ? palette.emerald.ink : palette.rose.ink }]}>
                    {isOpen ? 'Active' : 'Restricted'}
                  </Text>
                </View>
              </View>

              <View style={styles.passHeadingBlock}>
                {!!eventName && displayTitle !== eventName && (
                  <Text style={styles.passEventEyebrow} numberOfLines={1}>{eventName.toUpperCase()}</Text>
                )}
                <Text style={styles.passTitle}>{displayTitle}</Text>
                {!!sessionDay && (
                  <View style={[styles.sessionDayPill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                    <Calendar size={13} color={tone.ink} />
                    <Text style={[styles.sessionDayText, { color: tone.ink }]}>{sessionDay}</Text>
                  </View>
                )}
                {!isUrlMode && !!capacity && (
                  <View style={[styles.capacityPill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                    <Text style={[styles.capacityText, { color: tone.ink }]}>{capacity} Slots Allocated</Text>
                  </View>
                )}
              </View>
            </View>

            {/* Perforated Ticket Divider */}
            <View style={styles.ticketDividerRow}>
              <View style={styles.ticketNotchLeft} />
              <View style={styles.ticketDashedLine} />
              <View style={styles.ticketNotchRight} />
            </View>

            {/* High-Contrast QR Stage with Scanner Reticles */}
            <View style={styles.qrStageWrapper}>
              {isOpen ? (
                <View style={styles.qrReticleFrame}>
                  <View style={[styles.reticleCorner, styles.reticleTL, { borderColor: tone.edge }]} />
                  <View style={[styles.reticleCorner, styles.reticleTR, { borderColor: tone.edge }]} />
                  <View style={[styles.reticleCorner, styles.reticleBL, { borderColor: tone.edge }]} />
                  <View style={[styles.reticleCorner, styles.reticleBR, { borderColor: tone.edge }]} />
                  <View style={styles.qrWhiteStage}>
                    <QRCode
                      value={qrData}
                      size={qrSize}
                      color="#0f172a"
                      backgroundColor="#ffffff"
                      quietZone={12}
                      getRef={(c) => (qrRef.current = c)}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.restrictedBox}>
                  <View style={styles.restrictedIconWrap}>
                    <Lock color={palette.rose.ink} size={32} />
                  </View>
                  <Text style={styles.restrictedTitle}>Access Restricted</Text>
                  <Text style={styles.restrictedBody}>
                    This session is currently disabled. Enable it in Event Settings to display an active QR code.
                  </Text>
                </View>
              )}

              {isOpen && (
                <View style={[styles.scanCtaPill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                  <QrCode size={13} color={tone.ink} />
                  <Text style={[styles.scanCtaText, { color: tone.ink }]}>{tone.cta}</Text>
                </View>
              )}
              {isPreRegCard ? (
                <View style={styles.preRegNoticeBox}>
                  <Text style={styles.preRegNoticeBadge}>IMPORTANT</Text>
                  <Text style={styles.preRegNoticeText}>{tone.instruction}</Text>
                </View>
              ) : (
                <Text style={styles.scanHint}>{tone.instruction}</Text>
              )}
            </View>
          </Animated.View>

          {/* Primary & Secondary Actions */}
          <Animated.View entering={FadeInDown.delay(120).duration(260)} style={styles.actions}>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={isDownloading || !isOpen}
              onPress={handleDownload}
              style={[
                styles.downloadBtn,
                { backgroundColor: tone.solid },
                (isDownloading || !isOpen) && styles.disabledBtn,
              ]}
            >
              {isDownloading ? (
                <ActivityIndicator color="white" size={18} />
              ) : (
                <Download color="white" size={19} />
              )}
              <Text style={styles.downloadBtnText}>
                {isDownloading ? 'Saving PNG…' : saveQrToFiles ? 'Save PNG to Files' : 'Download Printable PNG'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleShare}
              style={[styles.shareBtn, { borderColor: tone.edge }]}
            >
              <Share2 color={tone.ink} size={18} />
              <Text style={[styles.shareBtnText, { color: tone.ink }]}>
                {isUrlMode ? 'Share link' : 'Share to team'}
              </Text>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </ScrollView>

      {/* HIDDEN PRINTABLE EXPORT TEMPLATE (POSTER-GRADE STAND CARD) */}
      <View style={styles.hiddenContainer} pointerEvents="none">
        <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 1.0 }}>
          <View style={styles.exportCard}>
            {/* Top Color Accent Strip */}
            <View style={[styles.exportTopStrip, { backgroundColor: tone.edge }]} />

            {/* Brand & Purpose Header */}
            <View style={[styles.exportHeader, { backgroundColor: tone.headerTint }]}>
              <View style={styles.exportBrandRow}>
                <Image
                  source={scheduled ? require('../../assets/icon.png') : require('../../assets/Synergy-01.png')}
                  style={styles.exportLogo}
                  resizeMode="contain"
                />
                <View style={styles.exportBrandCopy}>
                  <Text style={styles.exportEvent} numberOfLines={2}>
                    {eventName || (scheduled ? 'ZAPROLL' : 'SYNERGY')}
                  </Text>
                  <Text style={[styles.exportBrand, { color: tone.ink }]}>
                    {scheduled ? 'ZAPROLL' : 'SYNERGY'}
                  </Text>
                </View>
              </View>
              <View style={[styles.exportBadge, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                <PurposeIcon type={type} isPreReg={isPreReg} isWalkIn={isWalkIn} color={tone.ink} size={14} />
                <Text style={[styles.exportBadgeText, { color: tone.ink }]}>{tone.label}</Text>
              </View>
            </View>

            {/* Session / Form Headline Above QR */}
            <View style={styles.exportTitleSection}>
              <Text style={styles.exportRoleName}>{exportHeadline}</Text>
              {!!sessionDay && (
                <View style={[styles.exportDayPill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                  <Calendar size={14} color={tone.ink} />
                  <Text style={[styles.exportDayText, { color: tone.ink }]}>{sessionDay.toUpperCase()}</Text>
                </View>
              )}
              <View style={[styles.exportDivider, { backgroundColor: tone.edge }]} />
            </View>

            {/* Framed High-Contrast QR Stage */}
            <View style={styles.exportBody}>
              <View style={styles.exportReticleFrame}>
                <View style={[styles.exportReticleCorner, styles.reticleTL, { borderColor: tone.edge }]} />
                <View style={[styles.exportReticleCorner, styles.reticleTR, { borderColor: tone.edge }]} />
                <View style={[styles.exportReticleCorner, styles.reticleBL, { borderColor: tone.edge }]} />
                <View style={[styles.exportReticleCorner, styles.reticleBR, { borderColor: tone.edge }]} />
                <View style={styles.exportQrWrapper}>
                  <QRCode
                    value={qrData}
                    size={260}
                    color="#0f172a"
                    backgroundColor="#ffffff"
                    quietZone={16}
                  />
                </View>
              </View>

              <View style={[styles.exportCtaPill, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                <QrCode size={15} color={tone.ink} />
                <Text style={[styles.exportCtaText, { color: tone.ink }]}>{tone.cta}</Text>
              </View>

              <View style={[styles.exportInstructionBox, isPreRegCard && styles.exportPreRegNoticeBox]}>
                {isPreRegCard && <Text style={styles.exportPreRegBadge}>IMPORTANT NOTICE</Text>}
                <Text style={[styles.exportDisclaimer, isPreRegCard && styles.exportPreRegText]}>
                  {tone.instruction}
                </Text>
              </View>
            </View>

            {/* Minimal Print Footer */}
            <View style={styles.exportFooter}>
              <Text style={styles.footerText}>
                <Text style={styles.footerHighlight}>{scheduled ? eventName : 'SYNERGY 2026'}</Text> • POWERED BY{' '}
                <Text style={styles.footerHighlight}>ZAPROLL</Text>
              </Text>
              <Text style={styles.footerDevText}>
                Developed by <Text style={styles.footerDevNames}>Adrian Frivaldo &amp; Erickson Guhilde</Text>
              </Text>
            </View>
          </View>
        </ViewShot>
      </View>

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
  container: {
    flex: 1,
    backgroundColor: palette.canvas,
  },
  header: {
    ...eventLayout.frame,
    paddingTop: 12,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    ...eventLayout.sectionTitle,
    fontSize: 21,
  },
  headerSub: {
    color: palette.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  scrollContent: {
    flexGrow: 1,
  },
  content: {
    ...eventLayout.frame,
    maxWidth: 520,
    paddingTop: 8,
    gap: 16,
  },
  passCard: {
    width: '100%',
    backgroundColor: palette.surface,
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
  },
  topAccentRibbon: {
    height: 5,
    width: '100%',
  },
  passHeaderBand: {
    width: '100%',
  },
  passTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
  },
  purposePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  purposeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  livePillOpen: {
    backgroundColor: palette.emerald.surface,
  },
  livePillClosed: {
    backgroundColor: palette.rose.surface,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  liveText: {
    fontSize: 12,
    fontWeight: '700',
  },
  passHeadingBlock: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    alignItems: 'center',
    gap: 6,
  },
  passEventEyebrow: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  passTitle: {
    color: palette.text,
    fontSize: 21,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 27,
  },
  sessionDayPill: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  sessionDayText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  capacityPill: {
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  capacityText: {
    fontSize: 12,
    fontWeight: '700',
  },
  ticketDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 20,
  },
  ticketNotchLeft: {
    width: 10,
    height: 20,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
    backgroundColor: palette.canvas,
  },
  ticketDashedLine: {
    flex: 1,
    height: 1,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#334155',
    marginHorizontal: 8,
  },
  ticketNotchRight: {
    width: 10,
    height: 20,
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
    backgroundColor: palette.canvas,
  },
  qrStageWrapper: {
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 18,
    gap: 12,
  },
  qrReticleFrame: {
    position: 'relative',
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticleCorner: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderWidth: 3,
  },
  reticleTL: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: 12,
  },
  reticleTR: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: 12,
  },
  reticleBL: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: 12,
  },
  reticleBR: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: 12,
  },
  qrWhiteStage: {
    padding: 14,
    backgroundColor: '#ffffff',
    borderRadius: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: 6,
  },
  scanCtaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 2,
  },
  scanCtaText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  restrictedBox: {
    width: '100%',
    paddingVertical: 28,
    paddingHorizontal: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: palette.rose.edge,
    backgroundColor: palette.canvas,
    alignItems: 'center',
    gap: 10,
  },
  restrictedIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: palette.rose.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restrictedTitle: {
    color: palette.rose.ink,
    fontSize: 16,
    fontWeight: '800',
  },
  restrictedBody: {
    color: palette.muted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  scanHint: {
    color: palette.secondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 6,
  },
  actions: {
    width: '100%',
    gap: 10,
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    paddingVertical: 13,
    paddingHorizontal: 18,
    borderRadius: 14,
    gap: 10,
  },
  disabledBtn: {
    opacity: 0.45,
  },
  downloadBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 14,
    borderWidth: 1,
    backgroundColor: palette.surface,
    gap: 10,
  },
  shareBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  // Hidden Printable Export Card (Poster-Grade Stand Card)
  hiddenContainer: {
    position: 'absolute',
    left: -1200,
    width: 480,
  },
  exportCard: {
    width: 480,
    backgroundColor: palette.canvas,
    borderWidth: 2,
    borderColor: palette.edge,
    overflow: 'hidden',
  },
  exportTopStrip: {
    height: 10,
    width: '100%',
  },
  exportHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 28,
    paddingVertical: 22,
    borderBottomWidth: 1,
    borderBottomColor: palette.edge,
  },
  exportBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  exportLogo: {
    width: 48,
    height: 48,
  },
  exportBrandCopy: {
    flex: 1,
  },
  exportEvent: {
    fontSize: 20,
    fontWeight: '900',
    color: '#ffffff',
    lineHeight: 24,
  },
  exportBrand: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2,
    marginTop: 3,
    opacity: 0.9,
  },
  exportBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  exportBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  exportTitleSection: {
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingTop: 26,
    paddingBottom: 14,
  },
  exportRoleName: {
    fontSize: 23,
    fontWeight: '900',
    color: '#ffffff',
    textAlign: 'center',
    lineHeight: 30,
  },
  exportDayPill: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  exportDayText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  exportDivider: {
    width: 64,
    height: 4,
    marginTop: 14,
    borderRadius: 2,
  },
  exportBody: {
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 16,
  },
  exportReticleFrame: {
    position: 'relative',
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportReticleCorner: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderWidth: 4,
  },
  exportQrWrapper: {
    padding: 16,
    backgroundColor: '#ffffff',
    borderRadius: 22,
  },
  exportCtaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  exportCtaText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  exportInstructionBox: {
    width: '100%',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.edge,
    alignItems: 'center',
    gap: 6,
  },
  preRegNoticeBox: {
    width: '100%',
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1.5,
    borderColor: '#f59e0b',
    alignItems: 'center',
    gap: 4,
  },
  preRegNoticeBadge: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: '#fbbf24',
  },
  preRegNoticeText: {
    fontSize: 13.5,
    color: '#fef3c7',
    textAlign: 'center',
    lineHeight: 19,
    fontWeight: '700',
  },
  exportPreRegNoticeBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 2,
    borderColor: '#f59e0b',
    paddingVertical: 16,
  },
  exportPreRegBadge: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.4,
    color: '#fbbf24',
  },
  exportPreRegText: {
    fontSize: 15,
    color: '#fef3c7',
    lineHeight: 22,
    fontWeight: '800',
  },
  exportDisclaimer: {
    fontSize: 13,
    color: palette.secondary,
    textAlign: 'center',
    lineHeight: 19,
    fontWeight: '500',
  },
  exportFooter: {
    borderTopWidth: 1,
    borderTopColor: palette.edge,
    backgroundColor: palette.surface,
    paddingVertical: 16,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 10,
    color: palette.muted,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginBottom: 4,
  },
  footerHighlight: {
    color: palette.secondary,
    fontWeight: '800',
  },
  footerDevText: {
    fontSize: 11.5,
    color: palette.secondary,
    fontWeight: '500',
    letterSpacing: 0.4,
    marginTop: 3,
    opacity: 0.85,
  },
  footerDevNames: {
    color: '#f1f5f9',
    fontWeight: '700',
  },
});

export default QRGeneratorScreen;
