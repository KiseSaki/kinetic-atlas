import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiCredential } from '@/services/ai-credential';
import { exportBackup, parseBackup, summarizeBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { downloadBackup, type FetchLike } from '@/services/sync-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import { migratePersistedState, partializeUserState, readFormatVersion, USER_STATE_VERSION } from '@/stores/user-persistence';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { APPEARANCE_STORAGE_KEY } from '@/theme/appearance-preference';
import { currentFixture, customExerciseId, fixtureEnd, fixtureStart, legacyFixture, localKey, original, peerFixture, privateNote, remoteKey } from './fixtures/recovery-drill';

const mainKey = 'kinetic-atlas-user-v1';
const recoveryKey = `${mainKey}-before-v${USER_STATE_VERSION}`;
const storage = new Map<string, string>();
const writes: string[] = [];
let failNextLocalWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      writes.push(key);
      if (failNextLocalWrite && key === mainKey) {
        failNextLocalWrite = false;
        throw new Error('演练中的本机写入故障');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

function rawState(state: unknown, version = USER_STATE_VERSION) {
  return JSON.stringify({ state, version });
}

function rawBackup(data: unknown, stateVersion = USER_STATE_VERSION) {
  return JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion, exportedAt: fixtureEnd, data });
}

const config = { baseUrl: 'https://recovery.example.invalid/dav/', username: 'demo', password: 'mock-dav-password' };

function fakeDav(initial: string, writeStatus = 204) {
  let contents = initial;
  let revision = 1;
  const fetchImpl = vi.fn<FetchLike>(async (_url, request) => {
    const etag = `"fixture-${revision}"`;
    if (request.method === 'GET') return { status: 200, text: async () => contents, headers: { get: (name) => name === 'ETag' ? etag : null } };
    if (request.method !== 'PUT' || !request.body) throw new Error('演练收到了意外的远端操作');
    if (request.headers['If-Match'] !== etag) return { status: 412, text: async () => '', headers: { get: () => null } };
    if (writeStatus === 204) {
      contents = request.body;
      revision += 1;
    }
    return { status: writeStatus, text: async () => '', headers: { get: () => null } };
  });
  return { fetchImpl, contents: () => contents };
}

const { getState: current, persist } = useUserStore;
const persisted = () => partializeUserState(current());

async function restoreRaw(raw: string) {
  storage.set(mainKey, raw);
  await persist.rehydrate();
}

beforeEach(() => {
  storage.clear();
  writes.length = 0;
  failNextLocalWrite = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-06T10:00:00.000Z'));
});

afterEach(() => { vi.useRealTimers(); });

