import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Home,
  QrCode,
  Settings,
  Sparkles,
  Star,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { eventPalette as palette } from './eventPalette';
import {
  APP_TOUR_STEPS,
  useAppTour,
  type TourRect,
  type TourStep,
  type TourTabName,
} from '../lib/appTour';

const TAB_ITEMS: { key: TourTabName; label: string; icon: LucideIcon; stepIndex: number }[] = [
  { key: 'Events', label: 'Events', icon: CalendarDays, stepIndex: 1 },
  { key: 'Home', label: 'Home', icon: Home, stepIndex: 3 },
  { key: 'Config', label: 'Settings', icon: Settings, stepIndex: 6 },
  { key: 'Analytics', label: 'Analytics', icon: BarChart3, stepIndex: 11 },
];

const MASK_COLOR = 'rgba(2, 6, 23, 0.80)';
const SPOTLIGHT_PAD = 6;
const TOOLTIP_GAP = 14;
const MIN_TOOLTIP_SPACE = 210;

function stepIcon(step: TourStep): LucideIcon {
  if (step.id === 'welcome') return Sparkles;
  if (step.id.startsWith('events')) return CalendarDays;
  if (step.id.startsWith('home')) return Home;
  if (step.id === 'settings-tabs' || step.id === 'settings-setup') return Settings;
  if (step.id === 'settings-prereg') return QrCode;
  if (step.id === 'settings-eventday') return ClipboardCheck;
  if (step.id === 'settings-feedback' || step.id === 'analytics-feedback') return Star;
  if (step.id.startsWith('analytics')) return BarChart3;
  return CheckCircle2;
}

