import React, { useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { ArrowRight, BarChart3, CalendarDays, ClipboardCheck, QrCode, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark, eventFonts, eventLayout, touchHitSlop } from '../components/eventLayout';
import { eventPalette as palette } from '../components/eventPalette';
import { Button } from '../components/ui';

type Slide = {
  id: 'workspace' | 'checkin' | 'analytics';
  eyebrow: string;
  title: string;
  description: string;
  tone: { ink: string; surface: string; edge: string };
};

const slides: readonly Slide[] = [
  {
    id: 'workspace',
    eyebrow: 'EVENT REGISTRATION',
    title: 'Organize every event in one workspace',
    description: 'Configure multi-day schedules, allocate role and venue quotas, and publish pre-registration links with shareable QR codes.',
    tone: palette.blue,
  },
  {
    id: 'checkin',
    eyebrow: 'LIVE CHECK-IN',
    title: 'Track attendance across every room',
    description: 'Monitor real-time room capacities, open or close session check-in windows, and process walk-ins without slowing down the line.',
    tone: palette.emerald,
  },
  {
    id: 'analytics',
    eyebrow: 'TURNOUT & REPORTS',
    title: 'Turn check-ins into instant insights',
    description: 'Spot filling venues early, compare pre-registered vs. walk-in turnout, and export attendance and feedback reports as CSV.',
    tone: palette.violet,
  },
];

function SlidePreview({ id }: { id: Slide['id'] }) {
  if (id === 'workspace') {
    return (
      <View style={styles.previewCard}>
        <View style={styles.previewTop}>
          <View style={[styles.previewIcon, { backgroundColor: palette.blue.surface }]}>
            <CalendarDays size={18} color={palette.blue.ink} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.previewTitle}>Annual Tech Conference</Text>
            <Text style={styles.previewSub}>3 days · 4 venues · Pre-reg open</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: palette.emerald.surface }]}>
            <Text style={[styles.pillText, { color: palette.emerald.ink }]}>Published</Text>
          </View>
        </View>
        <View style={styles.previewMeterGroup}>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>Registration quota</Text>
            <Text style={styles.previewCount}>418 / 500</Text>
          </View>
          <View style={styles.track}><View style={[styles.fill, { width: '84%', backgroundColor: palette.blue.ink }]} /></View>
        </View>
        <View style={styles.chipRow}>
          <View style={styles.miniChip}><Users size={13} color={palette.blue.ink} /><Text style={styles.miniChipText}>Students · 350</Text></View>
          <View style={styles.miniChip}><QrCode size={13} color={palette.emerald.ink} /><Text style={styles.miniChipText}>QR Ready</Text></View>
        </View>
      </View>
    );
  }

  if (id === 'checkin') {
    return (
      <View style={styles.previewCard}>
        <View style={styles.previewRow}>
          <View style={styles.inlineHeader}>
            <ClipboardCheck size={17} color={palette.emerald.ink} />
            <Text style={styles.previewTitle}>Live session check-in</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: palette.emerald.surface }]}>
            <Text style={[styles.pillText, { color: palette.emerald.ink }]}>Open</Text>
          </View>
        </View>

        <View style={styles.miniSession}>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>Opening Keynote · Main Hall</Text>
            <Text style={[styles.previewCount, { color: palette.amber.ink }]}>92%</Text>
          </View>
          <View style={styles.track}><View style={[styles.fill, { width: '92%', backgroundColor: palette.amber.ink }]} /></View>
        </View>

        <View style={styles.miniSession}>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>AI Workshop · Lab 204</Text>
            <Text style={[styles.previewCount, { color: palette.emerald.ink }]}>68%</Text>
          </View>
          <View style={styles.track}><View style={[styles.fill, { width: '68%', backgroundColor: palette.emerald.ink }]} /></View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.previewCard}>
      <View style={styles.previewRow}>
        <View style={styles.inlineHeader}>
          <BarChart3 size={17} color={palette.violet.ink} />
          <Text style={styles.previewTitle}>Live turnout summary</Text>
        </View>
        <Text style={styles.previewSub}>Updated now</Text>
      </View>
      <View style={styles.kpiStrip}>
        <View style={styles.kpiTile}>
          <Text style={styles.kpiVal}>1,248</Text>
          <Text style={styles.kpiLbl}>Checked in</Text>
        </View>
        <View style={styles.kpiTile}>
          <Text style={[styles.kpiVal, { color: palette.emerald.ink }]}>86%</Text>
          <Text style={styles.kpiLbl}>Turnout</Text>
        </View>
        <View style={styles.kpiTile}>
          <Text style={[styles.kpiVal, { color: palette.violet.ink }]}>4.8</Text>
          <Text style={styles.kpiLbl}>Avg rating</Text>
        </View>
      </View>
      <View style={styles.previewMeterGroup}>
        <View style={styles.previewRow}>
          <Text style={styles.previewSub}>Pre-reg 82% · Walk-in 18%</Text>
          <Text style={[styles.pillText, { color: palette.blue.ink }]}>CSV Ready</Text>
        </View>
        <View style={styles.splitTrack}>
          <View style={{ width: '82%', height: '100%', backgroundColor: palette.emerald.ink }} />
          <View style={{ width: '18%', height: '100%', backgroundColor: palette.amber.ink }} />
        </View>
      </View>
    </View>
  );
}

