import { readRecordedExercise, workoutSetId, workoutSetSequence } from '@/services/training-cycle-service';
import { isWorkoutTargetSet } from '@/services/workout-goal-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { assessWorkoutTrial, type WorkoutTrial, type WorkoutTrialContext, type WorkoutTrialPosition, type WorkoutTrialValues } from '@/services/workout-trial-service';
import type { WorkoutLog } from '@/types/training';

interface TrialRecordRef {
  readonly logId: string;
  readonly draftId: string;
  readonly exerciseInstanceId: string;
  readonly setId: string;
}

export interface WorkoutTrialHistoryEntry {
  readonly planId: string;
  readonly planSessionId: string;
  readonly planExerciseId: string;
  readonly exerciseId: string;
  readonly target: Readonly<WorkoutTrialValues>;
  readonly source: TrialRecordRef;
  readonly result: TrialRecordRef;
}

interface TrialSide {
  logId?: string;
  position?: WorkoutTrialPosition;
  date?: string;
  label?: string;
  values?: WorkoutTrialValues;
  issue?: string;
}

export const workoutTrialHistoryLimit = 5;

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function sequence(ref: TrialRecordRef) {
  const ordinal = workoutSetSequence(ref, ref.setId);
  return ordinal !== null && ordinal < 20 && ref.setId === workoutSetId(ref, ordinal) ? ordinal : null;
}

