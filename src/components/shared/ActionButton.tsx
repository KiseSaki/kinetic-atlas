import type { LucideIcon } from 'lucide-react-native';
import { useState, type Ref } from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type View, type ViewStyle } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

interface ActionButtonProps {
  children: string;
  onPress: () => void;
  icon?: LucideIcon;
  tone?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  buttonRef?: Ref<View>;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const { iconSizes, radii, spacing, touchTargets, typography } = appearanceTokens;

export function ActionButton({
  children, onPress, icon: Icon, tone = 'secondary', disabled = false, buttonRef, accessibilityLabel, style, testID,
}: ActionButtonProps) {
  const { colors } = useScreenTheme();
  const [focused, setFocused] = useState(false);
  const primary = tone === 'primary' && !disabled;
  const danger = tone === 'danger' && !disabled;
  const color = disabled ? colors.textDisabled : primary ? colors.onActionPrimary : danger ? colors.danger : colors.actionPrimary;
  return (
    <Pressable
      ref={buttonRef}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: primary ? colors.actionPrimary : colors.surfaceInset,
          borderColor: danger ? colors.danger : 'transparent',
        },
        pressed && styles.pressed,
        style,
        focused && !disabled && [styles.focused, { outlineColor: primary ? colors.onActionPrimary : colors.focusRing }],
      ]}
    >
      {Icon ? <Icon color={color} size={iconSizes.inline} accessible={false} /> : null}
      <Text style={[styles.label, { color }]}>{children}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: touchTargets.android, minHeight: touchTargets.android, maxWidth: '100%',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    borderWidth: 1, borderRadius: radii.button, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  label: { ...typography.body, flexShrink: 1, textAlign: 'center', fontWeight: '600' },
  pressed: { opacity: 0.76 },
  focused: { outlineWidth: 2, outlineOffset: -4, outlineStyle: 'solid' },
});
