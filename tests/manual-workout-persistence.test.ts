import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup, summarizeBackup } from '@/services/backup-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import type { ManualWorkoutLog, PlanWorkoutLog, TrainingPlan, WorkoutLogRevision } from '@/types/training';

const now = '2026-01-03T00:01:00.000Z';
const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
const plan: TrainingPlan = {
  id: 'plan-1', name: '三分化', splitCount: 3,
  sessions: Array.from({ length: 3 }, (_, order) => ({
    id: `session-${order}`, name: `训练 ${order + 1}`, order,
    exercises: [{ id: `exercise-${order}`, exerciseId: '0025', order: 0, prescription: { sets: 2, repMin: 8, repMax: 10 } }],
  })),
  currentSessionIndex: 1, cycleNumber: 2, createdAt: '2025-12-30T10:00:00.000Z', updatedAt: now,
};
const prior: PlanWorkoutLog = {
  id: 'original-log', source: 'plan', sourceDraftId: 'settled-draft', planId: plan.id, planNameSnapshot: plan.name,
  planSessionId: 'session-0', sessionNameSnapshot: '训练 1', sessionOrderSnapshot: 0, cycleNumber: 2,
  completedCycle: false, localDate: '2025-12-30', startedAt: '2025-12-30T10:00:00.000Z', completedAt: '2025-12-30T11:00:00.000Z',
  exercises: [],
};
const priorRevision: WorkoutLogRevision = {
  id: 'previous-revision', logId: prior.id, parentId: null, createdAt: now,
  changes: { localDate: '2025-12-31', effectiveCompletedAt: '2025-12-31T11:00:00.000+00:00' },
};

function makeState(): PersistedUserState {
  return {
    ...migratePersistedState({}),
    plans: [plan], activePlanId: plan.id, workoutLogs: [prior], workoutLogRevisions: [priorRevision],
    activeWorkout: {
      id: 'ongoing-draft', source: 'plan', planId: plan.id, planSessionId: 'session-1', cycleNumber: 2,
      startedAt: now, updatedAt: now,
      exercises: [{
        planExerciseId: 'exercise-1', exerciseId: '0025', exerciseInstanceId: 'ongoing-exercise',
        chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press',
        plannedSetCount: 2, nextSetSequence: 2,
        sets: [{ id: 'ongoing-set-1', type: 'working', reps: 8, weightKg: 50, confirmedAt: now }, { id: 'ongoing-set-2', type: 'working' }],
      }],
    },
  };
}

function manual(entryId: string): ManualWorkoutLog {
  return {
    id: `manual-${entryId}`, entryId, source: 'manual', localDate: '2024-02-29', recordedAt: now,
    exercises: [{
      exerciseInstanceId: `${entryId}-exercise`, exerciseId: '0025', source: { kind: 'temporary' },
      chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press', completed: true, setModel: 'manual',
      sets: [{ id: `${entryId}-set`, type: 'working', weightKg: 60, reps: 8 }],
    }],
  };
}

function memoryStorage(raw: string) {
  const values = new Map([['fixture', raw]]);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

function memoryDav(initial: string) {
  let contents = initial;
  const fetchImpl = vi.fn<FetchLike>(async (_url, request) => {
    if (request.method === 'PUT') contents = request.body!;
    return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => contents };
  });
  return { fetchImpl, read: () => contents };
}

