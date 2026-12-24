import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { createUserStateStorage, defaultProfile, type LocalBackupWrite, partializeUserState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';

const storage = new Map<string, string>();
const key = 'kinetic-atlas-user-v1';
const at = '2026-10-20T11:00:00.000Z';
let full = false;
let waitForWrite: Promise<boolean> | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (name: string) => storage.get(name) ?? null,
    setItem: async (name: string, value: string) => {
      if (name === key && waitForWrite) {
        const blocked = waitForWrite;
        waitForWrite = undefined;
        if (!await blocked) throw new Error('模拟前一笔写入失败');
      }
      if (name === key && full) throw new DOMException('模拟设备存储空间不足', 'QuotaExceededError');
      storage.set(name, value);
    },
    removeItem: async (name: string) => { storage.delete(name); },
  },
}));

const read = () => useUserStore.getState();

function startExercise(exerciseId = '0289') {
  expect(read().startFreeWorkout().status).toBe('started');
  const draft = read().activeWorkout!;
  expect(read().addWorkoutExercise(draft.id, 0, exerciseId).status).toBe('changed');
  const exercise = read().activeWorkout!.exercises[0]!;
  return { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId, setId: exercise.sets[0]!.id };
}

beforeEach(async () => {
  full = false;
  waitForWrite = undefined;
  storage.clear();
  await useUserStore.persist.rehydrate();
  useUserStore.setState({
    activePlanId: null, plans: [], activeWorkout: null, pendingWorkoutSave: null, workoutLogs: [], bodyWeightRecords: [],
    profile: defaultProfile,
  });
  await read().retryDataWrite();
});

