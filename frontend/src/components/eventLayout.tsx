import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { eventPalette as palette } from './eventPalette';

export const eventFonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const touchHitSlop = { top: 8, bottom: 8, left: 8, right: 8 } as const;

export const eventType = StyleSheet.create({
  display: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.8 },
  screenTitle: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5 },
  sectionTitle: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.3 },
  cardTitle: { color: palette.text, fontFamily: eventFonts.semibold, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  body: { color: palette.secondary, fontFamily: eventFonts.regular, fontSize: 14, lineHeight: 21 },
  meta: { color: palette.muted, fontFamily: eventFonts.medium, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  caption: { color: palette.muted, fontFamily: eventFonts.semibold, fontSize: 12, lineHeight: 16, fontWeight: '600' },
});

export const eventLayout = StyleSheet.create({
  frame: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 20 },
  title: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.8 },
  sectionTitle: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.3 },
  body: { color: palette.secondary, fontFamily: eventFonts.regular, fontSize: 14, lineHeight: 21 },
  panel: { backgroundColor: palette.surface, borderColor: palette.edge, borderWidth: 1, borderRadius: 16 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  detailTitle: { color: palette.text, fontFamily: eventFonts.bold, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5, flexShrink: 1 },
  iconButton: {
    minWidth: 48, minHeight: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
    backgroundColor: palette.surface, borderColor: palette.edge, borderWidth: 1, borderRadius: 12,
  },
});

export function BrandMark() {
  return (
    <View style={styles.brand}>
      <Image source={require('../../assets/icon.png')} style={styles.mark} resizeMode="contain" />
      <Text style={styles.wordmark}>ZapRoll</Text>
    </View>
  );
}

export function EventBanner({ children }: React.PropsWithChildren) {
  return (
    <View style={styles.banner}>
      <View pointerEvents="none" style={styles.pattern}>
        <View style={styles.square}><View style={styles.squareCenter} /></View>
        <View style={[styles.square, styles.squareOffset]}><View style={styles.squareCenter} /></View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 32, height: 32, borderRadius: 9 },
  wordmark: { color: palette.text, fontFamily: eventFonts.bold, fontWeight: '700', fontSize: 17, letterSpacing: -0.35 },
  banner: {
    backgroundColor: palette.blue.surface, borderColor: palette.blue.edge, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20, padding: 20, gap: 12, overflow: 'hidden',
  },
  pattern: { position: 'absolute', top: -34, right: -28, opacity: 0.16, transform: [{ rotate: '-12deg' }] },
  square: { width: 118, height: 118, borderWidth: 2, borderColor: palette.blue.ink, borderRadius: 24, padding: 18 },
  squareCenter: { flex: 1, borderWidth: 2, borderColor: palette.blue.ink, borderRadius: 12 },
  squareOffset: { marginTop: -32, marginLeft: 54 },
});
