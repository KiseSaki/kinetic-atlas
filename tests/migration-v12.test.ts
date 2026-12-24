import { describe, expect, it } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { computeExerciseFrequency, computeTrainingVolume } from '@/services/statistics-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { projectWorkoutDraftForCompletion, summarizeWorkoutLog, workoutRestTiming, workoutSetId } from '@/services/training-cycle-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import type { WorkoutExerciseResult, WorkoutLog } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const startedAt = '2026-08-05T10:00:00.000Z';
const updatedAt = '2026-08-05T10:09:00.000Z';
const now = '2026-08-05T10:10:00.000Z';
const config = { baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' };
const memoryKey = 'migration-v12-fixture';

function legacyV11() {
  const oldLog = makePartialWorkoutLog();
  const names = { chineseNameSnapshot: '原动作名称', englishNameSnapshot: 'Original Exercise' };
  const exercises: WorkoutExerciseResult[] = [
    {
      ...names, planExerciseId: 'planned-1', exerciseId: '0025', completed: true, note: '保留这份备注',
      sets: [
        { id: 'duplicate', type: 'working', reps: 205, weightKg: 0 },
        { id: 'duplicate', type: 'drop', reps: 8, weightKg: 12.5 },
        { id: 'warmup', type: 'warmup' },
      ],
    },
    {
      ...names, planExerciseId: 'planned-2', exerciseId: '0662', completed: false,
      sets: [{ id: 'duplicate', type: 'working', reps: 0, weightKg: 17.5 }, { id: 'timer', type: 'timed', durationSeconds: 45 }],
    },
    {
      ...names, planExerciseId: 'planned-3', exerciseId: '0043', completed: true, actualSets: 2, actualReps: 6, actualWeightKg: 75,
    },
  ];
  return {
    ...migratePersistedState({}),
    plans: [{
      id: oldLog.planId, name: '当前计划', splitCount: 3, currentSessionIndex: 0, cycleNumber: 1,
      sessions: [{ id: oldLog.planSessionId, name: '已改名训练单元', order: 0, exercises: [] }],
      createdAt: startedAt, updatedAt,
    }],
    activeWorkout: {
      id: 'old-draft-v11', planId: oldLog.planId, planSessionId: oldLog.planSessionId, cycleNumber: 1,
      startedAt, updatedAt, exercises, restSeconds: 55,
      rest: { id: 'old-rest', startedAt: '2026-08-05T10:09:50.000Z', targetSeconds: 45, addedSeconds: 15, planExerciseId: 'planned-1' },
    },
    workoutLogs: [oldLog],
  };
}

function memoryStorage(initial: string) {
  const values = new Map([[memoryKey, initial]]);
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe('逐组草稿 v12 迁移', () => {
  it('保留 v11 数值、休息、快照和原历史，跨动作及动作内重复组 ID 稳定修复', () => {
    const legacy = legacyV11();
    const state = migratePersistedState(legacy, 11);
    const draft = state.activeWorkout!;
    const [confirmed, pending, aggregate] = draft.exercises;
    const allRows = draft.exercises.flatMap(({ sets }) => sets);
    const ids = allRows.map(({ id }) => id);
    expect(new Set(ids).size).toBe(allRows.length);
    expect(draft.exercises.map(({ planExerciseId }) => planExerciseId)).toEqual(['planned-1', 'planned-2', 'planned-3']);
    expect(confirmed).toMatchObject({ chineseNameSnapshot: '原动作名称', note: '保留这份备注', plannedSetCount: 3, nextSetSequence: 3 });
    expect(confirmed!.sets).toEqual([
      { id: ids[0], type: 'working', reps: 205, weightKg: 0, confirmedAt: updatedAt, confirmedFromLegacy: true },
      { id: ids[1], type: 'drop', reps: 8, weightKg: 12.5, confirmedAt: updatedAt, confirmedFromLegacy: true },
      { id: ids[2], type: 'warmup', confirmedAt: updatedAt, confirmedFromLegacy: true },
    ]);
    expect(pending!.sets).toEqual([
      { id: ids[3], type: 'working', reps: 0, weightKg: 17.5 },
      { id: ids[4], type: 'timed', durationSeconds: 45 },
    ]);
    expect(aggregate).toMatchObject({ sets: [], plannedSetCount: 0, legacyAggregate: { completed: true, actualSets: 2, actualReps: 6, actualWeightKg: 75 } });
    expect(draft).toMatchObject({ startedAt, updatedAt, rest: legacy.activeWorkout.rest, restSeconds: 55 });
    expect(workoutRestTiming(draft, now)).toEqual({ elapsedSeconds: 10, remainingSeconds: 50, cumulativeSeconds: 65 });
    expect(state.workoutLogs).toEqual(legacy.workoutLogs);
    expect(migratePersistedState(legacy, 11)).toEqual(state);
    expect(migratePersistedState(state, USER_STATE_VERSION)).toEqual(state);
  });

  it('识别 v11 已有校验边界及 v12 无效格式，不重写旧版或当前格式的坏数据', async () => {
    const legacy = legacyV11();
    const state = migratePersistedState(legacy, 11);
    const draft = state.activeWorkout!;
    const [first, second, ...later] = draft.exercises;
    const scope = { draftId: draft.id, exerciseInstanceId: first!.exerciseInstanceId };
    const withExercises = (exercises: unknown[]) => ({ ...state, activeWorkout: { ...draft, exercises } });
    const duplicate = withExercises([first!, { ...second!, sets: [first!.sets[0]!] }, ...later]);
    const staleCursor = withExercises([{ ...first!, sets: [{ ...first!.sets[0]!, id: workoutSetId(scope, 6) }] }, second!, ...later]);
    const badValue = withExercises([{ ...first!, sets: [{ ...first!.sets[0]!, reps: -1 }] }, second!, ...later]);
    const unstampedLegacy = withExercises([{ ...first!, sets: [{ ...first!.sets[0]!, confirmedAt: undefined }] }, second!, ...later]);
    const damaged = [
      { version: 11, state: { ...legacy, workoutLogs: undefined } },
      ...[duplicate, staleCursor, badValue, unstampedLegacy].map((state) => ({ version: USER_STATE_VERSION, state })),
    ];
    for (const envelope of damaged) {
      const raw = JSON.stringify(envelope);
      const storage = memoryStorage(raw);
      const adapter = createUserStateStorage(storage);
      await expect(adapter.getItem(memoryKey)).rejects.toThrow(/字段|组格式/);
      await expect(adapter.setItem(memoryKey, { version: USER_STATE_VERSION, state: migratePersistedState({}) })).rejects.toThrow('请先完成恢复');
      expect(storage.values.get(memoryKey)).toBe(raw);
    }
  });

  it('首次升级回写失败时保存脱敏的 v11 恢复副本，并阻止已排队的覆盖', async () => {
    const legacy = legacyV11();
    legacy.aiSettings.apiKey = 'fixture-key-not-for-export';
    const original = JSON.stringify({ version: 11, state: legacy });
    const storage = memoryStorage(original);
    let primaryWrites = 0;
    const adapter = createUserStateStorage({ ...storage, setItem(key, value) {
      if (key === memoryKey && ++primaryWrites === 1) throw new Error('模拟首次回写失败');
      storage.setItem(key, value);
    } });
    const migrated = await adapter.getItem(memoryKey);
    const failed = adapter.setItem(memoryKey, { version: USER_STATE_VERSION, state: migrated!.state });
    const queued = adapter.setItem(memoryKey, { version: USER_STATE_VERSION, state: migratePersistedState({}) });
    await Promise.all([failed, queued].map((write) => expect(write).rejects.toThrow('无法保存本地训练数据')));
    expect(primaryWrites).toBe(1);
    expect(storage.values.get(memoryKey)).toBe(original);
    const copy = storage.values.get(`${memoryKey}-before-v${USER_STATE_VERSION}`)!;
    expect(copy).not.toContain('fixture-key-not-for-export');
    expect(JSON.parse(copy)).toMatchObject({ version: 11, state: { activeWorkout: legacy.activeWorkout, aiSettings: { apiKey: '' } } });
  });

  it('混合日志的统计经重启、JSON 及旧 WebDAV 下载合并后保持一致', async () => {
    const legacy = legacyV11();
    const migrated = migratePersistedState(legacy, 11);
    const activeWorkout = migrated.activeWorkout!;
    const { exercises } = projectWorkoutDraftForCompletion(activeWorkout);
    const freshLog: WorkoutLog = { ...legacy.workoutLogs[0]!, id: 'log-v12', sourceDraftId: activeWorkout.id, exercises };
    expect(freshLog.exercises.map(({ completed, sets }) => [completed, sets?.length])).toEqual([[true, 3], [false, undefined], [true, undefined]]);
    expect(summarizeWorkoutLog(freshLog)).toEqual({ exerciseCount: 2, totalSets: 4, totalVolumeKg: 100 });
    const state = { ...migrated, workoutLogs: [...migrated.workoutLogs, freshLog] };
    const storage = memoryStorage(JSON.stringify({ version: USER_STATE_VERSION, state }));
    const restarted = (await createUserStateStorage(storage).getItem(memoryKey))!.state;
    const imported = parseBackup(exportBackup(state, now)).data;
    let remote = JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion: 11, exportedAt: now, data: legacy });
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    const merge = await applyMergeSync(state, config, now, fetchImpl);
    const downloaded = (await downloadBackup(config, fetchImpl)).backup;
    expect(merge.remote.activeWorkout).toEqual(activeWorkout);
    for (const restored of [restarted, imported, merge.merged, downloaded]) {
      expect(restored.activeWorkout).toEqual(activeWorkout);
      expect(restored.workoutLogs).toEqual(state.workoutLogs);
      expect(computeTrainingVolume(restored.workoutLogs)).toEqual({ totalSets: 8, totalVolumeKg: 100 });
      expect(computeExerciseFrequency(restored.workoutLogs)).toEqual(computeExerciseFrequency(state.workoutLogs));
    }
  });
});

