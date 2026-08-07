import { toLocalDateKey } from '@/services/calendar-service';
import type { LocalDateKey, WorkoutExerciseResult, WorkoutLog } from '@/types/training';

/**
 * 训练统计纯函数：全部由历史日志重算，不在状态中保存派生数据。
 * 所有日期比较基于本地日期键（YYYY-MM-DD 字典序即时间序）。
 */

export interface WorkoutFrequencyStats {
  week: number;
  month: number;
  quarter: number;
  total: number;
}

/** 周/月/季度训练次数：按本地日期过滤当日 00:00 之后开始的训练。 */
export function countWorkoutFrequency(logs: Pick<WorkoutLog, 'localDate'>[], now: Date): WorkoutFrequencyStats {
  const todayKey = toLocalDateKey(now);
  const monthStartKey = `${todayKey.slice(0, 7)}-01`;
  const quarterStartMonth = Math.floor((now.getMonth()) / 3) * 3 + 1;
  const quarterStartKey = `${now.getFullYear()}-${quarterStartMonth.toString().padStart(2, '0')}-01`;
  const weekStartKey = toLocalDateKey(startOfWeek(now));

  let week = 0;
  let month = 0;
  let quarter = 0;
  for (const log of logs) {
    if (log.localDate >= weekStartKey) week += 1;
    if (log.localDate >= monthStartKey) month += 1;
    if (log.localDate >= quarterStartKey) quarter += 1;
  }
  return { week, month, quarter, total: logs.length };
}

/** 本周周一（本地时区），周日也归入本周。 */
function startOfWeek(date: Date): Date {
  const day = date.getDay();
  const offset = day === 0 ? 6 : day - 1;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset);
}

/** 下一自然日（本地时区），用于跨天判断。 */
function addDaysKey(key: LocalDateKey, days: number): LocalDateKey {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year!, month! - 1, day! + days);
  return toLocalDateKey(date);
}

/** 计算本地日期所属周的周一（周一为一周起点），用于周聚合。 */
function mondayOfLocalDateKey(key: LocalDateKey): LocalDateKey {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year!, month! - 1, day!);
  const offset = date.getDay() === 0 ? 6 : date.getDay() - 1;
  date.setDate(date.getDate() - offset);
  return toLocalDateKey(date);
}

export interface CycleStats {
  completedCycles: number;
  averageDaysPerCycle: number | null;
}

/** 周期完成数；平均周期耗时按每个计划内相邻两个“完成整周期”日志的间隔天数平均。 */
export function computeCycleStats(logs: Pick<WorkoutLog, 'planId' | 'completedCycle' | 'completedAt'>[]): CycleStats {
  const byPlan = new Map<string, string[]>();
  for (const log of logs) {
    if (!log.completedCycle) continue;
    const list = byPlan.get(log.planId) ?? [];
    list.push(log.completedAt);
    byPlan.set(log.planId, list);
  }
  let completedCycles = 0;
  const gaps: number[] = [];
  for (const timestamps of byPlan.values()) {
    const sorted = timestamps.slice().sort();
    completedCycles += sorted.length;
    for (let index = 1; index < sorted.length; index += 1) {
      const gapMs = new Date(sorted[index]!).getTime() - new Date(sorted[index - 1]!).getTime();
      if (gapMs > 0) gaps.push(gapMs / 86400000);
    }
  }
  const averageDaysPerCycle = gaps.length ? Math.round((gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length) * 10) / 10 : null;
  return { completedCycles, averageDaysPerCycle };
}

export interface ExerciseFrequencyItem {
  exerciseId: string;
  name: string;
  workouts: number;
}

