import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { BackupImportStaleError } from '@/services/backup-import-service';
import type { RecoveryPointInfo, RecoveryPointReason } from '@/services/recovery-point-storage';
import { partializeUserState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { currentFixture, fixtureEnd, localKey, original, privateNote } from './fixtures/recovery-drill';

const disk = new Map<string, string>();
const points = new Map<string, { info: RecoveryPointInfo; json: string }>();
const events: string[] = [];
let latest = '';
let sequence = 0;
let failPoint = false;
let failMain = false;
let waitForPoint: Promise<void> | undefined;
let didStartPoint: (() => void) | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => disk.get(key) ?? null,
  getAllKeys: async () => [...disk.keys()],
  setItem: async (key: string, value: string) => {
    if (key === USER_STATE_STORAGE_KEY) {
      events.push('main');
      if (failMain) throw new Error('模拟主键写入失败');
    }
    disk.set(key, value);
  },
  removeItem: async (key: string) => { disk.delete(key); },
} }));

vi.mock('@/services/recovery-point-storage', async (importOriginal) => {
  const existing = await importOriginal<typeof import('@/services/recovery-point-storage')>();
  class RecoveryPointChangedError extends Error {}
  return { ...existing, RecoveryPointChangedError, recoveryPointStorage: {
    list: async () => ({ points: latest ? [points.get(latest)!.info] : [], issue: null }),
    read: async (id: string) => points.get(id)!.json,
    prepare: async (json: string, reason: RecoveryPointReason, expectedId?: string) => {
      if (expectedId && expectedId !== latest) throw new RecoveryPointChangedError();
      events.push('point:' + reason);
      didStartPoint?.();
      await waitForPoint;
      if (failPoint) throw new Error('模拟恢复点空间不足');
      const { data } = parseBackup(json);
      const info = {
        id: 'point-' + ++sequence, createdAt: fixtureEnd, bytes: json.length, reason,
        counts: { logs: data.workoutLogs.length, plans: data.plans.length },
      };
      points.set(info.id, { info, json });
      return info;
    },
    confirm: async (id: string) => {
      events.push('confirmed');
      latest = id;
    },
    discard: async (id: string) => {
      events.push('discarded');
      points.delete(id);
    },
  } };
});

const current = useUserStore.getState;
const logged = { ...original, id: 'backup-recovery-new-log', sourceDraftId: 'backup-recovery-new-draft' };
const backup = (data = partializeUserState(current())) => exportBackup(data, fixtureEnd);

beforeEach(async () => {
  disk.clear();
  points.clear();
  events.length = 0;
  latest = '';
  sequence = 0;
  failPoint = false;
  failMain = false;
  waitForPoint = undefined;
  didStartPoint = undefined;
  disk.set(USER_STATE_STORAGE_KEY, JSON.stringify({ version: USER_STATE_VERSION, state: currentFixture() }));
  await useUserStore.persist.rehydrate();
  expect(useUserStore.persist.hasHydrated()).toBe(true);
  events.length = 0;
});

