import { useFocusEffect, useRouter } from 'expo-router';
import { Check, RotateCcw } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MenuRow } from '@/components/shared/MenuRow';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { discardRepeatWorkout, prepareRepeatWorkout, repeatWorkoutIssue, type RepeatWorkoutPreview } from '@/services/workout-repeat-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { CombinationButton, CombinationExerciseTargets, CombinationForm, WorkoutCombinationSheet } from './WorkoutCombinationSheet';
import { formatWorkoutTimestamp } from './workout-log-display';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export function RepeatWorkoutAction({ logId }: { logId: string }) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const history = useUserStore(selectWorkoutLogHistory);
  const profile = useUserStore((state) => state.profile);
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const pendingSave = useUserStore((state) => state.pendingWorkoutSave);
  const catalog = useExerciseCatalog();
  const [review, setReview] = useState<RepeatWorkoutPreview>();
  const [rows, setRows] = useState<readonly number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const issued = useRef<RepeatWorkoutPreview | undefined>(undefined);
  const saving = useRef(false);
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const stale = review ? repeatWorkoutIssue(review, { history, profile, catalog }, new Date().toISOString()) : undefined;
  const continueLabel = pendingSave ? '继续保存打卡' : activeWorkout?.pausedAt ? '查看已暂停的训练' : activeWorkout ? '继续原训练' : undefined;

  const close = useCallback(() => {
    if (issued.current) discardRepeatWorkout(issued.current);
    issued.current = undefined;
    setReview(undefined);
    setError('');
  }, []);
  useFocusEffect(useCallback(() => close, [close]));

  const open = () => {
    if (issued.current || saving.current) return;
    const state = useUserStore.getState();
    const prepared = prepareRepeatWorkout(logId, {
      history: selectWorkoutLogHistory(state), profile: state.profile, catalog: exerciseCatalog(state.customExercises),
    }, new Date().toISOString());
    if (prepared.status === 'blocked') { setError(prepared.message); return; }
    const { preview } = prepared;
    issued.current = preview;
    // 超出常用场地或器械清单时，由用户主动选择本次可用的动作。
    setRows(preview.rows.filter(({ eligible, reason }) => eligible && !reason).map(({ row }) => row));
    setError('');
    setReview(preview);
  };

  const start = async () => {
    if (!review || issued.current !== review || saving.current || stale || continueLabel || !rows.length) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await useUserStore.getState().startRepeatedFreeWorkout(review, rows);
      if (issued.current !== review) return;
      if (result.status === 'blocked') setError(result.message);
      else {
        close();
        router.navigate('/workout/active');
      }
    } catch {
      if (issued.current === review) setError('本次草稿未能保存，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <MenuRow icon={RotateCcw} label="再练" meta="核对原场次和本次要做的动作" onPress={open} />
      {!review && error ? <Text accessibilityRole="alert" style={[muted, { color: colors.danger }]}>{error}</Text> : null}
      {review && <WorkoutCombinationSheet title="再练预览" backLabel="取消" busy={busy} onBack={close}>
        <CombinationForm>
          <Text style={[typography.body, { color: colors.textPrimary }]}>原场次 · {formatWorkoutTimestamp(review.completedAt)}</Text>
          <Text style={muted}>本次参考所选动作的组型、次数和计时。重量可查看上次成绩，实做后请逐组确认。</Text>
          <Text accessibilityLiveRegion="polite" style={muted}>已选 {rows.length} 个动作</Text>
          {review.rows.length === 0 && <Text style={muted}>原场次没有可带入的已确认组。</Text>}
          {review.rows.map(({ row, exerciseName, sets, eligible, reason, omittedGroups }) => {
            const checked = rows.includes(row);
            const disabled = !eligible || !!stale || busy;
            return (
              <View key={row} style={[styles.exercise, { borderColor: colors.divider }]}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} aria-checked={checked}
                  accessibilityLabel={`第 ${row + 1} 项，${exerciseName}${reason ? '，' + reason : ''}`}
                  disabled={disabled} onPress={() => {
                    setError('');
                    setRows((prior) => prior.includes(row) ? prior.filter((id) => id !== row) : [...prior, row]);
                  }} style={({ pressed }) => [styles.choice, pressed && styles.pressed]}>
                  <View style={[styles.check, { borderColor: colors.controlBorder, backgroundColor: checked ? colors.actionPrimary : colors.surfaceInset }]}>
                    {checked && <Check size={14} color={colors.onActionPrimary} accessible={false} />}
                  </View>
                  <Text style={[styles.exerciseName, { color: disabled ? colors.textSecondary : colors.textPrimary }]}>{row + 1}. {exerciseName}</Text>
                </Pressable>
                {sets.length > 0 && <CombinationExerciseTargets sets={sets} />}
                {reason ? <Text style={muted}>{reason}{eligible ? '，请确认本次可用后勾选。' : ''}</Text> : null}
                {sets.length > 0 && omittedGroups > 0 && <Text style={muted}>原场次另有 {omittedGroups} 组不带入。</Text>}
              </View>
            );
          })}
          {continueLabel ? <>
            <Text style={muted}>本机已有一份训练，请先处理当前草稿。</Text>
            <CombinationButton label={continueLabel} disabled={busy} onPress={() => { close(); router.navigate('/workout/active'); }} />
          </> : null}
          {stale || error ? <Text accessibilityRole="alert" style={[muted, { color: colors.danger }]}>{stale || error}</Text> : null}
          <CombinationButton label={busy ? '保存中…' : '确认并开始再练'} tone="primary"
            disabled={busy || !rows.length || !!stale || !!continueLabel} onPress={() => { void start(); }} />
        </CombinationForm>
      </WorkoutCombinationSheet>}
    </>
  );
}

const styles = StyleSheet.create({
  exercise: { gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: spacing.sm },
  choice: { flexDirection: 'row', minHeight: touchTargets.minimum, alignItems: 'center', gap: spacing.sm },
  check: { width: 22, height: 22, borderWidth: 1, borderRadius: radii.small, alignItems: 'center', justifyContent: 'center' },
  exerciseName: { ...typography.body, flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
});
