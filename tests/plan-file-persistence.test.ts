import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { exportPlanFile, parsePlanFile, previewPlanFile } from '@/services/plan-file-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { migratePersistedState, partializeUserState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { CustomExercise } from '@/types/exercise';
import type { TrainingPlan, WorkoutDraft } from '@/types/training';

const storage = new Map<string, string>();
let nextWrite: ((snapshot: string) => Promise<void>) | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, snapshot: string) => {
      const intercept = nextWrite;
      nextWrite = undefined;
      if (intercept) await intercept(snapshot);
      storage.set(key, snapshot);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const storeKey = 'kinetic-atlas-user-v1';
const now = '2026-03-01T10:00:00.000Z';
const sourceExercise: CustomExercise = {
  id: 'custom-file-fixture', chineseName: '合成单侧推举', exerciseType: 'compound', muscleId: 'pectoralis-major',
  equipment: 'dumbbell', laterality: 'unilateral', createdAt: now, updatedAt: now, note: '测试自定义私有备注',
};
const localPlan: TrainingPlan = {
  id: 'local-plan', name: '当前训练', splitCount: 3, currentSessionIndex: 1, cycleNumber: 4, createdAt: now, updatedAt: now,
  sessions: Array.from({ length: 3 }, (_, index) => ({
    id: `local-unit-${index}`, name: `第 ${index + 1} 练`, order: index,
    exercises: [{ id: `local-row-${index}`, exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }],
  })),
};
const activeWorkout: WorkoutDraft = {
  id: 'ongoing-draft', source: 'plan', planId: localPlan.id, planSessionId: 'local-unit-1', cycleNumber: 4, startedAt: now, updatedAt: now,
  exercises: [{
    exerciseInstanceId: 'ongoing-exercise', planExerciseId: 'local-row-1', exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench press',
    plannedSetCount: 1, nextSetSequence: 1, sets: [{ id: 'ongoing-set', type: 'working', reps: 8, weightKg: 50, confirmedAt: now }],
  }],
};
const sourcePlan: TrainingPlan = {
  ...localPlan, id: 'file-plan', name: '分享训练', currentSessionIndex: 2, cycleNumber: 8, reminderEnabled: true,
  sessions: localPlan.sessions.map((unit, index) => ({
    ...unit, id: `file-unit-${index}`,
    exercises: unit.exercises.map((row) => ({
      ...row, id: `file-row-${index}`, exerciseId: index === 0 ? sourceExercise.id : row.exerciseId,
      prescription: { sets: 3, repMin: 21, repMax: 201, restSeconds: 0, note: '测试处方私有备注' },
    })),
  })),
};

function localState(customExercises: CustomExercise[] = []): PersistedUserState {
  return { ...migratePersistedState({}), plans: [localPlan], activePlanId: localPlan.id, activeWorkout, customExercises };
}

async function startStore(version = USER_STATE_VERSION, customExercises: CustomExercise[] = []) {
  const state = localState(customExercises);
  storage.set(storeKey, JSON.stringify({ version, state: version < 20 ? { ...state, customExercises: undefined } : state }));
  await useUserStore.persist.rehydrate();
}

function current() {
  return useUserStore.getState();
}

function fileText() {
  return exportPlanFile(sourcePlan, exerciseCatalog([sourceExercise]));
}

function filePreview(text = fileText()) {
  return previewPlanFile(parsePlanFile(text), exerciseCatalog(current().customExercises));
}

function storedSnapshot(): { version: number; state: PersistedUserState } {
  return JSON.parse(storage.get(storeKey)!);
}

function delayNextWrite() {
  let report: (value: string) => void = () => undefined;
  let release: () => void = () => undefined;
  let reject: () => void = () => undefined;
  const entered = new Promise<string>((resolve) => { report = resolve; });
  const paused = new Promise<void>((resolve, failure) => {
    release = resolve;
    reject = () => failure(new Error('fixture storage write failed'));
  });
  nextWrite = (snapshot) => { report(snapshot); return paused; };
  return { entered, release, reject };
}

const createAction = { 'custom:1': { kind: 'create' } } as const;

beforeEach(() => {
  storage.clear();
  nextWrite = undefined;
});

describe('单计划确认与持久化', () => {
  it('从 v19 恢复时原训练不变，双击确认只写一份，重新预览可导入第二份', async () => {
    await startStore(19);
    const text = fileText();
    const preview = filePreview(text);
    const delayed = delayNextWrite();
    const first = current().importPlanFile(preview, createAction);
    const duplicateClick = current().importPlanFile(preview, createAction);
    expect(duplicateClick).toBe(first);

    const pending = JSON.parse(await delayed.entered);
    expect(pending.version).toBe(USER_STATE_VERSION);
    expect(pending.state.plans).toHaveLength(2);
    expect(pending.state.customExercises).toHaveLength(1);
    expect(pending.state.plans[1]!.sessions[0]!.exercises[0]!.exerciseId).toBe(pending.state.customExercises[0]!.id);
    expect(current()).toMatchObject({ pendingPlanFileImport: true, plans: [localPlan], customExercises: [], activePlanId: localPlan.id, activeWorkout });
    expect(parseBackup(current().createBackup()).data.plans).toEqual([localPlan]);
    delayed.release();

    const saved = await first;
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') throw new Error('测试计划未保存');
    expect(saved.plan).toMatchObject({ name: sourcePlan.name, cycleNumber: 1, currentSessionIndex: 0 });
    expect(saved.plan).not.toHaveProperty('reminderEnabled');
    expect(current()).toMatchObject({ pendingPlanFileImport: false, plans: [localPlan, saved.plan], activePlanId: localPlan.id, activeWorkout });
    expect(await current().importPlanFile(preview, createAction)).toBe(saved);

    const second = await current().importPlanFile(filePreview(text), {});
    expect(second.status).toBe('saved');
    if (second.status !== 'saved') throw new Error('重复导入未产生新计划');
    expect(second.plan.id).not.toBe(saved.plan.id);
    expect(second.plan.sessions[0]!.id).not.toBe(saved.plan.sessions[0]!.id);
    expect(second.plan.sessions[0]!.exercises[0]!.id).not.toBe(saved.plan.sessions[0]!.exercises[0]!.id);
    expect(current().customExercises).toHaveLength(1);

    await useUserStore.persist.rehydrate();
    expect(current()).toMatchObject({ plans: [localPlan, saved.plan, second.plan], activePlanId: localPlan.id, activeWorkout });
    expect(storedSnapshot().state.customExercises[0]).not.toHaveProperty('note');
    expect(text).not.toContain('私有备注');
    expect(saved.plan.sessions[0]!.exercises[0]!.prescription).toEqual({ sets: 3, repMin: 21, repMax: 201, restSeconds: 0 });
  });

  it('写入失败不公布半份计划，等待时的输入仍在，原预览可重试', async () => {
    await startStore();
    const preview = filePreview();
    const delayed = delayNextWrite();
    const importing = current().importPlanFile(preview, createAction);
    await delayed.entered;
    current().updateWorkoutNote('local-row-1', '导入等待期间新增的训练输入');
    delayed.reject();
    expect(await importing).toMatchObject({ status: 'blocked', message: expect.stringContaining('尚未保存') });
    expect(storedSnapshot().state).toMatchObject({ plans: [localPlan], customExercises: [], activePlanId: localPlan.id, activeWorkout: {
      id: activeWorkout.id, exercises: [{ note: '导入等待期间新增的训练输入' }],
    } });
    expect(current()).toMatchObject({ pendingPlanFileImport: false, plans: [localPlan], customExercises: [], activeWorkout: storedSnapshot().state.activeWorkout });
    expect(await current().importPlanFile(preview, createAction)).toMatchObject({ status: 'saved' });
    expect(storedSnapshot().state.plans).toHaveLength(2);
    expect(storedSnapshot().state.customExercises).toHaveLength(1);
  });

  it('确认时映射已归档则拒绝写入，整机备份与单计划文件互拒', async () => {
    const localExercise = { ...sourceExercise, id: 'custom-local-existing' };
    await startStore(USER_STATE_VERSION, [localExercise]);
    const text = fileText();
    const preview = filePreview(text);
    expect(await current().archiveCustomExercise(current().customExercises[0]!)).toMatchObject({ status: 'saved' });
    const before = storage.get(storeKey);
    const result = await current().importPlanFile(preview, { 'custom:1': { kind: 'use', exerciseId: localExercise.id } });
    expect(result).toMatchObject({ status: 'blocked', message: expect.stringContaining('已变更') });
    expect(storage.get(storeKey)).toBe(before);
    expect(() => parseBackup(text)).toThrow();
    expect(() => parsePlanFile(current().createBackup())).toThrow();
  });

  it('整机 JSON 与模拟 WebDAV 重复合并保留计划和依赖动作的原引用', async () => {
    await startStore();
    const result = await current().importPlanFile(filePreview(), createAction);
    if (result.status !== 'saved') throw new Error('测试计划未保存');
    const local = partializeUserState(current());
    const backup = parseBackup(current().createBackup());
    expect(backup.data.plans).toContainEqual(result.plan);
    expect(backup.data.customExercises).toEqual(local.customExercises);

    const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
    let remote = exportBackup({ ...localState(), activeWorkout: null }, now);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    const first = await applyMergeSync(local, config, now, fetchImpl);
    const again = await applyMergeSync(first.merged, config, now, fetchImpl);
    expect(again.merged.plans).toEqual(first.merged.plans);
    expect(again.merged.customExercises).toEqual(first.merged.customExercises);
    expect((await downloadBackup(config, fetchImpl)).backup).toMatchObject({
      plans: [localPlan, result.plan], activePlanId: localPlan.id, activeWorkout, customExercises: local.customExercises,
    });
  });
});
