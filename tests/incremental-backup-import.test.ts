import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migratePersistedState, partializeUserState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import type { WorkoutLogRevision } from '@/types/training';
import { currentFixture, fixtureEnd, legacyFixture, localKey, original, peerFixture, privateNote, remoteKey } from './fixtures/recovery-drill';

const disk = new Map<string, string>();
const writes: string[] = [];
let failNextMainWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => disk.get(key) ?? null,
  getAllKeys: async () => [...disk.keys()],
  setItem: async (key: string, value: string) => {
    writes.push(key);
    if (failNextMainWrite && key === USER_STATE_STORAGE_KEY) {
      failNextMainWrite = false;
      throw new Error('模拟增量导入保存失败');
    }
    disk.set(key, value);
  },
  removeItem: async (key: string) => { disk.delete(key); },
} }));

const current = useUserStore.getState;
const savedState = () => partializeUserState(current());

async function hydrate(state: PersistedUserState) {
  disk.set(USER_STATE_STORAGE_KEY, JSON.stringify({ version: USER_STATE_VERSION, state }));
  await useUserStore.persist.rehydrate();
  expect(useUserStore.persist.hasHydrated()).toBe(true);
  writes.length = 0;
}

function rawBackup(data: unknown, stateVersion?: number) {
  return JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion, exportedAt: fixtureEnd, data });
}

const newLog = { ...original, id: 'incremental-new-log', sourceDraftId: 'incremental-new-draft' };

beforeEach(() => {
  disk.clear();
  writes.length = 0;
  failNextMainWrite = false;
});

