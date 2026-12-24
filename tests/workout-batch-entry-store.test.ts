import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseWorkoutBatchEntry, previewWorkoutBatchEntry } from '@/services/workout-batch-entry-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { migratePersistedState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
let writes = 0;
let failNext = false;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: async () => [...storage.keys()],
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      writes++;
      if (failNext) {
        failNext = false;
        throw new Error('模拟写入中断');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const key = USER_STATE_STORAGE_KEY;
const now = '2026-09-04T10:00:00Z';
const raw = '60 公斤，8、8、7，最后余力 2 次';
const state = useUserStore.getState;
const draft = () => state().activeWorkout!;
const row = () => draft().exercises[0]!;
const stored = () => JSON.parse(storage.get(key)!);
const scope = () => ({ draftId: draft().id, exerciseInstanceId: row().exerciseInstanceId });
const preview = () => {
  const parsed = parseWorkoutBatchEntry(raw);
  if (parsed.status !== 'ready') throw new Error(parsed.message);
  const result = previewWorkoutBatchEntry(draft(), row().exerciseInstanceId, parsed.values);
  if (result.status !== 'ready') throw new Error(result.message);
  return result.preview;
};

async function freeStart(id = '0025') {
  const { profile, customExercises } = state();
  const result = await state().startFreeWorkoutWithExercises([id], { profile, customExercises });
  expect(result.status).toBe('started');
  writes = 0;
}

function edit(reps: number) {
  expect(state().applyWorkoutSetCommand({ ...scope(), setId: row().sets[0]!.id, kind: 'edit', patch: { reps } }).status).toBe('changed');
}

function confirm(index = 0) {
  const result = state().applyWorkoutSetCommand({
    ...scope(), setId: row().sets[index]!.id, kind: 'confirm', confirmedAt: now, patch: { weightKg: 60, reps: 8 },
  });
  expect(result.status).toBe('changed');
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
  storage.clear();
  failNext = false;
  storage.set(key, JSON.stringify({ version: USER_STATE_VERSION, state: migratePersistedState({}) }));
  await useUserStore.persist.rehydrate();
});
afterEach(() => { vi.useRealTimers(); });

it('自由训练从一组填到三组仅保存一次，重启仍未确认，旧撤销与原句均不重播', async () => {
  const future = { version: 9, value: { newer: true } };
  storage.set(key, JSON.stringify({ ...stored(), workoutTrial: future }));
  await useUserStore.persist.rehydrate();
  expect(state().workoutTrialReadError).toBeTruthy();
  await freeStart();
  const before = draft();
  const candidate = preview();
  expect(writes).toBe(0);
  const saving = state().applyWorkoutBatchEntry(candidate);
  expect(state().applyWorkoutBatchEntry(candidate)).toBe(saving);
  expect(state().pendingWorkoutBatchEntry).toBe(true);
  expect(draft()).toBe(before);
  expect((await state().setWorkoutPaused(before, true)).status).toBe('blocked');
  expect(await state().discardWorkout()).toBe(false);
  const saved = await saving;
  if (saved.status !== 'saved') throw new Error(saved.message);
  expect(writes).toBe(1);
  expect(state().pendingWorkoutBatchEntry).toBe(false);
  expect((await state().applyWorkoutBatchEntry(candidate)).status).toBe('blocked');
  expect(stored().workoutTrial).toEqual(future);
  for (const file of [storage.get(key)!, state().createBackup()]) {
    expect(file).not.toContain(raw);
    expect(file).not.toMatch(/batchEntry|workoutBatch|pendingWorkout|undoToken/i);
  }
  await useUserStore.persist.rehydrate();
  expect(row().sets).toMatchObject([
    { weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 }, { weightKg: 60, reps: 7, effort: { unit: 'rir', value: 2 } },
  ]);
  expect(row().sets.every((set) => !set.confirmedAt)).toBe(true);
  expect(draft().rest).toBeUndefined();
  expect((await state().undoWorkoutBatchEntry(saved.undo)).status).toBe('blocked');
  expect(writes).toBe(1);
});

