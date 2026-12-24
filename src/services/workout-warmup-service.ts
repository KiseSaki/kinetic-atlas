import { generatedWarmupSetId, isGeneratedWarmupSet, type WorkoutDraftEditResult } from '@/services/training-cycle-service';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetScope, WorkoutSetDraft } from '@/types/training';

export interface WorkoutWarmupInput {
  targetWeightKg: number;
  incrementKg: number;
  stages: readonly { percentage: number; reps: number }[];
}

interface WorkoutWarmupRow {
  percentage: number;
  reps: number;
  unroundedWeightKg: number;
  weightKg: number;
  rounded: boolean;
}

type WorkoutWarmupPreview = { status: 'ready'; rows: WorkoutWarmupRow[] } | { status: 'blocked'; message: string };

function positiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function decimalParts(value: number) {
  const [mantissa = '', exponent = '0'] = String(value).split('e');
  const [whole = '', fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

/** 按用户填写的器械步进向下取整。十进制运算避免 0.3 / 0.1 被误判少一档。 */
export function previewWorkoutWarmups(input: WorkoutWarmupInput): WorkoutWarmupPreview {
  const { targetWeightKg, incrementKg, stages } = input;
  if (!positiveFinite(targetWeightKg)) return { status: 'blocked', message: '请填写大于 0 的正式重量。' };
  if (!positiveFinite(incrementKg)) return { status: 'blocked', message: '请填写大于 0 的器械重量步进。' };
  if (!stages.length) return { status: 'blocked', message: '请至少填写一档热身比例与次数。' };
  const target = decimalParts(targetWeightKg);
  const step = decimalParts(incrementKg);
  const rows: WorkoutWarmupRow[] = [];
  for (const [index, { percentage, reps }] of stages.entries()) {
    if (!positiveFinite(percentage) || percentage > 100) return { status: 'blocked', message: `第 ${index + 1} 档比例须大于 0%，且不超过 100%。` };
    if (!Number.isSafeInteger(reps) || reps <= 0) return { status: 'blocked', message: `第 ${index + 1} 档次数须为正整数。` };
    const rate = decimalParts(percentage);
    const places = target.places + rate.places + 2;
    const digits = target.digits * rate.digits;
    const scale = Math.max(places, step.places);
    const numerator = digits * 10n ** BigInt(scale - places);
    const denominator = step.digits * 10n ** BigInt(scale - step.places);
    const steps = numerator / denominator;
    if (!steps) return { status: 'blocked', message: `第 ${index + 1} 档低于一个器械步进，请调整比例或步进。` };
    rows.push({
      percentage, reps, unroundedWeightKg: Number(`${digits}e${-places}`),
      weightKg: Number(`${steps * step.digits}e${-step.places}`), rounded: numerator % denominator !== 0n,
    });
  }
  return { status: 'ready', rows };
}

function ordinaryWorkingIndex(sets: readonly WorkoutSetDraft[]): number {
  return sets.findIndex((set) => set.type === 'working' && set.confirmedAt === undefined && !set.split);
}

export function canGenerateWorkoutWarmups(exercise: WorkoutDraftExercise): boolean {
  return exercise.finish === undefined && ordinaryWorkingIndex(exercise.sets) >= 0;
}

function replaceableWarmup(scope: WorkoutExerciseSetScope, set: WorkoutSetDraft): boolean {
  return set.type === 'warmup' && set.confirmedAt === undefined && !set.split && isGeneratedWarmupSet(scope, set.id);
}

export function workoutWarmupReplacementCount(scope: WorkoutExerciseSetScope, exercise: WorkoutDraftExercise): number {
  return exercise.sets.filter((set) => replaceableWarmup(scope, set)).length;
}

/** 提交时全量重算预览，只替换本次动作尚未确认的生成组。 */
export function applyWorkoutWarmupsToDraft(
  draft: WorkoutDraft, scope: WorkoutExerciseSetScope, expectedExercise: WorkoutDraftExercise, input: WorkoutWarmupInput, now: string,
): WorkoutDraftEditResult {
  const current = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId);
  if (draft.id !== scope.draftId || !current || current !== expectedExercise) {
    return { status: 'blocked', message: '这个动作已变更，请重新打开热身预览。' };
  }
  if (!canGenerateWorkoutWarmups(current)) return { status: 'blocked', message: '这个动作没有待确认的普通正式组，无法添加热身组。' };
  const preview = previewWorkoutWarmups(input);
  if (preview.status === 'blocked') return preview;
  const endSequence = current.nextSetSequence + preview.rows.length;
  if (!Number.isSafeInteger(current.nextSetSequence) || current.nextSetSequence < 0 || !Number.isSafeInteger(endSequence)) {
    return { status: 'blocked', message: '这个动作无法再分配新的热身组。' };
  }
  const ids = new Set(draft.exercises.flatMap((exercise) => exercise.sets.map(({ id }) => id)));
  const additions = preview.rows.map(({ weightKg, reps }, index): WorkoutSetDraft => ({
    id: generatedWarmupSetId(scope, current.nextSetSequence + index), type: 'warmup', weightKg, reps,
  }));
  if (additions.some(({ id }) => ids.has(id))) return { status: 'blocked', message: '已存在相同组标识，请重新打开训练。' };
  const retained = current.sets.filter((set) => !replaceableWarmup(scope, set));
  const insertAt = ordinaryWorkingIndex(retained);
  const updated = { ...current, sets: [...retained.slice(0, insertAt), ...additions, ...retained.slice(insertAt)], nextSetSequence: endSequence };
  return { status: 'changed', draft: {
    ...draft, updatedAt: now, exercises: draft.exercises.map((exercise) => exercise === current ? updated : exercise),
  } };
}