/** 动作训练频率：每条日志中完成过的动作计一次，按训练次数降序。 */
export function computeExerciseFrequency(logs: Pick<WorkoutLog, 'exercises'>[]): ExerciseFrequencyItem[] {
  const counter = new Map<string, { name: string; workouts: number }>();
  for (const log of logs) {
    const seen = new Set<string>();
    for (const exercise of log.exercises) {
      if (!exercise.completed) continue;
      if (seen.has(exercise.exerciseId)) continue;
      seen.add(exercise.exerciseId);
      const entry = counter.get(exercise.exerciseId);
      if (entry) {
        entry.workouts += 1;
      } else {
        counter.set(exercise.exerciseId, { name: exercise.chineseNameSnapshot, workouts: 1 });
      }
    }
  }
  return [...counter.entries()]
    .map(([exerciseId, value]) => ({ exerciseId, ...value }))
    .sort((a, b) => b.workouts - a.workouts);
}

export interface TrainingVolumeStats {
  totalSets: number;
  totalVolumeKg: number;
}

function workingSetsOf(exercise: WorkoutExerciseResult): number {
  const sets = exercise.sets ?? [];
  if (sets.length) return sets.filter((set) => set.type === 'working' || set.type === 'drop').length;
  return exercise.actualSets ?? 0;
}

function volumeOf(exercise: WorkoutExerciseResult): number {
  let volume = 0;
  for (const set of exercise.sets ?? []) {
    if ((set.type === 'working' || set.type === 'drop') && typeof set.reps === 'number' && typeof set.weightKg === 'number') {
      volume += set.reps * set.weightKg;
    }
  }
  return volume;
}

/** 总组数与总训练容量：容量 = 每次重量 × 次数之和，只统计完成动作。 */
export function computeTrainingVolume(logs: Pick<WorkoutLog, 'exercises'>[]): TrainingVolumeStats {
  let totalSets = 0;
  let totalVolumeKg = 0;
  for (const log of logs) {
    for (const exercise of log.exercises) {
      if (!exercise.completed) continue;
      totalSets += workingSetsOf(exercise);
      totalVolumeKg += volumeOf(exercise);
    }
  }
  return { totalSets, totalVolumeKg: Math.round(totalVolumeKg * 10) / 10 };
}

export interface VolumeTrendPoint {
  weekKey: LocalDateKey;
  totalSets: number;
  totalVolumeKg: number;
}

/** 近 N 周训练容量趋势：从本周起向前 N 周，按周聚合，无记录周返回 0。 */
export function computeVolumeTrend(logs: Pick<WorkoutLog, 'localDate' | 'exercises'>[], now: Date, weeks: number): VolumeTrendPoint[] {
  const weekStart = startOfWeek(now);
  const buckets: VolumeTrendPoint[] = [];
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    const start = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - offset * 7);
    buckets.push({ weekKey: toLocalDateKey(start), totalSets: 0, totalVolumeKg: 0 });
  }
  const keyToIndex = new Map(buckets.map((point, index) => [point.weekKey, index]));
  for (const log of logs) {
    const index = keyToIndex.get(mondayOfLocalDateKey(log.localDate));
    if (index === undefined) continue;
    const bucket = buckets[index]!;
    for (const exercise of log.exercises) {
      if (!exercise.completed) continue;
      bucket.totalSets += workingSetsOf(exercise);
      bucket.totalVolumeKg += volumeOf(exercise);
    }
  }
  for (const point of buckets) {
    point.totalVolumeKg = Math.round(point.totalVolumeKg * 10) / 10;
  }
  return buckets;
}

/** 连续训练天数（轻量反馈）：今天或昨天起向前连续有记录的天数。 */
export function computeCurrentStreak(logs: Pick<WorkoutLog, 'localDate'>[], todayKey: LocalDateKey): number {
  const dates = new Set(logs.map((log) => log.localDate));
  if (!dates.has(todayKey) && !dates.has(addDaysKey(todayKey, -1))) return 0;
  let streak = 0;
  let cursor = dates.has(todayKey) ? todayKey : addDaysKey(todayKey, -1);
  while (dates.has(cursor)) {
    streak += 1;
    cursor = addDaysKey(cursor, -1);
  }
  return streak;
}

/** 周标签，用于趋势图横轴：M/D。 */
export function formatWeekLabel(weekKey: LocalDateKey): string {
  const [, month, day] = weekKey.split('-').map(Number);
  return `${month}/${day}`;
}
