import { StyleSheet, Text, View } from 'react-native';
import { WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { formatWorkoutSetEffort } from '@/services/workout-set-effort';
import { WORKOUT_SET_SIDES, WORKOUT_SET_SIDE_LABELS } from '@/services/workout-set-sides';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft, WorkoutSetDraft } from '@/types/training';
import { setValuesText } from './WorkoutReferenceLink';

const { radii, spacing, typography } = appearanceTokens;

function pausedSetValues(set: WorkoutSetDraft) {
  const { split } = set;
  if (!split) {
    const value = setValuesText(set);
    return [value, set.confirmedAt ? '已确认' : value ? '待确认' : '未填写'].filter(Boolean).join(' · ');
  }
  return WORKOUT_SET_SIDES.map((side) => {
    const input = split[side];
    const value = setValuesText({ type: set.type, ...input });
    const status = input.confirmed ? '已确认' : split.endedWith ? '未完成' : value ? '待确认' : '未填写';
    return [WORKOUT_SET_SIDE_LABELS[side], value, status].filter(Boolean).join(' ');
  }).join(' · ');
}

/** 只展示草稿中实际存下的输入，未确认的侧别和组次保持原样。 */
export function WorkoutPausedRows({ draft, currentSetId, viewedInstance, registerAnchor, onAnchorLayout }: {
  draft: WorkoutDraft;
  currentSetId: string | undefined;
  viewedInstance: string | null;
  registerAnchor: (id: string, node: View | null) => void;
  onAnchorLayout: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const detail = [typography.supporting, { color: colors.textSecondary }];
  return draft.exercises.map((exercise) => {
    const legacy = exercise.legacyAggregate;
    return (
      <View key={exercise.exerciseInstanceId} collapsable={false} onLayout={onAnchorLayout}
        ref={(node) => registerAnchor('paused-' + exercise.exerciseInstanceId, node)}
        style={[styles.exercise, { backgroundColor: colors.surfaceRaised }]}>
        <Text accessibilityRole="header" style={[typography.body, { color: colors.textPrimary }]}>
          {viewedInstance === exercise.exerciseInstanceId ? '正在查看 · ' : ''}
          {exercise.chineseNameSnapshot}{exercise.finish === 'skipped' ? ' · 已跳过' : ''}
        </Text>
        {legacy && !exercise.sets.length ? (
          <Text style={detail}>{[legacy.completed ? '旧版汇总 · 已记录' : '旧版汇总',
            legacy.actualSets === undefined ? null : `${legacy.actualSets} 组`,
            legacy.actualWeightKg === undefined ? null : `${legacy.actualWeightKg} kg`,
            legacy.actualReps === undefined ? null : `${legacy.actualReps} 次`].filter(Boolean).join(' · ')}</Text>
        ) : null}
        {exercise.sets.map((set, index) => (
          <Text key={set.id} style={[typography.supporting, { color: set.id === currentSetId ? colors.actionPrimary : colors.textSecondary }]}>
            {[set.id === currentSetId ? '当前' : null, `第 ${index + 1} 组`, set.type === 'working' ? null : WORKOUT_SET_TYPE_LABELS[set.type],
              pausedSetValues(set), set.effort && formatWorkoutSetEffort(set.effort)].filter(Boolean).join(' · ')}
          </Text>
        ))}
        {exercise.note ? <Text style={detail}>{exercise.note}</Text> : null}
      </View>
    );
  });
}

const styles = StyleSheet.create({
  exercise: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.panel },
});
