import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiCredential } from '@/services/ai-credential';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { applyLocalOverRemote, applyMergeSync, downloadBackup, uploadBackup, type FetchLike } from '@/services/sync-service';
import { workoutRestTiming } from '@/services/training-cycle-service';
import { migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const storage = new Map<string, string>();
const attempts: string[] = [];
let failKey: string | null = null;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: async (key: string, value: string) => {
      attempts.push(key);
      if (key === failKey) throw new Error('模拟写入失败');
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const key = 'kinetic-atlas-user-v1';
const recoveryKey = `${key}-before-v${USER_STATE_VERSION}`;
const config = { baseUrl: 'https://example.com/dav', username: 'local', password: 'fixture' };
const now = '2026-08-05T10:01:10.000Z';

function legacyState() {
  const log = { ...makePartialWorkoutLog(), restSeconds: 55 };
  const base = migratePersistedState({ workoutLogs: [log], favorites: ['0025'], onboardingCompleted: true });
  return {
    ...base,
    plans: [{
      id: log.planId,
      name: '当前计划',
      splitCount: 3,
      sessions: [{ id: log.planSessionId, name: '已改名训练单元', order: 0, exercises: [] }],
      currentSessionIndex: 0,
      cycleNumber: log.cycleNumber,
      createdAt: log.startedAt,
      updatedAt: log.completedAt,
    }],
    activePlanId: log.planId,
    activeWorkout: {
      id: 'draft-v10', planId: log.planId, planSessionId: log.planSessionId, cycleNumber: log.cycleNumber,
      startedAt: log.startedAt, updatedAt: '2026-08-05T10:01:00.000Z', exercises: log.exercises, restSeconds: 60,
    },
    workoutRestStartedAt: '2026-08-05T10:01:00.000Z',
    aiSettings: { ...base.aiSettings, apiKey: 'fixture-local-key' },
  };
}

const oldBackup = () => JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, exportedAt: now, data: legacyState() });

function fakeDav(initial: string | null) {
  let body = initial;
  const requests: Parameters<FetchLike>[1][] = [];
  const fetchImpl: FetchLike = async (_url, request) => {
    requests.push(request);
    if (request.method === 'PUT') {
      body = request.body ?? '';
      return { status: 201, headers: { get: () => null }, text: async () => '' };
    }
    return { status: body === null ? 404 : 200, headers: { get: (name) => name === 'ETag' ? '"r1"' : null }, text: async () => body ?? '' };
  };
  return { fetchImpl, requests, read: () => body };
}

beforeEach(() => {
  storage.clear();
  attempts.length = 0;
  failKey = null;
});