describe('训练写盘失败与恢复', () => {
  it('未暂停的草稿回拨时不可确认、改休息或打卡，时钟恢复后才继续', async ({ onTestFinished }) => {
    const start = Date.parse('2026-10-20T17:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    onTestFinished(() => { vi.useRealTimers(); });
    const scope = startExercise();
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'add', type: 'working', sequence: 1 }).status).toBe('changed');
    const confirm = (setId: string) => read().applyWorkoutSetCommand({
      ...scope, setId, kind: 'confirm', confirmedAt: new Date().toISOString(), patch: { weightKg: 60, reps: 8 },
    });
    vi.setSystemTime(start + 60_000);
    expect(confirm(scope.setId).status).toBe('changed');
    await read().retryDataWrite();
    const original = read().activeWorkout!;
    const saved = storage.get(key);
    const next = original.exercises[0]!.sets[1]!.id;
    expect(original).not.toHaveProperty('pausedMs');
    expect(original.rest?.sourceSetId).toBe(scope.setId);

    vi.setSystemTime(start + 30_000);
    expect(confirm(next)).toMatchObject({ status: 'blocked', message: expect.stringContaining('系统时间') });
    read().extendRestTimer(15, original.rest!.id);
    read().stopRestTimer({ restId: original.rest!.id });
    expect(await read().completeWorkout({ draftId: scope.draftId })).toMatchObject({ status: 'blocked', message: expect.stringContaining('系统时间') });
    expect(read().activeWorkout).toBe(original);
    expect(storage.get(key)).toBe(saved);

    vi.setSystemTime(start + 100_000);
    expect(confirm(next).status).toBe('changed');
    expect(await read().completeWorkout({ draftId: scope.draftId })).toMatchObject({ status: 'completed' });
    expect(read().workoutLogs).toHaveLength(1);
    expect(read().workoutLogs[0]!.restSeconds).toBe(40);
  });

  it('自由训练只完成左侧时可暂停。暂停和恢复写失败后重试保留原时刻，等待重试不计为新增暂停', async ({ onTestFinished }) => {
    const start = Date.parse(at);
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    onTestFinished(() => { vi.useRealTimers(); });
    const scope = startExercise('0292');
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'set-side-mode', enabled: true }).status).toBe('changed');
    const confirm = (side: 'left' | 'right') => read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm-side', side, confirmedAt: new Date().toISOString(), patch: { reps: 8, weightKg: 10 },
    });
    expect(confirm('left').status).toBe('changed');
    await read().retryDataWrite();
    const running = read().activeWorkout!;
    expect(running.rest).toBeUndefined();
    full = true;
    vi.setSystemTime(start + 1_000);
    expect(await read().setWorkoutPaused(running, true)).toMatchObject({ status: 'pending-save', message: expect.stringContaining('尚未保存') });
    const paused = read().activeWorkout!;
    expect(read().pendingWorkoutPauseSaveId).toBe(scope.draftId);
    expect(paused.pausedAt).toBe(new Date().toISOString());
    expect(parseBackup(read().createBackup()).data.activeWorkout).toEqual(paused);
    expect(JSON.parse(storage.get(key)!).state.activeWorkout).toEqual(running);
    expect(confirm('right').status).toBe('blocked');
    expect(await read().retryWorkoutPauseSave(paused)).toMatchObject({ status: 'pending-save' });
    full = false;
    vi.setSystemTime(start + 2_000);
    expect(await read().retryWorkoutPauseSave(paused)).toEqual({ status: 'saved' });
    expect(read().pendingWorkoutPauseSaveId).toBeNull();
    await useUserStore.persist.rehydrate();
    const restored = read().activeWorkout!;
    expect(restored).toEqual(paused);
    expect(read().startFreeWorkout()).toMatchObject({ status: 'continued' });
    vi.setSystemTime(start + 999);
    expect(await read().setWorkoutPaused(restored, false)).toMatchObject({ status: 'blocked', message: expect.stringContaining('系统时间') });
    expect(read().activeWorkout).toBe(restored);
    vi.setSystemTime(start + 3_015);
    full = true;
    expect(await read().setWorkoutPaused(restored, false)).toMatchObject({ status: 'pending-save' });
    const resumed = read().activeWorkout!;
    expect(resumed.pausedMs).toBe(2_015);
    expect(resumed).not.toHaveProperty('pausedAt');
    expect(confirm('right').status).toBe('blocked');
    expect(JSON.parse(storage.get(key)!).state.activeWorkout).toEqual(paused);
    full = false;
    vi.setSystemTime(start + 9_000);
    expect(await read().retryWorkoutPauseSave(restored)).toMatchObject({ status: 'blocked' });
    expect(await read().retryWorkoutPauseSave(resumed)).toEqual({ status: 'saved' });
    expect(await read().retryWorkoutPauseSave(resumed)).toEqual({ status: 'unchanged' });
    expect(read().activeWorkout).toBe(resumed);
    expect(confirm('right').status).toBe('changed');
    expect(await read().completeWorkout({ draftId: scope.draftId })).toMatchObject({ status: 'completed' });
    await useUserStore.persist.rehydrate();
    const log = read().workoutLogs[0]!;
    expect(log).toMatchObject({ source: 'free', pausedMs: 2_015 });
    expect(log.exercises[0]?.sets?.[0]?.split).toMatchObject({ left: { confirmed: true }, right: { confirmed: true } });
  });

  it('未保存的暂停重启后按实际落盘稿恢复，允许明确放弃当前暂停稿', async () => {
    const scope = startExercise();
    await read().retryDataWrite();
    const running = read().activeWorkout!;
    full = true;
    expect(await read().setWorkoutPaused(running, true)).toMatchObject({ status: 'pending-save' });
    full = false;
    await useUserStore.persist.rehydrate();
    expect(read().activeWorkout).toEqual(running);
    expect(read().pendingWorkoutPauseSaveId).toBeNull();
    expect(await read().setWorkoutPaused(read().activeWorkout!, true)).toMatchObject({ status: 'saved' });
    expect(await read().discardWorkout(scope.draftId, read().activeWorkout!)).toBe(true);
    expect(read().activeWorkout).toBeNull();
    expect(read().workoutLogs).toEqual([]);
  });

  it('开练、添加、输入及确认连续写失败时保留内存草稿，重试持久化并可冷恢复', async () => {
    const original = storage.get(key);
    full = true;
    const scope = startExercise();
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { weightKg: 25, reps: 10 } }).status).toBe('changed');
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'confirm', confirmedAt: at }).status).toBe('changed');
    expect(await read().retryDataWrite()).toBe(false);
    expect(read().dataWriteFailed).toBe(true);
    expect(storage.get(key)).toBe(original);
    const unsaved = read().activeWorkout!;
    expect(unsaved.exercises[0]!.sets[0]).toMatchObject({ id: scope.setId, weightKg: 25, reps: 10, confirmedAt: at });
    expect(read().workoutLogs).toEqual([]);

    full = false;
    expect(await read().retryDataWrite()).toBe(true);
    expect(read().dataWriteFailed).toBe(false);
    await useUserStore.persist.rehydrate();
    expect(read().activeWorkout).toEqual(unsaved);
  });

  it('排队的后一笔保存成功会清掉上一笔失败提示，并保留最新的组输入', async () => {
    const scope = startExercise();
    await read().retryDataWrite();
    let release: ((saved: boolean) => void) | undefined;
    waitForWrite = new Promise((resolve) => { release = resolve; });
    const flags: boolean[] = [];
    const unsubscribe = useUserStore.subscribe((state, previous) => {
      if (state.dataWriteFailed !== previous.dataWriteFailed) flags.push(state.dataWriteFailed);
    });
    try {
      read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { reps: 8 } });
      read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { reps: 12 } });
      const last = read().retryDataWrite();
      release?.(false);
      expect(await last).toBe(true);
      expect(flags).toEqual([true, false]);
      expect(JSON.parse(storage.get(key)!).state.activeWorkout.exercises[0].sets[0].reps).toBe(12);
    } finally {
      unsubscribe();
    }
  });

  it('放弃未写盘时原草稿仍可恢复，存储恢复后仅明确重试才删除', async () => {
    const scope = startExercise();
    read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { reps: 10 } });
    await read().retryDataWrite();
    const original = read().activeWorkout!;
    const originalBytes = storage.get(key);
    full = true;
    expect(await read().discardWorkout(original.id, original)).toBe(false);
    expect(read().activeWorkout).toBe(original);
    expect(read().dataWriteFailed).toBe(true);
    expect(storage.get(key)).toBe(originalBytes);
    full = false;
    expect(await read().discardWorkout(original.id, original)).toBe(true);
    expect(read().activeWorkout).toBeNull();
    expect(JSON.parse(storage.get(key)!).state.activeWorkout).toBeNull();
    expect(read().workoutLogs).toEqual([]);
  });

  it('导入失败保留当前草稿与磁盘内容，重试成功才发布同 ID 草稿的输入重置', async () => {
    const scope = startExercise();
    read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { reps: 8 } });
    const oldBackup = exportBackup(partializeUserState(read()), at);
    read().applyWorkoutSetCommand({ ...scope, kind: 'edit', patch: { reps: 12 } });
    await read().retryDataWrite();
    const current = read().activeWorkout!;
    const raw = storage.get(key);
    const revision = read().backupRestoreRevision;
    full = true;
    await expect(read().importBackup(oldBackup, current)).rejects.toThrow('备份尚未保存');
    expect(read().activeWorkout).toBe(current);
    expect(read().backupRestoreRevision).toBe(revision);
    expect(storage.get(key)).toBe(raw);
    expect(read().dataWriteFailed).toBe(true);

    full = false;
    await read().importBackup(oldBackup, current);
    expect(read().backupRestoreRevision).toBe(revision + 1);
    expect(read().activeWorkout?.id).toBe(current.id);
    expect(read().activeWorkout?.exercises[0]!.sets[0]).toMatchObject({ id: scope.setId, reps: 8 });
    expect(JSON.parse(storage.get(key)!).state.activeWorkout.exercises[0].sets[0].reps).toBe(8);
  });
});

