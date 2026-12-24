import { calendarOpeningDate, localDateKeyDistance, shiftLocalDateKey, startOfLocalWeek, toLocalDateKey } from '@/services/calendar-service';
import type { EstimatedOneRepMax, PersonalRecord, PersonalRecordSession, WorkoutPersonalRecordHistory } from '@/services/personal-record-service';
import { workoutVolumeGaps } from '@/services/workout-log-revision-service';
import { compareWorkoutOccurrence, completedWorkoutExercises, isRecordedWorkoutExercise, newestWorkoutLogs, readRecordedExercise, roundTrainingVolumeKg, summarizeWorkoutLogWithVolumeCoverage } from '@/services/training-cycle-service';
import type { LocalDateKey, WorkoutExerciseResult, WorkoutLog } from '@/types/training';

export { workoutHistorySetDuration } from '@/services/training-cycle-service';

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

export type TrainingWindow = 'week' | 'month' | 'quarter';

function startOfTrainingWindow(range: TrainingWindow, today: LocalDateKey): LocalDateKey {
  if (range === 'week') return startOfLocalWeek(today);
  if (range === 'month') return `${today.slice(0, 7)}-01`;
  const quarterStartMonth = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${today.slice(0, 4)}-${String(quarterStartMonth).padStart(2, '0')}-01`;
}

/** 周、月、季度从自然窗口首日统计至今天，以已保存的当地日期归属。 */
export function countWorkoutFrequency(logs: Pick<WorkoutLog, 'localDate'>[], now: Date): WorkoutFrequencyStats {
  const todayKey = toLocalDateKey(now);
  const monthStartKey = startOfTrainingWindow('month', todayKey);
  const quarterStartKey = startOfTrainingWindow('quarter', todayKey);
  const weekStartKey = startOfTrainingWindow('week', todayKey);

  let week = 0;
  let month = 0;
  let quarter = 0;
  for (const log of logs) {
    if (log.localDate > todayKey || !calendarOpeningDate(log.localDate, '')) continue;
    if (log.localDate >= weekStartKey) week += 1;
    if (log.localDate >= monthStartKey) month += 1;
    if (log.localDate >= quarterStartKey) quarter += 1;
  }
  return { week, month, quarter, total: logs.length };
}

export interface CycleStats {
  completedCycles: number;
  averageDaysPerCycle: number | null;
}

/** 统计末练打卡后回到首练的次数，按同计划相邻两次回绕的间隔天数求平均。 */
export function computeCycleStats(logs: readonly WorkoutLog[]): CycleStats {
  const byPlan = new Map<string, number[]>();
  for (const log of logs) {
    if (log.source !== 'plan' || !log.completedCycle) continue;
    const list = byPlan.get(log.planId) ?? [];
    list.push(Date.parse(log.completedAt));
    byPlan.set(log.planId, list);
  }
  let completedCycles = 0;
  const gaps: number[] = [];
  for (const timestamps of byPlan.values()) {
    const sorted = timestamps.sort((left, right) => left - right);
    completedCycles += sorted.length;
    for (let index = 1; index < sorted.length; index += 1) {
      const gapMs = sorted[index]! - sorted[index - 1]!;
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
    for (const exercise of completedWorkoutExercises(log.exercises)) {
      if (seen.has(exercise.exerciseId)) continue;
      seen.add(exercise.exerciseId);
      const entry = counter.get(exercise.exerciseId);
      if (entry) {
        entry.workouts += 1;
      } else {
        counter.set(exercise.exerciseId, { name: workoutExerciseSnapshotName(exercise), workouts: 1 });
      }
    }
  }
  return [...counter.entries()]
    .map(([exerciseId, value]) => ({ exerciseId, ...value }))
    .sort((a, b) => b.workouts - a.workouts);
}

function workoutExerciseSnapshotName(exercise: WorkoutExerciseResult): string {
  return (typeof exercise.chineseNameSnapshot === 'string' ? exercise.chineseNameSnapshot.trim() : '')
    || (typeof exercise.englishNameSnapshot === 'string' ? exercise.englishNameSnapshot.trim() : '')
    || exercise.exerciseId;
}

/** 先按实际动作 ID 筛选训练，再按发生时间排序。待保存的日志不视为已完成。 */
export function workoutExerciseHistoryLogs(logs: readonly WorkoutLog[], exerciseId: string, pendingLogId?: string): WorkoutLog[] {
  return newestWorkoutLogs(logs.filter((log) => log.id !== pendingLogId && log.exercises.some(
    (exercise) => exercise.exerciseId === exerciseId && isRecordedWorkoutExercise(exercise),
  )));
}

/** 同场的实际动作保留多行，采用与训练统计相同的已确认组和容量口径。 */
export function readWorkoutExerciseSession(log: WorkoutLog, exerciseId: string) {
  const rows = log.exercises.flatMap((exercise, index) => {
    if (exercise.exerciseId !== exerciseId) return [];
    const recorded = readRecordedExercise(exercise);
    if (!recorded) return [];
    return [{
      ...recorded,
      key: exercise.exerciseInstanceId ? `instance-${exercise.exerciseInstanceId}` : `legacy-${index}`,
      name: workoutExerciseSnapshotName(exercise),
      source: exercise.source,
    }];
  });
  if (!rows.length) return null;

  let totalSets: number | null = null;
  let totalVolumeKg: number | null = null;
  let timedSeconds = 0;
  for (const row of rows) {
    if (row.groupCountsKnown) totalSets = (totalSets ?? 0) + row.totalSets;
    if (row.volumeKg !== null) totalVolumeKg = (totalVolumeKg ?? 0) + row.volumeKg;
    timedSeconds += row.timedSeconds;
  }

  const source = log.source === 'plan'
    ? { kind: 'plan' as const, planName: log.planNameSnapshot, sessionName: log.sessionNameSnapshot, cycleNumber: log.cycleNumber }
    : { kind: log.source };
  return {
    id: log.id, localDate: log.localDate, source, rows, totalSets, totalVolumeKg: roundTrainingVolumeKg(totalVolumeKg), timedSeconds,
    groupCountsKnown: rows.every(({ groupCountsKnown }) => groupCountsKnown),
    volumeComplete: rows.every(({ volumeComplete }) => volumeComplete),
  };
}

export type WorkoutExerciseHistorySession = NonNullable<ReturnType<typeof readWorkoutExerciseSession>>;

function latestRecordSession(left: PersonalRecordSession, right: PersonalRecordSession) {
  return compareWorkoutOccurrence(left, right) || left.logId.localeCompare(right.logId);
}

/** 数据页只取少量最近的突破和一个估算来源，首练用初始基线代替突破。 */
export function recentPersonalRecordTrend(histories: readonly WorkoutPersonalRecordHistory[]) {
  const highlights: { session: PersonalRecordSession; record: PersonalRecord }[] = [];
  let baseline: typeof highlights[number] | undefined;
  let estimate: { session: PersonalRecordSession; point: EstimatedOneRepMax } | undefined;
  for (const { sessions } of histories) {
    let highlightsForExercise = 0;
    for (const session of sessions) {
      const point = session.estimates[0];
      if (point && (!estimate || latestRecordSession(session, estimate.session) < 0)) estimate = { session, point };
      const initialWeight = session.records.find((record) => record.metric === 'weight' && record.kind === 'baseline');
      if (initialWeight && (!baseline || latestRecordSession(session, baseline.session) < 0)) baseline = { session, record: initialWeight };
      for (const record of session.records) {
        if (record.kind !== 'record' || highlightsForExercise >= 3) continue;
        highlights.push({ session, record });
        highlightsForExercise += 1;
      }
    }
  }
  highlights.sort((left, right) => latestRecordSession(left.session, right.session));
  return { highlights: highlights.length ? highlights.slice(0, 3) : baseline ? [baseline] : [], estimate };
}

export interface TrainingVolumeStats {
  totalSets: number;
  totalVolumeKg: number | null;
}

interface TrainingTotals extends TrainingVolumeStats {
  groupCountsKnown: boolean;
  /** 计时和热身可证明有效组为零，部分旧汇总则完全没有组数依据。 */
  hasKnownGroupCount: boolean;
  volumeComplete: boolean;
  timedSeconds: number;
}

const emptyTotals: TrainingTotals = {
  totalSets: 0, groupCountsKnown: true, hasKnownGroupCount: false, totalVolumeKg: null, volumeComplete: true, timedSeconds: 0,
};

/** 只在展示层级舍入，跨日合并仍使用原值。 */
function accumulateTrainingTotals(totals: TrainingTotals, next: TrainingTotals) {
  totals.totalSets += next.totalSets;
  totals.groupCountsKnown &&= next.groupCountsKnown;
  totals.hasKnownGroupCount ||= next.hasKnownGroupCount;
  totals.timedSeconds += next.timedSeconds;
  totals.volumeComplete &&= next.volumeComplete;
  if (next.totalVolumeKg !== null) totals.totalVolumeKg = (totals.totalVolumeKg ?? 0) + next.totalVolumeKg;
}

function trainingVolumeWithCoverage(logs: readonly Pick<WorkoutLog, 'exercises'>[]) {
  const totals = { ...emptyTotals };
  for (const log of logs) accumulateTrainingTotals(totals, summarizeWorkoutLogWithVolumeCoverage(log));
  return { ...totals, totalVolumeKg: roundTrainingVolumeKg(totals.totalVolumeKg) };
}

/** 总组数与已知容量。容量按完成动作的实际重量乘次数计算。 */
export function computeTrainingVolume(logs: readonly Pick<WorkoutLog, 'exercises'>[]): TrainingVolumeStats {
  const { totalSets, totalVolumeKg } = trainingVolumeWithCoverage(logs);
  return { totalSets, totalVolumeKg };
}

export interface VolumeTrendPoint extends TrainingTotals {
  weekKey: LocalDateKey;
  endDate: LocalDateKey;
  logCount: number;
  days: TrainingDayStats[];
}

export interface TrainingDayStats extends TrainingTotals {
  localDate: LocalDateKey;
  logCount: number;
}

export interface TrainingWindowStats extends TrainingTotals {
  startDate: LocalDateKey;
  endDate: LocalDateKey;
  logCount: number;
  completedCycles: number;
  days: TrainingDayStats[];
}

type TrainingVolumeLog = Pick<WorkoutLog, 'localDate' | 'exercises'> & { source?: WorkoutLog['source']; completedCycle?: boolean };
type TrainingDayBucket = TrainingDayStats & { completedCycles: number };

function groupTrainingDays(logs: readonly TrainingVolumeLog[], earliest: LocalDateKey, latest: LocalDateKey) {
  const buckets = new Map<LocalDateKey, TrainingDayBucket>();
  for (const log of logs) {
    const { localDate } = log;
    if (localDate < earliest || localDate > latest || !calendarOpeningDate(localDate, '')) continue;
    const bucket = buckets.get(localDate) ?? { ...emptyTotals, localDate, logCount: 0, completedCycles: 0 };
    bucket.logCount += 1;
    accumulateTrainingTotals(bucket, summarizeWorkoutLogWithVolumeCoverage(log));
    if (log.source === 'plan' && log.completedCycle) bucket.completedCycles += 1;
    buckets.set(localDate, bucket);
  }
  return buckets;
}

function summarizeTrainingDays(buckets: ReadonlyMap<LocalDateKey, TrainingDayBucket>, startDate: LocalDateKey, endDate: LocalDateKey): TrainingWindowStats {
  const days: TrainingDayStats[] = [];
  let logCount = 0;
  const totals = { ...emptyTotals };
  let completedCycles = 0;
  for (let localDate = startDate; localDate <= endDate; localDate = shiftLocalDateKey(localDate, 1)) {
    const { completedCycles: dayCycles, ...day } = buckets.get(localDate)
      ?? { ...emptyTotals, localDate, logCount: 0, completedCycles: 0 };
    days.push({ ...day, totalVolumeKg: roundTrainingVolumeKg(day.totalVolumeKg) });
    logCount += day.logCount;
    accumulateTrainingTotals(totals, day);
    completedCycles += dayCycles;
  }
  return { startDate, endDate, logCount, ...totals, totalVolumeKg: roundTrainingVolumeKg(totals.totalVolumeKg), completedCycles, days };
}

/** 自然窗口截至今天，对照紧邻的前一等长日历窗口。 */
export function trainingWindowComparison(logs: readonly WorkoutLog[], range: TrainingWindow, today: LocalDateKey) {
  const currentStart = startOfTrainingWindow(range, today);
  const previousEnd = shiftLocalDateKey(currentStart, -1);
  const previousStart = shiftLocalDateKey(currentStart, -(localDateKeyDistance(currentStart, today) + 1));
  const buckets = groupTrainingDays(logs, previousStart, today);
  const current = summarizeTrainingDays(buckets, currentStart, today);
  const previous = summarizeTrainingDays(buckets, previousStart, previousEnd);
  const changes: Partial<Record<'logCount' | 'totalSets' | 'totalVolumeKg' | 'completedCycles', number>> = {};
  if (current.logCount && previous.logCount) {
    for (const field of ['logCount', 'totalSets', 'totalVolumeKg', 'completedCycles'] as const) {
      if (field === 'totalSets' && (!current.groupCountsKnown || !previous.groupCountsKnown)) continue;
      if (field === 'totalVolumeKg' && (!current.volumeComplete || !previous.volumeComplete)) continue;
      const old = previous[field];
      const next = current[field];
      if (old === null || old <= 0 || next === null) continue;
      const percent = (next - old) / old * 100;
      if (Number.isFinite(percent)) changes[field] = percent;
    }
  }
  function withGaps(window: TrainingWindowStats) {
    const missingDays = new Set(window.days.filter((day) => !day.volumeComplete).map(({ localDate }) => localDate));
    return { ...window, volumeGaps: workoutVolumeGaps(missingDays.size ? logs.filter((log) => missingDays.has(log.localDate)) : [], logs) };
  }
  return { current: withGaps(current), previous: withGaps(previous), changes };
}

/** 日期下钻按原当地日期返回每一次打卡。 */
export function trainingLogsForDate(logs: readonly WorkoutLog[], date: LocalDateKey, pendingLogId?: string): WorkoutLog[] {
  return newestWorkoutLogs(logs.filter((log) => log.localDate === date && log.id !== pendingLogId));
}

/** 近几周保留空档与真实零组的区别，本周仅聚合到今天。 */
export function computeVolumeTrend(logs: readonly TrainingVolumeLog[], now: Date, weeks: number): VolumeTrendPoint[] {
  if (!Number.isSafeInteger(weeks) || weeks <= 0) return [];
  const today = toLocalDateKey(now);
  const weekStart = startOfLocalWeek(today);
  const firstWeek = shiftLocalDateKey(weekStart, -(weeks - 1) * 7);
  const buckets = groupTrainingDays(logs, firstWeek, today);
  return Array.from({ length: weeks }, (_, index) => {
    const weekKey = shiftLocalDateKey(firstWeek, index * 7);
    const endDate = index === weeks - 1 ? today : shiftLocalDateKey(weekKey, 6);
    const { totalSets, groupCountsKnown, hasKnownGroupCount, timedSeconds, totalVolumeKg, volumeComplete, logCount, days } =
      summarizeTrainingDays(buckets, weekKey, endDate);
    return { weekKey, endDate, totalSets, groupCountsKnown, hasKnownGroupCount, timedSeconds, totalVolumeKg, volumeComplete, logCount, days };
  });
}

/** 连续训练天数（轻量反馈）：今天或昨天起向前连续有记录的天数。 */
export function computeCurrentStreak(logs: Pick<WorkoutLog, 'localDate'>[], todayKey: LocalDateKey): number {
  const dates = new Set(logs.map((log) => log.localDate));
  const yesterday = shiftLocalDateKey(todayKey, -1);
  if (!dates.has(todayKey) && !dates.has(yesterday)) return 0;
  let streak = 0;
  let cursor = dates.has(todayKey) ? todayKey : yesterday;
  while (dates.has(cursor)) {
    streak += 1;
    cursor = shiftLocalDateKey(cursor, -1);
  }
  return streak;
}

/** 周标签，用于趋势图横轴：M/D。 */
export function formatWeekLabel(weekKey: LocalDateKey): string {
  const [, month, day] = weekKey.split('-').map(Number);
  return `${month}/${day}`;
}

/** 将既有统计汇成数据中心概览，首条记录直接显示摘要。 */
export function trainingProgressOverview(logs: WorkoutLog[], now: Date) {
  if (!logs.length) return { kind: 'empty' } as const;
  const trend = logs.length > 1 ? computeVolumeTrend(logs, now, 8) : [];
  const history = newestWorkoutLogs(logs);
  return {
    kind: 'recorded',
    frequency: countWorkoutFrequency(logs, now),
    cycle: computeCycleStats(logs),
    volume: trainingVolumeWithCoverage(logs),
    streak: computeCurrentStreak(logs, toLocalDateKey(now)),
    frequentExercises: computeExerciseFrequency(history),
    trend: trend.some((week) => week.logCount > 0) ? trend : [],
    history,
  } as const;
}
