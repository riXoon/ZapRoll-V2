import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, KeyboardTypeOptions, ReturnKeyTypeOptions } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { eventPalette as palette } from './eventPalette';
import { eventFonts, touchHitSlop } from './eventLayout';

interface InputProps {
  label: string;
  placeholder: string;
  value: string;
  onChangeText: (text: string) => void;
  secureTextEntry?: boolean;
  editable?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoFocus?: boolean;
  returnKeyType?: ReturnKeyTypeOptions;
  onSubmitEditing?: () => void;
  inputRef?: React.Ref<TextInput>;
}

export const Input = ({
  label,
  placeholder,
  value,
  onChangeText,
  secureTextEntry,
  editable,
  keyboardType,
  autoCapitalize,
  autoFocus,
  returnKeyType,
  onSubmitEditing,
  inputRef,
}: InputProps) => {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(Boolean(secureTextEntry));
  return (
    <View style={styles.inputWrapper}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputContainer, focused && styles.inputFocused]}>
        <TextInput
          ref={inputRef}
          placeholder={placeholder}
          accessibilityLabel={label}
          editable={editable}
          placeholderTextColor={palette.muted}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={secureTextEntry ? hidden : false}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoFocus={autoFocus}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={styles.input}
        />
        {secureTextEntry && (
          <TouchableOpacity
            hitSlop={touchHitSlop}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
            onPress={() => setHidden(value => !value)}
            style={styles.eyeButton}
          >
            {hidden ? <Eye size={19} color={palette.muted} /> : <EyeOff size={19} color={palette.blue.ink} />}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export const Button = ({ title, onPress, variant = 'primary', disabled, icon }: ButtonProps) => (
  <TouchableOpacity
    onPress={onPress}
    activeOpacity={0.8}
    accessibilityRole="button"
    accessibilityLabel={title}
    accessibilityState={{ disabled: !!disabled }}
    disabled={disabled}
    style={[
      styles.button,
      variant === 'primary' ? styles.buttonPrimary : styles.buttonSecondary,
      disabled && styles.buttonDisabled
    ]}
  >
    <Text style={[
      styles.buttonText,
      variant === 'primary' ? styles.textWhite : styles.textSlate,
      disabled && styles.textDisabled
    ]}>
      {title}
    </Text>
    {icon}
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  inputWrapper: {
    marginBottom: 16,
  },
  label: {
    color: palette.secondary,
    fontFamily: eventFonts.semibold,
    fontSize: 13,
    marginBottom: 8,
    fontWeight: '600',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.canvas,
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
  },
  inputFocused: {
    borderColor: palette.blue.edge,
  },
  input: {
    flex: 1,
    color: palette.text,
    fontFamily: eventFonts.regular,
    fontSize: 15,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  eyeButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 4,
  },
  button: {
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: {
    backgroundColor: palette.primary,
  },
  buttonSecondary: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: '#334155',
  },
  buttonText: {
    fontFamily: eventFonts.bold,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  textWhite: {
    color: 'white',
  },
  textSlate: {
    color: '#e2e8f0',
  },
  buttonDisabled: {
    backgroundColor: '#1e293b',
    borderColor: '#334155',
  },
  textDisabled: {
    color: '#94a3b8',
  },
});