describe('B111 本地 JSON 增量导入', () => {
  it('混合文件只增加新项，去重同源历史并保护本机草稿和计划进度，重复导入零写入', async () => {
    const local = currentFixture();
    await hydrate(local);
    const before = savedState();
    const sameEvent = { ...original, id: 'legacy-alias-for-same-draft' };
    const finishesLocalDraft = { ...original, id: 'foreign-completion', sourceDraftId: local.activeWorkout!.id };
    const incoming = peerFixture();
    const file = rawBackup({
      ...incoming,
      plans: [{ ...incoming.plans[0]!, currentSessionIndex: 0, cycleNumber: 1 }],
      workoutLogs: [sameEvent, newLog, finishesLocalDraft], workoutLogRevisions: [],
    }, USER_STATE_VERSION);
    const preview = current().previewBackupImport(file);
    expect(preview.summary).toMatchObject({ changed: true, ignoresDraft: true, resumesPlan: null, protectedDraftLogs: 1 });
    expect(preview.summary.rows).toContainEqual({ label: '训练记录', added: 1, identical: 1, conflicts: 1, filtered: 0 });
    expect(writes).toEqual([]);

    await current().applyBackupImport(preview, 'incremental');
    expect(current().workoutLogs.map(({ id }) => id).sort()).toEqual([original.id, newLog.id].sort());
    expect(current()).toMatchObject({
      plans: before.plans, activePlanId: before.activePlanId, activeWorkout: before.activeWorkout,
      profile: before.profile, aiSettings: before.aiSettings, workoutLogRevisions: before.workoutLogRevisions,
    });
    expect(current().customExercises[0]?.note).toBe(privateNote);
    expect(current().bodyWeightRecords.map(({ id }) => id).sort()).toEqual(['local-body', 'peer-body']);
    expect(writes).toContain(USER_STATE_STORAGE_KEY);

    writes.length = 0;
    const stored = disk.get(USER_STATE_STORAGE_KEY);
    const repeat = current().previewBackupImport(file);
    expect(repeat.summary).toMatchObject({ added: 0, changed: false });
    await current().applyBackupImport(repeat, 'incremental');
    expect(writes).toEqual([]);
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(stored);
  });

  it('同一来源的不同实录报告冲突并保留本机，同时导入该文件中独立的新记录', async () => {
    await hydrate(currentFixture());
    const changed: typeof original = { ...original, id: 'conflicting-event', exercises: original.exercises.map((row) => ({
      ...row, sets: row.sets!.map((set) => ({ ...set, weightKg: 99 })),
    })) };
    const file = rawBackup({ workoutLogs: [changed, newLog], activeWorkout: null }, USER_STATE_VERSION);
    const preview = current().previewBackupImport(file);
    expect(preview.summary).toMatchObject({ added: 1, conflicts: 1, changed: true });
    await current().applyBackupImport(preview, 'incremental');
    expect(current().workoutLogs).toEqual(expect.arrayContaining([original, newLog]));
    expect(current().workoutLogs).toHaveLength(2);
  });

  it('父修订同 ID 异值时跳过该日志的文件修订，子修订不会接到本机父修订', async () => {
    const local = currentFixture();
    await hydrate(local);
    const parent = local.workoutLogRevisions[0] as WorkoutLogRevision;
    const fileParent: WorkoutLogRevision = {
      ...parent, changes: { sets: [{ exerciseKey: 'instance:previous-press', setId: 'history-set', weightKg: 80 }] },
    };
    const fileChild: WorkoutLogRevision = {
      ...parent, id: 'file-child', parentId: parent.id,
      changes: { sets: [{ exerciseKey: 'instance:previous-press', setId: 'history-set', reps: 12 }] },
    };
    const file = rawBackup({ workoutLogs: [original, newLog], workoutLogRevisions: [fileParent, fileChild], activeWorkout: null }, USER_STATE_VERSION);
    const preview = current().previewBackupImport(file);
    expect(preview.summary.rows).toContainEqual({ label: '记录更正', added: 0, identical: 0, conflicts: 2, filtered: 0 });
    await current().applyBackupImport(preview, 'incremental');
    expect(current().workoutLogRevisions).toEqual([parent]);
    expect(current().workoutLogs).toContainEqual(newLog);
    const restored = selectWorkoutLogHistory(current()).byLog.get(original.id)!;
    expect(restored.headId).toBe(parent.id);
    expect(restored.effective.exercises[0]!.sets![0]).toMatchObject({ weightKg: 62.5, reps: 8 });
  });

  it('同 ID 的自定义动作定义冲突时，依赖计划不得改绑本机动作', async () => {
    const local = currentFixture();
    await hydrate(local);
    const conflicting = { ...local.customExercises[0]!, chineseName: '文件中的不同动作' };
    const plan = local.plans[0]!;
    const dependent = { ...plan, id: 'file-dependent-plan' };
    const independent = { ...plan, id: 'file-independent-plan', sessions: plan.sessions.map((session) => ({
      ...session, exercises: session.exercises.map((row) => ({ ...row, exerciseId: '0025' })),
    })) };
    const file = rawBackup({ workoutLogs: [], activeWorkout: null, plans: [dependent, independent], customExercises: [conflicting] }, USER_STATE_VERSION);
    const preview = current().previewBackupImport(file);
    expect(preview.summary).toMatchObject({ blockedExerciseUses: 1 });
    expect(preview.summary.rows).toContainEqual({ label: '训练计划', added: 1, identical: 0, conflicts: 1, filtered: 0 });
    await current().applyBackupImport(preview, 'incremental');
    expect(current().customExercises).toEqual(local.customExercises);
    expect(current().plans.map(({ id }) => id)).toEqual([plan.id, independent.id]);
  });

  it('本机聊天删除挡住旧会话，文件删除先预览再应用，并清理夹带凭据', async () => {
    const local = currentFixture();
    local.chatSessionDeletions = ['deleted-earlier'];
    local.bodyWeightDeletions = ['old-deleted-body'];
    await hydrate(local);
    const incoming = peerFixture();
    const peerChat = incoming.chatSessions[0]!;
    const file = rawBackup({
      workoutLogs: [], activeWorkout: null, aiSettings: incoming.aiSettings,
      chatSessions: [peerChat, { ...peerChat, id: 'deleted-earlier' }],
      chatSessionDeletions: [local.chatSessions[0]!.id],
      bodyWeightRecords: [{ ...incoming.bodyWeightRecords[0]!, id: 'old-deleted-body' }],
      bodyWeightDeletions: [local.bodyWeightRecords[0]!.id],
    }, USER_STATE_VERSION);
    const peek = current().previewBackupImport(file);
    expect(peek.summary).toMatchObject({ chatRemovals: 1, changed: true });
    expect(peek.summary.filtered).toBeGreaterThan(0);
    expect(current().chatSessions).toEqual(local.chatSessions);

    const ai = current().aiSettings;
    await current().applyBackupImport(peek, 'incremental');
    expect(current().chatSessions.map(({ id }) => id)).toEqual([peerChat.id]);
    expect(current().chatSessionDeletions?.slice().sort()).toEqual(['deleted-earlier', local.chatSessions[0]!.id].sort());
    expect(current().bodyWeightRecords).toEqual(local.bodyWeightRecords);
    expect(current().bodyWeightDeletions).toEqual(local.bodyWeightDeletions);
    expect(current().aiSettings).toEqual(ai);
    const bytes = disk.get(USER_STATE_STORAGE_KEY)!;
    expect(bytes).not.toContain(remoteKey);
    expect(bytes).not.toContain(localKey);
  });

  it.each(['incremental', 'overwrite'] as const)('预览后修改了本机状态，%s 确认时停止且不写入', async (mode) => {
    await hydrate({ ...currentFixture(), activeWorkout: null });
    const file = rawBackup({ workoutLogs: [newLog], activeWorkout: null }, USER_STATE_VERSION);
    const preview = current().previewBackupImport(file);
    current().updateProfile({ location: 'outdoor' });
    expect(await current().retryDataWrite()).toBe(true);
    const bytes = disk.get(USER_STATE_STORAGE_KEY);
    writes.length = 0;

    await expect(current().applyBackupImport(preview, mode)).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(bytes);
    expect(current().profile.location).toBe('outdoor');
    expect(current().workoutLogs).toEqual([original]);
  });

  it('空库可接续旧文件的计划进度，保存失败后仍可重新预览并重试', async () => {
    const fixture = legacyFixture();
    const file = rawBackup({ ...fixture, activeWorkout: null });
    await hydrate(migratePersistedState({}));
    const before = savedState();
    const bytes = disk.get(USER_STATE_STORAGE_KEY);
    const peek = current().previewBackupImport(file);
    expect(peek.summary).toMatchObject({ resumesPlan: fixture.plans[0]!.name, changed: true });
    failNextMainWrite = true;
    await expect(current().applyBackupImport(peek, 'incremental')).rejects.toThrow();
    expect(disk.get(USER_STATE_STORAGE_KEY)).toBe(bytes);
    expect(savedState()).toEqual(before);

    const retry = current().previewBackupImport(file);
    await current().applyBackupImport(retry, 'incremental');
    await useUserStore.persist.rehydrate();
    expect(current().activePlanId).toBe(fixture.activePlanId);
    expect(current().plans[0]).toMatchObject({ currentSessionIndex: 2, cycleNumber: 2 });
    expect(current().workoutLogs.map(({ id }) => id)).toEqual([original.id]);
    expect(current().activeWorkout).toBeNull();
  });
});
