import { describe, expect, it } from 'vitest';
import { applyWorkoutExerciseSetCommand, workoutSetReuse } from '@/services/training-cycle-service';
import { applyWorkoutSetReuseToDraft, currentWorkoutFocus, nextWorkoutFocusAfterConfirmation } from '@/services/workout-focus-service';
import type { WorkoutDraftExercise, WorkoutExerciseSetCommand, WorkoutSetDraft } from '@/types/training';

const confirmedAt = '2026-11-10T09:20:00.000Z';

function exercise(id: string, sets: WorkoutSetDraft[], finish?: WorkoutDraftExercise['finish']): WorkoutDraftExercise {
  return {
    exerciseInstanceId: id, planExerciseId: id, exerciseId: id, chineseNameSnapshot: id, englishNameSnapshot: id,
    plannedSetCount: sets.length, nextSetSequence: sets.length, sets, ...(finish ? { finish } : {}),
  };
}

describe('专注训练定位', () => {
  it('沿用按展示顺序找最近同型组，同值时不越过它，热身、递减和未做组互不补位', () => {
    const row = exercise('bench', [
      { id: 'a', type: 'working', confirmedAt, reps: 8, weightKg: 62.5 },
      { id: 'b', type: 'working', confirmedAt, reps: 8, weightKg: 60 },
      { id: 'warmup', type: 'warmup', confirmedAt, reps: 15, weightKg: 20 },
      { id: 'drop', type: 'drop', confirmedAt, reps: 6, weightKg: 40 },
      { id: 'c', type: 'working', reps: 8, weightKg: 60 },
    ]);
    expect(workoutSetReuse(row, 'c')).toBeUndefined();
    const scope = { draftId: 'draft', exerciseInstanceId: 'bench' };
    const reordered = applyWorkoutExerciseSetCommand({ ...row, ...scope },
      { ...scope, kind: 'reorder', setIds: ['b', 'a', 'warmup', 'drop', 'c'] });
    expect(reordered.status).toBe('changed');
    const moved = { ...row, sets: reordered.state.sets };
    expect(workoutSetReuse(moved, 'c')).toMatchObject({ sourceNumber: 2, sourceSetId: 'a', values: { reps: 8, weightKg: 62.5 } });
    expect(workoutSetReuse(moved, 'b')).toBeUndefined();
    expect(workoutSetReuse({ ...moved, finish: 'partial' }, 'c')).toBeUndefined();
    expect(workoutSetReuse({ ...moved, sets: [{ id: 'd', type: 'working', reps: 8 }, row.sets[4]!] }, 'c')).toBeUndefined();
  });

  it('计时只用秒数，明确零重量可用，旧组缺失的重量或次数不清掉已有输入', () => {
    const scope = { draftId: 'draft', exerciseInstanceId: 'row' };
    for (const [source, target, values] of [
      [{ type: 'timed', durationSeconds: 45 }, { type: 'timed', durationSeconds: 30 }, { durationSeconds: 45 }],
      [{ type: 'working', reps: 8, weightKg: 0 }, { type: 'working', reps: 8 }, { reps: 8, weightKg: 0 }],
      [{ type: 'drop', reps: 10 }, { type: 'drop', reps: 6, weightKg: 20 }, { reps: 10 }],
      [{ type: 'working', weightKg: 37.5, confirmedFromLegacy: true }, { type: 'working', reps: 8 }, { weightKg: 37.5 }],
    ] as const) {
      const row = exercise('row', [{ ...source, id: 'first', confirmedAt }, { ...target, id: 'next' }]);
      const proposal = workoutSetReuse(row, 'next')!;
      expect(proposal.values).toEqual(values);
      const result = applyWorkoutSetReuseToDraft({
        id: 'draft', source: 'free', startedAt: confirmedAt, updatedAt: confirmedAt, exercises: [row],
      }, scope, proposal, confirmedAt);
      if (result.status !== 'changed') throw new Error('沿用数值失败');
      expect(result.draft.exercises[0]!.sets[1]).toEqual({ ...target, id: 'next', ...values });
      expect(currentWorkoutFocus(result.draft.exercises)?.setId).toBe('next');
      expect(workoutSetReuse(result.draft.exercises[0]!, 'next')).toBeUndefined();
    }
  });

  it('按原组顺序定位热身、正式和计时，三次确认分别推进到下一组、下一动作和结束', () => {
    const exercises = [
      exercise('first', [{ id: 'warmup', type: 'warmup', reps: 6 }, { id: 'working', type: 'working', reps: 10 }]),
      exercise('second', [{ id: 'timed', type: 'timed', durationSeconds: 30 }]),
    ];
    for (const [index, setId, expected] of [[0, 'warmup', 'working'], [0, 'working', 'timed'], [1, 'timed', undefined]] as const) {
      const current = currentWorkoutFocus(exercises);
      const prior = exercises[index]!;
      const scope = { draftId: 'draft', exerciseInstanceId: prior.exerciseInstanceId };
      expect(current?.setId).toBe(setId);
      const command = { ...scope, kind: 'confirm', setId, confirmedAt } as const;
      const result = applyWorkoutExerciseSetCommand({ ...prior, ...scope }, command);
      expect(result.status).toBe('changed');
      if (result.status !== 'changed') throw new Error('未能确认已预填组');
      exercises[index] = { ...prior, sets: [...result.state.sets] };
      expect(nextWorkoutFocusAfterConfirmation(current, null, command, exercises)?.setId).toBe(expected);
    }
    expect(currentWorkoutFocus(exercises)).toBeNull();
  });

  it('跳过部分结束和跳过的动作，恢复时目标保留组号', () => {
    const exercises = [
      exercise('partial', [{ id: 'one', type: 'working', reps: 10, confirmedAt }, { id: 'two', type: 'working', reps: 12 }], 'partial'),
      exercise('skipped', [{ id: 'three', type: 'working', reps: 4 }], 'skipped'),
      exercise('current', [{ id: 'four', type: 'working', reps: 4, confirmedAt }, { id: 'five', type: 'drop', reps: 4 }]),
    ];
    expect(currentWorkoutFocus(exercises)).toEqual({ exerciseInstanceId: 'current', setId: 'five', setNumber: 2 });
  });

  it('回看、撤销、非当前组或重复确认均不触发自动定位', () => {
    const main = exercise('first', [{ id: 'a', type: 'working', reps: 10 }, { id: 'b', type: 'working', reps: 10 }]);
    const current = currentWorkoutFocus([main]);
    const confirm = { draftId: 'draft', exerciseInstanceId: 'first', kind: 'confirm', setId: 'a', confirmedAt } as const;
    const updated = [exercise('first', [{ id: 'a', type: 'working', reps: 10, confirmedAt }, { id: 'b', type: 'working', reps: 10 }])];
    const undo: WorkoutExerciseSetCommand = { draftId: 'draft', exerciseInstanceId: 'first', kind: 'undo', setId: 'a' };
    expect(nextWorkoutFocusAfterConfirmation(current, 'second', confirm, updated)).toBeNull();
    expect(nextWorkoutFocusAfterConfirmation(current, null, undo, updated)).toBeNull();
    expect(nextWorkoutFocusAfterConfirmation(current, null, { ...confirm, setId: 'b' }, updated)).toBeNull();
    expect(nextWorkoutFocusAfterConfirmation(current, null, confirm, [main])).toBeNull();
  });
});
