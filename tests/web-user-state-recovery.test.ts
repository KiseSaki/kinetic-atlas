import { describe, expect, it, vi } from 'vitest';
import { cleanCredentialCopies, createUserStateStorage, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { createWebUserStateRecovery } from '@/stores/web-user-state-recovery';
import { currentFixture, fixtureEnd, localKey, original } from './fixtures/recovery-drill';

const mainKey = USER_STATE_STORAGE_KEY;
const copyKey = `${mainKey}-before-v${USER_STATE_VERSION}`;
const previousVersion = USER_STATE_VERSION - 1;

function localStorageFixture(limit = 5 * 1024 * 1024) {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      const other = [...values].reduce((size, [name, raw]) => name === key ? size : size + name.length + raw.length, 0);
      if (other + key.length + value.length > limit) throw new DOMException('模拟浏览器配额不足', 'QuotaExceededError');
      values.set(key, value);
    },
    removeItem(key: string) { values.delete(key); },
    getAllKeys: async () => [...values.keys()],
  };
}

function indexedDBFixture(beforeWrite: (finish: (success: boolean) => void) => void = (finish) => finish(true)) {
  const values = new Map<string, string>();
  const database = {
    createObjectStore: vi.fn(), close: vi.fn(),
    transaction: vi.fn((_name: string, mode: IDBTransactionMode) => {
      const staged = new Map(values);
      let outstanding = 0;
      const transaction = {
        error: null as DOMException | null,
        onabort: undefined as (() => void) | undefined,
        oncomplete: undefined as (() => void) | undefined,
        objectStore: () => ({
          get: (key: string) => request(() => staged.get(key)),
          add: (value: string, key: string) => request(() => staged.set(key, value)),
          put: (value: string, key: string) => request(() => staged.set(key, value)),
          getAllKeys: () => request(() => [...staged.keys()]),
        }),
      };
      function request<T>(run: () => T) {
        const result = { result: undefined as T | undefined, onsuccess: undefined as (() => void) | undefined };
        outstanding += 1;
        queueMicrotask(() => {
          result.result = run();
          result.onsuccess?.();
          if (--outstanding > 0) return;
          if (mode === 'readonly') transaction.oncomplete?.();
          else beforeWrite((success) => {
            if (success) {
              for (const [key, value] of staged) values.set(key, value);
              transaction.oncomplete?.();
            } else {
              transaction.error = new DOMException('模拟事务中止', 'QuotaExceededError');
              transaction.onabort?.();
            }
          });
        });
        return result;
      }
      return transaction;
    }),
  };
  const factory = {
    open: vi.fn(() => {
      const request = { result: database, onsuccess: undefined as (() => void) | undefined };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    }),
  };
  return { factory: factory as unknown as IDBFactory, values };
}

function previousState() {
  return { ...currentFixture(), bodyWeightDeletions: undefined };
}

function userStorage(disk: ReturnType<typeof localStorageFixture>, indexed: ReturnType<typeof indexedDBFixture>) {
  const recovery = createWebUserStateRecovery(() => indexed.factory);
  const adapter = createUserStateStorage(disk, undefined, undefined, undefined, {
    storage: disk, onConflict: vi.fn(), ensureRecoveryCopy: recovery.ensureCopy,
  });
  return { recovery, adapter };
}