function recordRef(value: unknown): TrialRecordRef | undefined {
  if (!fields(value, ['logId', 'draftId', 'exerciseInstanceId', 'setId'])) return;
  const { logId, draftId, exerciseInstanceId, setId } = value;
  if (!id(logId) || !id(draftId) || !id(exerciseInstanceId) || !id(setId)) return;
  const ref = { logId, draftId, exerciseInstanceId, setId };
  if (sequence(ref) !== null) return Object.freeze(ref);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function readWorkoutTrialHistoryEntry(value: unknown): WorkoutTrialHistoryEntry | undefined {
  if (!fields(value, ['planId', 'planSessionId', 'planExerciseId', 'exerciseId', 'target', 'source', 'result'])) return;
  const { planId, planSessionId, planExerciseId, exerciseId, target } = value;
  const source = recordRef(value.source);
  const result = recordRef(value.result);
  if (!id(planId) || !id(planSessionId) || !id(planExerciseId) || !id(exerciseId)
    || !source || !result || source.logId === result.logId || source.draftId === result.draftId || sequence(source) !== sequence(result)
    || !fields(target, ['weightKg', 'reps']) || typeof target.weightKg !== 'number'
    || !Number.isFinite(target.weightKg) || target.weightKg <= 0 || !isCount(target.reps)) return;
  return Object.freeze({ planId, planSessionId, planExerciseId, exerciseId, source, result,
    target: Object.freeze({ weightKg: target.weightKg, reps: target.reps }) });
}

export function workoutTrialHistoryKey(entry: WorkoutTrialHistoryEntry) {
  return JSON.stringify([entry.result.logId, entry.result.setId]);
}

function matchesWorkout(log: WorkoutLog, entry: WorkoutTrialHistoryEntry, ref: TrialRecordRef) {
  return log.source === 'plan' && log.id === ref.logId && log.sourceDraftId === ref.draftId
    && log.planId === entry.planId && log.planSessionId === entry.planSessionId;
}

export function workoutTrialHistoryBelongsTo(history: WorkoutLogHistory, entry: WorkoutTrialHistoryEntry, logId: string) {
  if (entry.source.logId !== logId && entry.result.logId !== logId) return false;
  const view = history.byLog.get(logId);
  return !!view && !view.duplicateLogId && matchesWorkout(view.original, entry, logId === entry.source.logId ? entry.source : entry.result);
}

function inspect(history: WorkoutLogHistory, entry: WorkoutTrialHistoryEntry, role: 'source' | 'result'): TrialSide {
  const ref = entry[role];
  const view = history.byLog.get(ref.logId);
  if (!view) return { issue: '找不到这场训练。' };
  if (view.duplicateLogId) return { issue: '记录标识重复，无法打开唯一场次。' };
  const { effective: log } = view;
  if (log.source !== 'plan' || !matchesWorkout(log, entry, ref)) {
    return { issue: '场次身份已不匹配。' };
  }
  const summary = { logId: ref.logId, date: log.localDate };
  if (view.branches.length > 1) return { ...summary, issue: '有未解决的更正冲突。' };
  if (view.diagnostics.length) return { ...summary, issue: '更正记录不完整。' };
  if (history.logs.some((item) => item !== log && item.sourceDraftId === ref.draftId)) {
    return { ...summary, issue: '同一草稿对应多场训练。' };
  }
  const rows = log.exercises.filter((row) => row.exerciseInstanceId === ref.exerciseInstanceId || row.planExerciseId === entry.planExerciseId);
  const row = rows[0];
  const sets = row?.sets?.filter(({ id: setId }) => setId === ref.setId);
  const set = sets?.[0];
  if (!row || rows.length !== 1 || row.exerciseInstanceId !== ref.exerciseInstanceId || row.planExerciseId !== entry.planExerciseId
    || row.exerciseId !== entry.exerciseId || !set || sets?.length !== 1) {
    return { ...summary, issue: '找不到原动作组。' };
  }
  const position = { logId: ref.logId, exerciseNumber: log.exercises.indexOf(row) + 1, setNumber: row.sets!.indexOf(set) + 1, setId: ref.setId };
  const link = { ...summary, position, label: row.chineseNameSnapshot };
  const snapshot = log.targetSnapshot;
  const targets = snapshot?.rows.filter((item) => item.planExerciseId === entry.planExerciseId);
  const target = targets?.[0];
  if (!snapshot || snapshot.isDeload || !snapshot.sessionIds.includes(entry.planSessionId) || !target || targets?.length !== 1
    || target.originalExerciseId !== entry.exerciseId || target.exerciseId !== entry.exerciseId
    || target.targetSets !== row.plannedSetCount || target.targetSets > target.originalSets
    || row.source || row.plannedSequenceLimit !== undefined || set.type !== 'working' || set.split
    || !isWorkoutTargetSet(ref, set, target, target.targetSets)
    || row.setModel !== 'confirmed' || !readRecordedExercise(row)?.sets.includes(set) || set.confirmedFromLegacy) {
    return { ...link, issue: '原定正式组不再有可核对的确认记录。' };
  }
  const { weightKg, reps } = set;
  if (weightKg === undefined || !Number.isFinite(weightKg) || (role === 'source' ? weightKg <= 0 : weightKg < 0) || !isCount(reps)) {
    return { ...link, issue: '缺少可核对的重量或次数。' };
  }
  return { ...link, values: { weightKg, reps } };
}

/** 两端分别重查当前生效记录。以开练快照核对原组，现行计划或动作名的编辑不替换历史依据。 */
export function assessWorkoutTrialHistory(history: WorkoutLogHistory, entry: WorkoutTrialHistoryEntry) {
  const source = inspect(history, entry, 'source');
  const result = inspect(history, entry, 'result');
  const original = history.byLog.get(entry.source.logId)?.effective;
  const actual = history.byLog.get(entry.result.logId)?.effective;
  const inOrder = original?.source === 'plan' && actual?.source === 'plan'
    && Date.parse(original.completedAt) <= Date.parse(actual.startedAt);
  const orderIssue = source.values && result.values && !inOrder
    ? '两场训练的先后无法核对。' : undefined;
  return { source, result, orderIssue, ready: !!source.values && !!result.values && !orderIssue };
}

/** 只有本人实际带入、确认且完成打卡的原组可留存。只写身份和本人约定值。 */
export function captureWorkoutTrialHistory(context: WorkoutTrialContext, trial: WorkoutTrial): WorkoutTrialHistoryEntry | undefined {
  const { result } = assessWorkoutTrial(context, trial);
  const { source, target, adoption } = trial;
  if (!result || !adoption) return;
  const entry = readWorkoutTrialHistoryEntry({
    planId: source.planId, planSessionId: source.planSessionId, planExerciseId: source.planExerciseId, exerciseId: source.exerciseId,
    target, source: { logId: source.logId, draftId: source.sourceDraftId, exerciseInstanceId: source.exerciseInstanceId, setId: source.setId },
    result: { logId: result.logId, draftId: adoption.draftId, exerciseInstanceId: adoption.exerciseInstanceId, setId: adoption.setId },
  });
  if (entry && assessWorkoutTrialHistory(context.history, entry).ready) return entry;
}
