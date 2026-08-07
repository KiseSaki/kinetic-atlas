import { Pressable, StyleSheet, Text, type ViewStyle } from 'react-native';
import { colors, radii, spacing, typography } from '@/theme/tokens';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
  tone?: 'default' | 'cyan' | 'danger';
}

export function Chip({ label, selected = false, onPress, style, tone = 'default' }: ChipProps) {
  const accent = tone === 'cyan' ? colors.cyan : tone === 'danger' ? colors.danger : colors.signal;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ selected }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { borderColor: selected ? accent : colors.border, backgroundColor: selected ? `${accent}18` : colors.surfaceRaised },
        pressed && styles.pressed,
        style,
      ]}
    >
      <Text style={[styles.label, { color: selected ? accent : colors.textMuted }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { ...typography.label, fontSize: 12 },
  pressed: { opacity: 0.72 },
});
