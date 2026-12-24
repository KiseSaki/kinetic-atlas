import { describe, expect, it, vi } from 'vitest';
import { exportBackup, type BackupFile } from '@/services/backup-service';
import type { FetchLike } from '@/services/sync-service';
import { migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';

const storage = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => { storage.set(key, value); },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const now = '2026-12-18T08:30:00.000Z';
const localState = migratePersistedState({
  activeWorkout: null, workoutLogs: [], favorites: ['0577'], onboardingCompleted: true,
}, USER_STATE_VERSION);
const invalidIds = ['removed-exercise', '0662', '0662', '0025', '0289', '0577'];
const expectedIds = ['0662', '0025', '0289'];

async function restoreLocal(state: PersistedUserState) {
  const { persist } = useUserStore;
  const { name, storage: stateStorage } = persist.getOptions();
  if (!name || !stateStorage) throw new Error('比较选择测试需要使用实际训练状态存储');
  const envelope = { version: USER_STATE_VERSION, state };
  if (persist.hasHydrated()) await stateStorage.setItem(name, envelope);
  else storage.set(name, JSON.stringify(envelope));
  await persist.rehydrate();
  return name;
}

describe('动作比较选择', () => {
  it('同版本训练状态恢复时保留前三个有效且不同的动作，收藏不受影响', async () => {
    const fixture = { ...localState, compareIds: invalidIds };
    const name = await restoreLocal(fixture);
    expect(useUserStore.persist.hasHydrated()).toBe(true);
    expect(useUserStore.getState()).toMatchObject({ compareIds: expectedIds, favorites: localState.favorites });

    const original = storage.get(name);
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState()).toMatchObject({ compareIds: expectedIds, favorites: localState.favorites });
    expect(storage.get(name)).toBe(original);
  });

  it('重复还原备份不会增加重复项、失效项和第四项', async () => {
    await restoreLocal(localState);
    const raw = exportBackup({ ...localState, compareIds: invalidIds, recentSearches: ['卧推'] }, now);
    for (let count = 0; count < 2; count += 1) {
      await useUserStore.getState().importBackup(raw);
      expect(useUserStore.getState()).toMatchObject({
        compareIds: expectedIds, recentSearches: ['卧推'], favorites: localState.favorites,
      });
    }
  });

  it('模拟远端重复合并后本地和新备份均受限，本地顺序优先', async () => {
    await restoreLocal({ ...localState, compareIds: ['0025', '0662'] });
    const remote = exportBackup({
      ...localState, compareIds: ['removed-exercise', '0662', '0662', '0289', '0577', '0033'], favorites: ['0033'],
    }, now);
    const uploads: string[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      if (init.method === 'GET') return { status: 200, text: async () => remote, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null } };
      if (init.method !== 'PUT' || !init.body) throw new Error('请求应上传应用合并后的备份');
      uploads.push(init.body);
      return { status: 204, text: async () => '', headers: { get: () => null } };
    };
    const config = { baseUrl: 'https://dav.example.invalid/kinetic/', username: 'fixture', password: 'fixture' };
    for (let count = 0; count < 2; count += 1) {
      await useUserStore.getState().mergeRemoteBackup(config, fetchImpl);
      expect(useUserStore.getState()).toMatchObject({ compareIds: ['0025', '0662', '0289'], favorites: ['0577', '0033'] });
    }
    expect(uploads.map((json) => (JSON.parse(json) as BackupFile).data.compareIds)).toEqual([
      ['0025', '0662', '0289'], ['0025', '0662', '0289'],
    ]);
  });

  it('多选阻止第四项，移除后可选择新动作，收藏与比较彼此独立', async () => {
    await restoreLocal({ ...localState, compareIds: expectedIds });
    const { toggleCompare, toggleFavorite } = useUserStore.getState();

    toggleCompare('0577');
    toggleCompare('removed-exercise');
    expect(useUserStore.getState().compareIds).toEqual(expectedIds);
    toggleCompare('0025');
    toggleCompare('0577');
    toggleFavorite('0662');
    expect(useUserStore.getState()).toMatchObject({ compareIds: ['0662', '0289', '0577'], favorites: ['0662', '0577'] });
  });
});
