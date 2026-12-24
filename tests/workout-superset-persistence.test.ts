import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { projectWorkoutDraftForCompletion } from '@/services/training-cycle-service';
import { adjustedWorkoutExerciseId } from '@/services/workout-adjustment-service';
import { pendingWorkoutSupersetSteps, workoutSupersetRestSeconds } from '@/services/workout-superset-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import type { PlanWorkoutDraft, TrainingPlan, WorkoutDraftExercise, WorkoutSetDraft } from '@/types/training';

const start = '2026-03-01T10:00:00.000Z';
const now = '2026-03-01T10:15:00.000Z';
const fixtureKey = 'fixture';
const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
const rowA = 'row-a-0';
const rowB = 'row-b-0';
const draftGroup = { exerciseIds: [rowA, rowB], restSeconds: 45 };

const legacyPlan: TrainingPlan = {
  id: 'fixture-plan', name: '三分化', splitCount: 3, currentSessionIndex: 0, cycleNumber: 3, createdAt: start, updatedAt: start,
  sessions: Array.from({ length: 3 }, (_, index) => ({
    id: `unit-${index}`, name: `第 ${index + 1} 练`, order: index,
    exercises: [
      { id: `row-a-${index}`, order: 0, exerciseId: '0025', prescription: { sets: 3, repMin: 8, repMax: 12 } },
      { id: `row-b-${index}`, order: 1, exerciseId: '0662', prescription: { sets: 2, repMin: 8, repMax: 12 } },
    ],
  })),
};

function draftExercise(planExerciseId: string, exerciseInstanceId: string, exerciseId: string, sets: WorkoutSetDraft[]): WorkoutDraftExercise {
  return {
    planExerciseId, exerciseInstanceId, exerciseId, sets, plannedSetCount: sets.length, nextSetSequence: sets.length,
    chineseNameSnapshot: '合成动作', englishNameSnapshot: 'Fixture exercise',
  };
}

const originalDraft: PlanWorkoutDraft = {
  id: 'live-draft', source: 'plan', planId: legacyPlan.id, planSessionId: 'unit-0', cycleNumber: 3, startedAt: start, updatedAt: start,
  exercises: [draftExercise(rowA, 'draft-a', '0025', [{ id: 'a1', type: 'working', reps: 8, effort: { unit: 'rir', value: 0 } }]),
    draftExercise(rowB, 'draft-b', '0662', [{ id: 'b1', type: 'working', reps: 10 }])],
};

function previousState(): PersistedUserState {
  return { ...migratePersistedState({}), plans: [legacyPlan], activePlanId: legacyPlan.id, activeWorkout: originalDraft };
}

function currentState(): PersistedUserState {
  const plan = {
    ...legacyPlan, updatedAt: now,
    sessions: legacyPlan.sessions.map((unit, index) => index === 0 ? { ...unit, supersets: [{ ...draftGroup, restSeconds: 60 }] } : unit),
  };
  const replacement = draftExercise(rowA, adjustedWorkoutExerciseId(0), '0043', [
    { id: 'a2', type: 'working', reps: 8, supersetRound: 1 }, { id: 'a3', type: 'working', reps: 8, supersetRound: 2 },
  ]);
  const draft: PlanWorkoutDraft = {
    ...originalDraft, updatedAt: now, nextExerciseSequence: 1, supersets: [draftGroup], restSeconds: 20,
    exercises: [
      draftExercise(rowA, 'draft-a', '0025', [{ id: 'a1', type: 'working', reps: 8, weightKg: 35, confirmedAt: now, supersetRound: 0 }]),
      { ...replacement, source: { kind: 'replacement', originalExerciseId: '0025' } },
      draftExercise(rowB, 'draft-b', '0662', [
        { id: 'b1', type: 'working', reps: 10, weightKg: 20, confirmedAt: now, supersetRound: 0 },
        { id: 'b2', type: 'working', reps: 10, supersetRound: 1 },
      ]),
    ],
    rest: { id: 'round-break', startedAt: now, targetSeconds: 45, addedSeconds: 0, planExerciseId: rowB, exerciseInstanceId: 'draft-b', sourceSetId: 'b1' },
  };
  return { ...previousState(), plans: [plan], activeWorkout: draft };
}

