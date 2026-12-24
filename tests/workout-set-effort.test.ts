import { describe, expect, it } from 'vitest';
import { createManualWorkoutLog } from '@/services/manual-workout-service';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import {
  applyWorkoutDraftSetCommand, createFreeWorkoutLog, createWorkoutExerciseSetState, recallLastSets, reviewWorkoutDraftCompletion,
} from '@/services/training-cycle-service';
import { previewWorkoutCombination } from '@/services/workout-combination-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { formatWorkoutSetEffort, isWorkoutSetEffort, parseWorkoutSetEffort } from '@/services/workout-set-effort';
import type { FreeWorkoutDraft, WorkoutExerciseSetCommand, WorkoutSetEffort } from '@/types/training';

const date = '2026-09-10';
const now = `${date}T10:00:00.000Z`;
const effort: WorkoutSetEffort = { unit: 'rir', value: 0 };
const scope = { draftId: 'draft-effort', exerciseInstanceId: 'effort-press' };

function twoGroups(): FreeWorkoutDraft {
  const { sets, plannedSetCount, nextSetSequence } = createWorkoutExerciseSetState(scope, { sets: 2, repMin: 8 });
  return {
    id: scope.draftId, source: 'free', startedAt: now, updatedAt: now,
    exercises: [{ exerciseId: '0289', exerciseInstanceId: scope.exerciseInstanceId, chineseNameSnapshot: '哑铃卧推',
      englishNameSnapshot: 'Dumbbell Bench Press', sets: [...sets], plannedSetCount, nextSetSequence }],
  };
}

function change(draft: FreeWorkoutDraft, command: WorkoutExerciseSetCommand): FreeWorkoutDraft {
  const result = applyWorkoutDraftSetCommand(draft, command, now, 45);
  if (result.status !== 'changed' || result.draft.source !== 'free') throw new Error('测试组未变更。');
  return result.draft;
}

function completedLog() {
  const draft = twoGroups();
  const [first, second] = draft.exercises[0]!.sets;
  let applied = change(draft, { ...scope, kind: 'confirm', setId: first!.id, confirmedAt: now, patch: { weightKg: 20, effort } });
  applied = change(applied, { ...scope, kind: 'confirm', setId: second!.id, confirmedAt: now, patch: { weightKg: 20 } });
  return createFreeWorkoutLog(applied, now, date);
}

