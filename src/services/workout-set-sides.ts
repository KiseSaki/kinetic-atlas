import { getExerciseEnrichment } from '@/data';
import { exerciseCatalog, isCustomExerciseItem } from '@/services/custom-exercise-service';
import type { WorkoutSet, WorkoutSetSide, WorkoutSetSideInput, WorkoutSetSplit, WorkoutSetType } from '@/types/training';

export const WORKOUT_SET_SIDES = ['left', 'right'] as const;
export const WORKOUT_SET_SIDE_LABELS = { left: '左侧', right: '右侧' } as const;

export function canUseWorkoutSetSides(exerciseId: string, setType: WorkoutSetType, catalog = exerciseCatalog()): boolean {
  const exercise = catalog.byId.get(exerciseId);
  if (!exercise || setType === 'timed') return false;
  const { laterality, exerciseType } = isCustomExerciseItem(exercise) ? exercise : getExerciseEnrichment(exercise);
  return (exerciseType === 'compound' || exerciseType === 'isolation') && (laterality === 'unilateral' || laterality === 'alternating');
}

function isSideInput(value: unknown): value is WorkoutSetSideInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => key !== 'reps' && key !== 'weightKg' && key !== 'confirmed')) return false;
  const { reps, weightKg, confirmed } = value as WorkoutSetSideInput;
  return (reps === undefined || Number.isSafeInteger(reps) && reps > 0)
    && (weightKg === undefined || Number.isFinite(weightKg) && weightKg >= 0)
    && (confirmed === undefined || confirmed === true && reps !== undefined);
}

export function isWorkoutSetSplit(value: unknown): value is WorkoutSetSplit {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => key !== 'left' && key !== 'right' && key !== 'endedWith')) return false;
  const { left, right, endedWith } = value as WorkoutSetSplit;
  if (!isSideInput(left) || !isSideInput(right)) return false;
  return endedWith === undefined || (endedWith === 'left' && !!left.confirmed && !right.confirmed)
    || (endedWith === 'right' && !!right.confirmed && !left.confirmed);
}

export function isCompletedWorkoutSetSplit(split: WorkoutSetSplit): boolean {
  return split.endedWith !== undefined || (split.left.confirmed === true && split.right.confirmed === true);
}

export function hasWorkoutSetSideInput(split: WorkoutSetSplit): boolean {
  return WORKOUT_SET_SIDES.some((side) => split[side].reps !== undefined || split[side].weightKg !== undefined || split[side].confirmed);
}

/** 只提取指定侧已确认的输入，不将另一侧或仅填入的数值当作实做。 */
export function recordedWorkoutSetSideValues(set: Pick<WorkoutSet, 'split'>, side: WorkoutSetSide) {
  const input = set.split?.[side];
  if (!input?.confirmed || input.reps === undefined) return;
  return { reps: input.reps, ...(input.weightKg === undefined ? {} : { weightKg: input.weightKg }) };
}

export function recordedWorkoutSetSides(set: Pick<WorkoutSet, 'split'>) {
  return set.split ? WORKOUT_SET_SIDES.flatMap((side) => {
    const values = recordedWorkoutSetSideValues(set, side);
    return values ? [{ side, ...values }] : [];
  }) : [];
}

export function workoutSetSplitSnapshot(split: WorkoutSetSplit): WorkoutSetSplit {
  return {
    left: split.left.confirmed ? { ...split.left } : {},
    right: split.right.confirmed ? { ...split.right } : {},
    ...(split.endedWith ? { endedWith: split.endedWith } : {}),
  };
}

export function formatWorkoutSetSides(set: Pick<WorkoutSet, 'split'>): string | null {
  if (!set.split) return null;
  const recorded = recordedWorkoutSetSides(set);
  return WORKOUT_SET_SIDES.map((side) => {
    const value = recorded.find((entry) => entry.side === side);
    return `${WORKOUT_SET_SIDE_LABELS[side]} ${value ? `${value.weightKg === undefined ? '' : `${value.weightKg} kg × `}${value.reps} 次` : '未完成'}`;
  }).join(' · ');
}
