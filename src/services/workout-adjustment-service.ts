import { exerciseCatalog } from '@/services/custom-exercise-service';
import { freeWorkoutAdditionEligibility, workoutAdditionEligibility } from '@/services/workout-exercise-eligibility';
import {
  countUnfinishedWorkoutSideSets, DEFAULT_REST_TARGET_SECONDS, generatedWarmupSetId, isGeneratedWarmupSet, settleWorkoutRest, workoutRestIdentity, workoutRestOwner,
  workoutExerciseSetProgress, workoutSetId, workoutSetReference, workoutSetSequence, type WorkoutDraftEditResult, type WorkoutReferenceSource,
} from '@/services/training-cycle-service';
import type { NormalizedExercise } from '@/types/exercise';
import type { PlanSuperset, PlanWorkoutDraft, WorkoutDraft, WorkoutDraftExercise, WorkoutPrescriptionTargets } from '@/types/training';
import type { UserProfile } from '@/types/profile';

type Candidate = Pick<NormalizedExercise, 'id' | 'chineseName' | 'name' | 'exerciseType'>;

export function adjustedWorkoutExerciseId(sequence: number): string {
  return `adjusted-${sequence}`;
}

function snapshot(candidate: Candidate) {
  return { exerciseId: candidate.id, chineseNameSnapshot: candidate.chineseName, englishNameSnapshot: candidate.name };
}

export function replaceWorkoutDraftExercise(
  draft: WorkoutDraft,
  exercise: WorkoutDraftExercise,
  candidate: Candidate,
  options: { transferRemaining: boolean; targets: WorkoutPrescriptionTargets; restTargetSeconds: number; previous: WorkoutReferenceSource },
  now: string,
): WorkoutDraftEditResult {
  if (!draft.exercises.includes(exercise)) return { status: 'blocked', message: '动作或训练内容已变化，请重新选择。' };
  if (exercise.finish === 'skipped') return { status: 'blocked', message: '请先恢复这个已跳过的动作。' };
  if (countUnfinishedWorkoutSideSets([exercise])) return { status: 'blocked', message: '请先完成另一侧，或明确仅按已做的一侧结束本组，再替换动作。' };
  const pending = exercise.sets.filter(({ confirmedAt }) => confirmedAt === undefined);
  if (!pending.length) return { status: 'blocked', message: '该动作没有可替换的未确认组。' };
  const completed = exercise.sets.filter(({ confirmedAt }) => confirmedAt !== undefined);
  if (completed.length && !options.transferRemaining) {
    return { status: 'blocked', message: '请确认保留已做组，并将剩余组转入新动作。' };
  }
  const sequence = draft.nextExerciseSequence ?? 0;
  if (sequence >= Number.MAX_SAFE_INTEGER) return { status: 'blocked', message: '本次训练无法再分配新的动作。' };
  const exerciseInstanceId = adjustedWorkoutExerciseId(sequence);
  const scope = { draftId: draft.id, exerciseInstanceId };
  const originalScope = { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId };
  const plannedSequenceLimit = exercise.plannedSequenceLimit ?? exercise.plannedSetCount;
  const plannedFlags = pending.map(({ id }) => {
    if (isGeneratedWarmupSet(originalScope, id)) return false;
    const slot = workoutSetSequence(originalScope, id) ?? exercise.sets.findIndex((set) => set.id === id);
    return slot < plannedSequenceLimit;
  });
  const transferredPlanned = plannedFlags.filter(Boolean).length;
  const plannedSetCount = completed.length ? transferredPlanned : exercise.plannedSetCount;
  let plannedSequence = 0;
  let extraSequence = plannedSetCount;
  const sets = pending.map(({ id, type, supersetRound }, index) => {
    const planned = plannedFlags[index];
    const rowSequence = planned ? plannedSequence++ : extraSequence++;
    const { repMin, durationSeconds } = options.targets;
    const defaults = !planned ? {} : type === 'timed'
      ? (durationSeconds === undefined ? {} : { durationSeconds }) : (repMin === undefined ? {} : { reps: repMin });
    // 只用本次保留的处方和新动作的实际历史，不复制原动作填写过的成绩。
    const nextId = type === 'warmup' && isGeneratedWarmupSet(originalScope, id) ? generatedWarmupSetId(scope, rowSequence) : workoutSetId(scope, rowSequence);
    return { id: nextId, type, ...defaults,
      ...(supersetRound === undefined ? {} : { supersetRound }),
      ...(planned ? workoutSetReference(options.previous, rowSequence, type)?.values : {}) };
  });
  const replacement: WorkoutDraftExercise = {
    ...snapshot(candidate),
    ...(exercise.planExerciseId === undefined
      ? { source: { kind: 'temporary' } }
      : { planExerciseId: exercise.planExerciseId,
        source: { kind: 'replacement', originalExerciseId: exercise.source?.kind === 'replacement'
          ? exercise.source.originalExerciseId : exercise.exerciseId } }),
    exerciseInstanceId, sets, nextSetSequence: extraSequence, plannedSetCount,
    restTargetSeconds: options.restTargetSeconds, prescriptionTargets: options.targets,
  };
  const retained = { ...exercise, sets: completed, plannedSetCount: exercise.plannedSetCount - transferredPlanned, plannedSequenceLimit };
  delete retained.finish;
  const ownedRest = draft.rest && workoutRestOwner(draft) === exercise;
  const base = ownedRest && !completed.length ? settleWorkoutRest(draft, now) : draft;
  const rest = ownedRest && base.rest ? { ...base.rest, ...workoutRestIdentity(exercise) } : base.rest;
  return { status: 'changed', draft: {
    ...base, updatedAt: now, nextExerciseSequence: sequence + 1,
    ...(rest ? { rest } : {}),
    exercises: base.exercises.flatMap((item) => item === exercise ? (completed.length ? [retained, replacement] : [replacement]) : [item]),
  } };
}

