import { Check } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
  tone?: 'default' | 'cyan' | 'danger';
  disabled?: boolean;
  selectionRole?: 'radio';
}

export function Chip({ label, selected = false, onPress, style, tone = 'default', disabled = false, selectionRole }: ChipProps) {
  const { colors } = useScreenTheme();
  const accent = tone === 'danger' ? colors.danger : colors.actionPrimary;
  const textColor = disabled ? colors.textDisabled : selected ? accent : colors.textPrimary;
  const radio = selectionRole === 'radio';
  const labelContent = (
    <>
      {selected && <Check color={textColor} size={appearanceTokens.iconSizes.inline} accessible={false} />}
      <Text style={[styles.label, { color: textColor }]}>{label}</Text>
    </>
  );
  if (!onPress) {
    return <View style={[styles.base, styles.tag, { backgroundColor: colors.surfaceInset }, style]}>{labelContent}</View>;
  }
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'button'}
      accessibilityState={radio ? { checked: selected, disabled } : { selected, disabled }}
      aria-checked={radio ? selected : undefined}
      aria-pressed={radio ? undefined : selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base, styles.control,
        {
          borderColor: disabled ? colors.divider : selected ? accent : colors.controlBorder,
          backgroundColor: selected ? colors.surfaceRaised : colors.surfaceInset,
        },
        pressed && styles.pressed,
        style,
      ]}
    >
      {labelContent}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.72 },
  base: {
    minWidth: 0, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.xs, borderRadius: appearanceTokens.radii.control,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
  },
  control: { minWidth: appearanceTokens.touchTargets.android, minHeight: appearanceTokens.touchTargets.android, borderWidth: 1 },
  tag: { minHeight: 32 },
  label: { ...appearanceTokens.typography.supporting, flexShrink: 1 },
});
