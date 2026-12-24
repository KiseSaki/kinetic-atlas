import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workoutPersonalRecords } from '@/services/personal-record-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import {
  applyWorkoutDraftSetCommand, createWorkoutDraftExercises, isGeneratedWarmupSet, workoutSetSequence,
} from '@/services/training-cycle-service';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import {
  applyWorkoutWarmupsToDraft, canGenerateWorkoutWarmups, previewWorkoutWarmups, workoutWarmupReplacementCount,
} from '@/services/workout-warmup-service';
import { useUserStore } from '@/stores/user-store';
import type { PlanSession, PlanWorkoutDraft, WorkoutExerciseSetScope } from '@/types/training';

let persisted: string | null = null;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => persisted,
    setItem: async (_key: string, value: string) => { persisted = value; },
    removeItem: async () => { persisted = null; },
  },
}));

const now = '2026-12-22T10:00:00.000Z';
const input = { targetWeightKg: 100, incrementKg: 2.5, stages: [{ percentage: 50, reps: 5 }, { percentage: 25, reps: 8 }] };
const read = useUserStore.getState;

beforeEach(async () => {
  persisted = null;
  await useUserStore.persist.rehydrate();
  await useUserStore.setState(useUserStore.getInitialState());
});

describe('热身组辅助', () => {
  it('依据用户输入向下按步进舍入并保留原计算值，拒绝整份无效预览', () => {
    expect(previewWorkoutWarmups(input)).toMatchObject({ status: 'ready', rows: [
      { percentage: 50, reps: 5, unroundedWeightKg: 50, weightKg: 50, rounded: false },
      { percentage: 25, reps: 8, unroundedWeightKg: 25, weightKg: 25, rounded: false },
    ] });
    expect(previewWorkoutWarmups({ targetWeightKg: 17.5, incrementKg: 2.5, stages: [{ percentage: 75, reps: 6 }] }))
      .toMatchObject({ status: 'ready', rows: [{ unroundedWeightKg: 13.125, weightKg: 12.5, rounded: true }] });
    expect(previewWorkoutWarmups({ targetWeightKg: 0.3, incrementKg: 0.1, stages: [{ percentage: 100, reps: 1 }] }))
      .toMatchObject({ status: 'ready', rows: [{ weightKg: 0.3, rounded: false }] });
    for (const invalid of [
      { ...input, targetWeightKg: 0 }, { ...input, incrementKg: Infinity }, { ...input, stages: [] },
      { ...input, stages: [input.stages[0]!, { percentage: 101, reps: 5 }] },
      { ...input, stages: [input.stages[0]!, { percentage: 10, reps: 0 }] },
      { ...input, stages: [input.stages[0]!, { percentage: 1, reps: 1 }] },
    ]) expect(previewWorkoutWarmups(invalid)).toMatchObject({ status: 'blocked' });
  });

  it('预览只读，提交一次校验并重建未确认生成行，手写和已确认保留', async () => {
    expect(read().startFreeWorkout().status).toBe('started');
    const draftId = read().activeWorkout!.id;
    expect(read().addWorkoutExercise(draftId, 0, '0289').status).toBe('changed');
    const action = () => read().activeWorkout!.exercises[0]!;
    const scope: WorkoutExerciseSetScope = { draftId, exerciseInstanceId: action().exerciseInstanceId };
    const formalId = action().sets[0]!.id;
    expect(canGenerateWorkoutWarmups(action())).toBe(true);
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'add', sequence: 1, type: 'warmup' }).status).toBe('changed');
    const manualId = action().sets[1]!.id;
    const original = action();
    expect(previewWorkoutWarmups(input).status).toBe('ready');
    expect(action()).toBe(original);
    const badInput = { ...input, stages: [...input.stages, { percentage: 25, reps: -1 }] };
    expect(read().applyWorkoutWarmups(scope, original, badInput).status).toBe('blocked');
    expect(action()).toBe(original);
    expect(read().applyWorkoutWarmups(scope, original, input).status).toBe('changed');
    const [first, second, formal, manual] = action().sets;
    expect(first).toMatchObject({ type: 'warmup', reps: 5, weightKg: 50 });
    expect(first).not.toHaveProperty('confirmedAt');
    expect(isGeneratedWarmupSet(scope, first!.id)).toBe(true);
    expect(workoutSetSequence(scope, first!.id)).toBe(2);
    expect(formal!.id).toBe(formalId);
    expect(manual!.id).toBe(manualId);
    expect(read().applyWorkoutWarmups(scope, original, input).status).toBe('blocked');
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'confirm', setId: first!.id, confirmedAt: now }).status).toBe('changed');

    // 重新读取后仍能识别原草稿中的生成来源，旧组序号不回收。
    await useUserStore.setState({ activeWorkout: read().activeWorkout });
    await useUserStore.persist.rehydrate();
    expect(workoutWarmupReplacementCount(scope, action())).toBe(1);
    expect(read().applyWorkoutWarmups(scope, action(), { ...input, stages: [{ percentage: 75, reps: 3 }] }).status).toBe('changed');
    expect(action().sets.map(({ id }) => id)).toEqual([first!.id, action().sets[1]!.id, formalId, manualId]);
    expect(action().sets.some(({ id }) => id === second!.id)).toBe(false);
    expect(workoutSetSequence(scope, action().sets[1]!.id)).toBe(4);
    expect(action().sets[1]).toMatchObject({ weightKg: 75, reps: 3 });

    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'confirm', setId: formalId, confirmedAt: now, patch: { weightKg: 100, reps: 5 } }).status).toBe('changed');
    const result = await read().completeWorkout({ draftId, reviewedDraft: read().activeWorkout! });
    expect(result.status).toBe('completed');
    const log = read().workoutLogs[0]!;
    expect(log.exercises[0]?.sets).toEqual([expect.objectContaining({ id: first!.id, type: 'warmup' }), expect.objectContaining({ id: formalId, type: 'working' })]);
    expect(computeTrainingVolume([log])).toEqual({ totalSets: 1, totalVolumeKg: 500 });
    expect(workoutPersonalRecords([log])[0]?.sessions[0]?.records.every(({ group }) => group.setId === formalId)).toBe(true);
  });

  it('生成热身不改正式组身份和超级组轮次，完成热身不启动轮间休息', () => {
    const session: PlanSession = {
      id: 'unit', name: '一练', order: 0,
      exercises: ['a', 'b'].map((id, order) => ({ id, order, exerciseId: order === 0 ? '0289' : '0292', prescription: { sets: 2, repMin: 8 } })),
      supersets: [{ exerciseIds: ['a', 'b'], restSeconds: 45 }],
    };
    const exercises = createWorkoutDraftExercises('plan-draft', session, (id) => ({ chineseName: id, englishName: id }), new Map());
    const draft: PlanWorkoutDraft = {
      id: 'plan-draft', startedAt: now, updatedAt: now, source: 'plan', planId: 'plan', planSessionId: session.id, cycleNumber: 1,
      exercises, supersets: session.supersets!,
    };
    const action = exercises[0]!;
    const scope = { draftId: draft.id, exerciseInstanceId: action.exerciseInstanceId };
    const result = applyWorkoutWarmupsToDraft(draft, scope, action, { ...input, stages: [input.stages[0]!] }, now);
    if (result.status !== 'changed' || result.draft.source !== 'plan') throw new Error('热身组未能添加。');
    expect(result.draft.exercises[0]!.sets.slice(1)).toEqual(action.sets);
    expect(result.draft.exercises[0]!.sets[0]).not.toHaveProperty('supersetRound');
    const warmup = currentWorkoutFocus(result.draft.exercises, result.draft.supersets);
    expect(warmup?.setId).toBe(result.draft.exercises[0]!.sets[0]!.id);
    expect(warmup?.superset).toBeUndefined();
    const confirmed = applyWorkoutDraftSetCommand(result.draft, { ...scope, kind: 'confirm', setId: warmup!.setId, confirmedAt: now }, now);
    if (confirmed.status !== 'changed' || confirmed.draft.source !== 'plan') throw new Error('热身组未能确认。');
    expect(confirmed.draft.rest).toBeUndefined();
    expect(currentWorkoutFocus(confirmed.draft.exercises, confirmed.draft.supersets)).toMatchObject({ setId: action.sets[0]!.id, superset: { round: 1 } });
  });
});
