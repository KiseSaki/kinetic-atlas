import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeBackupHealth } from '@/services/backup-health-service';
import { BackupImportStaleError } from '@/services/backup-import-service';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { migratePersistedState, partializeUserState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { LocalDateKey } from '@/types/training';
import type { DailyBackupInfo } from '@/services/daily-backup-storage';
import { currentFixture, fixtureEnd, localKey, original, privateNote } from './fixtures/recovery-drill';

const disk = new Map<string, string>();
const daily = new Map<LocalDateKey, string>();
let snapshotReads = 0;
let mainWrites = 0;
let failDaily = false;
let failMain = false;
let waitAfterEmpty: Promise<void> | undefined;
let didReadEmpty: (() => void) | undefined;
let waitBeforeDailyCommit: Promise<void> | undefined;
let didReadSnapshot: (() => void) | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => disk.get(key) ?? null,
  getAllKeys: async () => [...disk.keys()],
  setItem: async (key: string, value: string) => {
    if (key === USER_STATE_STORAGE_KEY) {
      mainWrites++;
      if (failMain) throw new Error('模拟训练写入失败');
    }
    disk.set(key, value);
  },
  removeItem: async (key: string) => { disk.delete(key); },
} }));

vi.mock('@/services/daily-backup-storage', () => ({ dailyBackupStorage: {
  ensure: async (day: LocalDateKey, snapshot: () => string | null) => {
    if (daily.has(day)) return 'present';
    if (failDaily) throw new Error('模拟日备份空间不足');
    snapshotReads++;
    const json = snapshot();
    if (json === null) {
      didReadEmpty?.();
      await waitAfterEmpty;
      return 'empty';
    }
    if (waitBeforeDailyCommit) {
      const paused = waitBeforeDailyCommit;
      waitBeforeDailyCommit = undefined;
      didReadSnapshot?.();
      await paused;
    }
    daily.set(day, json);
    return 'saved';
  },
  read: async (day: LocalDateKey, fingerprint?: string) => {
    const raw = daily.get(day);
    if (!raw || fingerprint !== String(raw.length)) throw new Error('模拟每日备份变化');
    return raw;
  },
} }));

const current = useUserStore.getState;
const today = () => toLocalDateKey(new Date());
const pointAt = (date: LocalDateKey): DailyBackupInfo => ({
  date, createdAt: fixtureEnd, bytes: daily.get(date)!.length, counts: { plans: 1, logs: 1 },
  fingerprint: String(daily.get(date)!.length),
});

async function hydrate(state = currentFixture()) {
  disk.set(USER_STATE_STORAGE_KEY, JSON.stringify({ version: USER_STATE_VERSION, state }));
  await useUserStore.persist.rehydrate();
  expect(useUserStore.persist.hasHydrated()).toBe(true);
  mainWrites = 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 7, 5, 23, 55));
  disk.clear();
  daily.clear();
  snapshotReads = 0;
  mainWrites = 0;
  failDaily = false;
  failMain = false;
  waitAfterEmpty = undefined;
  didReadEmpty = undefined;
  waitBeforeDailyCommit = undefined;
  didReadSnapshot = undefined;
});
afterEach(() => { vi.useRealTimers(); });

