import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import { applyMergeSync, downloadBackup, uploadBackup, type FetchLike } from '@/services/sync-service';
import { previewWorkoutCombination, missingWorkoutCombinationExercises } from '@/services/workout-combination-service';
import { freeWorkoutExerciseActions } from '@/services/workout-adjustment-service';
import { reviewWorkoutDraftCompletion } from '@/services/training-cycle-service';
import { discardRepeatWorkout, prepareRepeatWorkout } from '@/services/workout-repeat-service';
import { createUserStateStorage, defaultProfile, migratePersistedState, partializeUserState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import type { CustomExercise } from '@/types/exercise';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
const now = '2026-10-12T07:30:00.000Z';
const config = { baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' };
let rejectNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (rejectNextWrite) {
        rejectNextWrite = false;
        throw new Error('模拟写盘失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const read = () => useUserStore.getState();
const draft = () => read().activeWorkout!;

function scope(index: number) {
  const exercise = draft().exercises[index]!;
  return { draftId: draft().id, exerciseInstanceId: exercise.exerciseInstanceId };
}

function freeWorkout() {
  expect(read().startFreeWorkout().status).toBe('started');
  const draftId = draft().id;
  for (const [index, exerciseId] of ['0294', '0662', '0289'].entries()) {
    expect(read().addWorkoutExercise(draftId, index, exerciseId).status).toBe('changed');
  }
  read().addWorkoutSet(undefined, 'timed', scope(0));
  read().addWorkoutSet(undefined, 'working', scope(1));
  read().updateWorkoutNote(undefined, '训练私密备注', scope(0));
  const [working, timed] = draft().exercises[0]!.sets;
  const [push, pending] = draft().exercises[1]!.sets;
  for (const [index, id, patch] of [
    [0, working!.id, { type: 'drop', reps: 10, weightKg: 17.5 }],
    [0, timed!.id, { durationSeconds: 45 }],
    [1, push!.id, { reps: 8, weightKg: 0 }],
  ] as const) {
    expect(read().applyWorkoutSetCommand({ ...scope(index), kind: 'edit', setId: id, patch }).status).toBe('changed');
    expect(read().applyWorkoutSetCommand({ ...scope(index), kind: 'confirm', setId: id, confirmedAt: now }).status).toBe('changed');
  }
  read().applyWorkoutSetCommand({ ...scope(1), kind: 'edit', setId: pending!.id, patch: { reps: 23, weightKg: 12 } });
  read().applyWorkoutSetCommand({ ...scope(2), kind: 'skip' });
  return draft();
}

async function saveWorkout() {
  const review = freeWorkout();
  const result = await read().completeWorkout({ draftId: review.id, reviewedDraft: review, bodyWeightKg: 68.4 });
  expect(result.status).toBe('completed');
  return read().workoutLogs[0]!;
}

function prepareRepeat(logId: string) {
  const state = read();
  const result = prepareRepeatWorkout(logId, {
    history: selectWorkoutLogHistory(state), profile: state.profile, catalog: exerciseCatalog(state.customExercises),
  }, new Date().toISOString());
  if (result.status !== 'ready') throw new Error(result.message);
  return result.preview;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  await useUserStore.persist.rehydrate();
  storage.clear();
  rejectNextWrite = false;
  useUserStore.setState({
    profile: defaultProfile, plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null,
    workoutLogs: [], workoutLogRevisions: [], bodyWeightRecords: [], workoutCombinations: [], workoutCombinationDeletions: [], customExercises: [],
  });
});

describe('从自由训练总结再练', () => {
  it('取消预览零写入，当天条件再次核对，重试和双点只生成一份新稿', async () => {
    const log = await saveWorkout();
    const plan = makeAdjustmentPlan();
    await useUserStore.setState({ plans: [plan], activePlanId: plan.id });
    const nextDay = '2026-10-13T08:45:00.000Z';
    vi.setSystemTime(nextDay);
    const before = storage.get('kinetic-atlas-user-v1');
    const cancelled = prepareRepeat(log.id);
    expect(cancelled.rows.map(({ row }) => row)).toEqual([0, 1]);
    discardRepeatWorkout(cancelled);
    await expect(read().startRepeatedFreeWorkout(cancelled, [0])).resolves.toMatchObject({ status: 'blocked' });
    expect(storage.get('kinetic-atlas-user-v1')).toBe(before);
    const preview = prepareRepeat(log.id);
    await expect(read().startRepeatedFreeWorkout(preview, [0, 0])).resolves.toMatchObject({ status: 'blocked' });
    rejectNextWrite = true;
    await expect(read().startRepeatedFreeWorkout(preview, [0])).resolves.toMatchObject({ status: 'blocked' });
    expect(read().activeWorkout).toBeNull();
    expect(JSON.parse(storage.get('kinetic-atlas-user-v1')!).state.activeWorkout).toBeNull();
    const first = read().startRepeatedFreeWorkout(preview, [0]);
    const duplicate = read().startRepeatedFreeWorkout(preview, [1]);
    await expect(first).resolves.toMatchObject({ status: 'started' });
    await expect(duplicate).resolves.toMatchObject({ status: 'blocked' });
    const started = draft();
    await useUserStore.persist.rehydrate();
    expect(draft()).toEqual(started);
    expect(draft()).toMatchObject({ source: 'free', startedAt: nextDay, updatedAt: nextDay, exercises: [
      { exerciseId: '0294', sets: [{ type: 'drop', reps: 10, prefilledByCombination: true }, { type: 'timed', durationSeconds: 45 }] },
    ] });
    expect(draft().exercises).toHaveLength(1);
    for (const set of draft().exercises[0]!.sets) {
      expect(set).not.toHaveProperty('confirmedAt');
      expect(set).not.toHaveProperty('weightKg');
      expect(log.exercises[0]!.sets?.map(({ id }) => id)).not.toContain(set.id);
    }
    expect(draft().exercises[0]).not.toHaveProperty('note');
    expect(draft()).not.toHaveProperty('rest');
    expect(read().workoutLogs).toEqual([log]);
    expect(read().plans).toEqual([plan]);
    expect(read().activePlanId).toBe(plan.id);
    expect(read().workoutCombinations).toEqual([]);
    expect(await read().discardWorkout(started.id)).toBe(true);
    await expect(read().startRepeatedFreeWorkout(preview, [0])).resolves.toMatchObject({ status: 'blocked' });
  });

  it('不替换暂停稿，原场次更正或撤销后必须重新核对，旧稿只带回已选组参考', async () => {
    const log = await saveWorkout();
    const preview = prepareRepeat(log.id);
    expect(read().startFreeWorkout().status).toBe('started');
    expect(await read().setWorkoutPaused(draft(), true)).toMatchObject({ status: 'saved' });
    const paused = draft();
    await expect(read().startRepeatedFreeWorkout(preview, [1])).resolves.toMatchObject({ status: 'blocked' });
    expect(draft()).toBe(paused);
    expect(await read().discardWorkout(paused.id, paused)).toBe(true);

    const row = log.exercises[0]!;
    const edited = await read().saveWorkoutLogRevision({
      kind: 'edit', logId: log.id, expectedHeadId: null,
      changes: { sets: [{ exerciseKey: `instance:${row.exerciseInstanceId}`, setId: row.sets![0]!.id, reps: 12 }] },
    });
    expect(edited.status).toBe('saved');
    if (edited.status !== 'saved') return;
    await expect(read().startRepeatedFreeWorkout(preview, [0])).resolves.toMatchObject({ status: 'blocked', message: expect.stringContaining('原训练记录已变化') });
    const editedPreview = prepareRepeat(log.id);
    expect(editedPreview.rows[0]?.sets[0]).toMatchObject({ type: 'drop', reps: 12 });
    const undone = await read().saveWorkoutLogRevision({ kind: 'undo', logId: log.id, expectedHeadId: edited.revisionId });
    expect(undone.status).toBe('saved');
    await expect(read().startRepeatedFreeWorkout(preview, [0])).resolves.toMatchObject({ status: 'blocked' });
    await expect(read().startRepeatedFreeWorkout(editedPreview, [0])).resolves.toMatchObject({ status: 'blocked' });
    const reopened = prepareRepeat(log.id);
    await expect(read().startRepeatedFreeWorkout(reopened, [0])).resolves.toMatchObject({ status: 'started' });
    expect(draft().exercises[0]?.sets[0]).toMatchObject({ type: 'drop', reps: 10 });
  });

  it('本次可显式使用偏好外的器械及自建动作，排除规则变化与归档动作继续拦截', async () => {
    const saved = await saveWorkout();
    const press = { ...saved.exercises[0]!, exerciseId: '0025' };
    const custom: CustomExercise = {
      id: 'custom-repeat', chineseName: '自建俯卧撑', equipment: 'body weight', exerciseType: 'compound', muscleId: 'pectoralis-major',
      laterality: 'bilateral', note: '私有动作备注', createdAt: now, updatedAt: now,
    };
    const archived = { ...custom, id: 'custom-archived', archivedAt: now };
    const base = saved.exercises[1]!;
    const log = { ...saved, exercises: [press, { ...base, exerciseId: archived.id }, { ...base, exerciseId: custom.id, exerciseInstanceId: 'custom-row' }] };
    await useUserStore.setState({
      workoutLogs: [log], customExercises: [custom, archived], profile: { ...defaultProfile, availableEquipment: ['body weight'] },
    });
    const outside = prepareRepeat(log.id);
    expect(outside.rows).toMatchObject([{ eligible: true, reason: expect.stringContaining('仅本次') },
      { eligible: false, reason: expect.stringContaining('归档') }, { eligible: true, reason: '' }]);
    await expect(read().startRepeatedFreeWorkout(outside, [1])).resolves.toMatchObject({ status: 'blocked' });
    await expect(read().startRepeatedFreeWorkout(outside, [0, 2])).resolves.toMatchObject({ status: 'started' });
    expect(draft().exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0025', custom.id]);
    expect(draft().exercises[1]).not.toHaveProperty('note');
    expect(read().profile.availableEquipment).toEqual(['body weight']);
    expect(await read().discardWorkout(draft().id)).toBe(true);
    const old = prepareRepeat(log.id);
    await useUserStore.setState({ profile: { ...read().profile, excludedEquipment: ['barbell'] } });
    await expect(read().startRepeatedFreeWorkout(old, [0])).resolves.toMatchObject({ status: 'blocked' });
    expect(prepareRepeat(log.id).rows[0]).toMatchObject({ eligible: false, reason: expect.stringContaining('排除') });
  });
});

afterEach(() => { vi.useRealTimers(); });

describe('自由训练组合', () => {
  it('仅保存明确选择与排序的已确认目标，两次启动均重新分配草稿、动作与组 ID', async () => {
    const log = await saveWorkout();
    const choices = previewWorkoutCombination(log);
    expect(choices.map(({ row, sets }) => [row, sets])).toEqual([
      [0, [{ type: 'drop', reps: 10 }, { type: 'timed', durationSeconds: 45 }]],
      [1, [{ type: 'working', reps: 8 }]],
    ]);
    expect(previewWorkoutCombination(makePartialWorkoutLog())).toEqual([]);
    expect(await read().saveWorkoutCombination(log.id, '无效', [0, 0])).toMatchObject({ status: 'blocked' });
    expect(await read().saveWorkoutCombination(log.id, '无效', [2])).toMatchObject({ status: 'blocked' });
    expect(await read().saveWorkoutCombination(log.id, '  A  ', [1, 0])).toMatchObject({ status: 'saved' });
    expect(await read().saveWorkoutCombination(log.id, 'ａ', [0])).toMatchObject({ status: 'blocked' });
    await useUserStore.persist.rehydrate();
    const combination = read().workoutCombinations[0]!;
    expect(combination).toEqual({
      id: combination.id, name: 'A', updatedAt: now, exercises: [
        { exerciseId: '0662', exerciseName: choices[1]!.exerciseName, sets: [{ type: 'working', reps: 8 }] },
        { exerciseId: '0294', exerciseName: choices[0]!.exerciseName, sets: [{ type: 'drop', reps: 10 }, { type: 'timed', durationSeconds: 45 }] },
      ],
    });
    expect(JSON.stringify(combination)).not.toContain(log.id);
    expect(read().bodyWeightRecords).toHaveLength(1);

    expect(read().startWorkoutCombination(combination, {})).toMatchObject({ status: 'started' });
    const first = draft();
    expect(first).toMatchObject({ source: 'free', exercises: [
      { exerciseId: '0662', sets: [{ type: 'working', reps: 8, prefilledByCombination: true }] },
      { exerciseId: '0294', sets: [{ type: 'drop', reps: 10 }, { type: 'timed', durationSeconds: 45 }] },
    ] });
    expect(first).not.toHaveProperty('planId');
    expect(first.exercises.flatMap(({ sets }) => sets).every(({ confirmedAt, weightKg }) => confirmedAt === undefined && weightKg === undefined)).toBe(true);
    expect(reviewWorkoutDraftCompletion(first).rows.map(({ pendingSetCount }) => pendingSetCount)).toEqual([0, 0]);
    expect(freeWorkoutExerciseActions(first, first.exercises[0]!.exerciseInstanceId)).toMatchObject({ canMoveDown: true, canRemove: true });
    expect(read().startWorkoutCombination(combination, {})).toMatchObject({ status: 'blocked' });
    expect(read().startWorkoutCombination(combination, {}, { discardDraft: first })).toMatchObject({ status: 'started' });
    const second = draft();
    expect(second.id).not.toBe(first.id);
    const firstExerciseIds = new Set(first.exercises.map(({ exerciseInstanceId }) => exerciseInstanceId));
    const firstSetIds = new Set(first.exercises.flatMap(({ sets }) => sets.map(({ id }) => id)));
    expect(second.exercises.every(({ exerciseInstanceId, sets }) => !firstExerciseIds.has(exerciseInstanceId)
      && sets.every(({ id }) => !firstSetIds.has(id)))).toBe(true);
    await useUserStore.persist.rehydrate();
    expect(draft()).toEqual(second);
    const row = second.exercises[0]!.sets[0]!;
    read().applyWorkoutSetCommand({ ...scope(0), kind: 'confirm', setId: row.id, confirmedAt: now });
    expect(draft().exercises[0]!.sets[0]).not.toHaveProperty('prefilledByCombination');
  });

  it('缺失动作先显式替换并重校资格，原组合保留缺失引用及组目标', async () => {
    const log = await saveWorkout();
    const input = { ...partializeUserState(read()), workoutCombinations: [{
      id: 'unavailable', name: '旧动作组合', updatedAt: now,
      exercises: [{ exerciseId: 'gone-exercise', exerciseName: '原动作', sets: [{ type: 'working' as const, reps: 9 }] }],
    }] };
    await read().importBackup(exportBackup(input, now));
    const combination = read().workoutCombinations[0]!;
    expect(missingWorkoutCombinationExercises(combination)).toEqual([{ row: 0, exerciseId: 'gone-exercise', exerciseName: '原动作' }]);
    expect(read().startWorkoutCombination(combination, {})).toMatchObject({ status: 'blocked' });
    expect(read().startWorkoutCombination(combination, { 0: '0025' })).toMatchObject({ status: 'blocked' });
    expect(read().startWorkoutCombination(combination, { 1: '0294' })).toMatchObject({ status: 'blocked' });
    expect(read().activeWorkout).toBeNull();
    expect(read().startWorkoutCombination(combination, { 0: '0294' })).toMatchObject({ status: 'started' });
    expect(draft().exercises[0]).toMatchObject({ exerciseId: '0294', sets: [{ reps: 9 }] });
    expect(read().workoutCombinations[0]).toBe(combination);
    expect(read().workoutLogs[0]?.id).toBe(log.id);
  });

  it('删除标记跨重启和模拟同步防止旧备份恢复同 ID，原日志与其他组合保留', async () => {
    const log = await saveWorkout();
    await read().saveWorkoutCombination(log.id, '组合甲', [0]);
    await read().saveWorkoutCombination(log.id, '组合乙', [1]);
    const [first, other] = read().workoutCombinations;
    const original = partializeUserState(read());
    expect(await read().renameWorkoutCombination(first!, '组合乙')).toMatchObject({ status: 'blocked' });
    expect(await read().renameWorkoutCombination(first!, '改名后')).toMatchObject({ status: 'saved' });
    const renamed = read().workoutCombinations[0]!;
    expect(renamed).toMatchObject({ id: first!.id, name: '改名后' });
    expect(await read().deleteWorkoutCombination(first!)).toMatchObject({ status: 'blocked' });
    expect(await read().deleteWorkoutCombination(renamed)).toMatchObject({ status: 'saved' });
    expect(await read().deleteWorkoutCombination(renamed)).toMatchObject({ status: 'saved' });
    const deleted = partializeUserState(read());
    await useUserStore.persist.rehydrate();
    expect(partializeUserState(read()).workoutCombinationDeletions).toEqual(deleted.workoutCombinationDeletions);
    expect(read().workoutLogs[0]).toEqual(log);
    expect(read().workoutCombinations).toEqual([other]);
    let remote = exportBackup(original, now);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    const merged = await applyMergeSync(deleted, config, now, fetchImpl);
    expect(merged.merged.workoutCombinations).toEqual([other]);
    const otherDevice = await downloadBackup(config, fetchImpl);
    expect(otherDevice.backup.workoutCombinations).toEqual([other]);
    // 即使一台离线设备显式上传了更新的改名，已删除的 ID 也不应复活。
    const stale = { ...original, workoutCombinations: [{ ...first!, name: '离线改名', updatedAt: '2026-10-13T10:00:00.000Z' }, other!] };
    expect(await uploadBackup(stale, config, now, fetchImpl)).toEqual(deleted.workoutCombinationDeletions);
    expect(parseBackup(remote).data.workoutCombinations).toEqual([other]);
    await read().importBackup(exportBackup(stale, now));
    expect(read().workoutCombinations).toEqual([other]);
    expect(read().workoutLogs[0]).toEqual(log);
  });

  it('未成功保存打卡时不能另存，组合写失败时保留日志并可重试', async () => {
    const review = freeWorkout();
    await useUserStore.persist.rehydrate();
    rejectNextWrite = true;
    const result = await read().completeWorkout({ draftId: review.id, reviewedDraft: draft() });
    expect(result.status).toBe('pending-save');
    const pending = read().pendingWorkoutSave!;
    expect(await read().saveWorkoutCombination(pending.logId, '尝试保存', [0])).toMatchObject({ status: 'blocked' });
    expect(await read().completeWorkout({ draftId: review.id })).toMatchObject({ status: 'completed' });
    await useUserStore.persist.rehydrate();
    rejectNextWrite = true;
    expect(await read().saveWorkoutCombination(pending.logId, '尝试保存', [0])).toMatchObject({ status: 'blocked' });
    expect(read().workoutCombinations).toEqual([]);
    expect(read().workoutLogs.map(({ id }) => id)).toEqual([pending.logId]);
    expect(await read().saveWorkoutCombination(pending.logId, '尝试保存', [0])).toMatchObject({ status: 'saved' });
  });

  it('v16 旧副本独立保留，组合读取只接收 v17 引入的复用目标字段', async () => {
    const state = migratePersistedState({});
    const legacy = { ...state, workoutCombinations: undefined, workoutCombinationDeletions: undefined };
    const values = new Map([['fixture', JSON.stringify({ version: 16, state: legacy })]]);
    const adapter = createUserStateStorage({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    });
    const migrated = (await adapter.getItem('fixture'))!.state;
    expect(migrated.workoutCombinations).toEqual([]);
    expect(migrated.workoutCombinationDeletions).toEqual([]);
    expect(JSON.parse(values.get(`fixture-before-v${USER_STATE_VERSION}`)!).state).not.toHaveProperty('workoutCombinations');
    expect(migratePersistedState(migrated, USER_STATE_VERSION)).toEqual(migrated);
    const combination = {
      id: 'test-preset', name: '目标', updatedAt: now, completedAt: now, sourceDraftId: 'old-log', note: '个人',
      exercises: [{ exerciseId: '0294', exerciseName: '哑铃弯举', note: '个人', sets: [{ id: 'old-set', type: 'working', reps: 10, weightKg: 90, confirmedAt: now }] }],
    };
    const clean = migratePersistedState({ ...state, workoutCombinations: [combination] }, USER_STATE_VERSION);
    expect(clean.workoutCombinations).toEqual([{
      id: 'test-preset', name: '目标', updatedAt: now, exercises: [{ exerciseId: '0294', exerciseName: '哑铃弯举', sets: [{ type: 'working', reps: 10 }] }],
    }]);
  });
});
