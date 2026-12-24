import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { screenBottomPadding } from '@/components/screen-layout';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutCombination } from '@/types/training';
import { useWorkoutKeyboardInset } from './use-workout-position';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function WorkoutCombinationSheet({ title, backLabel, busy = false, onBack, children }: {
  title: string;
  backLabel: string;
  busy?: boolean;
  onBack: () => void;
  children: ReactNode;
}) {
  const { theme: { colors } } = useAppearance();
  const keyboardInset = useWorkoutKeyboardInset();
  const close = () => { if (!busy) onBack(); };
  return (
    <Modal visible animationType="slide" onRequestClose={close} presentationStyle="pageSheet">
      <Screen modal contentStyle={styles.center}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.viewport, { marginBottom: keyboardInset }]}>
          <View accessibilityViewIsModal role="dialog" accessibilityLabel={title} style={styles.dialog}>
            <View style={[styles.header, { borderBottomColor: colors.divider }]}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
              <CombinationButton label={backLabel} onPress={close} disabled={busy} />
            </View>
            {children}
          </View>
        </KeyboardAvoidingView>
      </Screen>
    </Modal>
  );
}

export function CombinationForm({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}
      automaticallyAdjustContentInsets={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {children}
    </ScrollView>
  );
}

export function CombinationButton({ label, onPress, disabled = false, tone = 'quiet', accessibilityLabel }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'quiet' | 'primary' | 'danger';
  accessibilityLabel?: string;
}) {
  const { theme: { colors } } = useAppearance();
  const backgroundColor = tone === 'primary' && !disabled ? colors.actionPrimary : colors.surfaceRaised;
  const textColor = disabled ? colors.textDisabled : tone === 'primary' ? colors.onActionPrimary
    : tone === 'danger' ? colors.danger : colors.actionPrimary;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor }, pressed && styles.pressed]}>
      <Text style={[styles.buttonLabel, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
}

export function CombinationNameInput({ name, onChange, busy }: {
  name: string;
  onChange: (name: string) => void;
  busy: boolean;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View style={styles.nameField}>
      <Text style={[typography.supporting, { color: colors.textPrimary }]}>组合名称</Text>
      <TextInput accessibilityLabel="组合名称" value={name} onChangeText={onChange} editable={!busy}
        placeholder="例如：周末自重训练" placeholderTextColor={colors.textTertiary} keyboardAppearance={scheme}
        selectionColor={colors.actionPrimary} returnKeyType="done"
        style={[styles.nameInput, { color: colors.textPrimary, backgroundColor: colors.surfaceInset, borderColor: colors.controlBorder }]} />
    </View>
  );
}

export function CombinationExerciseTargets({ sets }: { sets: readonly WorkoutCombination['exercises'][number]['sets'][number][] }) {
  const { theme: { colors } } = useAppearance();
  const descriptions: { label: string; count: number }[] = [];
  for (const set of sets) {
    const target = set.type === 'timed' ? `${set.durationSeconds} 秒` : `${set.reps} 次`;
    const label = `${WORKOUT_SET_TYPE_LABELS[set.type]}，每组目标 ${target}`;
    // 只合并相邻的同目标组，保留原顺序。
    const previous = descriptions.at(-1);
    if (previous?.label === label) previous.count += 1;
    else descriptions.push({ label, count: 1 });
  }
  return (
    <Text style={[typography.supporting, { color: colors.textSecondary }]}>
      {descriptions.map(({ label, count }) => `${count} 组${label}`).join(' · ')}
    </Text>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  viewport: { flex: 1, width: '100%', maxWidth: 560, minHeight: 0 },
  dialog: { flex: 1, minHeight: 0 },
  header: { minHeight: 56, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg, gap: spacing.sm,
    flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...typography.section, flex: 1, minWidth: 0 },
  scroll: { flex: 1 },
  content: { paddingTop: spacing.lg, paddingHorizontal: spacing.lg, paddingBottom: screenBottomPadding(), gap: spacing.md },
  button: { minHeight: touchTargets.android, minWidth: touchTargets.android, borderRadius: radii.control,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  buttonLabel: { ...typography.body, textAlign: 'center', fontWeight: '600' },
  pressed: { opacity: 0.78 },
  nameField: { gap: spacing.xs },
  nameInput: { ...typography.body, minHeight: touchTargets.android, paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm, borderRadius: radii.control, borderWidth: 1 },
});