describe('补录的版本与持久化', () => {
  it('v18 两次迁移保留更正和在途计划，补录写入重启后保留实际值', async () => {
    const before = makeState();
    const legacy = { ...before, aiSettings: { ...before.aiSettings, apiKey: 'sk-fixture' } };
    const disk = memoryStorage(JSON.stringify({ version: 18, state: legacy }));
    const adapter = createUserStateStorage(disk);
    const upgraded = await adapter.getItem('fixture');
    expect(upgraded).toEqual({ version: 18, state: before });
    expect(migratePersistedState(upgraded!.state, USER_STATE_VERSION)).toEqual(before);
    expect(JSON.parse(disk.getItem(`fixture-before-v${USER_STATE_VERSION}`)!)).toMatchObject({ version: 18, state: before });
    expect(disk.getItem(`fixture-before-v${USER_STATE_VERSION}`)).not.toContain(legacy.aiSettings.apiKey);

    const after = { ...legacy, workoutLogs: [prior, manual('first')] };
    await adapter.setItem('fixture', { version: USER_STATE_VERSION, state: after });
    expect(disk.getItem('fixture')).not.toContain(legacy.aiSettings.apiKey);
    expect(await createUserStateStorage(disk).getItem('fixture')).toEqual({
      version: USER_STATE_VERSION, state: { ...after, aiSettings: before.aiSettings },
    });
  });

  it('离线 JSON 保留所选闰日、录入时刻和独立同日记录，同事件只恢复一次', () => {
    const log = manual('first');
    const other = manual('second');
    const state = { ...makeState(), workoutLogs: [prior, log, log, { ...log, id: 'alternate-log-id' }, other] };
    const backup = parseBackup(exportBackup(state, now));
    expect(backup).toMatchObject({
      backupVersion: 1, stateVersion: USER_STATE_VERSION,
      data: { ...state, workoutLogs: [prior, { ...log, id: 'alternate-log-id' }, other] },
    });
    expect(summarizeBackup(backup)).toMatchObject({ logs: 3, revisions: 1, revisionDiagnostics: 0 });
  });

  it('拒绝旧版本伪装、非法补录和新版本，损坏本地数据保持原字节', async () => {
    const log = manual('first');
    const state = { ...makeState(), workoutLogs: [prior, log] };
    const envelope = { app: 'kinetic-atlas', backupVersion: 1, stateVersion: 19, exportedAt: now, data: state };
    const invalidLogs = [
      { ...log, entryId: '' },
      { ...log, localDate: '2025-02-29' },
      { ...log, sourceDraftId: 'ongoing-draft' },
      { ...log, completedAt: now },
      { ...log, exercises: [] },
      { ...log, exercises: [{ ...log.exercises[0], sets: [{ id: 'broken', type: 'working', reps: 0, confirmedAt: now }] }] },
      { ...prior, exercises: log.exercises },
    ];
    for (const invalid of invalidLogs) {
      expect(() => parseBackup(JSON.stringify({ ...envelope, data: { ...state, workoutLogs: [invalid] } }))).toThrow('格式无效');
    }
    expect(() => parseBackup(JSON.stringify({ ...envelope, stateVersion: 18 }))).toThrow('补录训练记录');
    expect(() => parseBackup(JSON.stringify({ ...envelope, stateVersion: USER_STATE_VERSION + 1 }))).toThrow('较新版本');

    const raw = JSON.stringify({ version: 19, state: { ...state, workoutLogs: [invalidLogs[0]] } });
    const disk = memoryStorage(raw);
    const adapter = createUserStateStorage(disk);
    await expect(adapter.getItem('fixture')).rejects.toThrow('补录训练记录');
    await expect(adapter.setItem('fixture', { version: USER_STATE_VERSION, state })).rejects.toThrow('请先完成恢复');
    expect(disk.getItem('fixture')).toBe(raw);
  });
});

describe('补录的模拟远端合并', () => {
  it('两次合并保留独立同日记录、实时草稿和已引用的原补录 ID', async () => {
    const localLog = manual('first');
    const remoteDuplicate = { ...localLog, id: 'remote-log-id' };
    const remoteSameDay = manual('second');
    const revision: WorkoutLogRevision = {
      id: 'manual-edit', logId: remoteDuplicate.id, parentId: null, createdAt: now,
      changes: { sets: [{ exerciseKey: 'instance:first-exercise', setId: 'first-set', weightKg: 62.5 }] },
    };
    const original = makeState();
    const local = { ...original, workoutLogs: [prior, localLog] };
    const remote = { ...original, activeWorkout: null, workoutLogs: [prior, remoteDuplicate, remoteSameDay], workoutLogRevisions: [priorRevision, revision] };
    const dav = memoryDav(exportBackup(remote, now));
    const first = await applyMergeSync(local, config, now, dav.fetchImpl);
    const repeated = await applyMergeSync(local, config, now, dav.fetchImpl);
    expect(first.merged).toEqual(repeated.merged);
    expect(first.merged).toMatchObject({
      activeWorkout: original.activeWorkout, plans: original.plans,
      workoutLogs: [prior, remoteDuplicate, remoteSameDay], workoutLogRevisions: expect.arrayContaining([priorRevision, revision]),
    });
    expect((await downloadBackup(config, dav.fetchImpl)).summary).toMatchObject({ logs: 3, revisions: 2, revisionDiagnostics: 0 });
  });

  it('同补录事件内容冲突和未来远端版本均在写入前报错', async () => {
    const log = manual('first');
    const state = { ...makeState(), workoutLogs: [log] };
    const other = { ...log, id: 'other-log-id', localDate: '2024-03-01' };
    const conflict = exportBackup({ ...state, workoutLogs: [other] }, now);
    const future = JSON.stringify({ ...JSON.parse(exportBackup(state, now)), stateVersion: USER_STATE_VERSION + 1 });
    for (const [contents, error] of [[conflict, /同一补录事件.*远端.*本地/], [future, /较新版本/]] as const) {
      const dav = memoryDav(contents);
      await expect(applyMergeSync(state, config, now, dav.fetchImpl)).rejects.toThrow(error);
      expect(dav.fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
      expect(dav.read()).toBe(contents);
    }
  });
});