export function addTemporaryWorkoutExercise(draft: WorkoutDraft, candidate: Candidate, now: string): WorkoutDraftEditResult {
  const sequence = draft.nextExerciseSequence ?? 0;
  if (sequence >= Number.MAX_SAFE_INTEGER) return { status: 'blocked', message: '本次训练无法再分配新的动作。' };
  const exerciseInstanceId = adjustedWorkoutExerciseId(sequence);
  const type = candidate.exerciseType === 'cardio' || candidate.exerciseType === 'mobility' ? 'timed' : 'working';
  const exercise: WorkoutDraftExercise = {
    ...snapshot(candidate), exerciseInstanceId, source: { kind: 'temporary' },
    sets: [{ id: workoutSetId({ draftId: draft.id, exerciseInstanceId }, 0), type }],
    plannedSetCount: 0, nextSetSequence: 1, restTargetSeconds: DEFAULT_REST_TARGET_SECONDS, prescriptionTargets: {},
  };
  return { status: 'changed', draft: {
    ...draft, updatedAt: now, nextExerciseSequence: sequence + 1, exercises: [...draft.exercises, exercise],
  } };
}

/** 批量先校验全部动作和身份，由调用入口一次提交新的草稿。 */
export function addWorkoutPickerExercises(
  draft: WorkoutDraft, exerciseIds: readonly string[], profile: UserProfile, now: string, catalog = exerciseCatalog(),
): WorkoutDraftEditResult {
  const unique = [...new Set(exerciseIds)];
  if (!unique.length) return { status: 'blocked', message: '请先选择要添加的动作。' };
  const additionEligibility = draft.source === 'free' ? freeWorkoutAdditionEligibility : workoutAdditionEligibility;
  let updated = draft;
  for (const id of unique) {
    const eligible = additionEligibility({ candidateExerciseId: id, profile, ...(draft.conditions ? { conditions: draft.conditions } : {}) }, catalog);
    const candidate = catalog.selectableById.get(id);
    if (!eligible.eligible || !candidate) return { status: 'blocked', message: eligible.reason };
    const next = addTemporaryWorkoutExercise(updated, candidate, now);
    if (next.status !== 'changed') return next;
    updated = next.draft;
  }
  return { status: 'changed', draft: updated };
}

export function moveWorkoutExerciseToEnd(draft: WorkoutDraft, exerciseInstanceId: string, now: string): WorkoutDraftEditResult {
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === exerciseInstanceId);
  if (!exercise) return { status: 'blocked', message: '该动作已不在草稿中。' };
  const member = exercise.planExerciseId;
  const group = draft.source === 'plan' && member ? draft.supersets?.find(({ exerciseIds }) => exerciseIds.includes(member)) : undefined;
  const base = draft.source === 'plan' && group && member ? changeWorkoutSuperset(draft, group, now, member) : draft;
  const moved = base.exercises.find((item) => item.exerciseInstanceId === exerciseInstanceId)!;
  if (base === draft && moved === base.exercises.at(-1)) return { status: 'unchanged', draft };
  return { status: 'changed', draft: {
    ...base, updatedAt: now, exercises: [...base.exercises.filter((item) => item !== moved), moved],
  } };
}

