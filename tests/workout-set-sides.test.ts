import { describe, expect, it } from 'vitest';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { buildMuscleVolumeSnapshot } from '@/services/muscle-volume-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { computeTrainingVolume, readWorkoutExerciseSession } from '@/services/statistics-service';
import {
  applyWorkoutDraftSetCommand, createFreeWorkoutLog, createWorkoutExerciseSetState, finishReviewedWorkoutDraft, projectWorkoutDraftForCompletion,
  latestWorkoutExerciseReferences, reviewWorkoutDraftCompletion, workoutSetReference, workoutSetReuse, workoutSetSideReference,
} from '@/services/training-cycle-service';
import { workoutEntryPosition } from '@/services/workout-entry-service';
import { applyWorkoutSetReuseToDraft, currentWorkoutFocus, nextWorkoutFocusAfterConfirmation } from '@/services/workout-focus-service';
import { canUseWorkoutSetSides, formatWorkoutSetSides } from '@/services/workout-set-sides';
import { workoutSummary } from '@/services/workout-summary-service';
import { canApplyWorkoutTarget, recentWorkoutPerformance } from '@/services/workout-target-service';
import type { FreeWorkoutDraft, PlanWorkoutDraft, WorkoutExerciseSetCommand, WorkoutSetSide } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const exerciseId = '0292';
const scope = { draftId: 'side-draft', exerciseInstanceId: 'row' };
const day = '2026-11-11';
const now = `${day}T10:00:00.000Z`;
const additionalTime = `${day}T10:05:00.000Z`;
const effort = { unit: 'rir', value: 0 } as const;

function draftWithGroups(sets: number): FreeWorkoutDraft {
  const generated = createWorkoutExerciseSetState(scope, { sets, repMin: 8, repMax: 10 });
  return {
    id: scope.draftId, source: 'free', startedAt: now, updatedAt: now,
    exercises: [{ ...generated, sets: [...generated.sets], exerciseId, chineseNameSnapshot: '哑铃俯身单臂划船', englishNameSnapshot: 'Dumbbell Row' }],
  };
}

function change(draft: FreeWorkoutDraft, command: WorkoutExerciseSetCommand, when = now): FreeWorkoutDraft {
  const result = applyWorkoutDraftSetCommand(draft, command, when, 45);
  if (result.status !== 'changed' || result.draft.source !== 'free') throw new Error('测试逐侧命令未生效。');
  return result.draft;
}

function confirmSide(setId: string, side: WorkoutSetSide, reps: number, weightKg = 10): WorkoutExerciseSetCommand {
  return { ...scope, kind: 'confirm-side', setId, side, confirmedAt: now, patch: { reps, weightKg } };
}

function startSplit(sets: number) {
  const draft = draftWithGroups(sets);
  const setId = draft.exercises[0]!.sets[0]!.id;
  const enabled = change(draft, { ...scope, kind: 'set-side-mode', enabled: true, setId });
  return { draft, enabled, setId };
}

