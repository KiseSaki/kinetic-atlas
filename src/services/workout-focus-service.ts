import {
  applyWorkoutDraftSetCommand, isWorkoutDraftExerciseCompleted, workoutSetReuse, type WorkoutDraftEditResult, type WorkoutSetReuse,
} from '@/services/training-cycle-service';
import { activeWorkoutSuperset, pendingWorkoutSupersetSteps } from '@/services/workout-superset-service';
import type { PlanSuperset, WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetCommand, WorkoutExerciseSetScope, WorkoutSetDraft,
  WorkoutSetEffort } from '@/types/training';

export interface WorkoutFocus {
  exerciseInstanceId: string;
  setId: string;
  setNumber: number;
  superset?: { round: number; exercisePosition: number; exerciseCount: number; restSeconds: number; nextExerciseInstanceId?: string };
}

type RecordedSetScope = WorkoutExerciseSetScope & { setId: string };

export interface RecordedWorkoutSet extends RecordedSetScope {
  exerciseName: string;
  setNumber: number;
  set: WorkoutSetDraft;
}

/** 时间相同仍优先明确完成的实例；分侧只确认一侧时尚无完整组时间。 */
export function latestRecordedWorkoutSet(draft: WorkoutDraft | null, preferred?: RecordedSetScope): RecordedWorkoutSet | undefined {
  if (!draft) return;
  let latest: RecordedWorkoutSet | undefined;
  let latestTime = -Infinity;
  let pinned = false;
  for (const exercise of draft.exercises) {
    for (const [index, set] of exercise.sets.entries()) {
      if (!set.confirmedAt) continue;
      const time = Date.parse(set.confirmedAt);
      if (!Number.isFinite(time) || time < latestTime || (time === latestTime && pinned)) continue;
      latestTime = time;
      latest = { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId, setId: set.id,
        exerciseName: exercise.chineseNameSnapshot, setNumber: index + 1, set };
      pinned = preferred?.draftId === draft.id && preferred.exerciseInstanceId === exercise.exerciseInstanceId && preferred.setId === set.id;
    }
  }
  return latest;
}

/** 编辑器依据打开时的确认组，重确认、删除、换草稿时要求重新打开。 */
export function recordedWorkoutSetEffortCommand(draft: WorkoutDraft | null, target: RecordedWorkoutSet,
  effort: WorkoutSetEffort | null): WorkoutExerciseSetCommand | undefined {
  if (draft?.id !== target.draftId) return;
  const exercise = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === target.exerciseInstanceId);
  if (!target.set.confirmedAt || !exercise?.sets.some((set) => set.id === target.setId && set === target.set)) return;
  return { draftId: target.draftId, exerciseInstanceId: target.exerciseInstanceId, setId: target.setId, kind: 'edit', patch: { effort } };
}

export function currentWorkoutFocus(exercises: readonly WorkoutDraftExercise[], supersets?: readonly PlanSuperset[]): WorkoutFocus | null {
  const inspected = new Set<string>();
  for (const exercise of exercises) {
    const member = exercise.planExerciseId;
    if (member && inspected.has(member)) continue;
    const group = activeWorkoutSuperset(exercises, supersets, member);
    if (group) {
      for (const id of group.exerciseIds) inspected.add(id);
      const [current, next] = pendingWorkoutSupersetSteps(exercises, group);
      if (current) return {
        exerciseInstanceId: current.exercise.exerciseInstanceId, setId: current.set.id, setNumber: current.setIndex + 1,
        ...(current.set.supersetRound === undefined ? {} : {
          superset: {
            round: current.set.supersetRound + 1, exercisePosition: current.exercisePosition + 1,
            exerciseCount: group.exerciseIds.length, restSeconds: group.restSeconds,
            ...(next ? { nextExerciseInstanceId: next.exercise.exerciseInstanceId } : {}),
          },
        }),
      };
      continue;
    }
    if (isWorkoutDraftExerciseCompleted(exercise) || exercise.finish === 'skipped') continue;
    const index = exercise.sets.findIndex(({ confirmedAt }) => confirmedAt === undefined);
    const set = exercise.sets[index];
    if (set) return { exerciseInstanceId: exercise.exerciseInstanceId, setId: set.id, setNumber: index + 1 };
  }
  return null;
}

/** 按当前轮次和两行原件重新取数，沿用只编辑当下这一组。 */
export function applyWorkoutSetReuseToDraft(
  draft: WorkoutDraft, scope: WorkoutExerciseSetScope, proposal: WorkoutSetReuse, now: string,
): WorkoutDraftEditResult {
  const focus = currentWorkoutFocus(draft.exercises, draft.source === 'plan' ? draft.supersets : undefined);
  const exercise = draft.exercises.find((row) => row.exerciseInstanceId === scope.exerciseInstanceId);
  if (draft.id !== scope.draftId || !exercise || focus?.setId !== proposal.setId || focus.exerciseInstanceId !== scope.exerciseInstanceId
    || proposal.exerciseInstanceId !== scope.exerciseInstanceId) {
    return { status: 'blocked', message: '当前训练组已变化，请回到当前组。' };
  }
  const current = workoutSetReuse(exercise, proposal.setId, proposal.side);
  if (!current || current.source !== proposal.source || current.target !== proposal.target || current.sourceNumber !== proposal.sourceNumber
    || current.sourceSetId !== proposal.sourceSetId || current.type !== proposal.type || current.values.weightKg !== proposal.values.weightKg
    || current.values.reps !== proposal.values.reps || current.values.durationSeconds !== proposal.values.durationSeconds) {
    return { status: 'blocked', message: '本组输入或前一组记录已变化，请重新核对。' };
  }
  const { setId, side, values: patch } = current;
  return applyWorkoutDraftSetCommand(draft, side
    ? { ...scope, setId, kind: 'edit-side', side, patch }
    : { ...scope, setId, kind: 'edit', patch }, now);
}

/** 自动定位仅跟随当前组的成功确认，用户回看或操作其他组不触发定位。 */
export function nextWorkoutFocusAfterConfirmation(
  current: WorkoutFocus | null, browsing: string | null, command: WorkoutExerciseSetCommand,
  exercises: readonly WorkoutDraftExercise[], supersets?: readonly PlanSuperset[],
): WorkoutFocus | null {
  if (browsing || (command.kind !== 'confirm' && command.kind !== 'confirm-side' && command.kind !== 'finish-side') || current?.setId !== command.setId
    || current.exerciseInstanceId !== command.exerciseInstanceId) return null;
  const next = currentWorkoutFocus(exercises, supersets);
  return next?.setId !== current.setId ? next : null;
}