describe('B112 导入恢复点与回滚', () => {
  it('实际增量先保存恢复点再写主键，预览和重复导入零写入', async () => {
    const raw = backup({ ...partializeUserState(current()), workoutLogs: [logged] });
    const preview = current().previewBackupImport(raw);
    expect(await current().previewBackupRollback()).toBeNull();
    expect(events).toEqual([]);
    await current().applyBackupImport(preview, 'incremental');
    expect(events).toEqual(['point:incremental', 'main', 'confirmed']);
    expect(parseBackup(points.get(latest)!.json).data.workoutLogs.map(({ id }) => id)).toEqual([original.id]);
    expect(current().workoutLogs.map(({ id }) => id)).toEqual([original.id, logged.id]);
    expect(points.get(latest)!.json).not.toContain(localKey);
    events.length = 0;
    await current().applyBackupImport(current().previewBackupImport(raw), 'incremental');
    expect(events).toEqual([]);
  });

  it('恢复点和主键失败均保留原数据，清理未提交点后可重用预览', async () => {
    const raw = backup({ ...partializeUserState(current()), activeWorkout: null, workoutLogs: [logged] });
    const preview = current().previewBackupImport(raw);
    const before = disk.get(USER_STATE_STORAGE_KEY);
    failPoint = true;
    await expect(current().applyBackupImport(preview, 'overwrite')).rejects.toThrow('无法创建并核验本机恢复点');
    expect(events).toEqual(['point:overwrite']);
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(before);
    expect(current().workoutLogs[0]!.id).toBe(original.id);

    events.length = 0;
    failPoint = false;
    failMain = true;
    await expect(current().applyBackupImport(preview, 'overwrite')).rejects.toThrow('原训练数据已保留');
    expect(events).toEqual(['point:overwrite', 'main', 'discarded']);
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(before);
    expect(points.size).toBe(0);
    failMain = false;
    await current().applyBackupImport(preview, 'overwrite');
    expect(current().workoutLogs[0]!.id).toBe(logged.id);
  });

  it('回滚恢复计划、草稿和本机备注，保留当前模型与聊天删除，并能撤销回滚', async () => {
    const sessionId = current().createChatSession();
    current().addChatMessage(sessionId, 'user', '恢复点里的合成会话');
    await useUserStore.setState({});
    const stale = partializeUserState(current());
    const raw = backup({ ...stale, activeWorkout: null, customExercises: [], workoutLogs: [logged], chatSessions: [], chatSessionDeletions: [sessionId] });
    await current().applyBackupImport(current().previewBackupImport(raw), 'overwrite');
    current().updateAISettings({ selectedModelId: 'device-local-choice' });
    await useUserStore.setState({});
    const rewind = (await current().previewBackupRollback())!;
    expect(rewind).toMatchObject({ reason: 'overwrite', chatRemovals: 1 });
    expect(points.get(latest)!.json).toContain(privateNote);
    await current().applyBackupRollback(rewind);
    await useUserStore.persist.rehydrate();
    expect(current().workoutLogs.map(({ id }) => id)).toEqual([original.id]);
    expect(current().activeWorkout).toEqual(stale.activeWorkout);
    expect(current().customExercises[0]?.note).toBe(privateNote);
    expect(current().aiSettings.selectedModelId).toBe('device-local-choice');
    expect(current().chatSessions.map(({ id }) => id)).not.toContain(sessionId);
    expect(current().chatSessionDeletions).toContain(sessionId);

    const reverse = (await current().previewBackupRollback())!;
    expect(reverse.reason).toBe('rollback');
    await current().applyBackupRollback(reverse);
    expect(current().workoutLogs.map(({ id }) => id)).toEqual([logged.id]);
    expect(current().activeWorkout).toBeNull();
  });

  it('本机资料或当前恢复点变化后，过时的回滚确认不写主键', async () => {
    const raw = backup({ ...partializeUserState(current()), workoutLogs: [logged] });
    await current().applyBackupImport(current().previewBackupImport(raw), 'incremental');
    const older = (await current().previewBackupRollback())!;
    current().toggleFavorite('0025');
    await useUserStore.setState({});
    events.length = 0;
    await expect(current().applyBackupRollback(older)).rejects.toBeInstanceOf(BackupImportStaleError);
    expect(events).toEqual([]);
    const fresh = (await current().previewBackupRollback())!;
    const point = points.get(latest)!;
    latest = 'newer-verified-point';
    points.set(latest, { ...point, info: { ...point.info, id: latest } });
    await expect(current().applyBackupRollback(fresh)).rejects.toBeInstanceOf(BackupImportStaleError);
    expect(events).toEqual([]);
  });

  it('回滚只恢复普通覆盖移除的体重与组合，明确删除仍优先', async () => {
    const weight = current().bodyWeightRecords[0]!;
    const omittedWeight = { ...weight, id: 'recovery-omitted-weight' };
    const combo = {
      id: 'recovery-deleted-combo', name: '会明确删除的合成组合', updatedAt: fixtureEnd,
      exercises: [{ exerciseId: '0025', exerciseName: '测试动作', sets: [{ type: 'working' as const, reps: 8 }] }],
    };
    const omittedCombo = { ...combo, id: 'recovery-omitted-combo', name: '会由覆盖移除的合成组合' };
    await useUserStore.setState({ bodyWeightRecords: [weight, omittedWeight], workoutCombinations: [combo, omittedCombo] });
    const raw = backup({ ...partializeUserState(current()), bodyWeightRecords: [weight], workoutCombinations: [combo] });
    await current().applyBackupImport(current().previewBackupImport(raw), 'overwrite');
    expect(await current().deleteBodyWeight(weight.id)).toBe(true);
    expect(await current().deleteWorkoutCombination(current().workoutCombinations[0]!)).toMatchObject({ status: 'saved' });
    const rewind = (await current().previewBackupRollback())!;
    expect(rewind).toMatchObject({ bodyWeightRemovals: 1, combinationRemovals: 1 });
    await current().applyBackupRollback(rewind);
    expect(current().bodyWeightRecords.map(({ id }) => id)).toEqual([omittedWeight.id]);
    expect(current().workoutCombinations.map(({ id }) => id)).toEqual([omittedCombo.id]);
    expect(current().bodyWeightDeletions).toContain(weight.id);
    expect(current().workoutCombinationDeletions.map(({ id }) => id)).toContain(combo.id);
  });

  it('等待恢复点期间的收藏正常保存，旧预览不会继续写入主键', async () => {
    const raw = backup({ ...partializeUserState(current()), workoutLogs: [logged] });
    const preview = current().previewBackupImport(raw);
    let finishPoint!: () => void;
    waitForPoint = new Promise<void>((resolve) => { finishPoint = resolve; });
    const started = new Promise<void>((resolve) => { didStartPoint = resolve; });
    const importing = current().applyBackupImport(preview, 'incremental');
    await started;
    current().toggleFavorite('0025');
    finishPoint();
    await expect(importing).rejects.toBeInstanceOf(BackupImportStaleError);
    await useUserStore.persist.rehydrate();
    expect(events).toEqual(['point:incremental', 'discarded', 'main']);
    expect(current().workoutLogs.map(({ id }) => id)).toEqual([original.id]);
    expect(current().favorites).toContain('0025');
  });
});