export function AppTourOverlay({
  visible,
  userName,
  onNavigateTab,
  onClose,
}: {
  visible: boolean;
  userName?: string;
  onNavigateTab?: (tab: TourTabName, params?: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { measureTarget } = useAppTour();

  const overlayRef = useRef<View>(null);
  const [overlayBox, setOverlayBox] = useState<TourRect>({
    x: 0,
    y: 0,
    width: winWidth,
    height: winHeight,
  });
  const [stepIndex, setStepIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<TourRect | null>(null);

  useEffect(() => {
    if (visible) {
      setStepIndex(0);
      setSpotlight(null);
    }
  }, [visible]);

  const measureOverlay = useCallback((): Promise<TourRect> => {
    return new Promise(resolve => {
      const node = overlayRef.current;
      if (!node || typeof node.measureInWindow !== 'function') {
        resolve({ x: 0, y: 0, width: winWidth, height: winHeight });
        return;
      }
      node.measureInWindow((x, y, width, height) => {
        const box: TourRect = {
          x: Number.isFinite(x) ? x : 0,
          y: Number.isFinite(y) ? y : 0,
          width: width > 0 ? width : winWidth,
          height: height > 0 ? height : winHeight,
        };
        setOverlayBox(box);
        resolve(box);
      });
    });
  }, [winWidth, winHeight]);

  const step = APP_TOUR_STEPS[stepIndex] ?? APP_TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === APP_TOUR_STEPS.length - 1;
  const tone = palette[step.accent];
  const Icon = stepIcon(step);

  useEffect(() => {
    if (!visible) return;
    if (step.tab && onNavigateTab) {
      onNavigateTab(step.tab, step.tabParams);
    }
  }, [visible, step.id, step.tab, step.tabParams, onNavigateTab]);

  // Measure target in the exact same root window as the overlay -> 0px status-bar drift.
  useEffect(() => {
    if (!visible) return;
    const targetId = step.targetId;
    if (!targetId) {
      setSpotlight(null);
      return;
    }

    let cancelled = false;
    setSpotlight(null);

    const attemptMeasure = async (retriesLeft: number) => {
      const [rootBox, measured] = await Promise.all([measureOverlay(), measureTarget(targetId)]);
      if (cancelled) return;
      if (measured && measured.width > 0 && measured.height > 0) {
        // On Android with Modal statusBarTranslucent, measureInWindow on the main activity
        // reports y relative to the area below the status bar, while the Modal starts at y = 0.
        const androidStatusBarOffset =
          Platform.OS === 'android' && rootBox.y === 0
            ? StatusBar.currentHeight ?? insets.top
            : 0;
        const relX = measured.x - rootBox.x;
        const relY = measured.y - rootBox.y + androidStatusBarOffset;
        const visibleInWindow = relY + measured.height > 16 && relY < rootBox.height - 72;
        if (visibleInWindow) {
          setSpotlight({ x: relX, y: relY, width: measured.width, height: measured.height });
          return;
        }
      }
      if (retriesLeft > 0) {
        setTimeout(() => {
          if (!cancelled) void attemptMeasure(retriesLeft - 1);
        }, 160);
      } else {
        setSpotlight(null);
      }
    };

    const initialTimer = setTimeout(() => {
      void attemptMeasure(4);
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
    };
  }, [visible, step.id, step.targetId, measureOverlay, measureTarget, winWidth, winHeight]);

  if (!visible) return null;

  const firstName = userName?.trim().split(/\s+/)[0];
  const title =
    step.id === 'welcome' && firstName
      ? `Welcome to ZapRoll, ${firstName}!`
      : step.title;

  const handleNext = () => {
    if (isLast) {
      onClose();
      return;
    }
    setStepIndex(prev => Math.min(APP_TOUR_STEPS.length - 1, prev + 1));
  };

  const handleBack = () => {
    setStepIndex(prev => Math.max(0, prev - 1));
  };

  const modalWidth = overlayBox.width || winWidth;
  const modalHeight = overlayBox.height || winHeight;
  const isCompact = modalWidth < 360 || modalHeight < 700;
  const horizontalMargin = modalWidth < 360 ? 12 : 16;

  const safeTop = Math.max(insets.top, 8);
  const bottomBarBottom = Math.max(insets.bottom, 8) + 8;
  const bottomBarHeight = isCompact ? 54 : 60;
  const bottomBarReserved = bottomBarBottom + bottomBarHeight + 10;
  const usableHeight = Math.max(240, modalHeight - safeTop - bottomBarReserved);

  // Clamp spotlight cutout inside usable viewport and cap tall scroll containers
  // so there is always clean room for the tooltip card.
  const cut = spotlight
    ? (() => {
        const left = Math.max(4, spotlight.x - SPOTLIGHT_PAD);
        const top = Math.max(safeTop + 2, spotlight.y - SPOTLIGHT_PAD);
        const right = Math.min(modalWidth - 4, spotlight.x + spotlight.width + SPOTLIGHT_PAD);
        const rawBottom = Math.min(
          modalHeight - bottomBarReserved - 6,
          spotlight.y + spotlight.height + SPOTLIGHT_PAD,
        );
        const maxSpotlightHeight = Math.round(usableHeight * 0.42);
        const bottom =
          rawBottom - top > maxSpotlightHeight ? top + maxSpotlightHeight : rawBottom;
        const width = Math.max(0, right - left);
        const height = Math.max(0, bottom - top);
        return width > 12 && height > 12 ? { left, top, right, bottom, width, height } : null;
      })()
    : null;

  // Decide whether tooltip floats below or above the highlighted section.
  const spaceAbove = cut ? Math.max(0, cut.top - (safeTop + 8)) : 0;
  const spaceBelow = cut ? Math.max(0, modalHeight - bottomBarReserved - cut.bottom) : 0;
  const placeBelow = cut ? spaceBelow >= MIN_TOOLTIP_SPACE || spaceBelow >= spaceAbove : false;

  const maxTooltipHeight = cut
    ? Math.max(180, Math.min(390, (placeBelow ? spaceBelow : spaceAbove) - TOOLTIP_GAP - 4))
    : Math.min(500, usableHeight - 20);

  const cardWidth = Math.min(520, modalWidth - horizontalMargin * 2);
  const cardLeft = (modalWidth - cardWidth) / 2;
  const spotlightCenterX = cut ? cut.left + cut.width / 2 : modalWidth / 2;
  const caretOffset = Math.max(24, Math.min(cardWidth - 40, spotlightCenterX - cardLeft - 8));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        ref={overlayRef}
        collapsable={false}
        onLayout={() => {
          void measureOverlay();
        }}
        style={styles.overlayRoot}
      >
      {/* 4-Panel Spotlight Cutout Mask (or full dim if no target rect) */}
      {cut ? (
        <>
          <View style={[styles.mask, { top: 0, left: 0, right: 0, height: cut.top }]} />
          <View
            style={[
              styles.mask,
              { top: cut.top, left: 0, width: cut.left, height: cut.height },
            ]}
          />
          <View
            style={[
              styles.mask,
              { top: cut.top, left: cut.right, right: 0, height: cut.height },
            ]}
          />
          <View style={[styles.mask, { top: cut.bottom, left: 0, right: 0, bottom: 0 }]} />
          {/* Glowing Spotlight Ring */}
          <View
            pointerEvents="none"
            style={[
              styles.spotlightRing,
              {
                top: cut.top,
                left: cut.left,
                width: cut.width,
                height: cut.height,
                borderColor: tone.ink,
              },
            ]}
          />
        </>
      ) : (
        <View style={[styles.mask, StyleSheet.absoluteFill]} />
      )}

      {/* Tooltip Card — anchored cleanly to spotlight edge or centered */}
      <View
        style={[
          styles.tooltipContainer,
          { left: horizontalMargin, right: horizontalMargin },
          cut
            ? placeBelow
              ? { top: cut.bottom + TOOLTIP_GAP }
              : { bottom: modalHeight - cut.top + TOOLTIP_GAP }
            : {
                top: safeTop + 10,
                bottom: bottomBarReserved + 10,
                justifyContent: 'center',
              },
        ]}
        pointerEvents="box-none"
      >
        <View style={[styles.cardWrap, { width: cardWidth }]}>
          {/* Pointer Caret pointing UP to spotlight when card is below */}
          {cut && placeBelow && (
            <View
              pointerEvents="none"
              style={[
                styles.caretUp,
                { left: caretOffset, borderBottomColor: '#334155' },
              ]}
            />
          )}

          <View style={[styles.card, isCompact && styles.cardCompact, { maxHeight: maxTooltipHeight }]}>
            {/* Top Bar */}
            <View style={styles.topRow}>
              <View style={[styles.badge, { backgroundColor: tone.surface, borderColor: tone.edge }]}>
                <Text style={[styles.badgeText, { color: tone.ink }]} numberOfLines={1}>
                  {step.badge}
                </Text>
              </View>
              <View style={styles.topRight}>
                <Text style={styles.stepCounter}>
                  {stepIndex + 1} / {APP_TOUR_STEPS.length}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Skip tour"
                  onPress={onClose}
                  style={styles.skipBtn}
                >
                  <X size={14} color={palette.muted} />
                  <Text style={styles.skipText}>Skip</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Progress Bar */}
            <View style={styles.progressRow}>
              {APP_TOUR_STEPS.map((s, idx) => (
                <View
                  key={s.id}
                  style={[
                    styles.progressSegment,
                    idx <= stepIndex && { backgroundColor: tone.ink },
                  ]}
                />
              ))}
            </View>

            {/* Scrollable Body */}
            <ScrollView
              style={styles.bodyScroll}
              contentContainerStyle={[styles.bodyContent, isCompact && { gap: 8 }]}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.titleRow}>
                <View
                  style={[
                    styles.iconBox,
                    isCompact && styles.iconBoxCompact,
                    { backgroundColor: tone.surface, borderColor: tone.edge },
                  ]}
                >
                  <Icon size={isCompact ? 17 : 19} color={tone.ink} />
                </View>
                <Text
                  accessibilityRole="header"
                  style={[styles.title, isCompact && styles.titleCompact]}
                >
                  {title}
                </Text>
              </View>

              <Text style={[styles.description, isCompact && styles.descriptionCompact]}>
                {step.description}
              </Text>

              <View style={[styles.highlightsBox, isCompact && styles.highlightsBoxCompact]}>
                {step.highlights.map((item, idx) => (
                  <View key={idx} style={styles.highlightRow}>
                    <CheckCircle2 size={14} color={tone.ink} style={styles.highlightIcon} />
                    <Text style={[styles.highlightText, isCompact && styles.highlightTextCompact]}>
                      {item}
                    </Text>
                  </View>
                ))}
              </View>
            </ScrollView>

            {/* Footer Controls */}
            <View style={[styles.footer, isCompact && { marginTop: 10 }]}>
              {!isFirst ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Previous step"
                  onPress={handleBack}
                  style={[styles.backBtn, isCompact && styles.btnCompact]}
                >
                  <ArrowLeft size={16} color={palette.secondary} />
                  <Text style={styles.backBtnText}>Back</Text>
                </TouchableOpacity>
              ) : (
                <View />
              )}

              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleNext}
                style={[styles.nextBtn, isCompact && styles.btnCompact, { backgroundColor: palette.primary }]}
              >
                <Text style={styles.nextBtnText}>
                  {isFirst ? 'Start Tour' : isLast ? 'Get Started' : 'Next'}
                </Text>
                <ArrowRight size={16} color={palette.text} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Pointer Caret pointing DOWN to spotlight when card is above */}
          {cut && !placeBelow && (
            <View
              pointerEvents="none"
              style={[
                styles.caretDown,
                { left: caretOffset, borderTopColor: '#334155' },
              ]}
            />
          )}
        </View>
      </View>

      {/* Bottom Quick-Jump Tab Strip */}
      <View
        style={[
          styles.tabSpotlightWrap,
          { left: horizontalMargin, right: horizontalMargin, bottom: bottomBarBottom },
        ]}
      >
        <View style={styles.tabSpotlightBar}>
          {TAB_ITEMS.map(tab => {
            const TabIcon = tab.icon;
            const active = step.tab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                accessibilityRole="button"
                accessibilityLabel={`Jump to ${tab.label} step`}
                onPress={() => setStepIndex(tab.stepIndex)}
                style={[
                  styles.spotlightTab,
                  active && {
                    backgroundColor: tone.surface,
                    borderColor: tone.edge,
                  },
                ]}
              >
                <TabIcon
                  size={isCompact ? 15 : 16}
                  color={active ? tone.ink : palette.muted}
                  strokeWidth={active ? 2.4 : 1.8}
                />
                <Text
                  style={[
                    styles.spotlightLabel,
                    isCompact && { fontSize: 10 },
                    active && { color: tone.ink, fontWeight: '700' },
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    flex: 1,
  },
  mask: {
    position: 'absolute',
    backgroundColor: MASK_COLOR,
  },
  spotlightRing: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: 16,
    shadowColor: '#60a5fa',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.75,
    shadowRadius: 12,
    elevation: 8,
  },
  tooltipContainer: {
    position: 'absolute',
    alignItems: 'center',
  },
  cardWrap: {
    position: 'relative',
  },
  caretUp: {
    position: 'absolute',
    top: -8,
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    zIndex: 2,
  },
  caretDown: {
    position: 'absolute',
    bottom: -8,
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    zIndex: 2,
  },
  card: {
    backgroundColor: palette.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 16,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  cardCompact: {
    padding: 13,
    borderRadius: 18,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    flexShrink: 1,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  stepCounter: {
    color: palette.muted,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  skipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: '#1e293b',
  },
  skipText: {
    color: palette.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  progressRow: {
    flexDirection: 'row',
    gap: 4,
    marginBottom: 12,
  },
  progressSegment: {
    flex: 1,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: '#1e293b',
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    gap: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconBoxCompact: {
    width: 32,
    height: 32,
    borderRadius: 10,
  },
  title: {
    flex: 1,
    color: palette.text,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  titleCompact: {
    fontSize: 15.5,
  },
  description: {
    color: palette.secondary,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  descriptionCompact: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  highlightsBox: {
    backgroundColor: palette.canvas,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 12,
    gap: 8,
  },
  highlightsBoxCompact: {
    padding: 10,
    gap: 6,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  highlightIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  highlightText: {
    flex: 1,
    color: '#e2e8f0',
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '500',
  },
  highlightTextCompact: {
    fontSize: 12,
    lineHeight: 17,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    gap: 10,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#1e293b',
  },
  btnCompact: {
    minHeight: 38,
    paddingHorizontal: 12,
  },
  backBtnText: {
    color: palette.secondary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 42,
    paddingHorizontal: 18,
    borderRadius: 12,
  },
  nextBtnText: {
    color: palette.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  tabSpotlightWrap: {
    position: 'absolute',
    alignItems: 'center',
  },
  tabSpotlightBar: {
    flexDirection: 'row',
    backgroundColor: palette.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 5,
    gap: 5,
    width: '100%',
    maxWidth: 520,
  },
  spotlightTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 3,
  },
  spotlightLabel: {
    color: palette.muted,
    fontSize: 11,
    fontWeight: '600',
  },
});
