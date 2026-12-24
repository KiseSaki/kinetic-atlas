import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { iconSizes, layout, spacing, typography } = appearanceTokens;

interface SimpleMenuRowProps {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  value?: string | undefined;
  last?: boolean;
  disabled?: boolean;
}

export function SimpleMenuRow({ icon: Icon, label, onPress, value, last, disabled = false }: SimpleMenuRowProps) {
  const { colors } = useScreenTheme();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}，${value}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.surfaceInset },
        focused && !disabled && [styles.focused, { outlineColor: colors.focusRing }],
      ]}
    >
      <Icon color={disabled ? colors.textDisabled : colors.textSecondary} size={iconSizes.navigation} strokeWidth={1.7} accessible={false} />
      <Text style={[styles.label, { color: disabled ? colors.textDisabled : colors.textPrimary }]}>{label}</Text>
      {value ? <Text style={[styles.value, { color: disabled ? colors.textDisabled : colors.textSecondary }]}>{value}</Text> : null}
      <ChevronRight color={disabled ? colors.textDisabled : colors.textTertiary} size={iconSizes.inline} strokeWidth={1.6} accessible={false} />
      {!last ? <View style={[styles.divider, { backgroundColor: colors.divider }]} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: layout.menuRowHeight, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
  },
  label: { ...typography.body, fontWeight: '500', flex: 1, minWidth: 0 },
  value: { ...typography.supporting, flexShrink: 1, maxWidth: '45%', textAlign: 'right' },
  divider: {
    position: 'absolute', bottom: 0, left: spacing.lg + iconSizes.navigation + spacing.md,
    right: spacing.lg, height: StyleSheet.hairlineWidth,
  },
  focused: { outlineWidth: 2, outlineOffset: -4, outlineStyle: 'solid' },
});
