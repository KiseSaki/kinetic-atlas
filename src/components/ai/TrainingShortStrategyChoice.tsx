import { useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ShortStrategy } from '@/services/training-time-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const strategies: Record<ShortStrategy, { title: string; description: string }> = {
  priority: { title: '保留主项', description: '按原组数，从前往后安排。' },
  balanced: { title: '兼顾前几项', description: '前几项适当减组，兼顾更多动作。' },
  coverage: { title: '尽量保留动作', description: '尽量每项先做一组，有时间再加组。' },
};
const options: readonly ShortStrategy[] = ['priority', 'balanced', 'coverage'];
export const trainingShortStrategyLabel = (strategy: ShortStrategy) => strategies[strategy].title;

export function TrainingShortStrategyChoice({ value, onChange, disabled = false }: {
  value: ShortStrategy;
  onChange: (strategy: ShortStrategy) => void;
  disabled?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const buttons = useRef<Partial<Record<ShortStrategy, View | null>>>({});
  const webKeys = Platform.OS === 'web' ? {
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (disabled) return;
      const offset = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
      if (!offset) return;
      event.preventDefault();
      const next = options[(options.indexOf(value) + offset + options.length) % options.length]!;
      buttons.current[next]?.focus();
      onChange(next);
    },
  } : {};
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>时间不够时</Text>
      <View {...webKeys} accessibilityRole="radiogroup" accessibilityLabel="时间不够时的训练取舍" style={styles.options}>
        {options.map((option) => {
          const checked = value === option;
          return <Pressable key={option} ref={(node) => { buttons.current[option] = node; }}
            accessibilityRole="radio" aria-checked={checked} accessibilityLabel={strategies[option].title} accessibilityState={{ checked, disabled }}
            tabIndex={checked && !disabled ? 0 : -1} disabled={disabled}
            onPress={() => onChange(option)} style={({ pressed }) => [styles.option, {
              borderColor: checked ? colors.actionPrimary : colors.controlBorder,
              backgroundColor: checked ? colors.actionPrimary : colors.surfaceRaised,
            }, pressed && styles.pressed]}>
            <Text style={[typography.supporting, { color: checked ? colors.onActionPrimary : disabled ? colors.textDisabled : colors.textPrimary }]}>
              {strategies[option].title}
            </Text>
          </Pressable>;
        })}
      </View>
      <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{strategies[value].description}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  option: { flexGrow: 1, maxWidth: '100%', minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
    borderRadius: radii.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.72 },
});
