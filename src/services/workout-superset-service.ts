import type { PlanSuperset, WorkoutDraft, WorkoutDraftExercise, WorkoutSetDraft } from '@/types/training';

export function isPlanSupersets(value: unknown, exerciseIds: readonly string[]): value is PlanSuperset[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > Math.floor(exerciseIds.length / 2)) return false;
  const available = new Set(exerciseIds);
  return value.every((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).some((key) => key !== 'exerciseIds' && key !== 'restSeconds')) return false;
    const group = entry as PlanSuperset;
    if (typeof group.restSeconds !== 'number' || !Number.isSafeInteger(group.restSeconds) || group.restSeconds < 0
      || !Array.isArray(group.exerciseIds) || group.exerciseIds.length < 2) return false;
    return group.exerciseIds.every((id: unknown) => typeof id === 'string' && available.delete(id));
  });
}

/** 删除计划动作后移除失效成员。组内留下不足两个动作时退回普通顺序。 */
export function prunePlanSupersets(supersets: readonly PlanSuperset[] | undefined, exerciseIds: readonly string[]): PlanSuperset[] {
  const available = new Set(exerciseIds);
  return (supersets ?? []).flatMap((group) => {
    const members = group.exerciseIds.filter((id) => available.has(id));
    return members.length < 2 ? [] : [{ exerciseIds: members, restSeconds: group.restSeconds }];
  });
}

export interface WorkoutSupersetStep {
  exercise: WorkoutDraftExercise;
  set: WorkoutSetDraft;
  setIndex: number;
  exercisePosition: number;
}

/** 一个原动作可因临时替换拆为多段，现有轮号继续对应同一成员。 */
export function activeWorkoutSuperset(
  exercises: readonly WorkoutDraftExercise[], supersets: readonly PlanSuperset[] | undefined, planExerciseId: string | undefined,
): PlanSuperset | undefined {
  if (!planExerciseId) return undefined;
  const group = supersets?.find(({ exerciseIds }) => exerciseIds.includes(planExerciseId));
  if (!group) return undefined;
  const members = group.exerciseIds.filter((id) => exercises.some((exercise) => exercise.planExerciseId === id
    && exercise.finish !== 'skipped' && exercise.sets.some(({ supersetRound }) => supersetRound !== undefined)));
  return members.length > 1 && members.includes(planExerciseId) ? { exerciseIds: members, restSeconds: group.restSeconds } : undefined;
}

export function pendingWorkoutSupersetSteps(exercises: readonly WorkoutDraftExercise[], group: PlanSuperset): WorkoutSupersetStep[] {
  const warmups: WorkoutSupersetStep[] = [];
  const scheduled: WorkoutSupersetStep[] = [];
  for (const [exercisePosition, member] of group.exerciseIds.entries()) {
    for (const exercise of exercises) {
      if (exercise.planExerciseId !== member || exercise.finish !== undefined) continue;
      for (const [setIndex, set] of exercise.sets.entries()) {
        if (set.confirmedAt !== undefined) continue;
        const entry = { exercise, set, setIndex, exercisePosition };
        if (set.type === 'warmup') warmups.push(entry);
        else if (set.supersetRound !== undefined) scheduled.push(entry);
      }
    }
  }
  scheduled.sort((left, right) => left.set.supersetRound! - right.set.supersetRound! || left.exercisePosition - right.exercisePosition);
  return [...warmups, ...scheduled];
}

export function workoutSupersetRestSeconds(draft: WorkoutDraft, exerciseInstanceId: string, setId: string): number | undefined {
  if (draft.source !== 'plan' || !draft.supersets?.length) return undefined;
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === exerciseInstanceId);
  const group = activeWorkoutSuperset(draft.exercises, draft.supersets, exercise?.planExerciseId);
  if (!group) return undefined;
  const round = exercise?.sets.find(({ id }) => id === setId)?.supersetRound;
  if (round === undefined) return 0;
  const pending = pendingWorkoutSupersetSteps(draft.exercises, group).flatMap(({ set }) => set.supersetRound === undefined ? [] : [set.supersetRound]);
  return pending.length && pending.every((index) => index > round) ? group.restSeconds : 0;
}

export function samePlanSupersets(left: readonly PlanSuperset[] = [], right: readonly PlanSuperset[] = []): boolean {
  return left.length === right.length && left.every((group, index) => {
    const other = right[index];
    return other !== undefined && group.restSeconds === other.restSeconds && group.exerciseIds.length === other.exerciseIds.length
      && group.exerciseIds.every((id, member) => id === other.exerciseIds[member]);
  });
}
