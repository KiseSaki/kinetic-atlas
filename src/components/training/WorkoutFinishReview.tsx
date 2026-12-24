import { useMemo, useRef } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { ActionButton } from '@/components/shared/ActionButton';
import {
  finishReviewedWorkoutDraft, projectWorkoutDraftForCompletion, roundTrainingVolumeKg, summarizeWorkoutLogWithVolumeCoverage,
  type reviewWorkoutDraftCompletion, type WorkoutExerciseReference,
} from '@/services/training-cycle-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft } from '@/types/training';
import { useWorkoutKeyboardInset } from './use-workout-position';
import { WorkoutReferenceLink } from './WorkoutReferenceLink';
import { WorkoutGoalProgress } from './WorkoutGoalProgress';
import { formatEffectiveSets, formatWorkoutVolume } from './workout-log-display';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const statusLabels = { complete: '已记录', partial: '部分完成', unconfirmed: '有记录待确认', 'not-started': '未做', skipped: '已跳过' } as const;

export function WorkoutFinishReview({ review, draft, references, weightInput, weightError, onWeightChange, onClose, onConfirm }: {
  review: ReturnType<typeof reviewWorkoutDraftCompletion>;
  draft: WorkoutDraft;
  references: ReadonlyMap<string, WorkoutExerciseReference>;
  weightInput: string;
  weightError: string | null;
  onWeightChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const reduceMotion = useReducedMotionPreference();
  const keyboardInset = useWorkoutKeyboardInset();
  const heading = useRef<View>(null);
  const { confirmedSetCount, rows, canComplete, unfinishedSideSetCount } = review;
  const actual = useMemo(() => {
    const reviewed = finishReviewedWorkoutDraft(draft);
    return summarizeWorkoutLogWithVolumeCoverage(projectWorkoutDraftForCompletion(reviewed));
  }, [draft]);
  const hasLegacy = rows.some(({ legacyAggregate }) => legacyAggregate);
  const goals = projectWorkoutGoals(draft);
  const hasPartial = (goals && goals.completedSets < goals.targetSets) || rows.some(({ status }) => status === 'partial');
  const counts = [
    `实做 ${actual.exerciseCount} 项`,
    confirmedSetCount > 0 ? `已确认 ${confirmedSetCount} 组` : null,
    formatEffectiveSets(actual.totalSets, actual.groupCountsKnown, actual.hasKnownGroupCount),
  ].filter(Boolean).join(' · ');
  return (
    <Modal transparent visible animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose} onShow={() => {
      // 打开预览时先读标题，键盘用户自行选择是否焦点到可选体重。
      if (Platform.OS === 'web') heading.current?.focus();
    }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.backdrop, { backgroundColor: colors.scrim, paddingBottom: spacing.lg + keyboardInset }]}>
        <View accessibilityViewIsModal role="dialog" aria-modal accessibilityLabel="打卡预览" style={[styles.panel, { backgroundColor: colors.surfaceRaised }]}>
          <View ref={heading} tabIndex={Platform.OS === 'web' ? -1 : undefined} accessibilityLabel="打卡预览" style={styles.header}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>打卡预览</Text>
          </View>
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {actual.exerciseCount > 0 && <View style={[styles.actual, { backgroundColor: colors.surfaceInset }]}>
              <Text style={[styles.summary, { color: colors.textPrimary }]}>{counts}</Text>
              <Text style={[styles.detail, { color: colors.textSecondary }]}>
                {[`训练容量 ${formatWorkoutVolume(roundTrainingVolumeKg(actual.totalVolumeKg), actual.volumeComplete)}`,
                  actual.timedSeconds > 0 ? `计时组 ${actual.timedSeconds} 秒` : null,
                  hasLegacy ? '保留旧版汇总' : null].filter(Boolean).join(' · ')}
              </Text>
            </View>}
            {!canComplete && <Text accessibilityRole="alert" style={[styles.summary, { color: colors.danger }]}>
              {unfinishedSideSetCount
                ? `还有 ${unfinishedSideSetCount} 个分侧组只确认了一侧。请确认另一侧，或选择按已完成的一侧结束本组。`
                : '请至少确认一组后再打卡。'}
            </Text>}
            {draft.source === 'plan' ? <View style={styles.plan}><WorkoutGoalProgress goals={goals} /></View> : null}
            {rows.some((row) => row.pendingSetCount) ? (
              <Text style={[styles.detail, { color: colors.textSecondary }]}>待确认的组不会计入打卡。</Text>
            ) : null}
            {rows.map((row, index) => {
              const exercise = draft.exercises[index];
              const reference = row.pendingSetCount && exercise ? references.get(exercise.exerciseId) : undefined;
              return (
                <View key={row.exerciseInstanceId} style={[styles.exercise, { borderBottomColor: colors.divider }]}>
                  <Text style={[styles.exerciseName, { color: colors.textPrimary }]}>{row.name}</Text>
                  <Text style={[styles.detail, { color: row.status === 'complete' || row.status === 'partial' ? colors.success : colors.textSecondary }]}>
                    {[
                      statusLabels[row.status],
                      row.legacyAggregate ? '旧版汇总' : `已确认 ${row.confirmedSetCount} 组`,
                      row.pendingSetCount > 0 ? `${row.pendingSetCount} 组待确认` : null,
                    ].filter(Boolean).join(' · ')}
                  </Text>
                  {reference ? <WorkoutReferenceLink reference={reference} name={row.name} showDate /> : null}
                </View>
              );
            })}
            {canComplete && <View style={styles.weight}>
              <Text style={[styles.detail, styles.weightLabel, { color: colors.textPrimary }]}>训练后体重（可选）</Text>
              <View style={styles.weightControl}>
                <TextInput
                  accessibilityLabel="训练后体重（kg，可选）" accessibilityHint={weightError ?? undefined}
                  aria-invalid={!!weightError} inputMode="decimal" keyboardType="decimal-pad" onChangeText={onWeightChange} value={weightInput}
                  placeholder="如 75.5" placeholderTextColor={colors.textSecondary}
                  style={[styles.weightInput, { color: colors.textPrimary, borderColor: weightError ? colors.danger : colors.controlBorder }]}
                />
                <Text style={[styles.detail, { color: colors.textSecondary }]}>kg</Text>
              </View>
              {weightError && <Text accessibilityRole="alert" style={[styles.detail, { color: colors.danger }]}>{weightError}</Text>}
            </View>}
          </ScrollView>
          <View style={styles.actions}>
            <ActionButton style={styles.button} onPress={onClose}>继续训练</ActionButton>
            <ActionButton style={styles.button} tone="primary" disabled={!canComplete} onPress={onConfirm}>
              {hasPartial ? '按已做组打卡' : '确认打卡'}
            </ActionButton>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  panel: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: radii.modal, padding: spacing.lg, gap: spacing.md },
  header: { gap: spacing.xs },
  title: typography.section,
  summary: { ...typography.body, fontWeight: '600' },
  detail: typography.supporting,
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { paddingBottom: spacing.xs, gap: spacing.sm },
  actual: { gap: spacing.xs, padding: spacing.md, borderRadius: radii.panel },
  plan: { paddingBottom: spacing.xs },
  weight: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.sm },
  weightLabel: { flexGrow: 1, flexShrink: 1 },
  weightControl: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  weightInput: { ...typography.body, minHeight: touchTargets.minimum, width: 96, borderWidth: 1,
    borderRadius: radii.control, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  exercise: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  exerciseName: { ...typography.body, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flexGrow: 1, flexBasis: 118 },
});