describe('休息段迁移与恢复', () => {
  it('v10 草稿保留原始时刻、动作与历史，缺失关联时使用默认目标，迁移幂等', () => {
    const legacy = legacyState();
    const migrated = migratePersistedState(legacy, 10);
    expect(migrated.activeWorkout).toMatchObject({
      id: legacy.activeWorkout.id,
      startedAt: legacy.activeWorkout.startedAt,
      updatedAt: legacy.activeWorkout.updatedAt,
      planId: legacy.activeWorkout.planId,
      planSessionId: legacy.activeWorkout.planSessionId,
      restSeconds: legacy.activeWorkout.restSeconds,
    });
    expect(migrated.activeWorkout!.rest).toEqual({
      id: `rest-legacy-${legacy.activeWorkout.id}-${legacy.workoutRestStartedAt}`,
      startedAt: legacy.workoutRestStartedAt, targetSeconds: 90, addedSeconds: 0,
    });
    expect(workoutRestTiming(migrated.activeWorkout!, now)).toEqual({ elapsedSeconds: 10, remainingSeconds: 80, cumulativeSeconds: 70 });
    expect(migrated.workoutLogs).toEqual(legacy.workoutLogs);
    expect(migrated.plans).toEqual(legacy.plans);
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(migrated);
  });

  it('本地升级先留脱敏的旧格式副本，重启后继续同一段且只结算一次', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    onTestFinished(() => { vi.useRealTimers(); });
    storage.set(key, JSON.stringify({ version: 10, state: legacyState() }));
    await useUserStore.persist.rehydrate();
    expect(useUserStore.persist.hasHydrated()).toBe(true);
    expect(attempts).toEqual([recoveryKey, key]);
    expect(JSON.parse(storage.get(recoveryKey)!)).toMatchObject({ version: 10, state: {
      aiSettings: { apiKey: '' }, workoutRestStartedAt: legacyState().workoutRestStartedAt,
    } });
    expect(JSON.parse(storage.get(key)!)).toMatchObject({ version: USER_STATE_VERSION, state: { onboardingCompleted: true } });
    expect(useUserStore.getState().aiSettings.apiKey).toBe('');
    expect(aiCredential.readKey()).toBe('fixture-local-key');
    expect(storage.get(key)).not.toContain('fixture-local-key');
    const before = useUserStore.getState().activeWorkout!;
    useUserStore.getState().extendRestTimer(15, before.rest!.id);
    await useUserStore.persist.rehydrate();
    const restored = useUserStore.getState().activeWorkout!;
    expect(restored.rest).toEqual({ ...before.rest, addedSeconds: 15 });
    useUserStore.getState().stopRestTimer({ restId: restored.rest!.id, nowIso: now });
    useUserStore.getState().stopRestTimer({ restId: restored.rest!.id, nowIso: now });
    expect(useUserStore.getState().activeWorkout).toMatchObject({ restSeconds: 70 });
    expect(useUserStore.getState().activeWorkout!.rest).toBeUndefined();
  });

  it('同版本损坏或未来版本均不能靠默认值或后续动作覆写', async () => {
    const legacy = legacyState();
    const migrated = migratePersistedState(legacy, 10);
    for (const envelope of [
      { version: USER_STATE_VERSION + 1, state: migrated },
      { version: 11, state: { ...legacy, activeWorkout: { ...legacy.activeWorkout, rest: { startedAt: now } } } },
      { version: USER_STATE_VERSION, state: { ...migrated, activeWorkout: { ...migrated.activeWorkout, rest: { startedAt: now } } } },
    ]) {
      const raw = JSON.stringify(envelope);
      storage.set(key, raw);
      await useUserStore.persist.rehydrate();
      expect(useUserStore.persist.hasHydrated()).toBe(false);
      expect(useUserStore.getState().persistenceError).toMatch(/较新版本|休息段格式无效/);
      useUserStore.getState().toggleFavorite('0662');
      expect(storage.get(key)).toBe(raw);
    }
    expect(attempts).toEqual([]);
  });

  it('升级回写失败时保留原数据和副本，错误状态无需再次写盘', async () => {
    const original = JSON.stringify({ version: 10, state: legacyState() });
    storage.set(key, original);
    failKey = key;
    await useUserStore.persist.rehydrate();
    expect(useUserStore.persist.hasHydrated()).toBe(false);
    expect(useUserStore.getState().persistenceError).toContain('无法保存本地训练数据');
    useUserStore.getState().toggleFavorite('0662');
    expect(attempts).toEqual([recoveryKey, key]);
    expect(storage.get(key)).toBe(original);
    expect(storage.get(recoveryKey)).not.toContain('fixture-local-key');
  });

  it('本地 JSON 导入和 WebDAV 下载共享迁移，旧草稿可导出并完整恢复休息段', async () => {
    await useUserStore.persist.rehydrate();
    const json = oldBackup();
    await useUserStore.getState().importBackup(json, useUserStore.getState().activeWorkout);
    const imported = useUserStore.getState().activeWorkout;
    const server = fakeDav(json);
    expect((await downloadBackup(config, server.fetchImpl)).backup.activeWorkout).toEqual(imported);
    const roundTrip = parseBackup(useUserStore.getState().createBackup());
    expect(roundTrip.stateVersion).toBe(USER_STATE_VERSION);
    expect(roundTrip.data.activeWorkout).toEqual(imported);
    expect(roundTrip.data.aiSettings.apiKey).toBe('');
  });

  it('损坏的组或计划以及未来版本的备份不会覆盖本地数据', async () => {
    await useUserStore.persist.rehydrate();
    const json = oldBackup();
    await useUserStore.getState().importBackup(json, useUserStore.getState().activeWorkout);
    const current = useUserStore.getState();
    const legacy = legacyState();
    const { exercises } = legacy.activeWorkout;
    const [log] = legacy.workoutLogs;
    for (const invalid of [
      { ...JSON.parse(json), stateVersion: USER_STATE_VERSION + 1 },
      { ...JSON.parse(json), backupVersion: 2 },
      { ...JSON.parse(json), data: { ...legacy, plans: [null] } },
      { ...JSON.parse(json), data: { ...legacy, activeWorkout: { ...legacy.activeWorkout, exercises: [{ ...exercises[0], sets: {} }] } } },
      { ...JSON.parse(json), data: { ...legacy, workoutLogs: [{ ...log, exercises: [{ ...exercises[0], sets: [null] }] }] } },
    ]) {
      await expect(useUserStore.getState().importBackup(JSON.stringify(invalid))).rejects.toThrow();
      expect(useUserStore.getState()).toBe(current);
    }
  });
});

