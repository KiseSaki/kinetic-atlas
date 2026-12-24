import { describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import { createDailyBackupStorage, dailyBackupNames, DailyBackupChangedError } from '@/services/daily-backup-repository';
import { shiftLocalDateKey, toLocalDateKey } from '@/services/calendar-service';
import { currentFixture, customExerciseId, fixtureEnd, privateNote } from './fixtures/recovery-drill';
import { memoryRecoveryPointFiles } from './fixtures/recovery-point-storage';

const firstDay = '2024-02-27';
const firstTime = Date.parse(fixtureEnd);

function backup(tag = '合成备份') {
  const local = currentFixture();
  const file = JSON.parse(exportBackup({ ...local, favorites: [tag] }, fixtureEnd));
  return JSON.stringify({ ...file, localExerciseNotes: { [customExerciseId]: privateNote } });
}

function fixture() {
  const backing = memoryRecoveryPointFiles(dailyBackupNames);
  return { ...backing, open: () => createDailyBackupStorage(backing.files, () => firstTime) };
}

describe('本机每日归档仓储', () => {
  it('新安装空库不占当天名额，已验证归档在重开后同一天也只写一次', async () => {
    const { open, values } = fixture();
    const store = open();
    const snapshot = vi.fn(() => backup());
    expect(await store.ensure(firstDay, () => null)).toBe('empty');
    expect(values.size).toBe(0);
    expect(await store.ensure(firstDay, snapshot)).toBe('saved');
    expect(await open().ensure(firstDay, snapshot)).toBe('present');
    expect(snapshot).toHaveBeenCalledTimes(1);
    const listing = await store.list(firstDay);
    expect(listing).toMatchObject({ enabled: true, issue: null, clearedToday: false, points: [{ date: firstDay, counts: { plans: 1, logs: 1 } }] });
    expect(await store.read(firstDay, listing.points[0]!.fingerprint)).toBe(backup());
  });

  it('跨闰日、月末或时区换日只留下最近七个自然日的归档', async () => {
    const { open, values } = fixture();
    const store = open();
    const days = Array.from({ length: 9 }, (_value, offset) => shiftLocalDateKey(firstDay, offset));
    expect(days.slice(1, 4)).toEqual(['2024-02-28', '2024-02-29', '2024-03-01']);
    for (const day of days) await store.ensure(day, () => backup(day));
    expect((await store.list(days.at(-1)!)).points.map(({ date }) => date)).toEqual(days.slice(-7).reverse());
    expect(values.size).toBe(7);
    await expect(store.read(firstDay)).rejects.toBeInstanceOf(DailyBackupChangedError);
    const localLate = new Date(2024, 2, 8, 23, 55);
    const localEarly = new Date(2024, 2, 9, 0, 5);
    expect(toLocalDateKey(localLate)).toBe('2024-03-08');
    expect(toLocalDateKey(localEarly)).toBe('2024-03-09');
    await store.ensure(toLocalDateKey(localEarly), () => backup('跨日'));
    expect((await store.list(toLocalDateKey(localEarly))).points[0]?.date).toBe('2024-03-09');
  });

  it('持久化启停，清理当日自动跳过且无法读旧指纹，次日恢复；独立恢复点与暂存隔离', async () => {
    const { open, values } = fixture();
    const repository = open();
    const tomorrow = shiftLocalDateKey(firstDay, 1);
    await repository.ensure(firstDay, () => backup());
    const saved = (await repository.list(firstDay)).points[0]!;
    values.set('0000000000000001.json', '模拟独立恢复点');
    values.set('writing.pending', '中断的每日备份暂存');
    await repository.setEnabled(false);
    const restarted = open();
    expect(await restarted.ensure(tomorrow, () => backup())).toBe('disabled');
    expect((await restarted.list(tomorrow)).points).toEqual([saved]);
    await restarted.clear(firstDay);
    expect(values.get('0000000000000001.json')).toBe('模拟独立恢复点');
    expect(values.has('writing.pending')).toBe(false);
    expect(await restarted.list(firstDay)).toEqual({ enabled: false, points: [], issue: null, clearedToday: true });
    await expect(restarted.read(firstDay, saved.fingerprint)).rejects.toBeInstanceOf(DailyBackupChangedError);
    await restarted.setEnabled(true);
    expect(await open().ensure(firstDay, () => backup())).toBe('cleared');
    expect(await open().ensure(tomorrow, () => backup())).toBe('saved');
  });

  it('损坏备份可见，同日新副本写并回读成功后修复旧损坏文件', async () => {
    const { open, values } = fixture();
    const store = open();
    await store.ensure(firstDay, () => backup());
    const previous = (await store.list(firstDay)).points[0]!;
    const originalName = [...values.keys()][0]!;
    values.set(originalName, values.get(originalName)!.replace('合成备份', '损坏备份'));
    expect(await store.list(firstDay)).toMatchObject({ points: [], issue: expect.stringContaining('已损坏') });
    await expect(store.read(firstDay, previous.fingerprint)).rejects.toThrow('已损坏');
    expect(await store.ensure(firstDay, () => backup('修复备份'))).toBe('saved');
    expect(values.has(originalName)).toBe(false);
    expect((await store.list(firstDay)).issue).toBeNull();
    await expect(store.read(firstDay, previous.fingerprint)).rejects.toBeInstanceOf(DailyBackupChangedError);
    expect(await store.read(firstDay)).toContain('修复备份');
  });

  it('配额和写入回读失败会保留更早仍有效的归档', async () => {
    const { open, files, values } = fixture();
    const store = open();
    const tomorrow = shiftLocalDateKey(firstDay, 1);
    await store.ensure(firstDay, () => backup());
    const add = vi.spyOn(files, 'add').mockRejectedValueOnce(new DOMException('模拟配额不足', 'QuotaExceededError'));
    await expect(store.ensure(tomorrow, () => backup('失败'))).rejects.toThrow('存储空间');
    add.mockRestore();
    const get = vi.spyOn(files, 'get').mockResolvedValueOnce('损坏');
    await expect(store.ensure(tomorrow, () => backup('回读失败'))).rejects.toThrow('回读失败');
    get.mockRestore();
    expect((await store.list(tomorrow)).points.map(({ date }) => date)).toEqual([firstDay]);
    expect(values.size).toBe(1);
    expect(await store.ensure(tomorrow, () => backup('重试'))).toBe('saved');
  });

  it('并行标签只提交一个同日归档，已获旧设置的异步写无法覆盖清理标记', async () => {
    const { open, files } = fixture();
    const a = open();
    const b = open();
    const outcomes = await Promise.all([
      a.ensure(firstDay, () => backup('标签 A')),
      b.ensure(firstDay, () => backup('标签 B')),
    ]);
    expect(outcomes.sort()).toEqual(['present', 'saved']);
    expect((await b.list(firstDay)).points).toHaveLength(1);
    const tomorrow = shiftLocalDateKey(firstDay, 1);
    let allowWrite!: () => void;
    let reached!: () => void;
    const held = new Promise<void>((resolve) => { reached = resolve; });
    const proceed = new Promise<void>((resolve) => { allowWrite = resolve; });
    const add = files.add;
    const hook = vi.spyOn(files, 'add').mockImplementationOnce(async (...args) => {
      reached();
      await proceed;
      return add(...args);
    });
    const pending = a.ensure(tomorrow, () => backup('清理前正在写'));
    await held;
    await b.clear(tomorrow);
    allowWrite();
    expect(await pending).toBe('cleared');
    expect((await a.list(tomorrow)).points).toEqual([]);
    hook.mockRestore();
  });

  it('日期回拨时归档暂时移出列表，恢复日期后仍可核对', async () => {
    const { open } = fixture();
    const store = open();
    const tomorrow = shiftLocalDateKey(firstDay, 1);
    await store.ensure(tomorrow, () => backup('回拨前的归档'));
    expect(await store.list(firstDay)).toMatchObject({ points: [], issue: expect.stringContaining('设备日期早于') });
    await store.ensure(firstDay, () => backup('回拨后归档'));
    expect((await store.list(tomorrow)).points.map(({ date }) => date)).toEqual([tomorrow, firstDay]);
    await expect(store.ensure('2024-02-30', () => backup())).rejects.toThrow('有效的设备日期');
  });

  it('停用后过期、超限或清理中断时仍报告可清理的文件', async () => {
    const { open, values, files } = fixture();
    const store = open();
    await store.ensure(firstDay, () => backup());
    await store.setEnabled(false);
    const later = shiftLocalDateKey(firstDay, 20);
    expect(await store.list(later)).toMatchObject({ enabled: false, points: [], issue: expect.stringContaining('超过七天') });
    for (let index = 1; index <= 7; index++) {
      const date = shiftLocalDateKey(later, index);
      values.set(`archive-${date}-${String(index).padStart(16, '0')}.json`, '模拟未清理的文件');
    }
    expect((await store.list(later)).issue).toContain('容量上限');
    const remove = vi.spyOn(files, 'remove').mockRejectedValueOnce(new Error('模拟第一次清理中断'));
    await expect(store.clear(firstDay)).rejects.toThrow('清理未完成');
    remove.mockRestore();
    expect((await open().list(firstDay)).issue).toContain('仍有上次未清理');
    await open().clear(later);
    expect((await open().list(later))).toEqual({ enabled: false, points: [], issue: null, clearedToday: true });
    expect([...values.keys()].every((name) => name.startsWith('settings-'))).toBe(true);
  });
});