function memoryDisk(raw: string) {
  const values = new Map([[fixtureKey, raw]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, data: string) => { values.set(key, data); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe('训练超级组的 v23 持久化', () => {
  it('v22 两次迁移保留旧普通单元，v23 重启按在途快照继续临时拆段与轮休', async () => {
    const old = previousState();
    const disk = memoryDisk(JSON.stringify({ version: 22, state: old }));
    const adapter = createUserStateStorage(disk);
    const migrated = (await adapter.getItem(fixtureKey))!.state;
    expect(migrated).toEqual(old);
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(old);
    const recovery = JSON.parse(disk.getItem(`${fixtureKey}-before-v${USER_STATE_VERSION}`)!);
    expect(recovery).toMatchObject({ version: 22, state: { plans: old.plans, activeWorkout: originalDraft } });
    expect(recovery.state.plans[0].sessions[0]).not.toHaveProperty('supersets');
    expect(recovery.state.activeWorkout).not.toHaveProperty('supersets');

    const state = currentState();
    await adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state });
    const restarted = (await createUserStateStorage(disk).getItem(fixtureKey))!.state;
    const { activeWorkout: draft } = restarted;
    expect(restarted).toEqual(state);
    if (draft?.source !== 'plan') throw new Error('测试计划草稿未恢复');
    expect(pendingWorkoutSupersetSteps(draft.exercises, draft.supersets![0]!).map(({ set }) => set.id)).toEqual(['a2', 'b2', 'a3']);
    expect(workoutSupersetRestSeconds(draft, 'draft-b', 'b1')).toBe(45);
    const historySet = projectWorkoutDraftForCompletion(draft).exercises[0]?.sets?.[0];
    expect(historySet).toMatchObject({ id: 'a1', reps: 8, weightKg: 35 });
    expect(historySet).not.toHaveProperty('supersetRound');
  });

  it('JSON 与模拟远端重复合并保留计划组、当前草稿快照及休息', async () => {
    const local = currentState();
    const remote = { ...previousState(), activeWorkout: null };
    const backup = parseBackup(exportBackup(local, now));
    expect(backup).toMatchObject({ backupVersion: 1, stateVersion: USER_STATE_VERSION, data: local });

    let raw = exportBackup(remote, now);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') raw = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => raw };
    };
    const first = await applyMergeSync(local, config, now, fetchImpl);
    const repeated = await applyMergeSync(local, config, now, fetchImpl);
    expect(repeated.merged).toEqual(first.merged);
    expect((await downloadBackup(config, fetchImpl)).backup).toMatchObject({ plans: local.plans, activeWorkout: local.activeWorkout });
  });

  it('拒绝拆段轮号重复、轮次漏写及计划非法引用，避免覆盖原数据', async () => {
    const state = currentState();
    const draft = state.activeWorkout!;
    const invalidRounds = [0, undefined];
    for (const round of invalidRounds) {
      const invalid = { ...state, activeWorkout: { ...draft, exercises: draft.exercises.map((exercise, index) => index === 1
        ? { ...exercise, sets: exercise.sets.map((set, position) => position === 0 ? { ...set, supersetRound: round } : set) }
        : exercise) } };
      const raw = JSON.stringify({ version: USER_STATE_VERSION, state: invalid });
      const disk = memoryDisk(raw);
      const adapter = createUserStateStorage(disk);
      await expect(adapter.getItem(fixtureKey)).rejects.toThrow('训练草稿中的超级组轮次无效');
      await expect(adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state })).rejects.toThrow('请先完成恢复');
      expect(disk.getItem(fixtureKey)).toBe(raw);
    }

    const malformed = JSON.parse(exportBackup(state, now));
    malformed.data.plans[0].sessions[0].supersets[0].exerciseIds[1] = '另一个训练单元的动作';
    const raw = JSON.stringify(malformed);
    const fetchImpl = vi.fn<FetchLike>(async () => ({ status: 200, headers: { get: () => null }, text: async () => raw }));
    await expect(applyMergeSync(state, config, now, fetchImpl)).rejects.toThrow('训练计划格式无效');
    expect(fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
  });
});
