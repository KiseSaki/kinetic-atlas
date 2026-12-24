import { describe, expect, it, vi } from 'vitest';
import { aiCredential as web } from '@/services/ai-credential';
import { aiCredential as native, createNativeAICredential, type NativeCredentialStorage } from '../src/services/ai-credential';
import { createAICredential } from '@/services/ai-credential-shared';

const platform = vi.hoisted(() => ({
  binding: new Map<string, string>(),
  secrets: new Map<string, string>(),
  available: vi.fn(async () => true),
  setSecret: vi.fn(async (name: string, value: string, _options: object) => { platform.secrets.set(name, value); }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (name: string) => platform.binding.get(name) ?? null,
    setItem: async (name: string, value: string) => platform.binding.set(name, value),
  },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  isAvailableAsync: platform.available,
  setItemAsync: platform.setSecret,
  getItemAsync: async (name: string) => platform.secrets.get(name) ?? null,
  deleteItemAsync: async (name: string) => platform.secrets.delete(name),
}));

const first = '测试凭据:甲';
const next = '测试凭据:乙';

function disk() {
  const state = { binding: null as string | null, secret: null as string | null };
  let counter = 0;
  const events: string[] = [];
  const storage = {
    newId: () => '本机-' + ++counter,
    readBinding: vi.fn(async () => { events.push('读标记'); return state.binding; }),
    writeBinding: vi.fn(async (value: string) => { events.push('标记-' + value); state.binding = value; }),
    readSecret: vi.fn(async () => { events.push('读安全存储'); return state.secret; }),
    writeSecret: vi.fn(async (value: string) => { events.push('写安全存储'); state.secret = value; }),
    deleteSecret: vi.fn(async () => { events.push('删除'); state.secret = null; }),
  } satisfies NativeCredentialStorage;
  return { state, events, storage, start: () => createNativeAICredential(storage) };
}

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { resolve, promise };
}