it('口述不补上次重量，未知预览可撤销，重开与确认仍保留未知', async () => {
  await freeStart('0659');
  const setId = row().sets[0]!.id;
  expect(state().applyWorkoutSetCommand({ ...scope(), setId, kind: 'edit', patch: { weightKg: 25, reps: 10 } }).status).toBe('changed');
  await useUserStore.setState({});
  const sentence = '靠墙俯卧撑做了八个，还能再做两个';
  const parsed = parseWorkoutBatchEntry(sentence, false, row());
  if (parsed.status !== 'ready') throw new Error(parsed.message);
  const build = () => {
    const result = previewWorkoutBatchEntry(draft(), row().exerciseInstanceId, parsed.values);
    if (result.status !== 'ready') throw new Error(result.message);
    return result.preview;
  };
  const before = row().sets[0]!;
  const candidate = build();
  expect(candidate.rows[0]).toMatchObject({ overwrites: true, before: { weightKg: 25 }, after: { reps: 8, effort: { unit: 'rir', value: 2 } } });
  expect(candidate.rows[0]!.after).not.toHaveProperty('weightKg');
  expect(row().sets[0]).toBe(before);
  failNext = true;
  expect((await state().applyWorkoutBatchEntry(candidate)).status).toBe('blocked');
  expect(row().sets[0]).toBe(before);
  const saved = await state().applyWorkoutBatchEntry(candidate);
  if (saved.status !== 'saved') throw new Error(saved.message);
  expect((await state().undoWorkoutBatchEntry(saved.undo)).status).toBe('saved');
  expect(row().sets[0]).toBe(before);
  expect((await state().applyWorkoutBatchEntry(build())).status).toBe('saved');
  await useUserStore.persist.rehydrate();
  expect(row().sets[0]).not.toHaveProperty('weightKg');
  expect(row().sets[0]).not.toHaveProperty('confirmedAt');
  expect(state().applyWorkoutSetCommand({ ...scope(), setId, kind: 'confirm', confirmedAt: now }).status).toBe('changed');
  expect((await state().completeWorkout({ reviewedDraft: draft() })).status).toBe('completed');
  const confirmed = state().workoutLogs[0]!.exercises[0]!.sets![0];
  expect(confirmed).toMatchObject({ reps: 8, effort: { unit: 'rir', value: 2 } });
  expect(confirmed).not.toHaveProperty('weightKg');
  expect(storage.get(key)!).not.toContain(sentence);
  expect(state().createBackup()).not.toContain(sentence);
});

it('保存和撤销失败均保留原引用，排队的其他修改不夹带半批，撤销后组号不会复用', async () => {
  await freeStart();
  const before = draft();
  const candidate = preview();
  failNext = true;
  const saving = state().applyWorkoutBatchEntry(candidate);
  const favorite = useUserStore.setState({ favorites: ['0025'] });
  expect((await saving).status).toBe('blocked');
  await favorite;
  expect(draft()).toBe(before);
  expect(stored().state).toMatchObject({ activeWorkout: before, favorites: ['0025'] });
  const saved = await state().applyWorkoutBatchEntry(candidate);
  if (saved.status !== 'saved') throw new Error(saved.message);
  const after = draft();
  const sequence = row().nextSetSequence;
  const ids = row().sets.map(({ id }) => id);
  failNext = true;
  const undo = () => state().undoWorkoutBatchEntry(saved.undo);
  expect((await undo()).status).toBe('blocked');
  expect(draft()).toBe(after);
  expect(stored().state.activeWorkout).toEqual(after);
  writes = 0;
  const removing = undo();
  expect(undo()).toBe(removing);
  expect((await removing).status).toBe('saved');
  expect((await undo()).status).toBe('blocked');
  expect(writes).toBe(1);
  expect(row().nextSetSequence).toBe(sequence);
  expect(row().sets).toEqual(before.exercises[0]!.sets);
  await useUserStore.persist.rehydrate();
  expect(row().nextSetSequence).toBe(sequence);
  expect((await state().applyWorkoutBatchEntry(preview())).status).toBe('saved');
  expect(row().sets[0]!.id).toBe(ids[0]);
  expect(row().sets.slice(1).every(({ id }) => !ids.includes(id))).toBe(true);
});

