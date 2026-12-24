import { getExerciseEnrichment } from '@/data';
import { exerciseCatalog, isCustomExerciseItem, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { newestWorkoutLogs, readRecordedExercise } from '@/services/training-cycle-service';
import { recordedWorkoutSetSides } from '@/services/workout-set-sides';
import type { LocalDateKey, WorkoutExerciseResult, WorkoutLog, WorkoutSet } from '@/types/training';

type ComparableSide = 'bilateral' | 'left' | 'right';
type ResolveWorkoutRecordSide = (exerciseId: string, set: WorkoutSet) => ComparableSide | null;
export type PersonalRecordMetric = 'weight' | 'reps-at-weight' | 'set-volume';

export interface PersonalRecordGroup {
  exerciseId: string;
  exerciseName: string;
  instanceIndex: number;
  setIndex: number;
  setId: string;
  setType: 'working' | 'drop';
  weightKg: number;
  reps: number;
  side?: Exclude<ComparableSide, 'bilateral'>;
}

interface RecordValue {
  value: number;
  group: PersonalRecordGroup;
}

export type PersonalRecord = RecordValue & { metric: PersonalRecordMetric } & (
  | { kind: 'baseline'; previous?: never }
  | { kind: 'record'; previous: number }
);

export type EstimatedOneRepMax = RecordValue;

export interface PersonalRecordSession {
  logId: string;
  localDate: LocalDateKey;
  completedAt?: string;
  records: PersonalRecord[];
  estimates: EstimatedOneRepMax[];
}

export interface WorkoutPersonalRecordHistory {
  exerciseId: string;
  name: string;
  sessions: PersonalRecordSession[];
}

interface WorkoutPersonalRecordOptions {
  exerciseId?: string;
  exerciseIds?: readonly string[];
  pendingLogId?: string;
  catalog?: ExerciseCatalog;
  /** 只有已知记录侧别和可比重量口径时，才可提供侧别。 */
  resolveSide?: ResolveWorkoutRecordSide;
}

interface SessionBest {
  weight: RecordValue;
  volume?: RecordValue;
  estimate?: EstimatedOneRepMax;
  repsAtWeight: Map<number, RecordValue>;
}

interface PreviousBest {
  weight?: number;
  volume?: number;
  repsAtWeight: Map<number, number>;
}

const weightedEquipment = new Set([
  'barbell', 'dumbbell', 'ez barbell', 'kettlebell', 'olympic barbell', 'trap bar',
  'weighted', 'medicine ball', 'cable', 'leverage machine', 'sled machine', 'smith machine',
]);

export function comparableWorkoutLaterality(exerciseId: string, catalog: ExerciseCatalog) {
  const exercise = catalog.byId.get(exerciseId);
  if (!exercise || !weightedEquipment.has(exercise.equipment) || /\bassist(?:ed|ance)?\b/i.test(exercise.name)) return null;
  const { exerciseType, laterality } = isCustomExerciseItem(exercise) ? exercise : getExerciseEnrichment(exercise);
  return exerciseType === 'compound' || exerciseType === 'isolation' ? laterality : null;
}

export function hasComparableWorkoutWeight(exerciseId: string, catalog = exerciseCatalog()): boolean {
  // 旧普通组没有明确侧别，不推断左、右的重量。
  return comparableWorkoutLaterality(exerciseId, catalog) === 'bilateral';
}

export function isComparableWorkoutSet(set: WorkoutSet): set is WorkoutSet & { type: 'working' | 'drop'; weightKg: number; reps: number } {
  const { type, weightKg, reps } = set;
  return !set.split && (type === 'working' || type === 'drop') && typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0
    && typeof reps === 'number' && Number.isInteger(reps) && reps > 0;
}

/** Epley 估算只适用于 1–10 次有效正式组。1 次直接使用实际重量。 */
export function estimateOneRepMax(weightKg: number, reps: number): number | null {
  if (!Number.isFinite(weightKg) || weightKg <= 0 || !Number.isInteger(reps) || reps < 1 || reps > 10) return null;
  const estimate = reps === 1 ? weightKg : weightKg * (1 + reps / 30);
  return Number.isFinite(estimate) ? estimate : null;
}

function keepBest(current: RecordValue | undefined, group: PersonalRecordGroup, value: number): RecordValue {
  return current && current.value >= value ? current : { value, group };
}

function compareRecord(metric: PersonalRecordMetric, next: RecordValue, previous: number | undefined): PersonalRecord | undefined {
  if (previous === undefined) return { ...next, metric, kind: 'baseline' };
  if (next.value > previous) return { ...next, metric, kind: 'record', previous };
  return undefined;
}

function settleSessionBest(current: SessionBest, previous: PreviousBest): PersonalRecord[] {
  const records: PersonalRecord[] = [];
  const weight = compareRecord('weight', current.weight, previous.weight);
  if (weight) {
    records.push(weight);
    previous.weight = weight.value;
  }
  if (current.volume) {
    const record = compareRecord('set-volume', current.volume, previous.volume);
    if (record) {
      records.push(record);
      previous.volume = record.value;
    }
  }

  let bestRepRecord: PersonalRecord | undefined;
  for (const [weight, next] of current.repsAtWeight) {
    const record = compareRecord('reps-at-weight', next, previous.repsAtWeight.get(weight));
    if (!record) continue;
    previous.repsAtWeight.set(weight, record.value);
    // 同场只显示一条次数变化。优先真实突破，其次选更高负重的有效对比。
    if (!bestRepRecord || (record.kind === 'record' && bestRepRecord.kind === 'baseline')
      || (record.kind === bestRepRecord.kind && weight > bestRepRecord.group.weightKg)) bestRepRecord = record;
  }
  if (bestRepRecord) records.push(bestRepRecord);
  return records;
}

function groupName(exercise: WorkoutExerciseResult, catalog: ExerciseCatalog) {
  const current = catalog.byId.get(exercise.exerciseId);
  return (current && !isCustomExerciseItem(current) && current.chineseName)
    || (typeof exercise.chineseNameSnapshot === 'string' && exercise.chineseNameSnapshot.trim()) || current?.chineseName
    || exercise.exerciseId;
}

/** 每场先取单项最佳，再与该动作同侧的既有纪录比较，不写入训练状态。 */
export function workoutPersonalRecords(logs: readonly WorkoutLog[], options: WorkoutPersonalRecordOptions = {}): WorkoutPersonalRecordHistory[] {
  const { exerciseId, pendingLogId, catalog = exerciseCatalog() } = options;
  const exerciseIds = options.exerciseIds ? new Set(options.exerciseIds) : undefined;
  const exerciseScopes = new Map<string, ComparableSide | null>();
  const comparableSplit = new Map<string, boolean>();
  const resolveSide = options.resolveSide ?? ((id: string) => {
    if (!exerciseScopes.has(id)) exerciseScopes.set(id, hasComparableWorkoutWeight(id, catalog) ? 'bilateral' : null);
    return exerciseScopes.get(id) ?? null;
  });
  const histories = new Map<string, WorkoutPersonalRecordHistory>();
  const previousByScope = new Map<string, PreviousBest>();
  const seenLogIds = new Set<string>();

  for (const log of newestWorkoutLogs(logs).reverse()) {
    if (log.id === pendingLogId || seenLogIds.has(log.id)) continue;
    seenLogIds.add(log.id);
    const candidates = new Map<string, SessionBest>();
    for (const [instanceIndex, exercise] of log.exercises.entries()) {
      if ((exerciseId !== undefined && exercise.exerciseId !== exerciseId) || (exerciseIds && !exerciseIds.has(exercise.exerciseId))) continue;
      const recorded = readRecordedExercise(exercise);
      if (!recorded?.sets.length) continue;
      const name = groupName(exercise, catalog);
      for (const [setIndex, set] of recorded.sets.entries()) {
        if (!set.split && !isComparableWorkoutSet(set)) continue;
        if (set.split && !comparableSplit.has(exercise.exerciseId)) comparableSplit.set(exercise.exerciseId, comparableWorkoutLaterality(exercise.exerciseId, catalog) !== null);
        const entries = set.split
          ? comparableSplit.get(exercise.exerciseId) ? recordedWorkoutSetSides(set) : []
          : [{ side: resolveSide(exercise.exerciseId, set), reps: set.reps, weightKg: set.weightKg }];
        for (const { side, reps, weightKg } of entries) {
          const result = { id: set.id, type: set.type, ...(reps === undefined ? {} : { reps }), ...(weightKg === undefined ? {} : { weightKg }) };
          if (side === null || !isComparableWorkoutSet(result)) continue;
          const scope = `${side}:${exercise.exerciseId}`;
          const group: PersonalRecordGroup = {
            exerciseId: exercise.exerciseId, exerciseName: name, instanceIndex, setIndex, setId: set.id,
            setType: result.type, weightKg: result.weightKg, reps: result.reps, ...(side === 'bilateral' ? {} : { side }),
          };
          const best: SessionBest = candidates.get(scope) ?? { weight: { group, value: result.weightKg }, repsAtWeight: new Map() };
          best.weight = keepBest(best.weight, group, result.weightKg);
          best.repsAtWeight.set(result.weightKg, keepBest(best.repsAtWeight.get(result.weightKg), group, result.reps));
          const volume = result.weightKg * result.reps;
          if (Number.isFinite(volume)) best.volume = keepBest(best.volume, group, volume);
          const estimate = result.type === 'working' ? estimateOneRepMax(result.weightKg, result.reps) : null;
          if (estimate !== null) best.estimate = keepBest(best.estimate, group, estimate);
          candidates.set(scope, best);
        }
      }
    }

    const byExercise = new Map<string, PersonalRecordSession>();
    for (const [scope, current] of candidates) {
      const group = current.weight.group;
      const previous = previousByScope.get(scope) ?? { repsAtWeight: new Map<number, number>() };
      const records = settleSessionBest(current, previous);
      previousByScope.set(scope, previous);

      if (!records.length && !current.estimate) continue;
      const { exerciseId: actualId, exerciseName: name } = group;
      const history = histories.get(actualId) ?? { exerciseId: actualId, name, sessions: [] };
      const session = byExercise.get(actualId) ?? {
        logId: log.id, localDate: log.localDate, ...(log.source === 'manual' ? {} : { completedAt: log.completedAt }), records: [], estimates: [],
      };
      session.records.push(...records);
      if (current.estimate) session.estimates.push(current.estimate);
      if (!byExercise.has(actualId)) history.sessions.push(session);
      byExercise.set(actualId, session);
      histories.set(actualId, history);
    }
  }

  return [...histories.values()].map((history) => ({ ...history, sessions: history.sessions.reverse() }));
}