describe('分侧逐组记录', () => {
  it('仅左侧结束后只可沿用左侧，右侧实做和原休息保留，左侧仍须确认', () => {
    const { enabled, setId } = startSplit(2);
    const next = enabled.exercises[0]!.sets[1]!.id;
    let draft = change(enabled, confirmSide(setId, 'left', 8, 0));
    draft = change(draft, { ...scope, kind: 'edit-side', setId, side: 'right', patch: { reps: 13, weightKg: 25 } });
    draft = change(draft, { ...scope, kind: 'finish-side', setId, side: 'left', confirmedAt: now });
    expect(workoutSetReuse(draft.exercises[0]!, next)).toBeUndefined();
    draft = change(draft, { ...scope, kind: 'set-side-mode', enabled: true, setId: next });
    expect(workoutSetReuse(draft.exercises[0]!, next, 'right')).toBeUndefined();
    draft = change(draft, confirmSide(next, 'right', 5));
    expect(workoutEntryPosition(draft, draft.id, scope.exerciseInstanceId, false)).toMatchObject({ anchor: next, field: 'weightKg' });
    const row = draft.exercises[0]!;
    const proposal = workoutSetReuse(row, next, 'left')!;
    expect(proposal.values).toEqual({ reps: 8, weightKg: 0 });
    expect(workoutSetReuse(row, next)).toBeUndefined();
    const result = applyWorkoutSetReuseToDraft(draft, scope, proposal, additionalTime);
    if (result.status !== 'changed') throw new Error('应当沿用左侧输入');
    expect(result.draft.rest).toBe(draft.rest);
    expect(result.draft.exercises[0]!.sets[1]).toEqual({
      id: next, type: 'working', split: { left: { reps: 8, weightKg: 0 }, right: { confirmed: true, reps: 5, weightKg: 10 } },
    });
    expect(currentWorkoutFocus(result.draft.exercises)?.setId).toBe(next);
    const undone = change(draft, { ...scope, kind: 'undo-side', setId, side: 'left' });
    expect(workoutSetReuse(undone.exercises[0]!, next, 'left')).toBeUndefined();
    expect(applyWorkoutSetReuseToDraft(undone, scope, proposal, now).status).toBe('blocked');
  });

  it('首侧不会推进或开始休息，双侧各确认后量为 140 kg、1 组，撤销只改指定侧', () => {
    const { enabled, setId } = startSplit(2);
    expect(enabled.exercises[0]!.sets[0]).not.toHaveProperty('reps');
    const withEffort = change(enabled, { ...scope, setId, kind: 'edit', patch: { effort } });
    const first = confirmSide(setId, 'left', 8);
    const left = change(withEffort, first);
    expect(left.rest).toBeUndefined();
    expect(currentWorkoutFocus(left.exercises)?.setId).toBe(setId);
    expect(nextWorkoutFocusAfterConfirmation(currentWorkoutFocus(withEffort.exercises), null, first, left.exercises)).toBeNull();
    expect(left.exercises[0]!.sets[0]).not.toHaveProperty('confirmedAt');
    expect(reviewWorkoutDraftCompletion(left)).toMatchObject({ canComplete: false, confirmedSetCount: 0, unfinishedSideSetCount: 1 });
    expect(projectWorkoutDraftForCompletion(finishReviewedWorkoutDraft(left)).unfinishedSideSetCount).toBe(1);
    expect(applyWorkoutDraftSetCommand(left, { ...scope, kind: 'skip' }, now).status).toBe('blocked');
    expect(applyWorkoutDraftSetCommand(left, { ...scope, kind: 'remove', setId }, now).status).toBe('blocked');
    expect(applyWorkoutDraftSetCommand(left, first, now).status).toBe('unchanged');

    const second = confirmSide(setId, 'right', 6);
    const both = change(left, second);
    expect(both.rest).toMatchObject({ sourceSetId: setId, targetSeconds: 45 });
    expect(nextWorkoutFocusAfterConfirmation(currentWorkoutFocus(left.exercises), null, second, both.exercises)?.setNumber).toBe(2);
    const log = createFreeWorkoutLog(finishReviewedWorkoutDraft(both) as FreeWorkoutDraft, additionalTime, day);
    expect(computeTrainingVolume([log])).toEqual({ totalSets: 1, totalVolumeKg: 140 });
    expect(readWorkoutExerciseSession(log, exerciseId)).toMatchObject({ totalSets: 1, totalVolumeKg: 140 });
    expect(buildMuscleVolumeSnapshot([log], { range: 'latest', today: day })).toMatchObject({ totalSets: 1 });
    expect(log.exercises[0]?.sets?.[0]).toMatchObject({ id: setId, effort });
    expect(workoutSummary([log], log.id)?.rows[0]?.splitSets).toEqual(['第 1 组 · 左侧 10 kg × 8 次 · 右侧 10 kg × 6 次']);
    expect(buildAITrainingContext([log], [log.id], 'analysis').payload.workouts[0]).toMatchObject({
      effectiveSets: 1, volumeKg: 140, exercises: [{ groups: [{ sides: [
        { side: 'left', weightKg: 10, reps: 8 }, { side: 'right', weightKg: 10, reps: 6 },
      ] }] }],
    });
    const undo = change(both, { ...scope, kind: 'undo-side', side: 'right', setId }, additionalTime);
    expect(undo.exercises[0]!.sets[0]?.split).toEqual({ left: { reps: 8, weightKg: 10, confirmed: true }, right: { reps: 6, weightKg: 10 } });
    expect(undo.exercises[0]!.sets[0]?.confirmedAt).toBeUndefined();
    expect(undo.rest).toBeUndefined();
  });

  it('必须明确仅一侧结束才计 1 组、80 kg，未确认输入不入历史，可重开保留暂态', () => {
    const { enabled, setId } = startSplit(1);
    const left = change(enabled, confirmSide(setId, 'left', 8));
    const pending = change(left, { ...scope, kind: 'edit-side', setId, side: 'right', patch: { reps: 123, weightKg: 100 } });
    const ended = change(pending, { ...scope, kind: 'finish-side', setId, side: 'left', confirmedAt: now });
    expect(ended.rest).toBeUndefined();
    const log = createFreeWorkoutLog(ended, additionalTime, day);
    const previous = latestWorkoutExerciseReferences([log], [exerciseId], { before: additionalTime }).get(exerciseId);
    expect(workoutSetSideReference(previous, 0, 'working', 'left')).toMatchObject({
      sourceIndex: 0, sourceSetId: setId, values: { reps: 8, weightKg: 10 },
    });
    expect(workoutSetSideReference(previous, 0, 'working', 'right')).toBeNull();
    expect(workoutSetReference(previous, 0, 'working')).toBeNull();
    expect(computeTrainingVolume([log])).toEqual({ totalSets: 1, totalVolumeKg: 80 });
    const group = log.exercises[0]!.sets![0]!;
    expect(group.split).toEqual({ left: { reps: 8, weightKg: 10, confirmed: true }, right: {}, endedWith: 'left' });
    expect(formatWorkoutSetSides(group)).toBe('左侧 10 kg × 8 次 · 右侧 未完成');
    expect(workoutSummary([log], log.id)?.rows[0]?.status).toBe('partial');
    const reopened = change(ended, { ...scope, kind: 'reopen-sides', setId });
    expect(reopened.exercises[0]?.sets[0]?.split?.right).toEqual({ reps: 123, weightKg: 100 });
    expect(reopened.exercises[0]?.sets[0]?.split?.left.confirmed).toBe(true);
    expect(reviewWorkoutDraftCompletion(reopened).canComplete).toBe(false);
  });

  it('同动作左右都做、仅左、仅右与普通组互不补位，也不计算两场涨跌', () => {
    const { draft, enabled, setId } = startSplit(1);
    const left = change(enabled, confirmSide(setId, 'left', 8));
    const right = change(enabled, confirmSide(setId, 'right', 6));
    const asPlan = (input: FreeWorkoutDraft, index: number) => ({
      ...makePartialWorkoutLog(), id: 'sides-' + index, sourceDraftId: 'draft-' + index, localDate: day,
      completedAt: index === 0 ? now : additionalTime, exercises: createFreeWorkoutLog(input, now, day).exercises,
    });
    const both = asPlan(change(left, confirmSide(setId, 'right', 6)), 0);
    const onlyLeft = asPlan(change(left, { ...scope, kind: 'finish-side', setId, side: 'left', confirmedAt: now }), 1);
    const onlyRight = asPlan(change(right, { ...scope, kind: 'finish-side', setId, side: 'right', confirmedAt: now }), 2);
    const ordinary = asPlan(change(draft, { ...scope, kind: 'confirm', setId, confirmedAt: now, patch: { reps: 8, weightKg: 10 } }), 3);
    for (const current of [onlyLeft, onlyRight, ordinary]) {
      const view = workoutSummary([both, current], current.id);
      expect(view).toMatchObject({ effectiveSets: 1, previous: {
        volumeKg: 140, effectiveSets: 1, comparable: false, volumeComparable: false, groupsComparable: false,
      } });
      expect(view?.previous?.reason).toContain('侧别');
      expect(view?.previous?.volumeChangePercent).toBeUndefined();
    }
    expect(workoutSummary([onlyLeft, onlyRight], onlyLeft.id)).toMatchObject({
      volumeKg: 80, previous: { volumeKg: 60, comparable: false },
    });
  });

  it('只按明确侧别启用，旧量不翻倍，参考与纪录不混合两侧或旧普通值', () => {
    expect(canUseWorkoutSetSides(exerciseId, 'working')).toBe(true);
    expect(canUseWorkoutSetSides('0289', 'working')).toBe(false);
    expect(canUseWorkoutSetSides(exerciseId, 'timed')).toBe(false);
    const { draft, enabled, setId } = startSplit(1);
    const ordinary = change(draft, { ...scope, kind: 'confirm', setId, confirmedAt: now, patch: { reps: 8, weightKg: 50 } });
    const ordinaryLog = createFreeWorkoutLog(ordinary, now, day);
    expect(computeTrainingVolume([ordinaryLog])).toEqual({ totalSets: 1, totalVolumeKg: 400 });
    const left = change(enabled, confirmSide(setId, 'left', 8));
    const both = change(left, confirmSide(setId, 'right', 6));
    const sides = createFreeWorkoutLog({ ...both, id: 'side-snapshot' }, additionalTime, day);
    const previous = sides.exercises[0]!.sets!;
    expect(workoutSetReference(previous, 0, 'working')).toBeNull();
    expect(workoutSetSideReference(ordinaryLog.exercises[0]!.sets!, 0, 'working', 'left')).toBeNull();
    expect(workoutSetSideReference(previous, 1, 'working', 'left')).toMatchObject({ kind: 'reused-last', values: { reps: 8, weightKg: 10 } });
    expect(workoutSetSideReference(previous, 0, 'working', 'right')).toMatchObject({ kind: 'original', values: { reps: 6, weightKg: 10 } });
    const next = { ...sides, id: 'next', completedAt: `${day}T11:00:00.000Z`, exercises: sides.exercises.map((row) => ({
      ...row, sets: row.sets!.map((set) => ({ ...set, split: { ...set.split!, right: { ...set.split!.right, weightKg: 12 } } })),
    })) };
    const records = workoutPersonalRecords([next, ordinaryLog, sides], { resolveSide: () => 'bilateral' })[0]!.sessions;
    expect(records[0]!.records.find(({ metric }) => metric === 'weight')).toMatchObject({ kind: 'record', previous: 10, value: 12, group: { side: 'right' } });
    expect(records[1]!.records.filter(({ metric }) => metric === 'weight').map(({ group }) => group.side)).toEqual(['left', 'right']);
    expect(records[2]!.records.find(({ metric }) => metric === 'weight')?.group.side).toBeUndefined();
    expect(recentWorkoutPerformance([sides], exerciseId).sessions).toEqual([]);
    const planDraft: PlanWorkoutDraft = {
      ...enabled, source: 'plan', planId: 'plan', planSessionId: 'unit', cycleNumber: 1,
      exercises: [{ ...enabled.exercises[0]!, planExerciseId: 'action', prescriptionTargets: { repMin: 8, repMax: 10 } }],
    };
    expect(canApplyWorkoutTarget(planDraft, planDraft.exercises[0]!, setId)).toBe(false);
  });
});