describe('WebDAV 版本写入保护', () => {
  it('未知未来文件拒绝下载应用、直接上传、保留本地覆盖及合并写入', async () => {
    const state = migratePersistedState(legacyState(), 10);
    const remote = JSON.stringify({ ...JSON.parse(exportBackup(state, now)), stateVersion: USER_STATE_VERSION + 1 });
    const server = fakeDav(remote);
    await expect(downloadBackup(config, server.fetchImpl)).rejects.toThrow('较新版本');
    await expect(uploadBackup(state, config, now, server.fetchImpl)).rejects.toThrow('较新版本');
    await expect(applyLocalOverRemote(state, config, now, server.fetchImpl)).rejects.toThrow('较新版本');
    await expect(applyMergeSync(state, config, now, server.fetchImpl)).rejects.toThrow('较新版本');
    expect(server.requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET', 'GET']);
    expect(server.read()).toBe(remote);
  });

  it('404 首次上传受创建条件保护，合并只下载一次并保留本地正在休息的草稿', async () => {
    const state = migratePersistedState(legacyState(), 10);
    const blank = fakeDav(null);
    await uploadBackup(state, config, now, blank.fetchImpl);
    expect(blank.requests.map(({ method }) => method)).toEqual(['GET', 'PUT']);
    expect(blank.requests[1]?.headers['If-None-Match']).toBe('*');
    const server = fakeDav(oldBackup());
    const legacy = legacyState();
    // 修复旧样例缺失的训练单元，确保合并后两份草稿都能按原计划打卡。
    const plan = legacy.plans[0]!;
    plan.sessions.push(...[1, 2].map((order) => ({ ...plan.sessions[0]!, id: 'other-' + order, order })));
    const local = migratePersistedState({ ...legacy, activeWorkout: { ...legacy.activeWorkout, id: 'local-draft' } }, 10);
    const merged = await applyMergeSync(local, config, now, server.fetchImpl, {
      resolveDraft: async (review) => {
        expect(review).toMatchObject({ kind: 'different', local: { id: 'local-draft' }, remote: { id: 'draft-v10' } });
        return 'local';
      },
    });
    expect(server.requests.map(({ method }) => method)).toEqual(['GET', 'PUT']);
    expect(server.requests[1]?.headers['If-Match']).toBe('"r1"');
    expect(merged.merged.activeWorkout).toEqual(local.activeWorkout);
    expect(parseBackup(server.read()!).data.activeWorkout).toEqual(local.activeWorkout);
  });
});
