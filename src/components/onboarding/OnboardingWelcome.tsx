import { useFocusEffect } from 'expo-router';
import { Dumbbell, LayoutTemplate, Play, SlidersHorizontal } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { ExercisePickerModal } from '@/components/ExercisePickerModal';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useExerciseWorkoutEntry } from '@/hooks/use-workout-entry';
import { firstSetExerciseChoices, freeWorkoutPickerOptions } from '@/services/exercise-picker-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function OnboardingWelcome({ onSetup, onTemplates, onSkip }: {
  onSetup: () => void;
  onTemplates: () => void;
  onSkip: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { beginSelection, confirmSelection, cancelSelection, error, busy } = useExerciseWorkoutEntry();
  const [picking, setPicking] = useState(false);
  const primary = useRef<View>(null);
  const catalog = useExerciseCatalog();
  const profile = useUserStore((state) => state.profile);
  const choices = useMemo(() => picking ? { ...freeWorkoutPickerOptions(profile, catalog),
    starters: firstSetExerciseChoices(profile, catalog) } : null, [picking, profile, catalog]);
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web' || picking) return;
    const frame = requestAnimationFrame(() => primary.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [picking]));

  return (
    <Screen scroll layout="standard" contentStyle={styles.page}>
      <View style={styles.intro}>
        <View style={[styles.mark, { backgroundColor: colors.surfaceRaised }]}>
          <Dumbbell size={34} color={colors.actionPrimary} accessible={false} />
        </View>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>欢迎使用力迹</Text>
      </View>
      <ActionButton buttonRef={primary} tone="primary" icon={Play} disabled={busy}
        onPress={() => { if (!beginSelection()) setPicking(true); }}>马上记一组</ActionButton>
      {error && !picking ? <PlanFeedback error message={error} /> : null}
      <SurfaceGroup>
        <SimpleMenuRow icon={LayoutTemplate} label="挑选模板" onPress={onTemplates} />
        <SimpleMenuRow icon={SlidersHorizontal} label="设置训练偏好" onPress={onSetup} last />
      </SurfaceGroup>
      <Pressable accessibilityRole="button" onPress={onSkip} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>跳过设置</Text>
      </Pressable>
      {choices ? (
        <ExercisePickerModal visible title="选择动作" exerciseOptions={choices.exercises} exerciseNotices={choices.notices}
          starters={choices.starters}
          batch={{ existingIds: [], autoFocus: true, confirmLabel: '开始记录', onConfirm: confirmSelection }}
          onClose={() => { cancelSelection(); setPicking(false); }} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', gap: spacing.lg },
  title: { ...typography.title, fontWeight: '800' },
  intro: { gap: spacing.xs, marginBottom: spacing.sm },
  mark: { width: 60, height: 60, alignItems: 'center', justifyContent: 'center', borderRadius: radii.panel, marginBottom: spacing.md },
  skip: { alignSelf: 'center', justifyContent: 'center', minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg },
  pressed: { opacity: 0.75 },
});