describe('B113 每日备份与训练数据健康', () => {
  it('按本地日保存已落盘状态，同日再次检查无需构造正文', async () => {
    await hydrate();
    await current().checkDailyBackup();
    expect(current().dailyBackupStatus).toBe('saved');
    expect(daily.get(today())).toContain(privateNote);
    expect(daily.get(today())).not.toContain(localKey);
    await current().checkDailyBackup();
    expect(current().dailyBackupStatus).toBe('present');
    expect(snapshotReads).toBe(1);
    vi.setSystemTime(new Date(2026, 7, 6, 0, 1));
    await current().checkDailyBackup();
    expect([...daily.keys()]).toEqual(['2026-08-05', '2026-08-06']);
    expect(mainWrites).toBe(0);
  });

  it('空初装检查遇到同时提交的首次导入时，后台生成当天副本', async () => {
    await hydrate(migratePersistedState({}));
    const stop = current().monitorDailyBackupWrites();
    try {
      let finishEmpty!: () => void;
      waitAfterEmpty = new Promise<void>((resolve) => { finishEmpty = resolve; });
      const emptyRead = new Promise<void>((resolve) => { didReadEmpty = resolve; });
      const checking = current().checkDailyBackup();
      await emptyRead;
      expect(daily.size).toBe(0);
      const file = exportBackup(currentFixture(), fixtureEnd);
      await current().applyBackupImport(current().previewBackupImport(file), 'incremental');
      await vi.runAllTimersAsync();
      finishEmpty();
      await checking;
      await vi.runAllTimersAsync();
      expect(current().dailyBackupStatus).toBe('saved');
      expect(parseBackup(daily.get(today())!).data.workoutLogs.map(({ id }) => id)).toEqual([original.id]);
    } finally { stop(); }
  });

  it('昨日备份跨过午夜仍在写入时，午夜检查接续生成今日副本', async () => {
    await hydrate();
    let allowYesterday!: () => void;
    waitBeforeDailyCommit = new Promise<void>((resolve) => { allowYesterday = resolve; });
    const capturedYesterday = new Promise<void>((resolve) => { didReadSnapshot = resolve; });
    const yesterday = current().checkDailyBackup();
    await capturedYesterday;
    vi.setSystemTime(new Date(2026, 7, 6, 0, 0));
    const afterMidnight = current().checkDailyBackup();
    expect(daily.size).toBe(0);
    allowYesterday();
    await Promise.all([yesterday, afterMidnight]);
    expect([...daily.keys()]).toEqual(['2026-08-05', '2026-08-06']);
    expect(current().dailyBackupStatus).toBe('saved');
  });

  it('日备份失败可独立重试；主键失败时拒绝从临时状态生成副本', async () => {
    await hydrate();
    failDaily = true;
    await current().checkDailyBackup();
    expect(current().dailyBackupIssue).toBe('模拟日备份空间不足');
    expect(mainWrites).toBe(0);
    failDaily = false;
    failMain = true;
    await expect(useUserStore.setState({ favorites: ['0025'] })).rejects.toThrow();
    await current().checkDailyBackup();
    expect(daily.size).toBe(0);
    failMain = false;
    expect(await current().retryDataWrite()).toBe(true);
    await current().checkDailyBackup();
    expect(current().dailyBackupStatus).toBe('saved');
    expect(parseBackup(daily.get(today())!).data.favorites).toEqual(['0025']);
  });

  it('每日副本过期时停止；正常恢复保留本机删除标记并留下撤回点', async () => {
    await hydrate();
    await current().checkDailyBackup();
    const chosen = pointAt(today());
    const after = { ...original, id: 'newer-log', sourceDraftId: 'newer-draft' };
    await useUserStore.setState({ workoutLogs: [after], chatSessions: [], chatSessionDeletions: ['local-chat'] });
    const stale = await current().previewDailyBackupRollback(chosen);
    const originalPoint = daily.get(today())!;
    daily.delete(today());
    mainWrites = 0;
    await expect(current().applyBackupRollback(stale)).rejects.toBeInstanceOf(BackupImportStaleError);
    expect(mainWrites).toBe(0);
    daily.set(today(), originalPoint);
    const review = await current().previewDailyBackupRollback(chosen);
    expect(review).toMatchObject({ reason: 'daily', chatRemovals: 1 });
    await current().applyBackupRollback(review);
    expect(current().workoutLogs[0]?.id).toBe(original.id);
    expect(current().chatSessions).toEqual([]);
    const undo = (await current().previewBackupRollback())!;
    expect(undo.reason).toBe('rollback');
    await current().applyBackupRollback(undo);
    expect(partializeUserState(current()).workoutLogs[0]?.id).toBe(after.id);
  });

  it('健康检查按组去重左右缺项，区分旧汇总、明确零、重复日志及修订异常', () => {
    const exercise = { ...original.exercises[0]! };
    delete exercise.setModel;
    delete exercise.sets;
    const withGaps = { ...original, exercises: [
      { ...exercise, exerciseInstanceId: 'split-old', sets: [{
        id: 'split-gap', type: 'working' as const, split: { left: { confirmed: true as const }, right: { confirmed: true as const } },
      }] },
      { ...exercise, exerciseInstanceId: 'summary-zero', actualWeightKg: 0, actualReps: 8 },
      { ...exercise, exerciseInstanceId: 'summary-missing', actualReps: 8 },
    ] };
    const duplicate = { ...original, id: 'duplicate' };
    const history = resolveWorkoutLogHistory([withGaps, duplicate, { ...duplicate, completedCycle: true }], [
      { kind: 'quarantined', reason: 'invalid-patch', id: 'fixture-bad-revision', logId: original.id },
    ]);
    expect(describeBackupHealth(history)).toEqual({
      logs: 1, duplicateLogs: 1, incompleteLogs: 1, missingSets: 1, missingWeightSets: 1, missingRepSets: 1,
      legacySummaryRows: 2, missingSummaryWeights: 1, missingSummaryReps: 0, revisionDiagnostics: 1, revisionConflicts: 0,
    });
  });
});
