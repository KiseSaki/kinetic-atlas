import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup, summarizeBackup } from '@/services/backup-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { summarizeWorkoutLog } from '@/services/training-cycle-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import type { PlanWorkoutLog, WorkoutDraft, WorkoutLogRevision, WorkoutSetDraft } from '@/types/training';

const start = '2026-03-01T10:00:00.000Z';
const end = '2026-03-01T11:00:00.000Z';
const fixtureKey = 'fixture';
const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
const plainSets: WorkoutSetDraft[] = [
  { id: 'group-0', type: 'working', weightKg: 60, reps: 8, confirmedAt: end },
  { id: 'group-1', type: 'timed', durationSeconds: 35, confirmedAt: end },
  { id: 'group-2', type: 'warmup', weightKg: 20, reps: 10, confirmedAt: end },
];
const ratedSets: WorkoutSetDraft[] = [
  { ...plainSets[0]!, effort: { unit: 'rir', value: 0 } },
  { ...plainSets[1]!, effort: { unit: 'rpe', value: 8.5 } },
  plainSets[2]!,
];

function fixture(sets: WorkoutSetDraft[] = plainSets): PersistedUserState {
  const exercise = { planExerciseId: 'plan-row-1', exerciseInstanceId: 'workout-row-1', exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench press' };
  const log: PlanWorkoutLog = {
    id: 'history', source: 'plan', sourceDraftId: 'settled-draft', planId: 'plan-1', planNameSnapshot: '合成训练', planSessionId: 'session-1',
    sessionNameSnapshot: '第 1 练', sessionOrderSnapshot: 0, cycleNumber: 1, completedCycle: false,
    localDate: '2026-03-01', startedAt: start, completedAt: end,
    exercises: [{ ...exercise, completed: true, setModel: 'confirmed', plannedSetCount: 3, sets }],
  };
  const draft: WorkoutDraft = {
    id: 'ongoing-draft', source: 'plan', planId: 'plan-1', planSessionId: 'session-1', cycleNumber: 2, startedAt: start, updatedAt: end,
    exercises: [{ ...exercise, plannedSetCount: 3, nextSetSequence: 3, sets: sets.map((set) => ({ ...set, id: `draft-${set.id}` })) }],
  };
  return { ...migratePersistedState({}), activeWorkout: draft, workoutLogs: [log] };
}

function memoryDisk(raw: string) {
  const values = new Map([[fixtureKey, raw]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, data: string) => { values.set(key, data); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

const revision: WorkoutLogRevision = {
  id: 'effort-edit', logId: 'history', parentId: null, createdAt: end,
  changes: { sets: [
    { exerciseKey: 'instance:workout-row-1', setId: 'group-0', effort: { unit: 'rpe', value: 9.5 } },
    { exerciseKey: 'instance:workout-row-1', setId: 'group-1', effort: null },
  ] },
};

describe('逐组难度的 v21 持久数据', () => {
  it('v20 迁移两次仍留空，v21 有值的草稿和日志重启后保持 RIR 0 与 RPE 半步', async () => {
    const before = fixture();
    const disk = memoryDisk(JSON.stringify({ version: 20, state: before }));
    const adapter = createUserStateStorage(disk);
    const migrated = (await adapter.getItem(fixtureKey))!.state;
    expect(migrated).toEqual(before);
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(before);
    const recovery = JSON.parse(disk.getItem(`${fixtureKey}-before-v${USER_STATE_VERSION}`)!);
    expect(recovery).toMatchObject({ version: 20, state: { activeWorkout: before.activeWorkout, workoutLogs: before.workoutLogs } });

    const after = fixture(ratedSets);
    await adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state: after });
    expect(await createUserStateStorage(disk).getItem(fixtureKey)).toEqual({ version: USER_STATE_VERSION, state: after });
  });

  it('离线 JSON 恢复保留原评分和清空修订，生效分数变化不改实际表现', () => {
    const state = { ...fixture(ratedSets), workoutLogRevisions: [revision] };
    const backup = parseBackup(exportBackup(state, end));
    expect(backup).toMatchObject({ stateVersion: USER_STATE_VERSION, backupVersion: 1, data: state });
    expect(summarizeBackup(backup)).toMatchObject({ revisions: 1, revisionDiagnostics: 0 });
    const projected = resolveWorkoutLogHistory(backup.data.workoutLogs, backup.data.workoutLogRevisions);
    const original = backup.data.workoutLogs[0]!;
    const effective = projected.logs[0]!;
    expect(original.exercises[0]!.sets).toEqual(ratedSets);
    expect(effective.exercises[0]!.sets?.map(({ effort }) => effort)).toEqual([{ unit: 'rpe', value: 9.5 }, undefined, undefined]);
    expect(summarizeWorkoutLog(effective)).toEqual(summarizeWorkoutLog(original));
  });

  it('模拟 WebDAV 合并保留原始组、评分修订与活动草稿，重复合并无重复', async () => {
    const local = fixture(ratedSets);
    const remote = { ...local, activeWorkout: null, workoutLogRevisions: [revision] };
    let raw = exportBackup(remote, end);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') raw = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => raw };
    };
    const first = await applyMergeSync(local, config, end, fetchImpl);
    const second = await applyMergeSync(first.merged, config, end, fetchImpl);
    expect(second.merged).toEqual(first.merged);
    expect(await downloadBackup(config, fetchImpl)).toMatchObject({
      backup: { activeWorkout: local.activeWorkout, workoutLogs: local.workoutLogs, workoutLogRevisions: [revision] },
      summary: { logs: 1, revisions: 1, revisionDiagnostics: 0 },
    });
  });

  it('非法原始评分阻止本机覆盖和远端合并，失败保留已有字节', async () => {
    const state = fixture(ratedSets);
    const corruptDraft = {
      ...state.activeWorkout!,
      exercises: state.activeWorkout!.exercises.map((exercise) => ({ ...exercise, sets: [{ ...exercise.sets[0], effort: null }] })),
    };
    const raw = JSON.stringify({ version: USER_STATE_VERSION, state: { ...state, activeWorkout: corruptDraft } });
    const disk = memoryDisk(raw);
    const adapter = createUserStateStorage(disk);
    await expect(adapter.getItem(fixtureKey)).rejects.toThrow('训练草稿中的组格式无效');
    await expect(adapter.setItem(fixtureKey, { version: USER_STATE_VERSION, state })).rejects.toThrow('请先完成恢复');
    expect(disk.getItem(fixtureKey)).toBe(raw);

    const remote = JSON.parse(exportBackup(state, end));
    remote.data.workoutLogs[0].exercises[0].sets[1].effort.value = 8.25;
    const fetchImpl = vi.fn<FetchLike>(async () => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(remote) }));
    await expect(applyMergeSync(state, config, end, fetchImpl)).rejects.toThrow('训练历史记录格式无效');
    expect(fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
  });
});