describe('每组主观强度', () => {
  it('区分空白和 RIR 0，校验半步、整数精度和单一明确单位', () => {
    expect(parseWorkoutSetEffort('', 'rir')).toEqual({ kind: 'empty' });
    expect(parseWorkoutSetEffort('０', 'rir')).toEqual({ kind: 'value', effort });
    expect(parseWorkoutSetEffort('９，５０', 'rpe')).toEqual({ kind: 'value', effort: { unit: 'rpe', value: 9.5 } });
    expect(formatWorkoutSetEffort(effort)).toBe('RIR 0');
    expect(formatWorkoutSetEffort({ unit: 'rpe', value: 9.5 })).toBe('RPE 9.5');
    for (const [text, unit] of [
      ['0', 'rpe'], ['10.5', 'rpe'], ['7.2', 'rpe'], ['8.5000000000000001', 'rpe'], ['7.', 'rpe'],
      ['-1', 'rir'], ['0.5', 'rir'], ['1e2', 'rir'], ['9007199254740993', 'rir'],
    ] as const) expect(parseWorkoutSetEffort(text, unit).kind).toBe('invalid');
    expect(isWorkoutSetEffort({ ...effort, alternateUnit: 'rpe' })).toBe(false);
    expect(isWorkoutSetEffort({ unit: 'rir', value: Infinity })).toBe(false);
  });

  it('确认、撤销、纯评分编辑和清空相互独立，其他组仍可一击确认', () => {
    const draft = twoGroups();
    const [first, second] = draft.exercises[0]!.sets;
    let next = change(draft, { ...scope, kind: 'edit', setId: first!.id, patch: { effort } });
    expect(reviewWorkoutDraftCompletion(next, { references: new Map() })).toMatchObject({ canComplete: false, confirmedSetCount: 0 });
    expect(applyWorkoutDraftSetCommand(next, { ...scope, kind: 'edit', setId: second!.id, patch: { effort: { unit: 'rpe', value: 8.2 } } }, now))
      .toMatchObject({ status: 'blocked', message: expect.stringContaining('半步') });
    next = change(next, { ...scope, kind: 'confirm', setId: first!.id, confirmedAt: now, patch: { weightKg: 20 } });
    expect(next.exercises[0]!.sets[0]).toMatchObject({ confirmedAt: now, effort, weightKg: 20 });
    const rest = next.rest;
    const edited = change(next, { ...scope, kind: 'edit', setId: first!.id, patch: { effort: { unit: 'rpe', value: 8.5 } } });
    expect(edited.rest).toBe(rest);
    expect(edited.exercises[0]!.sets[0]).toMatchObject({ confirmedAt: now, weightKg: 20, effort: { unit: 'rpe', value: 8.5 } });
    expect(applyWorkoutDraftSetCommand(edited, { ...scope, kind: 'edit', setId: first!.id, patch: { weightKg: 50, effort: null } }, now).status)
      .toBe('blocked');
    const undo = change(edited, { ...scope, kind: 'undo', setId: first!.id });
    expect(undo.exercises[0]!.sets[0]).toMatchObject({ effort: { unit: 'rpe', value: 8.5 } });
    expect(undo.exercises[0]!.sets[0]).not.toHaveProperty('confirmedAt');
    const cleared = change(undo, { ...scope, kind: 'edit', setId: first!.id, patch: { effort: null } });
    expect(cleared.exercises[0]!.sets[0]).not.toHaveProperty('effort');
    const final = change(cleared, { ...scope, kind: 'confirm', setId: second!.id, confirmedAt: now, patch: { weightKg: 20 } });
    expect(final.exercises[0]!.sets[1]).not.toHaveProperty('effort');
  });

  it('结算及更正保留原单位，参考和组合不带入，训练量与纪录不依赖评分', () => {
    const log = completedLog();
    const first = log.exercises[0]!.sets![0]!;
    expect(first.effort).toEqual(effort);
    expect(log.exercises[0]!.sets![1]).not.toHaveProperty('effort');
    expect(createWorkoutExerciseSetState(scope, { sets: 1, repMin: 8 }, [first]).sets[0]).not.toHaveProperty('effort');
    expect(recallLastSets({ sets: [first] }, 1, [])[0]).not.toHaveProperty('effort');
    expect(previewWorkoutCombination(log)[0]?.sets).toEqual([{ type: 'working', reps: 8 }, { type: 'working', reps: 8 }]);
    const before = resolveWorkoutLogHistory([log], []).byLog.get(log.id);
    const row = { exerciseKey: `instance:${scope.exerciseInstanceId}`, setId: first.id };
    const request = { kind: 'edit', logId: log.id, expectedHeadId: null, changes: { sets: [{ ...row, weightKg: 22.5 }] } } as const;
    const weight = prepareWorkoutLogRevision(before, { ...request, changes: { sets: [...request.changes.sets] } }, 'correct-weight', now);
    if (weight.status !== 'ready') throw new Error(weight.message);
    const corrected = resolveWorkoutLogHistory([log], [weight.revision]);
    expect(corrected.logs[0]!.exercises[0]!.sets![0]).toMatchObject({ effort, weightKg: 22.5 });

    const clear = prepareWorkoutLogRevision(corrected.byLog.get(log.id), {
      kind: 'edit', logId: log.id, expectedHeadId: weight.revision.id, changes: { sets: [{ ...row, effort: null }] },
    }, 'clear-effort', now);
    if (clear.status !== 'ready') throw new Error(clear.message);
    const cleared = resolveWorkoutLogHistory([log], [weight.revision, clear.revision]);
    expect(cleared.logs[0]!.exercises[0]!.sets![0]).not.toHaveProperty('effort');
    expect(computeTrainingVolume(cleared.logs)).toEqual(computeTrainingVolume(corrected.logs));
    expect(workoutPersonalRecords(cleared.logs)).toEqual(workoutPersonalRecords(corrected.logs));
    const undo = prepareWorkoutLogRevision(cleared.byLog.get(log.id), {
      kind: 'undo', logId: log.id, expectedHeadId: clear.revision.id,
    }, 'restore-zero', now);
    if (undo.status !== 'ready') throw new Error(undo.message);
    expect(resolveWorkoutLogHistory([log], [undo.revision, clear.revision, weight.revision]).logs).toEqual(corrected.logs);
  });

  it('补录计时组保留评分，但不复制草稿确认时间', () => {
    const draft = twoGroups();
    const [first] = draft.exercises[0]!.sets;
    const timed = change(draft, { ...scope, kind: 'edit', setId: first!.id, patch: { type: 'timed', durationSeconds: 35, effort } });
    const confirmed = change(timed, { ...scope, kind: 'confirm', setId: first!.id, confirmedAt: now });
    const result = createManualWorkoutLog({ entryId: 'event-effort-fixture', localDate: date, exercises: confirmed.exercises, nextExerciseSequence: 1 }, new Date(now));
    if (result.status !== 'ready') throw new Error(result.message);
    expect(result.log.exercises[0]!.sets).toEqual([{ id: first!.id, type: 'timed', durationSeconds: 35, effort }]);
  });
});