function changeWorkoutSuperset(draft: PlanWorkoutDraft, group: PlanSuperset, now: string, removeMember?: string): PlanWorkoutDraft {
  const members = removeMember ? group.exerciseIds.filter((id) => id !== removeMember) : [];
  const restOwner = workoutRestOwner(draft);
  // 只结清来自本超级组的自动轮休，手动休息照旧。
  const base = draft.rest?.sourceSetId && restOwner?.planExerciseId && group.exerciseIds.includes(restOwner.planExerciseId)
    ? settleWorkoutRest(draft, now) : draft;
  const supersets = draft.supersets!.flatMap((item) => item !== group ? [item]
    : members.length > 1 ? [{ ...group, exerciseIds: members }] : []);
  const cleared = new Set(members.length > 1 && removeMember ? [removeMember] : group.exerciseIds);
  const result: PlanWorkoutDraft = {
    ...draft, ...base, source: 'plan', updatedAt: now, supersets,
    exercises: base.exercises.map((exercise) => exercise.planExerciseId && cleared.has(exercise.planExerciseId) ? {
      ...exercise, sets: exercise.sets.map((set) => {
        if (set.supersetRound === undefined) return set;
        const ordinary = { ...set };
        delete ordinary.supersetRound;
        return ordinary;
      }),
    } : exercise),
  };
  if (!base.rest) delete result.rest;
  if (!supersets.length) delete result.supersets;
  return result;
}

export function dissolveWorkoutSuperset(draft: WorkoutDraft, exerciseInstanceId: string, now: string): WorkoutDraftEditResult {
  const member = draft.exercises.find((item) => item.exerciseInstanceId === exerciseInstanceId)?.planExerciseId;
  const group = draft.source === 'plan' && member ? draft.supersets?.find(({ exerciseIds }) => exerciseIds.includes(member)) : undefined;
  return draft.source === 'plan' && group
    ? { status: 'changed', draft: changeWorkoutSuperset(draft, group, now) }
    : { status: 'blocked', message: '该动作已不在本次训练的超级组中。' };
}

export function freeWorkoutExerciseActions(draft: WorkoutDraft, exerciseInstanceId: string) {
  const index = draft.exercises.findIndex((exercise) => exercise.exerciseInstanceId === exerciseInstanceId);
  const restOwner = workoutRestOwner(draft);
  const unstarted = (exercise: WorkoutDraftExercise | undefined) => {
    if (draft.source !== 'free' || !exercise || exercise.note || exercise === restOwner) return false;
    const progress = workoutExerciseSetProgress(exercise);
    return !progress.confirmedSets.length && !progress.hasPendingValues;
  };
  const canRemove = unstarted(draft.exercises[index]);
  return {
    canRemove,
    canMoveUp: canRemove && unstarted(draft.exercises[index - 1]),
    canMoveDown: canRemove && unstarted(draft.exercises[index + 1]),
  };
}

export function removeUnstartedFreeWorkoutExercise(draft: WorkoutDraft, exerciseInstanceId: string, now: string): WorkoutDraftEditResult {
  if (!freeWorkoutExerciseActions(draft, exerciseInstanceId).canRemove) {
    return { status: 'blocked', message: '只可移除没有记录且未在休息的自由训练动作。' };
  }
  return { status: 'changed', draft: {
    ...draft, updatedAt: now, exercises: draft.exercises.filter((exercise) => exercise.exerciseInstanceId !== exerciseInstanceId),
  } };
}

export function moveUnstartedFreeWorkoutExercise(
  draft: WorkoutDraft, exerciseInstanceId: string, direction: 'up' | 'down', now: string,
): WorkoutDraftEditResult {
  const { canRemove, canMoveUp, canMoveDown } = freeWorkoutExerciseActions(draft, exerciseInstanceId);
  if (!canRemove) return { status: 'blocked', message: '只可移动未开始的自由训练动作。' };
  if (!(direction === 'up' ? canMoveUp : canMoveDown)) return { status: 'unchanged', draft };
  const from = draft.exercises.findIndex((exercise) => exercise.exerciseInstanceId === exerciseInstanceId);
  const to = from + (direction === 'up' ? -1 : 1);
  const exercises = [...draft.exercises];
  [exercises[from], exercises[to]] = [exercises[to]!, exercises[from]!];
  return { status: 'changed', draft: { ...draft, updatedAt: now, exercises } };
}