describe('B80 隔离灾难恢复演练', () => {
  it('v10 可读副本升级失败时保留原字节，重试、冷启、重复迁移和旧 JSON 明细对账', async () => {
    const legacy = legacyFixture();
    const raw = rawState(legacy, 10);
    failNextLocalWrite = true;
    await restoreRaw(raw);
    expect(persist.hasHydrated()).toBe(false);
    expect(current().persistenceError).toContain('无法保存本地训练数据');
    expect(writes).toEqual([recoveryKey, mainKey]);
    expect(storage.get(mainKey)).toBe(raw);
    const recovery = storage.get(recoveryKey)!;
    expect(JSON.parse(recovery)).toMatchObject({ version: 10, state: { activeWorkout: legacy.activeWorkout, workoutLogs: legacy.workoutLogs } });
    expect(recovery).not.toContain(localKey);

    await persist.rehydrate();
    expect(persist.hasHydrated()).toBe(true);
    expect(current().persistenceError).toBeNull();
    expect(storage.get(recoveryKey)).toBe(recovery);
    const migrated = persisted();
    expect(migrated).toMatchObject({
      plans: legacy.plans, activePlanId: legacy.activePlanId, achievements: legacy.achievements, bodyWeightRecords: legacy.bodyWeightRecords,
      chatSessions: legacy.chatSessions, profile: legacy.profile, favorites: legacy.favorites, workoutLogRevisions: [],
      activeWorkout: { id: legacy.activeWorkout.id, source: 'plan', restSeconds: 20, rest: { startedAt: fixtureEnd, targetSeconds: 90 }, exercises: [
        { planExerciseId: 'recovery-row-2', sets: [{ id: expect.stringMatching(/^ws-/), weightKg: 20.5, reps: 8 }] },
      ] },
      workoutLogs: [{ id: original.id, source: 'plan', localDate: original.localDate, exercises: [{ exerciseId: '0025', actualSets: 2 }] }],
      aiSettings: { ...legacy.aiSettings, apiKey: '' },
    });
    expect(migrated.workoutLogs[0]?.exercises[0]?.sets).toBeUndefined();
    expect(migratePersistedState(legacy, 10)).toEqual(migrated);
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(migrated);
    expect(JSON.parse(storage.get(mainKey)!).version).toBe(USER_STATE_VERSION);
    expect(storage.get(mainKey)).not.toContain(localKey);
    expect(aiCredential.readKey()).toBe(localKey);
    expect(() => readFormatVersion(JSON.parse(storage.get(mainKey)!).version, 23, '训练数据')).toThrow('较新版本');

    await persist.rehydrate();
    expect(persisted()).toEqual(migrated);
    const olderJson = rawBackup(legacy, 10);
    await expect(current().importBackup(olderJson, current().activeWorkout)).resolves.toMatchObject({ plans: 1, logs: 1, revisions: 0, bodyWeightRecords: 1 });
    expect(persisted()).toEqual(migrated);
  });

  it('新设备从 JSON 恢复完整业务数据和在途侧，恢复后打卡一次并进入下一轮', async () => {
    const originalState = currentFixture();
    await restoreRaw(rawState(originalState));
    const raw = current().createBackup();
    const preview = parseBackup(raw);
    expect(preview).toMatchObject({ backupVersion: 1, stateVersion: USER_STATE_VERSION });
    expect(summarizeBackup(preview)).toMatchObject({ plans: 1, logs: 1, revisions: 1, revisionConflicts: 0, customExercises: 1, bodyWeightRecords: 1 });
    expect(raw).not.toContain(localKey);
    expect(raw).not.toContain(privateNote);
    expect(preview.data.aiSettings).not.toHaveProperty('sceneConsent');

    const localOnNewDevice = migratePersistedState({});
    await restoreRaw(rawState(localOnNewDevice));
    storage.set(APPEARANCE_STORAGE_KEY, 'dark');
    await current().importBackup(raw);
    await persist.rehydrate();
    expect(persisted()).toEqual({ ...preview.data, aiSettings: { ...localOnNewDevice.aiSettings, selectedModelId: 'deepseek-v4-pro' } });
    expect(storage.get(APPEARANCE_STORAGE_KEY)).toBe('dark');
    expect(exerciseCatalog(current().customExercises).byId.get(customExerciseId)?.chineseName).toBe('演练单臂推举');
    expect(selectWorkoutLogHistory(current()).byLog.get(original.id)?.effective.exercises[0]?.sets?.[0]?.weightKg).toBe(62.5);

    const draftId = originalState.activeWorkout!.id;
    expect(current().applyWorkoutSetCommand({ kind: 'confirm-side', side: 'right', setId: 'live-set',
      exerciseInstanceId: 'live-press', draftId, confirmedAt: fixtureEnd })).toMatchObject({ status: 'changed' });
    const reviewedDraft = current().activeWorkout!;
    const first = await current().completeWorkout({ draftId, reviewedDraft, bodyWeightKg: 71.8 });
    expect(first.status).toBe('completed');
    expect(await current().completeWorkout({ draftId, bodyWeightKg: 71.8 })).toMatchObject({ status: 'already-completed' });
    await persist.rehydrate();
    expect(current().activeWorkout).toBeNull();
    expect(current().plans[0]).toMatchObject({ currentSessionIndex: 0, cycleNumber: 3, reminderEnabled: true });
    expect(current().bodyWeightRecords).toHaveLength(2);
    expect(current().workoutLogs).toHaveLength(2);
    const completed = current().workoutLogs.find((log) => log.sourceDraftId === draftId)!;
    expect(computeTrainingVolume([completed])).toEqual({ totalSets: 1, totalVolumeKg: 140 });
    expect(completed.exercises[0]?.sets?.[0]?.effort).toEqual({ unit: 'rir', value: 0 });
  });

  it('模拟远端保留两端历史分支与成就，解决后重复同步，原始日志和本机草稿稳定', async () => {
    const local = currentFixture();
    const peer = peerFixture();
    await restoreRaw(rawState(local));
    const server = fakeDav(rawBackup(peer));
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.backup).toEqual(parseBackup(rawBackup(peer)).data);
    expect(downloaded.summary).toMatchObject({ plans: 1, logs: 1, revisions: 1, revisionConflicts: 0, bodyWeightRecords: 1 });

    await current().mergeRemoteBackup(config, server.fetchImpl);
    const merged = persisted();
    expect(merged).toMatchObject({
      plans: local.plans, activeWorkout: local.activeWorkout, workoutLogs: [original], customExercises: local.customExercises,
      favorites: [customExerciseId, '0662'], profile: local.profile, aiSettings: { ...local.aiSettings, apiKey: '' },
      bodyWeightRecords: [...peer.bodyWeightRecords, ...local.bodyWeightRecords],
      achievements: [{ id: 'first-workout', unlockedAt: fixtureStart }, { id: 'cycles-1', unlockedAt: fixtureEnd }],
    });
    expect(merged.chatSessions.map(({ id }) => id)).toEqual(['peer-chat', 'local-chat']);
    expect(JSON.stringify(merged.chatSessions)).not.toContain(remoteKey);
    expect(summarizeBackup(parseBackup(server.contents()))).toMatchObject({ revisions: 2, revisionConflicts: 1, revisionDiagnostics: 0 });
    expect(server.contents()).not.toContain(localKey);
    expect(server.contents()).not.toContain(remoteKey);
    expect(server.contents()).not.toContain(privateNote);
    expect(parseBackup(server.contents()).data.achievements).toEqual(merged.achievements);

    expect(await current().saveWorkoutLogRevision({ kind: 'resolve', logId: original.id,
      expectedHeads: ['recovery-local-change', 'recovery-peer-change'], chooseRevisionId: 'recovery-local-change' })).toMatchObject({ status: 'saved' });
    await current().mergeRemoteBackup(config, server.fetchImpl);
    const settled = parseBackup(server.contents());
    await current().mergeRemoteBackup(config, server.fetchImpl);
    await persist.rehydrate();
    expect(parseBackup(server.contents()).data).toEqual(settled.data);
    expect(summarizeBackup(settled)).toMatchObject({ logs: 1, revisions: 3, revisionConflicts: 0, bodyWeightRecords: 2 });
    expect(selectWorkoutLogHistory(current()).byLog.get(original.id)?.effective.exercises[0]?.sets?.[0]?.weightKg).toBe(62.5);
    expect(current().workoutLogs).toEqual([original]);
    expect(current().activeWorkout).toEqual(local.activeWorkout);
  });

  it('损坏、未来或写入失败都不会覆盖可读副本；修复后可重试', async () => {
    const local = currentFixture();
    local.aiSettings.apiKey = '';
    const disk = rawState(local);
    await restoreRaw(disk);
    const incoming = currentFixture();
    const recovery = rawState(local, 24);
    storage.set(recoveryKey, recovery);
    const badSnapshot = { sessionIds: ['first', 'first', 'last'], isDeload: false, rows: [] };
    const invalids = [rawBackup(incoming, USER_STATE_VERSION + 1), rawBackup({ ...incoming, workoutLogs: '坏结构' }),
      rawBackup({ ...incoming, activeWorkout: { ...incoming.activeWorkout, pausedAt: '时钟缺失' } }),
      rawBackup({ ...incoming, workoutLogs: [{ ...original, pausedMs: -1 }] }),
      rawBackup({ ...incoming, activeWorkout: { ...incoming.activeWorkout, targetSnapshot: badSnapshot } }),
      rawBackup({ ...incoming, workoutLogs: [{ ...original, targetSnapshot: badSnapshot }] }),
      rawBackup({ ...incoming, achievements: [null] }), '{'];
    for (const invalid of invalids) {
      await expect(current().importBackup(invalid, current().activeWorkout)).rejects.toThrow();
      const server = fakeDav(invalid);
      await expect(current().mergeRemoteBackup(config, server.fetchImpl)).rejects.toThrow();
      expect(server.fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
      expect(server.contents()).toBe(invalid);
    }
    const valid = exportBackup({ ...incoming, activeWorkout: null }, fixtureEnd);
    const writeBlocked = fakeDav(valid, 503);
    await expect(current().mergeRemoteBackup(config, writeBlocked.fetchImpl)).rejects.toThrow('HTTP 503');
    expect(writeBlocked.contents()).toBe(valid);
    expect(writes).toEqual([]);
    expect(storage.get(mainKey)).toBe(disk);
    expect(storage.get(recoveryKey)).toBe(recovery);
    expect(current().activeWorkout).toEqual(local.activeWorkout);

    failNextLocalWrite = true;
    await expect(current().importBackup(valid, current().activeWorkout)).rejects.toThrow('原训练数据已保留');
    await persist.rehydrate();
    expect(persisted()).toEqual(local);
    await current().importBackup(valid, current().activeWorkout);
    await persist.rehydrate();
    expect(current().activeWorkout).toBeNull();
    expect(current().aiSettings).toEqual(local.aiSettings);
    expect(current().customExercises[0]?.note).toBe(privateNote);
  });
});