describe('逐组休息 v13 迁移', () => {
  it('v12 在途手动休息两次迁移结果相同，本机保留脱敏升级副本', async () => {
    const old = migratePersistedState(legacyV11(), 11);
    const first = migratePersistedState(old, 12);
    expect(migratePersistedState(first, 13)).toEqual(first);
    expect(first.activeWorkout?.rest).toEqual(old.activeWorkout?.rest);
    expect(first.activeWorkout?.exercises.every(({ restTargetSeconds }) => restTargetSeconds === undefined)).toBe(true);
    expect(workoutRestTiming(first.activeWorkout!, now)).toEqual({ elapsedSeconds: 10, remainingSeconds: 50, cumulativeSeconds: 65 });
    const storage = memoryStorage(JSON.stringify({ version: 12, state: { ...old, aiSettings: { ...old.aiSettings, apiKey: 'fixture-key' } } }));
    const hydrated = await createUserStateStorage(storage).getItem(memoryKey);
    expect(hydrated?.state.activeWorkout).toEqual(first.activeWorkout);
    expect(JSON.parse(storage.values.get(`${memoryKey}-before-v${USER_STATE_VERSION}`) ?? '')).toMatchObject({
      version: 12, state: { activeWorkout: first.activeWorkout, aiSettings: { apiKey: '' } },
    });
  });

  it('v13 自动休息保留来源和零处方，备份和模拟同步校验关联', async () => {
    const old = migratePersistedState(legacyV11(), 11);
    const draft = old.activeWorkout!;
    const [done, current, legacy] = draft.exercises;
    const [working, timed] = current!.sets;
    const sourceSetId = timed!.id;
    const activeWorkout = {
      ...draft,
      exercises: [{ ...done!, restTargetSeconds: 0 }, { ...current!, restTargetSeconds: 45, sets: [working!, { ...timed!, confirmedAt: now }] }, legacy!],
      rest: { id: 'rest-v13', planExerciseId: 'planned-2', sourceSetId, startedAt: now, targetSeconds: 45, addedSeconds: 15 },
    };
    const state = { ...old, activeWorkout };
    const json = exportBackup(state, now);
    expect(parseBackup(json)).toMatchObject({ stateVersion: USER_STATE_VERSION, data: { activeWorkout } });
    let remote = json;
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    const merge = await applyMergeSync(state, config, now, fetchImpl);
    const downloaded = (await downloadBackup(config, fetchImpl)).backup;
    expect(merge.merged.activeWorkout).toEqual(activeWorkout);
    expect(downloaded.activeWorkout).toEqual(activeWorkout);
    for (const rest of [
      { ...activeWorkout.rest, sourceSetId: 'missing' },
      { ...activeWorkout.rest, sourceSetId: working!.id },
      { ...activeWorkout.rest, planExerciseId: 'planned-1' },
    ]) {
      expect(() => parseBackup(exportBackup({ ...state, activeWorkout: { ...activeWorkout, rest } }, now))).toThrow('休息来源组无效');
    }
    expect(() => migratePersistedState({ ...state, activeWorkout: {
      ...activeWorkout, exercises: [{ ...done!, restTargetSeconds: -1 }, ...activeWorkout.exercises.slice(1)],
    } }, 13)).toThrow('训练草稿格式无效');
  });
});

