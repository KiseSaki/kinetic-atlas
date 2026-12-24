import { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { PlanFeedback } from '@/components/plans/PlanPage';
import type { WorkoutTrial, WorkoutTrialAssessment } from '@/services/workout-trial-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft } from '@/types/training';
import type { useWorkoutFooterTap } from './use-workout-footer-tap';
import { trialValues } from './use-workout-trial';
import { WorkoutRecordLink } from './WorkoutReferenceLink';
import { WorkoutTrialClear } from './WorkoutTrialPanel';

const { typography, spacing, radii, touchTargets } = appearanceTokens;

export interface ActiveTrial {
  trial: WorkoutTrial;
  assessment: WorkoutTrialAssessment;
  draft: WorkoutDraft;
  pending: boolean;
  tap: ReturnType<typeof useWorkoutFooterTap>;
}

export function WorkoutTrialAction({ value, inputIssue, onApplied }: {
  value: ActiveTrial;
  inputIssue: () => string | undefined;
  onApplied: (undo: boolean) => void;
}) {
  const { trial, assessment, draft, tap, pending } = value;
  const { theme: { colors } } = useAppearance();
  const [failure, setFailure] = useState<{ draft: WorkoutDraft; message: string }>();
  const running = useRef(false);
  const [holding, setHolding] = useState(false);
  const busy = pending || holding;
  const { source, target } = trial;
  const ready = assessment.status === 'ready';
  const run = async (operation: 'apply' | 'undo' | 'skip', event: GestureResponderEvent) => {
    if (busy || running.current || tap.isRepeat(event)) return;
    const issue = operation === 'skip' ? undefined : inputIssue();
    if (issue) {
      setFailure({ draft, message: issue });
      return;
    }
    Keyboard.dismiss();
    running.current = true;
    setHolding(true);
    setFailure(undefined);
    // 面板收起后第二次点按可能落在撤销或底栏确认上，和底栏共用本次触摸的保护窗口。
    const release = tap.hold(event);
    const store = useUserStore.getState();
    const edit = operation === 'apply' ? store.applyWorkoutTrial : operation === 'undo' ? store.undoWorkoutTrial : store.skipWorkoutTrial;
    const outcome = await edit(trial, draft);
    if (outcome.status === 'blocked') setFailure({ draft, message: outcome.message });
    else if (operation !== 'skip') onApplied(operation === 'undo');
    await release;
    running.current = false;
    setHolding(false);
  };
  return (
    <View style={[styles.panel, { borderTopColor: colors.divider }]}>
      <Text style={[styles.heading, { color: colors.textPrimary }]}>约定 · {trialValues(target)}</Text>
      <WorkoutRecordLink title={'原组 · ' + source.localDate + ' · ' + trialValues(source)}
        logId={source.logId} source={assessment.sourcePosition} />
      <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{assessment.message}</Text>
      {failure?.draft === draft && <PlanFeedback error message={failure.message} />}
      {(ready || assessment.canUndo) && <View style={styles.actions}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy}
          onPress={(event) => void run(ready ? 'apply' : 'undo', event)}
          style={({ pressed }) => [styles.primary, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder }, pressed && styles.pressed]}>
          <Text style={[styles.action, { color: busy ? colors.textDisabled : colors.actionPrimary }]}>{ready ? '带入这一组' : '撤销带入'}</Text>
        </Pressable>
        {ready && <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy}
          onPress={(event) => void run('skip', event)} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
          <Text style={[styles.action, { color: busy ? colors.textDisabled : colors.actionPrimary }]}>本次略过</Text>
        </Pressable>}
      </View>}
      <WorkoutTrialClear trial={trial} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.xs, paddingTop: spacing.sm },
  heading: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  primary: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
    borderRadius: radii.small, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  secondary: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  action: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  pressed: { opacity: 0.72 },
});
