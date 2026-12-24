import { formatDuration, readRecordedExercise, workoutDuration } from '@/services/training-cycle-service';
import type { WorkoutVolumeGap } from '@/services/workout-log-revision-service';
import type { WorkoutSummary } from '@/services/workout-summary-service';
import type { WorkoutExerciseResult, WorkoutLog } from '@/types/training';

const timestampFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const volumeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

export function workoutTimeMetrics(log: WorkoutLog, timing: Pick<WorkoutSummary, 'durationSeconds' | 'elapsedSeconds' | 'pausedSeconds'> = workoutDuration(log)) {
  if (log.source === 'manual') return [];
  const duration = (value: number | null) => value === null ? '未记录' : formatDuration(value);
  return [
    { label: '训练用时', value: duration(timing.durationSeconds) },
    ...(log.pausedMs ? [
      { label: '整场经过', value: duration(timing.elapsedSeconds) },
      { label: '暂停', value: duration(timing.pausedSeconds) },
    ] : []),
    { label: '组间休息', value: duration(log.restSeconds ?? null) },
  ];
}

/** 只有部分动作可核实时，已知的零组也需要保留。 */
export function formatEffectiveSets(count: number | null, known: boolean, hasCount = known, compact = false) {
  if (count === null || !hasCount) return '组数未记录';
  return `${known ? '' : '已知 '}${volumeFormat.format(count)} ${compact ? '组' : '个有效组'}`;
}

export function formatWorkoutVolume(value: number | null, complete: boolean, numberFormat = volumeFormat) {
  if (value === null) return '未记录';
  return `${complete === false ? '已知 ' : ''}${numberFormat.format(value)} kg`;
}

export function formatWorkoutMetrics(item: Pick<WorkoutSummary, 'effectiveSets' | 'groupCountsKnown' | 'hasKnownGroupCount'
  | 'volumeKg' | 'volumeComplete' | 'timedSeconds'>) {
  return [
    formatEffectiveSets(item.effectiveSets, item.groupCountsKnown, item.hasKnownGroupCount),
    item.timedSeconds > 0 ? `计时 ${item.timedSeconds} 秒` : null,
    item.volumeKg !== null || !item.volumeComplete ? `容量 ${formatWorkoutVolume(item.volumeKg, item.volumeComplete)}` : null,
  ].filter(Boolean).join(' · ');
}

export function workoutLogRowDisplay(exercise: WorkoutExerciseResult, gaps: readonly WorkoutVolumeGap[]) {
  const recorded = readRecordedExercise(exercise);
  if (!recorded) return { recorded, details: [], volumeNote: null };

  const { sets, summary, totalSets, groupCountsKnown, timedSeconds, volumeComplete, volumeKg } = recorded;
  // 旧汇总是独立的显示证据，逐组更正与容量继续使用实录成绩。
  const historicalWeight = exercise.setModel === undefined ? exercise.actualWeightKg : undefined;
  const details = [
    formatEffectiveSets(totalSets, groupCountsKnown),
    timedSeconds > 0 ? `计时 ${timedSeconds} 秒` : null,
    summary.actualReps !== undefined ? `${sets.length ? '记录' : '汇总'} ${summary.actualReps} 次` : null,
    sets.length && summary.actualWeightKg !== undefined ? `记录 ${summary.actualWeightKg} kg` : null,
    typeof historicalWeight === 'number' && Number.isFinite(historicalWeight) && historicalWeight >= 0
      && (!sets.length || summary.actualWeightKg !== historicalWeight)
      ? `历史汇总重量 ${historicalWeight} kg` : null,
  ].filter((item) => item !== null);

  let volumeNote: string | null = null;
  if (!volumeComplete) {
    const missing = [
      gaps.some(({ field }) => field === 'weightKg') ? '缺重量' : null,
      gaps.some(({ field }) => field === 'reps') ? '缺次数' : null,
    ].filter(Boolean).join('、');
    if (!sets.length) volumeNote = '旧记录没有逐组数据，无法计算容量。';
    else if (missing) volumeNote = `${missing}，${volumeKg === null ? '无法计算容量' : '容量只计入记录完整的组或侧'}。`;
    else volumeNote = '逐组成绩不足，无法完整计算容量。';
  }
  return { recorded, details, volumeNote };
}

export function workoutLogTitle(log: WorkoutLog) {
  if (log.source === 'manual') return '补录训练';
  if (log.source === 'free') return '自由训练';
  return log.sessionNameSnapshot.trim() || `第 ${log.sessionOrderSnapshot + 1} 练`;
}

export function formatWorkoutTimestamp(iso: string) {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? timestampFormat.format(date) : '时间未记录';
}
