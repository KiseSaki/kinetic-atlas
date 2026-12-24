import { readRecordedExercise, roundTrainingVolumeKg } from '@/services/training-cycle-service';
import type { AchievementId, UnlockedAchievement } from '@/types/achievements';
import type { WorkoutLog, WorkoutSkip } from '@/types/training';

/**
 * 成就判定纯函数：全部从历史日志重算，不持久化派生状态。
 * 成就不设排名、不设惩罚，只作正向激励；每个成就仅在首次满足时解锁一次。
 */

export interface AchievementContext {
  workoutLogs: WorkoutLog[];
  workoutSkips: WorkoutSkip[];
  todayKey: string;
  nowIso?: string;
}

/** 参与成就判定的派生数据，一次遍历计算，避免重复扫描历史。 */
export interface AchievementMetrics {
  totalWorkouts: number;
  completedCycles: number;
  longestStreak: number;
  uniqueExercises: number;
  totalVolumeKg: number | null;
}

/** 计算成就判定所需的派生指标；连续天数使用历史最长连续，不依赖“今天”键。 */
export function computeAchievementMetrics(logs: WorkoutLog[]): AchievementMetrics {
  let completedCycles = 0;
  const exerciseIds = new Set<string>();
  let totalVolumeKg: number | null = null;
  for (const log of logs) {
    if (log.source === 'plan' && log.completedCycle) completedCycles += 1;
    for (const exercise of log.exercises) {
      const recorded = readRecordedExercise(exercise);
      if (!recorded) continue;
      exerciseIds.add(exercise.exerciseId);
      if (recorded.volumeKg !== null) totalVolumeKg = (totalVolumeKg ?? 0) + recorded.volumeKg;
    }
  }
  return {
    totalWorkouts: logs.length,
    completedCycles,
    longestStreak: longestStreakOf(logs),
    uniqueExercises: exerciseIds.size,
    totalVolumeKg: roundTrainingVolumeKg(totalVolumeKg),
  };
}

/** 本地日期键加天数，仅用于连续天数判断。 */
function addDaysKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year!, month! - 1, day! + days);
  const monthPart = (date.getMonth() + 1).toString().padStart(2, '0');
  const dayPart = date.getDate().toString().padStart(2, '0');
  return `${date.getFullYear()}-${monthPart}-${dayPart}`;
}

/** 历史最长连续训练天数：按本地日期键排序后统计连续段。 */
export function longestStreakOf(logs: Pick<WorkoutLog, 'localDate'>[]): number {
  const dates = new Set(logs.map((log) => log.localDate));
  const sorted = [...dates].sort();
  let best = 0;
  let current = 0;
  let previous: string | null = null;
  for (const key of sorted) {
    current = previous !== null && addDaysKey(previous, 1) === key ? current + 1 : 1;
    if (current > best) best = current;
    previous = key;
  }
  return best;
}

/** 该成就是否已被用户解锁。 */
export function isAchievementUnlocked(achievementId: AchievementId, unlocked: UnlockedAchievement[]): boolean {
  return unlocked.some((item) => item.id === achievementId);
}

/**
 * 计算满足解锁条件但尚未解锁的成就列表。
 * @param unlocked 已解锁成就；判定时只看 id，忽略解锁时间。
 */
export function checkAchievements(context: AchievementContext, unlocked: UnlockedAchievement[] = []): UnlockedAchievement[] {
  const metrics = computeAchievementMetrics(context.workoutLogs);
  const unlockedIds = new Set(unlocked.map((item) => item.id));
  const nowIso = context.nowIso ?? new Date().toISOString();

  const conditions: { id: AchievementId; met: boolean }[] = [
    { id: 'first-workout', met: metrics.totalWorkouts >= 1 },
    { id: 'workouts-10', met: metrics.totalWorkouts >= 10 },
    { id: 'workouts-100', met: metrics.totalWorkouts >= 100 },
    { id: 'cycles-1', met: metrics.completedCycles >= 1 },
    { id: 'cycles-5', met: metrics.completedCycles >= 5 },
    { id: 'cycles-20', met: metrics.completedCycles >= 20 },
    { id: 'streak-7', met: metrics.longestStreak >= 7 },
    { id: 'streak-30', met: metrics.longestStreak >= 30 },
    { id: 'exercises-100', met: metrics.uniqueExercises >= 100 },
    { id: 'volume-10k', met: metrics.totalVolumeKg !== null && metrics.totalVolumeKg >= 10000 },
  ];

  return conditions
    .filter((item) => item.met && !unlockedIds.has(item.id))
    .map((item) => ({ id: item.id, unlockedAt: nowIso }));
}
