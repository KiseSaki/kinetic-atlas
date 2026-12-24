import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { workoutCycleCoverage, type WorkoutCycleCoverage, type WorkoutGoalCounts, type WorkoutGoals } from '@/services/workout-goal-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { PlanWorkoutLog } from '@/types/training';

const { spacing, touchTargets, typography } = appearanceTokens;

export function goalText(goals: WorkoutGoalCounts, aggregate = false) {
  const { completedSets, targetSets, originalSets } = goals;
  const original = aggregate || targetSets !== originalSets ? ` · 原定 ${originalSets} 组` : '';
  return `${aggregate ? '实做' : '本次'} ${completedSets}/${targetSets} 组${original}`;
}

export function extraText({ extraSets, warmupSets, timedSets, partialSideSets }: WorkoutGoalCounts) {
  return [
    extraSets ? `额外 ${extraSets} 组` : null,
    warmupSets ? `热身 ${warmupSets} 组` : null,
    timedSets ? `含计时 ${timedSets} 组` : null,
    partialSideSets ? `仅单侧 ${partialSideSets} 组，未计入目标` : null,
  ].filter(Boolean).join(' · ');
}

export function goalDescription(goals: WorkoutGoals) {
  return [goals.isDeload && '减量', goalText(goals), extraText(goals)].filter(Boolean).join(' · ');
}

export function coverageText({ wrapped, covered, total, status }: WorkoutCycleCoverage) {
  const prefix = wrapped ? '已回到第 1 练 · ' : '';
  if (status === 'changed') return prefix + '轮内计划有变化，分别查看';
  if (total === null || status === 'unknown') return prefix + '当时的单元范围未记录';
  return `${prefix}练过 ${covered}/${total} 个单元${status === 'duplicate' ? ' · 有重复练次' : ''}`;
}

export function WorkoutGoalProgress({ goals, aggregate = false }: {
  goals: (WorkoutGoalCounts & { isDeload?: boolean }) | undefined;
  aggregate?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const detail = [typography.supporting, { color: colors.textSecondary }];
  if (!goals) return <Text style={detail}>{aggregate ? '开练目标记录不全' : '开练目标未记录'}</Text>;
  const extras = extraText(goals);
  return (
    <View style={styles.group}>
      <Text style={[styles.value, { color: colors.textPrimary }]}>
        {goals.isDeload ? <Text style={{ color: colors.actionPrimary }}>减量 · </Text> : null}{goalText(goals, aggregate)}
      </Text>
      {extras ? <Text style={detail}>{extras}</Text> : null}
    </View>
  );
}

/** 拆段替换只在原计划行汇总一次，实际动作仍按训练记录逐项展示。 */
export function RecordedWorkoutGoals({ log, goals }: { log: PlanWorkoutLog; goals: WorkoutGoals | undefined }) {
  const { theme: { colors } } = useAppearance();
  const { byId } = useExerciseCatalog();
  const [expanded, setExpanded] = useState(false);
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const coverage = log.completedCycle ? workoutCycleCoverage(logs.filter((item): item is PlanWorkoutLog =>
    item.source === 'plan' && item.planId === log.planId && item.cycleNumber === log.cycleNumber)) : null;
  const name = (id: string) => log.exercises.find((item) => item.exerciseId === id)?.chineseNameSnapshot?.trim()
    || byId.get(id)?.chineseName || id;
  const detail = [typography.supporting, { color: colors.textSecondary }];
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <View style={styles.group}>
      <WorkoutGoalProgress goals={goals} />
      {coverage ? <Text style={detail}>{coverageText(coverage)}</Text> : null}
      {goals ? (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
            onPress={() => setExpanded(!expanded)} style={styles.disclosure}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{expanded ? '收起目标明细' : '查看目标明细'}</Text>
            <Chevron size={16} color={colors.actionPrimary} accessible={false} />
          </Pressable>
          {expanded && goals.rows.map((row) => {
            const names = row.actualExerciseIds.map(name);
            const changed = row.exerciseId !== row.originalExerciseId;
            const extras = extraText(row);
            return (
              <View key={row.planExerciseId} style={[styles.row, { borderTopColor: colors.divider }]}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>{name(row.originalExerciseId)} · 原定 {row.originalSets} 组</Text>
                <Text style={detail}>{row.targetSets
                  ? `本次${changed ? '改为' + name(row.exerciseId) : ''} ${row.completedSets}/${row.targetSets} 组`
                  : '本次未安排'}</Text>
                {names.length && (changed || row.actualExerciseIds.some((id) => id !== row.originalExerciseId))
                  ? <Text style={detail}>实做动作 · {names.join('、')}</Text> : null}
                {extras ? <Text style={detail}>{extras}</Text> : null}
              </View>
            );
          })}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  value: { ...typography.body, fontWeight: '600', fontVariant: typography.metric.fontVariant },
  disclosure: { flexDirection: 'row', gap: spacing.xs, minHeight: touchTargets.minimum, alignItems: 'center', alignSelf: 'flex-start' },
  row: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
});
