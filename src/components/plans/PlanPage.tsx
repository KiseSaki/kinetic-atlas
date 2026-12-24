import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { SPLIT_COUNTS } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { SplitCount } from '@/types/training';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export { ActionButton as PlanAction } from '@/components/shared/ActionButton';

export function PlanPageHeading(props: { title: string; description?: string | undefined; onBack: () => void; stacked?: boolean }) {
  return <PageHeader {...props} style={styles.heading} />;
}

export function PlanNameAndSplit({ name, splitCount, nameError, onChangeName, onChangeSplit }: {
  name: string;
  splitCount: SplitCount;
  nameError: boolean;
  onChangeName: (value: string) => void;
  onChangeSplit: (value: SplitCount) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View style={styles.fields}>
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.textPrimary }]}>计划名称</Text>
        <TextInput accessibilityLabel="计划名称" keyboardAppearance={scheme} onChangeText={onChangeName} placeholder="例如 上下肢循环"
          placeholderTextColor={colors.textTertiary} value={name} style={[
            styles.input, { backgroundColor: colors.surfaceRaised, borderColor: nameError ? colors.danger : colors.controlBorder, color: colors.textPrimary },
          ]}
        />
      </View>
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: colors.textPrimary }]}>每轮训练单元</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="每轮训练单元" style={styles.options}>
          {SPLIT_COUNTS.map((count) => {
            const selected = count === splitCount;
            return (
              <Pressable key={count} accessibilityRole="radio" accessibilityLabel={`${count} 分化`}
                accessibilityState={{ checked: selected }} aria-checked={selected} onPress={() => onChangeSplit(count)}
                style={({ pressed }) => [
                  styles.option,
                  { backgroundColor: selected ? colors.actionPrimary : colors.surfaceRaised, borderColor: selected ? colors.actionPrimary : colors.controlBorder },
                  pressed && styles.pressed,
                ]}>
                <Text style={[styles.actionLabel, { color: selected ? colors.onActionPrimary : colors.textPrimary }]}>{count} 练</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function PlanFeedback({ message, error = false }: { message: string; error?: boolean }) {
  const { theme: { colors } } = useAppearance();
  return (
    <Text accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion="polite"
      style={[typography.supporting, { color: error ? colors.danger : colors.success }]}>{message}</Text>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: 0 },
  actionLabel: { ...typography.body, flexShrink: 1, textAlign: 'center', fontWeight: '600' },
  fields: { gap: spacing.lg },
  field: { gap: spacing.sm },
  fieldLabel: { ...typography.body, fontWeight: '600' },
  input: {
    ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: {
    minHeight: touchTargets.android, minWidth: touchTargets.android, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderWidth: 1, borderRadius: radii.control,
  },
  pressed: { opacity: 0.72 },
});