describe('训练调整 v14 迁移', () => {
  it('v13 自动休息保留原草稿、处方和来源组，升级副本脱敏且重复读取稳定', async () => {
    const old = migratePersistedState(legacyV11(), 11);
    const draft = old.activeWorkout!;
    const [bench, next, ...more] = draft.exercises;
    const first = next!.sets[0]!;
    const activeWorkout = {
      ...draft, exercises: [bench!, { ...next!, restTargetSeconds: 45, sets: [{ ...first, reps: 11, confirmedAt: now }, ...next!.sets.slice(1)] }, ...more],
      rest: { id: 'rest-v13-existing', planExerciseId: next!.planExerciseId!, sourceSetId: first.id, startedAt: now, targetSeconds: 45, addedSeconds: 15 },
    };
    const v13 = { ...old, activeWorkout, aiSettings: { ...old.aiSettings, apiKey: 'fixture-v13' } };
    const storage = memoryStorage(JSON.stringify({ version: 13, state: v13 }));
    const adapter = createUserStateStorage(storage);
    const upgraded = (await adapter.getItem(memoryKey))!.state;
    expect(upgraded.activeWorkout).toEqual(activeWorkout);
    expect(upgraded.workoutLogs).toEqual(v13.workoutLogs);
    expect(migratePersistedState(upgraded, 14)).toEqual(upgraded);
    expect((await adapter.getItem(memoryKey))!.state).toEqual(upgraded);
    expect(JSON.parse(storage.values.get(`${memoryKey}-before-v${USER_STATE_VERSION}`) ?? '')).toMatchObject({
      version: 13, state: { activeWorkout, aiSettings: { apiKey: '' } },
    });

    expect(() => migratePersistedState({ ...upgraded, activeWorkout: {
      ...activeWorkout, rest: { ...activeWorkout.rest, exerciseInstanceId: bench!.exerciseInstanceId },
    } }, 14)).toThrow('休息段格式无效');
    expect(() => migratePersistedState({ ...upgraded, activeWorkout: {
      ...activeWorkout, exercises: [...activeWorkout.exercises, { ...next!, exerciseInstanceId: 'adjusted-0',
        source: { kind: 'temporary' }, planExerciseId: undefined, sets: [], nextSetSequence: 0 }],
    } }, 14)).toThrow('动作序号无效');
  });
});
