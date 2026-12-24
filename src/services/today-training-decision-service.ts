import { calendarOpeningDate, localDateKeyDistance, toLocalDateKey } from '@/services/calendar-service';
import { compareWorkoutLogs, isRecordedWorkoutExercise, validatePrescription, workoutLogWasBefore } from '@/services/training-cycle-service';
import { sessionSeconds } from '@/services/training-time-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { WORKOUT_TARGET_REVIEW_DAYS } from '@/services/workout-target-service';
import type { LocalDateKey, PlanSession, PlanWorkoutLog, TrainingPlan, WorkoutDraft, WorkoutLog } from '@/types/training';

const RECENT_UNIT_LIMIT = 5;

interface TodayTrainingSource {
  history: Pick<WorkoutLogHistory, 'logs' | 'byLog'>;
  plan?: TrainingPlan | undefined;
  session?: PlanSession | undefined;
  now: string;
  activeWorkout?: WorkoutDraft | null | undefined;
  pendingSave?: boolean;
}

interface ShortenedWorkout {
  logId: string;
  localDate: LocalDateKey;
  completedAt: string;
  originalSets: number;
  targetSets: number;
  completedSets: number;
}

export interface TodayTrainingFacts {
  originalSeconds: number | null;
  continuation?: 'pending-save' | 'paused' | 'workout';
  lastTraining?: { logId: string; localDate: LocalDateKey; daysSince: number };
  shortened?: { observed: number; entries: ShortenedWorkout[] };
}

function shortenedWorkout(log: PlanWorkoutLog): ShortenedWorkout | undefined {
  const snapshot = log.targetSnapshot;
  if (!snapshot || snapshot.sessionIds[log.sessionOrderSnapshot] !== log.planSessionId || !snapshot.rows.length
    || new Set(snapshot.rows.map(({ planExerciseId }) => planExerciseId)).size !== snapshot.rows.length
    || snapshot.rows.some(({ originalSets, targetSets }) => !Number.isSafeInteger(originalSets) || originalSets < 1
      || !Number.isSafeInteger(targetSets) || targetSets < 0 || targetSets > originalSets)) return;
  // 只从开练时保存的两份目标识别主动缩组。部分打卡、漏项和后改计划不能改变这个判断。
  const goals = projectWorkoutGoals(log);
  if (!goals || goals.targetSets === 0 || goals.targetSets >= goals.originalSets) return;
  return { logId: log.id, localDate: log.localDate, completedAt: log.completedAt,
    originalSets: goals.originalSets, targetSets: goals.targetSets, completedSets: goals.completedSets };
}

export function todayTrainingFacts({ history, plan, session, now, activeWorkout, pendingSave }: TodayTrainingSource): TodayTrainingFacts {
  if (pendingSave) return { originalSeconds: null, continuation: 'pending-save' };
  if (activeWorkout) return { originalSeconds: null, continuation: activeWorkout.pausedAt ? 'paused' : 'workout' };
  const at = new Date(now);
  const current = plan && !plan.archivedAt && session?.id === plan.sessions[plan.currentSessionIndex]?.id ? session : undefined;
  const estimate = current?.exercises.length && current.exercises.every(({ prescription }) => validatePrescription(prescription).valid)
    ? sessionSeconds(current.exercises.map(({ id, prescription }) => ({ sourceRowId: id, prescription })), current.supersets) : 0;
  const originalSeconds = Number.isFinite(estimate) && estimate > 0 ? estimate : null;
  if (!Number.isFinite(at.getTime())) return { originalSeconds };
  const today = toLocalDateKey(at);
  let last: WorkoutLog | undefined;
  const sameUnit: PlanWorkoutLog[] = [];
  for (const log of history.logs) {
    const view = history.byLog.get(log.id);
    if (!view || view.duplicateLogId || view.branches.length > 1 || view.diagnostics.length || !calendarOpeningDate(log.localDate, '')) continue;
    if (log.source === 'manual' ? log.localDate > today : !workoutLogWasBefore(log, now)) continue;
    if (!log.exercises.some(isRecordedWorkoutExercise)) continue;
    if (!last || compareWorkoutLogs(log, last) < 0) last = log;
    if (log.source === 'plan' && current && log.planId === plan?.id && log.planSessionId === current.id) sameUnit.push(log);
  }
  const recent = sameUnit.sort(compareWorkoutLogs).slice(0, RECENT_UNIT_LIMIT);
  const entries = recent.flatMap((log) => shortenedWorkout(log) ?? []);
  return {
    originalSeconds,
    ...(last ? { lastTraining: { logId: last.id, localDate: last.localDate, daysSince: localDateKeyDistance(last.localDate, today) } } : {}),
    ...(entries.length >= 2 ? { shortened: { observed: recent.length, entries } } : {}),
  };
}

export function todayTrainingInterval(facts: TodayTrainingFacts) {
  const days = facts.lastTraining?.daysSince;
  return days !== undefined && days >= WORKOUT_TARGET_REVIEW_DAYS ? `距最近可核对的训练记录 ${days} 天` : undefined;
}

interface TodayFeeling {
  energy?: 'usual' | 'low' | undefined;
  sleep?: 'usual' | 'short' | undefined;
  rest?: boolean;
}

export function todayTrainingAdvice(facts: TodayTrainingFacts, feeling: TodayFeeling, availableMinutes?: number) {
  const continuation = facts.continuation;
  if (continuation) return {
    kind: 'continue', facts: [],
    message: continuation === 'pending-save' ? '先继续保存打卡。' : continuation === 'paused' ? '先查看已暂停的训练。' : '先继续正在进行的训练。',
  } as const;

  const interval = todayTrainingInterval(facts);
  const time = availableMinutes !== undefined && Number.isSafeInteger(availableMinutes) && availableMinutes > 0 && availableMinutes <= 240
    && facts.originalSeconds !== null && availableMinutes * 60 < facts.originalSeconds
    ? `今天可用 ${availableMinutes} 分钟，原计划估计约 ${Math.ceil(facts.originalSeconds / 60)} 分钟` : undefined;
  const energy = feeling.energy === 'low' ? '你选择了今天精力一般' : undefined;
  const sleep = feeling.sleep === 'short' ? '你选择了昨晚没睡够' : undefined;
  const reasons = [time, energy, sleep, interval].filter((value): value is string => value !== undefined);
  if (feeling.rest) return { kind: 'rest', facts: reasons, message: '今天可以先休息。稍后回来仍可从当前下一练开始。' } as const;
  if (time) return { kind: 'time', facts: reasons, message: '可以先预览一份短练，再决定今天做哪些动作。' } as const;
  if (energy || sleep) return { kind: 'feeling', facts: reasons, message: '可以先核对短练的动作和组数，或稍后再练。' } as const;
  if (interval) return { kind: 'return', facts: reasons, message: '可以先核对原计划和上次成绩，再选择这次怎么练。' } as const;
  return { kind: 'original', facts: reasons, message: '可以先查看原计划，有变化时再调整本次。' } as const;
}