const OnboardingScreen = ({ navigation }: any) => {
  const { top, bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const pageWidth = Math.min(width, 540);
  const [currentIndex, setCurrentIndex] = useState(0);
  const list = useRef<FlatList<Slide>>(null);
  const lastSlide = currentIndex === slides.length - 1;

  const onViewableItemsChanged = useRef<NonNullable<React.ComponentProps<typeof FlatList>['onViewableItemsChanged']>>(
    ({ viewableItems }) => {
      const index = viewableItems[0]?.index;
      if (index != null) setCurrentIndex(index);
    },
  ).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;

  return (
    <View style={[styles.page, { paddingTop: top, paddingBottom: bottom }]}>
      <View style={[eventLayout.frame, styles.header]}>
        <BrandMark />
        {!lastSlide && (
          <TouchableOpacity
            hitSlop={touchHitSlop}
            accessibilityRole="button"
            accessibilityLabel="Skip onboarding"
            onPress={() => navigation.replace('Login')}
            style={styles.skipBtn}
          >
            <Text style={styles.skipText}>Skip</Text>
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        ref={list}
        data={slides}
        style={{ width: pageWidth, alignSelf: 'center' }}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        getItemLayout={(_, index) => ({ length: pageWidth, offset: index * pageWidth, index })}
        keyExtractor={item => item.id}
        renderItem={({ item }) => (
          <ScrollView style={{ width: pageWidth }} contentContainerStyle={styles.slide} showsVerticalScrollIndicator={false}>
            <SlidePreview id={item.id} />
            <View style={[styles.eyebrowPill, { backgroundColor: item.tone.surface, borderColor: item.tone.edge }]}>
              <Text style={[styles.eyebrowText, { color: item.tone.ink }]}>{item.eyebrow}</Text>
            </View>
            <Text accessibilityRole="header" style={eventLayout.title}>{item.title}</Text>
            <Text style={styles.description}>{item.description}</Text>
          </ScrollView>
        )}
      />

      <View style={[eventLayout.frame, styles.footer]}>
        <View accessible accessibilityLabel={`Page ${currentIndex + 1} of ${slides.length}`} style={styles.dots}>
          {slides.map((slide, index) => (
            <View key={slide.id} style={[styles.dot, index === currentIndex && styles.dotActive]} />
          ))}
        </View>
        <Button
          title={lastSlide ? 'Get started' : 'Continue'}
          icon={<ArrowRight color={palette.text} size={18} />}
          onPress={() =>
            lastSlide
              ? navigation.replace('Login')
              : list.current?.scrollToIndex({ index: currentIndex + 1, animated: true })
          }
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.canvas },
  header: { maxWidth: 540, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, paddingBottom: 8, minHeight: 52 },
  skipBtn: { minHeight: 40, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 10 },
  skipText: { color: palette.muted, fontFamily: eventFonts.semibold, fontSize: 14, fontWeight: '600' },
  slide: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 16, gap: 14 },
  previewCard: {
    ...eventLayout.panel,
    padding: 18,
    gap: 14,
    marginBottom: 8,
  },
  previewTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  previewIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  inlineHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewTitle: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 15, fontWeight: '700' },
  previewSub: { color: palette.muted, fontFamily: eventFonts.medium, fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
  previewLabel: { color: palette.secondary, fontFamily: eventFonts.medium, fontSize: 13, flex: 1 },
  previewCount: { color: palette.blue.ink, fontFamily: eventFonts.bold, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  previewRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  previewMeterGroup: { gap: 6 },
  miniSession: { padding: 12, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, gap: 8 },
  track: { height: 6, borderRadius: 3, backgroundColor: palette.canvas, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  splitTrack: { flexDirection: 'row', height: 7, borderRadius: 4, backgroundColor: palette.canvas, overflow: 'hidden', gap: 2 },
  pill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7 },
  pillText: { fontFamily: eventFonts.bold, fontSize: 12, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  miniChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge },
  miniChipText: { color: palette.secondary, fontFamily: eventFonts.semibold, fontSize: 12, fontWeight: '600' },
  kpiStrip: { flexDirection: 'row', gap: 8 },
  kpiTile: { flex: 1, padding: 12, borderRadius: 12, backgroundColor: palette.canvas, borderWidth: 1, borderColor: palette.edge, gap: 2 },
  kpiVal: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  kpiLbl: { color: palette.muted, fontFamily: eventFonts.medium, fontSize: 12 },
  eyebrowPill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1 },
  eyebrowText: { fontFamily: eventFonts.bold, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  description: { ...eventLayout.body, fontSize: 15, lineHeight: 23 },
  footer: { maxWidth: 540, paddingTop: 10, paddingBottom: 14, gap: 14 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 8, height: 6, borderRadius: 3, backgroundColor: '#334155' },
  dotActive: { width: 24, backgroundColor: palette.blue.ink },
});

export default OnboardingScreen;
