import { describe, expect, it, vi } from 'vitest';
import { APPEARANCE_STORAGE_KEY, createAppearancePreference } from '@/theme/appearance-preference';

const userKey = 'kinetic-atlas-user-v1';

function fakeStorage(entries: [string, string][] = []) {
  const values = new Map(entries);
  const storage = {
    getItem: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    getAllKeys: vi.fn(() => Promise.resolve([...values.keys()])),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    }),
  };
  return { values, storage };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('设备外观设置', () => {
  it('旧安装无外观选择时先用夜间，只检查训练数据键名', async () => {
    const { storage } = fakeStorage([[userKey, 'fixture']]);
    const appearance = createAppearancePreference(storage);
    expect(appearance.getSnapshot().mode).toBeNull();
    await appearance.restore(userKey);
    expect(appearance.getSnapshot().mode).toBe('dark');
    expect(storage.getItem.mock.calls).toEqual([[APPEARANCE_STORAGE_KEY]]);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('新安装以后即使保存了训练数据，重启仍跟随系统', async () => {
    const { values, storage } = fakeStorage();
    const appearance = createAppearancePreference(storage);
    const restored = appearance.restore(userKey);
    values.set(userKey, 'fixture');
    await restored;
    expect(appearance.getSnapshot().mode).toBe('system');
    expect(values.get(APPEARANCE_STORAGE_KEY)).toBe('system');
    const restarted = createAppearancePreference(storage);
    await restarted.restore(userKey);
    expect(restarted.getSnapshot().mode).toBe('system');
    expect(values.get(userKey)).toBe('fixture');
  });

  it('旧安装的明确日间选择优先，错误存储值可安全回退', async () => {
    const { storage, values } = fakeStorage([[userKey, 'fixture'], [APPEARANCE_STORAGE_KEY, 'light']]);
    const appearance = createAppearancePreference(storage);
    await appearance.restore(userKey);
    expect(appearance.getSnapshot().mode).toBe('light');

    values.set(APPEARANCE_STORAGE_KEY, '格式未知');
    const restarted = createAppearancePreference(storage);
    await restarted.restore(userKey);
    expect(restarted.getSnapshot().mode).toBe('dark');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('存储读取失败时仍可使用保守的外观，保留原存储', async () => {
    const { storage } = fakeStorage([[userKey, 'fixture']]);
    storage.getItem.mockRejectedValueOnce(new Error('读失败'));
    const appearance = createAppearancePreference(storage);
    await appearance.restore(userKey);
    expect(appearance.getSnapshot().mode).toBe('dark');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('还原晚到时，当前选择先显示并在重启后保留', async () => {
    const { storage, values } = fakeStorage([[userKey, 'fixture']]);
    const stored = deferred<string | null>();
    storage.getItem.mockReturnValueOnce(stored.promise);
    const appearance = createAppearancePreference(storage);
    const restored = appearance.restore(userKey);
    expect(appearance.getSnapshot().mode).toBeNull();
    await appearance.setMode('light');
    stored.resolve('dark');
    await restored;
    expect(appearance.getSnapshot().mode).toBe('light');
    expect(values.get(APPEARANCE_STORAGE_KEY)).toBe('light');
  });

  it('前一次保存仍在进行时，最后一次手选决定显示和重启结果', async () => {
    const { values, storage } = fakeStorage();
    const saveStarted = deferred<void>();
    const releaseSave = deferred<void>();
    storage.setItem.mockImplementationOnce(async (key, value) => {
      saveStarted.resolve();
      await releaseSave.promise;
      values.set(key, value);
    });
    const appearance = createAppearancePreference(storage);
    const first = appearance.setMode('light');
    await saveStarted.promise;
    const second = appearance.setMode('system');
    const last = appearance.setMode('dark');
    expect(appearance.getSnapshot().mode).toBe('dark');
    releaseSave.resolve();
    await Promise.all([first, second, last]);
    expect(storage.setItem.mock.calls).toEqual([
      [APPEARANCE_STORAGE_KEY, 'light'], [APPEARANCE_STORAGE_KEY, 'dark'],
    ]);
    const restarted = createAppearancePreference(storage);
    await restarted.restore(userKey);
    expect(restarted.getSnapshot().mode).toBe('dark');
  });

  it('保存失败可再次选择重试，训练数据未修改', async () => {
    const { storage, values } = fakeStorage([[userKey, 'fixture']]);
    storage.setItem.mockRejectedValueOnce(new Error('写失败'));
    const appearance = createAppearancePreference(storage);
    await appearance.setMode('light');
    expect(appearance.getSnapshot()).toEqual({ mode: 'light', saveFailed: true });
    await appearance.setMode('light');
    expect(appearance.getSnapshot()).toEqual({ mode: 'light', saveFailed: false });
    expect(values.get(APPEARANCE_STORAGE_KEY)).toBe('light');
    expect(values.get(userKey)).toBe('fixture');
  });
});
