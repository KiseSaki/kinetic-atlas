import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { workoutPersonalRecords, type PersonalRecord } from '@/services/personal-record-service';
import { recentPersonalRecordTrend } from '@/services/statistics-service';
import { compareWorkoutLogs } from '@/services/training-cycle-service';
import { summarizeWorkoutOutcome } from '@/services/workout-summary-service';
import type { WorkoutLog } from '@/types/training';

const cachedHighlights = new WeakMap<readonly WorkoutLog[], { catalog: ExerciseCatalog; result: ReturnType<typeof recentPersonalRecordTrend> }>();

/** 从生效历史找出最新一场，不排序整个列表。 */
export function latestWorkoutOutcome(logs: readonly WorkoutLog[]) {
  let latest: WorkoutLog | undefined;
  for (const log of logs) if (!latest || compareWorkoutLogs(log, latest) < 0) latest = log;
  return latest ? summarizeWorkoutOutcome(latest) : undefined;
}

/** 首页与数据页共用本次生效历史的纪录结果。旧数组离开视图后可以被回收。 */
export function workoutOutcomeHighlights(logs: readonly WorkoutLog[], catalog = exerciseCatalog()) {
  const cached = cachedHighlights.get(logs);
  if (cached?.catalog === catalog) return cached.result;
  const result = recentPersonalRecordTrend(workoutPersonalRecords(logs, { catalog }));
  cachedHighlights.set(logs, { catalog, result });
  return result;
}

/** 记录锚点定位到某次训练内的实际动作、组和纪录项目。 */
export function workoutPersonalRecordKey(logId: string, record: PersonalRecord): string {
  const { group, metric } = record;
  return JSON.stringify([logId, group.exerciseId, group.instanceIndex, group.setId, metric, group.side ?? null]);
}