describe('AI 凭据的作用域', () => {
  it('Web 迁移、修改和清除仅影响当前页面，快照与订阅不带明文', async () => {
    const updates: string[] = [];
    const stop = web.subscribe(() => updates.push(JSON.stringify(web.getSnapshot())));
    expect(web.getSnapshot().scope).toBe('session');
    expect(await web.restore(first)).toBe(true);
    expect(web.readKey()).toBe(first);
    const revision = web.getSnapshot().revision;
    expect(await web.save('  ' + next + '  ')).toBe(true);
    await web.restore(first);
    expect(web.readKey()).toBe(next);
    expect(web.getSnapshot().revision).toBeGreaterThan(revision);
    expect(createAICredential().readKey()).toBe('');
    expect(await web.clear()).toBe(true);
    await web.restore(first);
    expect(web.readKey()).toBe('');
    stop();
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.join('')).not.toContain('测试凭据');
    expect(platform.binding.size).toBe(0);
    expect(platform.available).not.toHaveBeenCalled();
  });

  it('原生入口使用本机解锁访问级别，普通存储只落随机标记，不支持时禁止启用', async () => {
    vi.stubGlobal('expo', { uuidv4: () => '安装标记' });
    try {
      platform.available.mockResolvedValueOnce(false);
      expect(await native.restore(first)).toBe(false);
      expect(native.readKey()).toBe('');
      expect(platform.binding.size).toBe(0);
      expect(platform.setSecret).not.toHaveBeenCalled();
      expect(await native.save(next)).toBe(true);
      expect(native.getSnapshot()).toMatchObject({ scope: 'device', available: true });
      expect([...platform.binding.values()]).toEqual(['安装标记']);
      expect(platform.setSecret).toHaveBeenCalledWith(expect.any(String), '安装标记:' + next, {
        keychainAccessible: 6, keychainService: expect.any(String),
      });
      native.deactivate();
      expect(await native.restore()).toBe(true);
      expect(native.readKey()).toBe(next);
      expect(await native.clear()).toBe(true);
      expect(platform.secrets.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('同机迁移和中断', () => {
  it('先回读核验再绑定。主记录写回中断后可重试，旧值不能覆盖已确认的新值', async () => {
    const { start, storage, events } = disk();
    const a = start();
    expect(await a.restore(first)).toBe(true);
    expect(events).toEqual(['读标记', '写安全存储', '读安全存储', '标记-本机-1', '读标记']);
    a.deactivate();
    expect(a.readKey()).toBe('');
    expect(await a.restore(first)).toBe(true);
    expect(storage.writeSecret).toHaveBeenCalledTimes(1);
    expect(await a.save(next)).toBe(true);
    const restart = start();
    expect(await restart.restore(first)).toBe(true);
    expect(restart.readKey()).toBe(next);
    expect(storage.writeSecret).toHaveBeenCalledTimes(2);
  });

  it('卸载只留下系统条目、备份只剩标记或标记不匹配时均不启用', async () => {
    const { start, state, storage } = disk();
    await start().save(first);
    const original = state.binding;
    state.binding = null;
    storage.readSecret.mockClear();
    const reinstalled = start();
    expect(await reinstalled.restore()).toBe(true);
    expect(storage.readSecret).not.toHaveBeenCalled();
    expect(reinstalled.readKey()).toBe('');
    state.binding = '来自其他安装';
    expect(await reinstalled.restore()).toBe(false);
    state.binding = original;
    state.secret = null;
    expect(await reinstalled.restore(first)).toBe(false);
    expect(reinstalled.readKey()).toBe('');
  });

  it('安全存储异常或写回不一致均停用，错误文本不带底层原文，旧主记录可重试', async () => {
    const { start, state, storage } = disk();
    const a = start();
    storage.writeSecret.mockRejectedValueOnce(new Error(first));
    expect(await a.restore(first)).toBe(false);
    expect(a.getSnapshot()).toMatchObject({ status: 'error', available: false });
    expect(JSON.stringify(a.getSnapshot())).not.toContain(first);
    storage.readSecret.mockResolvedValueOnce('返回其他值');
    expect(await a.restore(first)).toBe(false);
    expect(state.binding).toBeNull();
    expect(await a.restore(first)).toBe(true);
    storage.readSecret.mockRejectedValueOnce(new Error(first));
    expect(await a.restore()).toBe(false);
    expect(a.readKey()).toBe('');
    expect(await a.restore()).toBe(true);
    expect(a.readKey()).toBe(first);
  });

  it('主动保存后绑定失败，不从残留的旧主记录覆盖新条目', async () => {
    const { start, state, storage } = disk();
    const a = start();
    await a.restore(first);
    storage.writeBinding.mockImplementationOnce(async (value) => { state.binding = value; })
      .mockRejectedValueOnce(new Error(next));
    expect(await a.save(next)).toBe(false);
    expect(a.readKey()).toBe('');
    const restart = start();
    expect(await restart.restore(first)).toBe(false);
    expect(state.secret).toBe('本机-2:' + next);
    expect(restart.readKey()).toBe('');
    expect(await restart.save(next)).toBe(true);
    expect(restart.readKey()).toBe(next);
  });
});

describe('清除和并发', () => {
  it('先同步撤销后核删，删除无效时冷启动不能复活，重试后清除记录仍阻止旧值', async () => {
    const { start, storage, events } = disk();
    const a = start();
    await a.save(first);
    events.length = 0;
    storage.deleteSecret.mockImplementationOnce(async () => { events.push('删除'); });
    const pending = a.clear();
    expect(a.readKey()).toBe('');
    expect(a.getSnapshot()).toMatchObject({ status: 'clearing', clearPending: true });
    expect(await pending).toBe(false);
    expect(events).toEqual(['标记-clearing', '读标记', '删除', '读安全存储']);
    const retry = start();
    expect(await retry.restore(first)).toBe(false);
    expect(retry.getSnapshot()).toMatchObject({ status: 'error', clearPending: true });
    expect(await retry.save(next)).toBe(false);
    expect(await retry.clear()).toBe(true);
    const restart = start();
    expect(await restart.restore(first)).toBe(true);
    expect(restart.readKey()).toBe('');
    expect(restart.getSnapshot().clearPending).toBe(false);
  });

  it.each(['writeBinding', 'deleteSecret', 'readSecret'] as const)('清除过程中 %s 异常必须重试，重启也不能启用残留值', async (step) => {
    const { start, storage } = disk();
    const a = start();
    await a.save(first);
    storage[step].mockRejectedValueOnce(new Error(first));
    expect(await a.clear()).toBe(false);
    expect(a.getSnapshot()).toMatchObject({ status: 'error', clearPending: true, available: false });
    expect(JSON.stringify(a.getSnapshot())).not.toContain(first);
    const restart = start();
    expect(await restart.restore(first)).toBe(false);
    expect(restart.readKey()).toBe('');
    expect(await a.clear()).toBe(true);
  });

  it('迟到的保存不能发布旧值，改回同一凭据也必须变更请求版本', async () => {
    const { start, storage, state } = disk();
    const a = start();
    await a.save(first);
    const before = a.getSnapshot().revision;
    const started = deferred();
    const release = deferred();
    storage.writeSecret.mockImplementationOnce(async (value) => {
      started.resolve();
      await release.promise;
      state.secret = value;
    });
    const available: string[] = [];
    a.subscribe(() => { if (a.getSnapshot().available) available.push(a.readKey()); });
    const slow = a.save(next);
    await started.promise;
    const latest = a.save(first);
    expect(a.readKey()).toBe('');
    release.resolve();
    expect(await slow).toBe(false);
    expect(await latest).toBe(true);
    expect(available).toEqual([first]);
    expect(a.getSnapshot().revision).toBeGreaterThan(before);
    const restart = start();
    await restart.restore();
    expect(restart.readKey()).toBe(first);
  });

  it('主动保存和旧主记录重载同时发起时只提交本次输入', async () => {
    const { start, storage } = disk();
    const a = start();
    const saving = a.save(next);
    const loading = a.restore(first);
    expect(await Promise.all([saving, loading])).toEqual([true, true]);
    expect(a.readKey()).toBe(next);
    expect(storage.writeSecret).toHaveBeenCalledTimes(1);
  });

  it('清除与旧读取同时发生时，不启用迟到的读取结果', async () => {
    const { start, storage, state } = disk();
    await start().save(first);
    const started = deferred();
    const release = deferred();
    storage.readSecret.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return state.secret;
    });
    const a = start();
    const available: boolean[] = [];
    a.subscribe(() => { available.push(a.getSnapshot().available); });
    const slow = a.restore();
    await started.promise;
    const clearing = a.clear();
    release.resolve();
    expect(await slow).toBe(false);
    expect(await clearing).toBe(true);
    expect(available).not.toContain(true);
    expect(state.secret).toBeNull();
  });
});