describe('浏览器大状态升级恢复副本', () => {
  it('主状态可写但第二份旧式本地副本超额，999 场迁移等到新副本提交后才写主键', async () => {
    const disk = localStorageFixture();
    const workoutLogs = Array.from({ length: 999 }, (_, index) => ({
      ...original, id: `log-${index}`, sourceDraftId: `draft-${index}`,
      exercises: original.exercises.map((exercise) => ({ ...exercise, plannedSetCount: 10,
        sets: Array.from({ length: 10 }, (_, set) => ({ ...exercise.sets![0]!, id: `set-${set}`,
          note: `训练记录 ${index}-${set} ${'仅用于浏览器训练数据容量回归。'.repeat(12)}` })),
      })),
    }));
    const state = { ...previousState(), workoutLogRevisions: [], workoutLogs };
    const raw = JSON.stringify({ version: previousVersion, state });
    disk.setItem(mainKey, raw);
    expect(() => disk.setItem(copyKey, raw)).toThrowError(DOMException);

    let enter!: (commit: (success: boolean) => void) => void;
    const holding = new Promise<(success: boolean) => void>((resolve) => { enter = resolve; });
    const indexed = indexedDBFixture(enter);
    const { recovery, adapter } = userStorage(disk, indexed);
    const reading = adapter.getItem(mainKey);
    const commit = await holding;
    expect(indexed.values.has(copyKey)).toBe(false);
    expect(disk.getItem(mainKey)).toBe(raw);
    await expect(adapter.setItem(mainKey, { version: USER_STATE_VERSION, state: currentFixture() })).rejects.toThrow('请先完成恢复');
    commit(true);
    const migrated = (await reading)!;
    const copy = (await recovery.getItem(copyKey))!;
    expect(copy).not.toContain(localKey);
    expect(JSON.parse(copy)).toMatchObject({ version: previousVersion, state: { bodyWeightRecords: state.bodyWeightRecords } });
    expect(JSON.parse(copy).state.bodyWeightDeletions).toBeUndefined();
    expect(JSON.parse(copy).state.workoutLogs).toEqual(workoutLogs);
    await adapter.setItem(mainKey, { version: USER_STATE_VERSION, state: migrated.state });
    expect(disk.getItem(copyKey)).toBeNull();
    expect(JSON.parse(disk.getItem(mainKey)!)).toMatchObject({ version: USER_STATE_VERSION });
    expect((await userStorage(disk, indexed).adapter.getItem(mainKey))!.state.workoutLogs).toHaveLength(999);
  });

  it('事务失败拒绝主键迁移，重试保留已有副本并核对其内容', async () => {
    const disk = localStorageFixture();
    const raw = JSON.stringify({ version: previousVersion, state: previousState() });
    disk.setItem(mainKey, raw);
    let canCommit = false;
    const indexed = indexedDBFixture((finish) => finish(canCommit));
    const { recovery, adapter } = userStorage(disk, indexed);
    await expect(adapter.getItem(mainKey)).rejects.toThrow('无法保存升级前的恢复副本');
    expect(indexed.values.has(copyKey)).toBe(false);
    expect(disk.getItem(mainKey)).toBe(raw);
    await expect(adapter.setItem(mainKey, { version: USER_STATE_VERSION, state: currentFixture() })).rejects.toThrow('请先完成恢复');

    canCommit = true;
    expect((await adapter.getItem(mainKey))?.version).toBe(previousVersion);
    const verified = await recovery.getItem(copyKey);
    expect((await adapter.getItem(mainKey))?.version).toBe(previousVersion);
    expect(await recovery.getItem(copyKey)).toBe(verified);

    indexed.values.set(copyKey, '仍需保留的未知格式');
    await expect(adapter.getItem(mainKey)).rejects.toThrow('无法保存升级前的恢复副本');
    expect(disk.getItem(mainKey)).toBe(raw);
    expect(indexed.values.get(copyKey)).toBe('仍需保留的未知格式');
  });

  it('旧本地副本和新 IndexedDB 副本均能清理凭据并保留原版本字段', async () => {
    const disk = localStorageFixture();
    const indexed = indexedDBFixture();
    const { recovery } = userStorage(disk, indexed);
    const state = { ...previousState(), chatSessions: [{ id: 'copy-chat', title: '副本', createdAt: fixtureEnd, updatedAt: fixtureEnd,
      messages: [{ id: 'copy-message', role: 'assistant', content: `模拟回显 ${localKey}`, timestamp: fixtureEnd }] }] };
    const raw = JSON.stringify({ version: previousVersion, state });
    const localCopy = `${mainKey}-before-v${previousVersion}`;
    disk.setItem(localCopy, raw);
    await recovery.setItem(copyKey, raw);
    expect(await cleanCredentialCopies(disk, localKey)).toBeNull();
    expect(await cleanCredentialCopies(recovery, localKey)).toBeNull();
    for (const cleaned of [disk.getItem(localCopy)!, (await recovery.getItem(copyKey))!]) {
      expect(cleaned).not.toContain(localKey);
      expect(JSON.parse(cleaned)).toMatchObject({ version: previousVersion, state: { workoutLogs: state.workoutLogs, aiSettings: { apiKey: '' } } });
    }
  });
});
