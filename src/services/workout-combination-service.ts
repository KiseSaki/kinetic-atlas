import { exerciseCatalog } from '@/services/custom-exercise-service';
import { DEFAULT_REST_TARGET_SECONDS, workoutSetId } from '@/services/training-cycle-service';
import { workoutAdditionEligibility } from '@/services/workout-exercise-eligibility';
import type { UserProfile } from '@/types/profile';
import type {
  FreeWorkoutDraft, WorkoutCombination, WorkoutCombinationDeletion, WorkoutCombinationExercise, WorkoutCombinationSet, WorkoutLog,
} from '@/types/training';

interface CombinationPreviewExercise extends WorkoutCombinationExercise {
  row: number;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** 仅保留组型与目标，不把已完成组的其余字段复制进组合。 */
export function workoutCombinationTarget(type: unknown, reps: unknown, durationSeconds: unknown): WorkoutCombinationSet | undefined {
  if (type === 'timed' && positiveInteger(durationSeconds)) return { type, durationSeconds };
  if ((type === 'working' || type === 'warmup' || type === 'drop') && positiveInteger(reps)) return { type, reps };
  return undefined;
}

export function previewWorkoutCombination(log: WorkoutLog | undefined | null, catalog = exerciseCatalog()): CombinationPreviewExercise[] {
  if (log?.source !== 'free') return [];
  return log.exercises.flatMap((exercise, row) => {
    if (!exercise.completed || exercise.setModel !== 'confirmed') return [];
    const sets = (exercise.sets ?? []).flatMap(({ type, reps, durationSeconds, confirmedAt }) => {
      const target = confirmedAt && Number.isFinite(Date.parse(confirmedAt)) ? workoutCombinationTarget(type, reps, durationSeconds) : undefined;
      return target ? [target] : [];
    });
    return sets.length ? [{
      row, exerciseId: exercise.exerciseId,
      exerciseName: exercise.chineseNameSnapshot.trim() || catalog.byId.get(exercise.exerciseId)?.chineseName || exercise.exerciseId,
      sets,
    }] : [];
  });
}

export function missingWorkoutCombinationExercises(combination: Pick<WorkoutCombination, 'exercises'>, catalog = exerciseCatalog()) {
  return combination.exercises.flatMap(({ exerciseId, exerciseName }, row) =>
    catalog.byId.has(exerciseId) ? [] : [{ row, exerciseId, exerciseName }]);
}

export function workoutCombinationExerciseInstanceId(draftId: string, index: number): string {
  return `combination-${index}:${draftId}`;
}

export function createWorkoutCombinationDraft(
  combination: Pick<WorkoutCombination, 'exercises'>, replacements: Readonly<Record<number, string>>, profile: UserProfile, draftId: string, now: string, catalog = exerciseCatalog(),
): { status: 'ready'; draft: FreeWorkoutDraft } | { status: 'blocked'; message: string } {
  const missing = missingWorkoutCombinationExercises(combination, catalog);
  const missingRows = new Set(missing.map(({ row }) => String(row)));
  if (Object.keys(replacements).some((row) => !missingRows.has(row))) {
    return { status: 'blocked', message: '待替换的动作已变化，请重新打开组合。' };
  }
  for (const { row, exerciseName } of missing) {
    const replacement = replacements[row];
    if (replacement === undefined) return { status: 'blocked', message: `请选择「${exerciseName}」的替代动作。` };
    const eligible = workoutAdditionEligibility({ candidateExerciseId: replacement, profile }, catalog);
    if (!eligible.eligible) return { status: 'blocked', message: eligible.reason };
  }
  const exercises: FreeWorkoutDraft['exercises'] = [];
  for (const [index, saved] of combination.exercises.entries()) {
    const exercise = catalog.byId.get(replacements[index] ?? saved.exerciseId);
    if (!exercise) return { status: 'blocked', message: `请选择「${saved.exerciseName}」的替代动作。` };
    const exerciseInstanceId = workoutCombinationExerciseInstanceId(draftId, index);
    exercises.push({
      exerciseInstanceId, source: { kind: 'temporary' },
      exerciseId: exercise.id, chineseNameSnapshot: exercise.chineseName, englishNameSnapshot: exercise.name,
      sets: saved.sets.map((target, row) => ({ ...target, id: workoutSetId({ draftId, exerciseInstanceId }, row), prefilledByCombination: true })),
      plannedSetCount: 0, nextSetSequence: saved.sets.length, restTargetSeconds: DEFAULT_REST_TARGET_SECONDS, prescriptionTargets: {},
    });
  }
  if (!exercises.length) return { status: 'blocked', message: '这份组合没有可用动作。' };
  return { status: 'ready', draft: { source: 'free', id: draftId, startedAt: now, updatedAt: now, exercises, nextExerciseSequence: exercises.length } };
}

export function workoutCombinationNameKey(name: string): string {
  return name.trim().normalize('NFKC').toLowerCase();
}

export function mergeWorkoutCombinationDeletions(
  first: readonly WorkoutCombinationDeletion[], second: readonly WorkoutCombinationDeletion[],
): WorkoutCombinationDeletion[] {
  const latest = new Map<string, WorkoutCombinationDeletion>();
  for (const deleted of [...first, ...second]) {
    const previous = latest.get(deleted.id);
    if (!previous || Date.parse(previous.deletedAt) < Date.parse(deleted.deletedAt)) latest.set(deleted.id, deleted);
  }
  return [...latest.values()];
}

export function retainWorkoutCombinations(
  combinations: readonly WorkoutCombination[], deletions: readonly WorkoutCombinationDeletion[],
): WorkoutCombination[] {
  const deletedIds = new Set(deletions.map(({ id }) => id));
  return combinations.filter(({ id }) => !deletedIds.has(id));
}
