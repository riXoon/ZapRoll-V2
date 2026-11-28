import React, { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AlertCircle, ArrowRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark, eventFonts, eventLayout, touchHitSlop } from '../components/eventLayout';
import { eventPalette as palette } from '../components/eventPalette';
import { Button, Input } from '../components/ui';
import { supabase } from '../lib/supabase';

const LoginScreen = ({ navigation }: any) => {
  const insets = useSafeAreaInsets();
  const passwordRef = useRef<TextInput>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async () => {
    if (loading) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password to sign in.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) setError(result.error.message);
    } catch {
      setError('Could not reach ZapRoll. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <BrandMark />
            <Text accessibilityRole="header" style={eventLayout.title}>Sign in to ZapRoll</Text>
            <Text style={eventLayout.body}>
              Manage event registrations, live session check-in, and attendance analytics.
            </Text>
          </View>

          <View style={[eventLayout.panel, styles.formCard]}>
            <Input
              label="Email address"
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="organizer@organization.edu"
              value={email}
              onChangeText={value => { setEmail(value); if (error) setError(''); }}
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
            <Input
              inputRef={passwordRef}
              label="Password"
              placeholder="Enter your password"
              value={password}
              onChangeText={value => { setPassword(value); if (error) setError(''); }}
              secureTextEntry
              returnKeyType="go"
              onSubmitEditing={handleLogin}
            />

            {!!error && (
              <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorBox}>
                <AlertCircle size={17} color={palette.rose.ink} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <View style={styles.submitWrap}>
              <Button
                title={loading ? 'Signing in…' : 'Sign in'}
                onPress={handleLogin}
                disabled={loading}
                icon={!loading && <ArrowRight size={18} color={palette.text} />}
              />
            </View>
          </View>

          <View style={styles.links}>
            <TouchableOpacity
              hitSlop={touchHitSlop}
              accessibilityRole="button"
              style={styles.footer}
              onPress={() => navigation.navigate('Register')}
            >
              <Text style={styles.footerText}>
                New to ZapRoll? <Text style={styles.footerLink}>Create an account</Text>
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              hitSlop={touchHitSlop}
              accessibilityRole="button"
              style={styles.tourLink}
              onPress={() => navigation.replace('Onboarding')}
            >
              <Text style={styles.tourText}>View product tour</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.canvas },
  page: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 24,
    justifyContent: 'center',
    gap: 24,
  },
  hero: { gap: 10 },
  formCard: { padding: 20 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: palette.rose.surface,
    borderWidth: 1,
    borderColor: palette.rose.edge,
    marginBottom: 16,
  },
  errorText: {
    flex: 1,
    color: palette.rose.ink,
    fontFamily: eventFonts.medium,
    fontSize: 13,
    lineHeight: 19,
  },
  submitWrap: { marginTop: 4 },
  links: { alignItems: 'center', gap: 4 },
  footer: { minHeight: 44, justifyContent: 'center' },
  footerText: {
    color: palette.secondary,
    fontFamily: eventFonts.regular,
    fontSize: 14,
    textAlign: 'center',
  },
  footerLink: {
    color: palette.blue.ink,
    fontFamily: eventFonts.bold,
    fontWeight: '700',
  },
  tourLink: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 12 },
  tourText: {
    color: palette.muted,
    fontFamily: eventFonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
});

export default LoginScreen;
