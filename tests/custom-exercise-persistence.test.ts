import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup, restoreCustomExerciseNotes, summarizeBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { applyMergeSync, downloadBackup, mergeTopLevelFields, type FetchLike } from '@/services/sync-service';
import { createUserStateStorage, migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import type { CustomExercise } from '@/types/exercise';
import type { PlanWorkoutLog, TrainingPlan } from '@/types/training';

const createdAt = '2026-03-01T10:00:00.000Z';
const updatedAt = '2026-03-01T11:00:00.000Z';
const customId = 'custom-fixture-press';
const missingId = 'custom-fixture-absent';
const privateNote = '仅供测试的私有备注';
const action: CustomExercise = {
  id: customId, chineseName: '自编单手推举', englishName: 'Fixture press', muscleId: 'pectoralis-major',
  exerciseType: 'compound', equipment: 'dumbbell', laterality: 'unilateral', createdAt, updatedAt: createdAt, note: privateNote,
};
const plan: TrainingPlan = {
  id: 'plan-1', name: '训练计划', splitCount: 3,
  sessions: Array.from({ length: 3 }, (_, order) => ({
    id: `session-${order}`, name: `第 ${order + 1} 练`, order,
    exercises: [{ id: `row-${order}`, exerciseId: order === 0 ? customId : order === 1 ? missingId : '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 10 } }],
  })),
  currentSessionIndex: 1, cycleNumber: 3, createdAt, updatedAt,
};
const history: PlanWorkoutLog = {
  id: 'original-log', source: 'plan', sourceDraftId: 'original-draft', planId: plan.id, planNameSnapshot: plan.name,
  planSessionId: 'session-0', sessionNameSnapshot: '第 1 练', sessionOrderSnapshot: 0, cycleNumber: 3, completedCycle: false,
  localDate: '2026-03-01', startedAt: createdAt, completedAt: updatedAt,
  exercises: [{
    planExerciseId: 'row-0', exerciseInstanceId: 'history-row', exerciseId: customId,
    chineseNameSnapshot: '旧动作名', englishNameSnapshot: 'Previous name', completed: true, setModel: 'confirmed', plannedSetCount: 1,
    sets: [{ id: 'history-set', type: 'working', weightKg: 10, reps: 8, confirmedAt: updatedAt }],
  }],
};

function fixtureState(customExercises: CustomExercise[] = [action]): PersistedUserState {
  return {
    ...migratePersistedState({}), customExercises, plans: [plan], activePlanId: plan.id, workoutLogs: [history],
    favorites: [customId], compareIds: customExercises.some(({ id }) => id === customId) ? ['0025', customId] : ['0025'],
  };
}

function memoryDisk(contents: string) {
  const data = new Map([['fixture', contents]]);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, raw: string) => { data.set(key, raw); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };

function memoryDav(initial: string) {
  let content = initial;
  const fetchImpl = vi.fn<FetchLike>(async (_url, request) => {
    if (request.method === 'PUT') content = request.body!;
    return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => content };
  });
  return { fetchImpl, read: () => content };
}

describe('自定义动作的持久化与离线备份', () => {
  it('v19 无自定义目录时两次迁移值一致，v20 重启保留本机备注和动作引用', async () => {
    const legacy = fixtureState([]);
    const snapshot = { ...legacy, customExercises: undefined, aiSettings: { ...legacy.aiSettings, apiKey: 'sk-fixture' } };
    const disk = memoryDisk(JSON.stringify({ version: 19, state: snapshot }));
    const adapter = createUserStateStorage(disk);
    const loaded = (await adapter.getItem('fixture'))!.state;
    expect(loaded).toEqual(legacy);
    expect(migratePersistedState(loaded, USER_STATE_VERSION)).toEqual(loaded);
    const recovery = JSON.parse(disk.getItem(`fixture-before-v${USER_STATE_VERSION}`)!);
    expect(recovery).toMatchObject({ version: 19, state: { aiSettings: { apiKey: '' }, plans: legacy.plans, workoutLogs: legacy.workoutLogs } });
    expect(recovery.state).not.toHaveProperty('customExercises');
    expect(JSON.stringify(recovery)).not.toContain(snapshot.aiSettings.apiKey);

    const state = { ...loaded, customExercises: [action], compareIds: ['0025', customId] };
    await adapter.setItem('fixture', { version: USER_STATE_VERSION, state });
    expect(disk.getItem('fixture')).not.toContain(snapshot.aiSettings.apiKey);
    expect(await createUserStateStorage(disk).getItem('fixture')).toEqual({ version: USER_STATE_VERSION, state });
  });

  it('JSON 恢复重建已归档动作和历史引用，旧名称快照和缺失引用原值仍在', () => {
    const archived = { ...action, archivedAt: updatedAt, updatedAt };
    const state = fixtureState([archived]);
    const exported = exportBackup(state, updatedAt);
    const restored = parseBackup(exported);
    expect(restored).toMatchObject({ backupVersion: 1, stateVersion: USER_STATE_VERSION, data: {
      plans: [plan], workoutLogs: [history], favorites: [customId], compareIds: ['0025', customId],
    } });
    expect(summarizeBackup(restored).customExercises).toBe(1);
    const index = exerciseCatalog(restored.data.customExercises);
    expect(index.byId.get(customId)).toMatchObject({ chineseName: action.chineseName, muscleId: action.muscleId });
    expect(index.selectableById.has(customId)).toBe(false);
    expect(index.byId.has(missingId)).toBe(false);
    expect(exported).not.toContain(privateNote);
    expect(restored.data.customExercises[0]).not.toHaveProperty('note');
    expect(restoreCustomExerciseNotes(restored.data.customExercises, state.customExercises)).toEqual([archived]);
  });

  it('损坏或未来格式拒绝覆盖本机，备份夹带备注也不会写入恢复状态', async () => {
    const state = fixtureState();
    const incoming = { app: 'kinetic-atlas', backupVersion: 1, stateVersion: USER_STATE_VERSION, data: state };
    expect(parseBackup(JSON.stringify(incoming)).data.customExercises[0]).not.toHaveProperty('note');
    const invalid = { ...state, customExercises: [{ ...action, muscleId: 'missing-muscle' }] };
    expect(() => parseBackup(JSON.stringify({ ...incoming, data: invalid }))).toThrow('自定义动作资料无效');
    expect(() => parseBackup(JSON.stringify({ ...incoming, stateVersion: USER_STATE_VERSION + 1 }))).toThrow('较新版本');

    const raw = JSON.stringify({ version: USER_STATE_VERSION, state: invalid });
    const disk = memoryDisk(raw);
    const adapter = createUserStateStorage(disk);
    await expect(adapter.getItem('fixture')).rejects.toThrow('自定义动作资料无效');
    await expect(adapter.setItem('fixture', { version: USER_STATE_VERSION, state })).rejects.toThrow('请先完成恢复');
    expect(disk.getItem('fixture')).toBe(raw);
  });
});

describe('自定义动作的模拟远端合并', () => {
  it('保留同名不同 ID、较新的归档和本机备注，重复同步无重复记录', async () => {
    const local = fixtureState();
    const archived = { ...action, archivedAt: updatedAt, updatedAt };
    const sameName = { ...action, id: 'custom-remote-press', note: '远端合成备注' };
    const remote = fixtureState([archived, sameName]);
    const server = memoryDav(exportBackup(remote, updatedAt));
    const first = await applyMergeSync(local, config, updatedAt, server.fetchImpl);
    const again = await applyMergeSync(first.merged, config, updatedAt, server.fetchImpl);
    expect(again.merged.customExercises).toEqual(first.merged.customExercises);
    expect(again.merged.customExercises).toEqual([
      archived, expect.objectContaining({ id: sameName.id, chineseName: action.chineseName }),
    ]);
    expect(again.merged.customExercises[1]).not.toHaveProperty('note');
    expect(server.read()).not.toContain(privateNote);
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.summary.customExercises).toBe(2);
    expect(downloaded.backup.customExercises.every((item) => !('note' in item))).toBe(true);

    const noteEditedDuringSync = fixtureState([{ ...action, note: '同步期间保存的新私有备注' }]);
    const mergedAfterRequest = mergeTopLevelFields(first.remote, noteEditedDuringSync, local);
    expect(mergedAfterRequest.customExercises.find(({ id }) => id === action.id)).toMatchObject({
      archivedAt: updatedAt, updatedAt, note: '同步期间保存的新私有备注',
    });
  });
});
