import { describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import { createRecoveryPointStorage, RECOVERY_POINT_MAX_BYTES, RecoveryPointChangedError } from '@/services/recovery-point-repository';
import { createBrowserRecoveryPointFiles } from '@/services/recovery-point-storage.web';
import { currentFixture, customExerciseId, fixtureEnd, localKey, privateNote } from './fixtures/recovery-drill';
import { memoryRecoveryPointFiles } from './fixtures/recovery-point-storage';

const firstTime = Date.parse(fixtureEnd);

function backup(tag = '首次') {
  const local = currentFixture();
  const file = JSON.parse(exportBackup({ ...local, favorites: [tag] }, fixtureEnd));
  return JSON.stringify({ ...file, localExerciseNotes: { [customExerciseId]: privateNote } });
}

/** 模拟 IndexedDB 请求已完成，但 readwrite 事务仍在等提交或中止。 */
function heldBrowserWrite() {
  const values = new Map<string, string>();
  let notifyEntered!: (finish: (saved: boolean) => void) => void;
  const entered = new Promise<(saved: boolean) => void>((resolve) => { notifyEntered = resolve; });
  const database = {
    transaction: vi.fn((_name: string, mode: IDBTransactionMode) => {
      const staged = new Map(values);
      let outstanding = 0;
      let cancelled = false;
      const transaction = {
        error: null as DOMException | null,
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
        abort: () => { cancelled = true; transaction.onabort?.(); },
        objectStore: () => ({
          get: (name: string) => request(() => staged.get(name)),
          getAllKeys: () => request(() => [...staged.keys()]),
          add: (data: string, name: string) => request(() => staged.set(name, data)),
        }),
      };
      function request<T>(perform: () => T) {
        const result = { result: undefined as T | undefined, onsuccess: undefined as (() => void) | undefined };
        ++outstanding;
        queueMicrotask(() => {
          result.result = perform();
          result.onsuccess?.();
          if (--outstanding || cancelled) return;
          if (mode === 'readonly') { transaction.oncomplete?.(); return; }
          notifyEntered((saved) => {
            if (saved) {
              for (const [name, data] of staged) values.set(name, data);
              transaction.oncomplete?.();
            } else {
              transaction.error = new DOMException('模拟容量不足', 'QuotaExceededError');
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
  return { entered, values, getIndexedDB: () => factory as unknown as IDBFactory, database };
}

describe('导入前本机恢复点仓储', () => {
  it('正式位置回读后才发布，应用重开仍可读取中文备份与本机备注', async () => {
    const { files, values } = memoryRecoveryPointFiles();
    const repository = createRecoveryPointStorage(files, () => firstTime);
    const json = backup();
    const point = await repository.prepare(json, 'incremental');
    expect(point).toMatchObject({ createdAt: fixtureEnd, bytes: Buffer.byteLength(json, 'utf8'), counts: { plans: 1, logs: 1 } });
    expect(await repository.read(point.id)).toBe(json);
    expect([...values.values()].join('')).not.toContain(localKey);
    await repository.confirm(point.id);
    const restarted = createRecoveryPointStorage(files, () => firstTime);
    expect(await restarted.list()).toEqual({ points: [point], issue: null });
    expect(await restarted.read(point.id)).toContain(privateNote);
  });

  it('空间失败、回读坏字节和反复主写失败都保留上一份已核验的副本', async () => {
    const { files, values } = memoryRecoveryPointFiles();
    const repository = createRecoveryPointStorage(files, () => firstTime);
    const good = await repository.prepare(backup(), 'overwrite');
    await repository.confirm(good.id);
    const add = vi.spyOn(files, 'add').mockRejectedValueOnce(new DOMException('模拟配额不足', 'QuotaExceededError'));
    await expect(repository.prepare(backup('空间不足'), 'overwrite')).rejects.toThrow('存储空间');
    add.mockRestore();
    const read = vi.spyOn(files, 'get').mockResolvedValueOnce('损坏');
    await expect(repository.prepare(backup('坏字节'), 'overwrite')).rejects.toThrow('无法保存并核对');
    read.mockRestore();
    for (const reason of ['overwrite', 'rollback', 'incremental'] as const) {
      const failedMain = await repository.prepare(backup(reason), reason, good.id);
      await repository.discard(failedMain.id);
    }
    expect(await repository.list()).toEqual({ points: [good], issue: null });
    expect(values.size).toBe(2);
    expect(await repository.read(good.id)).toBe(backup());
  });

  it('确认新提交后轮换较早文件，准备期间保留旧点且设备时钟回拨时仍按写入顺序', async () => {
    const { files } = memoryRecoveryPointFiles();
    let time = firstTime;
    const repository = createRecoveryPointStorage(files, () => time--);
    const saved = [];
    for (const name of ['第一', '第二', '第三']) {
      const point = await repository.prepare(backup(name), 'overwrite');
      await repository.confirm(point.id);
      saved.unshift(point);
    }
    const next = await repository.prepare(backup('第四'), 'rollback', saved[0]!.id);
    expect((await repository.list()).points).toEqual([next, ...saved]);
    await repository.confirm(next.id);
    expect((await repository.list()).points).toEqual([next, ...saved.slice(0, 2)]);
    await expect(repository.read(saved[2]!.id)).rejects.toThrow('被清理');
    await expect(repository.prepare(backup(), 'rollback', saved[0]!.id)).rejects.toBeInstanceOf(RecoveryPointChangedError);
  });

  it('损坏记录不会进入列表或回滚，确认后持久化损坏仍返回可见提示', async () => {
    const { files, values } = memoryRecoveryPointFiles();
    const repository = createRecoveryPointStorage(files, () => firstTime);
    const original = await repository.prepare(backup(), 'overwrite');
    await repository.confirm(original.id);
    const latest = await repository.prepare(backup('新内容'), 'rollback', original.id);
    await repository.confirm(latest.id);
    const name = `${latest.id}.json`;
    values.set(name, values.get(name)!.replace('新内容', '坏内容'));
    const listing = await repository.list();
    expect(listing.points).toEqual([original]);
    expect(listing.issue).toMatch(/有恢复点已损坏/);
    await expect(repository.read(latest.id)).rejects.toThrow('已损坏');
    expect(await repository.read(original.id)).toBe(backup());
  });

  it('保护相同预览的并行回滚，未确认的唯一副本也不会被清除', async () => {
    const { files } = memoryRecoveryPointFiles();
    const repository = createRecoveryPointStorage(files, () => firstTime);
    const first = await repository.prepare(backup(), 'incremental');
    await repository.discard(first.id);
    const other = createRecoveryPointStorage(files, () => firstTime);
    const results = await Promise.allSettled([
      repository.prepare(backup('第一次尝试'), 'rollback', first.id),
      other.prepare(backup('第二次尝试'), 'rollback', first.id),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const [rejection] = results.filter((result) => result.status === 'rejected');
    expect(rejection!.reason).toBeInstanceOf(RecoveryPointChangedError);
    expect(await other.read(first.id)).toBe(backup());
  });

  it('拒绝超限正文、凭据和不属于文件动作的本机备注', async () => {
    const { files, values } = memoryRecoveryPointFiles();
    const repository = createRecoveryPointStorage(files);
    const json = JSON.parse(backup());
    json.data.aiSettings.apiKey = localKey;
    await expect(repository.prepare(JSON.stringify(json), 'overwrite')).rejects.toThrow('未通过恢复点校验');
    json.data.aiSettings.apiKey = '';
    json.localExerciseNotes.unknown = privateNote;
    await expect(repository.prepare(JSON.stringify(json), 'overwrite')).rejects.toThrow('未通过恢复点校验');
    await expect(repository.prepare('中'.repeat(Math.floor(RECOVERY_POINT_MAX_BYTES / 3) + 1), 'overwrite')).rejects.toThrow('16 MB');
    expect(values.size).toBe(0);
  });

  it.each([true, false])('浏览器等待存储事务提交，模拟事务成功为 %s', async (saved) => {
    const { entered, values, getIndexedDB, database } = heldBrowserWrite();
    const repository = createRecoveryPointStorage(createBrowserRecoveryPointFiles(getIndexedDB));
    const json = backup();
    const preparing = repository.prepare(json, 'incremental');
    const finish = await entered;
    expect(values.size).toBe(0);
    expect(database.transaction).toHaveBeenCalledWith('recovery-points', 'readwrite', { durability: 'strict' });
    finish(saved);
    if (saved) {
      const point = await preparing;
      expect(values.size).toBe(1);
      expect(await repository.read(point.id)).toBe(json);
    } else {
      await expect(preparing).rejects.toThrow('无法保存并核对');
      expect(values.size).toBe(0);
    }
  });
});