describe('同源浏览器主键写入保护', () => {
  function sharedBrowser() {
    const values = new Map<string, string>();
    let full = false;
    let locks = Promise.resolve();
    const disk = {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => {
        if (full && name === key) throw new Error('模拟浏览器配额不足');
        values.set(name, value);
      },
      removeItem: (name: string) => { values.delete(name); },
    };
    const lock = (write: () => void) => {
      const result = locks.then(write);
      locks = result.catch(() => undefined);
      return result;
    };
    const tab = (locked = true, local?: Parameters<typeof createUserStateStorage>[3]) => {
      const onConflict = vi.fn();
      const adapter = createUserStateStorage(disk, undefined, undefined, local, { storage: disk, ...(locked ? { lock } : {}), onConflict });
      return { adapter, onConflict };
    };
    return { disk, tab, setFull: (value: boolean) => { full = value; } };
  }

  it('同一草稿在 A 页打卡后，B 页排队操作无法复活草稿。显式重读后才可收藏', async () => {
    const scope = startExercise();
    const withDraft = partializeUserState(read());
    expect(read().applyWorkoutSetCommand({ ...scope, kind: 'confirm', confirmedAt: new Date().toISOString(), patch: { reps: 8 } }).status).toBe('changed');
    expect(await read().completeWorkout({ draftId: scope.draftId })).toMatchObject({ status: 'completed' });
    const completed = partializeUserState(read());
    const staleFavorite = { ...withDraft, favorites: ['0025'] };
    const browser = sharedBrowser();
    browser.disk.setItem(key, JSON.stringify({ version: USER_STATE_VERSION, state: withDraft }));
    const a = browser.tab();
    const b = browser.tab();
    await Promise.all([a.adapter.getItem(key), b.adapter.getItem(key)]);

    const settled = await Promise.allSettled([
      a.adapter.setItem(key, { version: USER_STATE_VERSION, state: completed }),
      b.adapter.setItem(key, { version: USER_STATE_VERSION, state: staleFavorite }),
      b.adapter.setItem(key, { version: USER_STATE_VERSION, state: { ...staleFavorite, favorites: ['0289'] } }),
    ]);
    expect(settled.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(b.onConflict).toHaveBeenCalledTimes(1);
    expect(b.adapter.checkBrowserFreshness()).toBe(false);
    expect(JSON.parse(browser.disk.getItem(key)!)).toMatchObject({ version: USER_STATE_VERSION, state: { activeWorkout: null, workoutLogs: completed.workoutLogs } });
    const current = (await b.adapter.getItem(key))!.state;
    await b.adapter.setItem(key, { version: USER_STATE_VERSION, state: { ...current, favorites: ['0025'] } });
    expect(JSON.parse(browser.disk.getItem(key)!)).toMatchObject({ state: { favorites: ['0025'], activeWorkout: null, workoutLogs: completed.workoutLogs } });
  });

  it('无锁浏览器探测外部变更后保持旧页锁定，配额失败仍可重试', async () => {
    const browser = sharedBrowser();
    const a = browser.tab(false);
    const b = browser.tab(false);
    const state = partializeUserState(read());
    const envelope = { version: USER_STATE_VERSION, state };
    await Promise.all([a.adapter.getItem(key), b.adapter.getItem(key)]);
    browser.setFull(true);
    await expect(a.adapter.setItem(key, envelope)).rejects.toThrow('无法保存');
    expect(a.adapter.checkBrowserFreshness()).toBe(true);
    browser.setFull(false);
    await a.adapter.setItem(key, envelope);
    expect(b.adapter.checkBrowserFreshness()).toBe(false);
    expect(b.onConflict).toHaveBeenCalledTimes(1);
    browser.disk.removeItem(key);
    expect(b.adapter.checkBrowserFreshness()).toBe(false);
    await expect(b.adapter.getItem(key)).rejects.toThrow('已被清除');
    await expect(b.adapter.setItem(key, envelope)).rejects.toThrow('另一标签页');
    expect(browser.disk.getItem(key)).toBeNull();
  });

  it('旧页的兼容迁移不覆盖另一页已保存的当前快照', async () => {
    const browser = sharedBrowser();
    const state = partializeUserState(read());
    const old = JSON.stringify({ version: 28, state });
    browser.disk.setItem(key, old);
    const a = browser.tab();
    const b = browser.tab();
    expect((await a.adapter.getItem(key))?.version).toBe(28);
    expect((await b.adapter.getItem(key))?.version).toBe(28);
    const updated = { ...state, favorites: ['0025'] };
    await a.adapter.setItem(key, { version: USER_STATE_VERSION, state: updated });
    await expect(b.adapter.setItem(key, { version: USER_STATE_VERSION, state })).rejects.toThrow('另一标签页');
    const current = await b.adapter.getItem(key);
    expect(current).toMatchObject({ version: USER_STATE_VERSION, state: { favorites: ['0025'] } });
    expect(JSON.parse(browser.disk.getItem(`${key}-before-v${USER_STATE_VERSION}`)!)).toMatchObject({ version: 28, state: { favorites: [] } });
  });

  it('旧页导入返回失败，重读后先前排队的导入和收藏不会写入', async () => {
    const browser = sharedBrowser();
    const state = partializeUserState(read());
    const imported: LocalBackupWrite = { project: () => ({ ...state, favorites: ['0289'] }) };
    const a = browser.tab();
    const b = browser.tab(true, { restoreTrial: () => undefined, pending: () => null, backup: () => imported });
    await Promise.all([a.adapter.getItem(key), b.adapter.getItem(key)]);
    const saved = { ...state, favorites: ['0025'] };
    const write = await Promise.allSettled([
      a.adapter.setItem(key, { version: USER_STATE_VERSION, state: saved }),
      b.adapter.setItem(key, { version: USER_STATE_VERSION, state }),
      b.adapter.setItem(key, { version: USER_STATE_VERSION, state: { ...state, favorites: ['0292'] } }),
    ]);
    expect(write.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(imported.outcome).toBe('failed');
    expect((await b.adapter.getItem(key))!.state.favorites).toEqual(['0025']);
  });
});