it('计划训练不动已完成组、当前休息或处方分母，结算只算实际确认的组', async () => {
  const plan = makeAdjustmentPlan([{ id: 'bench', exerciseId: '0025', prescription: { sets: 2, repMin: 8, repMax: 10 }, order: 0 }]);
  await useUserStore.setState({ plans: [plan], activePlanId: plan.id });
  state().startWorkout(plan.id);
  confirm();
  const before = draft();
  if (before.source !== 'plan') throw new Error('应为计划训练。');
  const result = await state().applyWorkoutBatchEntry(preview());
  if (result.status !== 'saved') throw new Error(result.message);
  expect(row().sets).toHaveLength(4);
  expect(row().sets[0]).toBe(before.exercises[0]!.sets[0]);
  expect(row().sets.slice(1).every((set) => set.confirmedAt === undefined)).toBe(true);
  expect(draft().rest).toEqual(before.rest);
  expect(draft()).toMatchObject({ targetSnapshot: before.targetSnapshot, cycleNumber: before.cycleNumber });
  expect(state().plans[0]).toBe(plan);
  confirm(1);
  expect((await state().undoWorkoutBatchEntry(result.undo)).status).toBe('blocked');
  expect((await state().completeWorkout({ reviewedDraft: draft() })).status).toBe('completed');
  const log = state().workoutLogs[0]!;
  expect(projectWorkoutGoals(log)).toMatchObject({ originalSets: 2, targetSets: 2, completedSets: 2, extraSets: 0 });
  expect(log.exercises[0]!.sets).toHaveLength(2);
});

it('同一组修改再复原、暂停后继续或切换草稿都会使旧预览失效，撤销不能覆盖后续输入', async () => {
  await freeStart();
  edit(10);
  const old = preview();
  edit(9);
  edit(10);
  expect((await state().applyWorkoutBatchEntry(old)).status).toBe('blocked');
  const paused = preview();
  expect((await state().setWorkoutPaused(draft(), true)).status).toBe('saved');
  expect((await state().applyWorkoutBatchEntry(paused)).status).toBe('blocked');
  expect((await state().setWorkoutPaused(draft(), false)).status).toBe('saved');
  expect((await state().applyWorkoutBatchEntry(paused)).status).toBe('blocked');
  const saved = await state().applyWorkoutBatchEntry(preview());
  if (saved.status !== 'saved') throw new Error(saved.message);
  edit(9);
  edit(8);
  expect((await state().undoWorkoutBatchEntry(saved.undo)).status).toBe('blocked');
  const another = preview();
  expect(await state().discardWorkout()).toBe(true);
  await freeStart();
  expect((await state().applyWorkoutBatchEntry(another)).status).toBe('blocked');
  expect(writes).toBe(0);
});

it('自建动作按身份填写，归档后不允许旧批次覆盖', async () => {
  const created = await state().createCustomExercise({
    chineseName: '我的卧推', exerciseType: 'compound', muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral',
  });
  if (created.status !== 'saved') throw new Error('应能创建自建动作。');
  await freeStart(created.exercise.id);
  const saved = await state().applyWorkoutBatchEntry(preview());
  if (saved.status !== 'saved') throw new Error(saved.message);
  expect((await state().undoWorkoutBatchEntry(saved.undo)).status).toBe('saved');
  const old = preview();
  expect((await state().archiveCustomExercise(created.exercise)).status).toBe('saved');
  expect((await state().applyWorkoutBatchEntry(old)).status).toBe('blocked');
  expect(row().sets).toHaveLength(1);
});
