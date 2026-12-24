import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { createFreeWorkoutLog, reviewWorkoutDraftCompletion } from '@/services/training-cycle-service';
import { resolveWorkoutEntry } from '@/services/workout-entry-service';
import { freeWorkoutExerciseActions } from '@/services/workout-adjustment-service';
import {
  createUserStateStorage, defaultProfile, migratePersistedState, partializeUserState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION,
} from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const storage = new Map<string, string>();
const start = '2026-10-05T11:30:00.000Z';
const config = { baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' };
let rejectNextWrite = false;
let waitForWrite: (() => Promise<void>) | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      const wait = waitForWrite;
      waitForWrite = undefined;
      if (wait) await wait();
      if (rejectNextWrite) {
        rejectNextWrite = false;
        throw new Error('模拟训练保存失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const read = () => useUserStore.getState();
const selection = () => ({ profile: read().profile, customExercises: read().customExercises });
const stored = () => JSON.parse(storage.get(USER_STATE_STORAGE_KEY)!).state;

function holdNextWrite() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { waitForWrite = () => { resolve(); return wait; }; });
  return { entered, release };
}

const freeDraft = () => {
  const draft = read().activeWorkout;
  if (draft?.source !== 'free') throw new Error('样例应为自由训练草稿');
  return draft;
};

function createPlan(name: string, activate = false) {
  return read().createPlan({
    name, splitCount: 3, sessions: [0, 1, 2].map((order) => ({
      name: `第 ${order + 1} 练`,
      exercises: [{ id: `plan-row-${order}`, exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }],
    })),
  }, { activate });
}

function startFreeAction() {
  const draft = freeDraft();
  expect(read().addWorkoutExercise(draft.id, draft.nextExerciseSequence ?? 0, '0294').status).toBe('changed');
  const row = freeDraft().exercises.at(-1)!;
  expect(row).not.toHaveProperty('planExerciseId');
  return { draftId: draft.id, exerciseInstanceId: row.exerciseInstanceId };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  await useUserStore.persist.rehydrate();
  storage.clear();
  rejectNextWrite = false;
  waitForWrite = undefined;
  await useUserStore.setState({
    onboardingCompleted: false, customExercises: [], favorites: [],
    profile: defaultProfile, plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null, workoutLogs: [], bodyWeightRecords: [],
  });
});

afterEach(() => { vi.useRealTimers(); });

describe('B93 从欢迎页或动作详情带动作开练', () => {
  it('一次发布初始动作和引导完成，连点不叠加，超出常用器械仅本次生效，重启后仍须自己确认', async () => {
    const expected = { ...selection(), completeOnboarding: true };
    const { entered, release } = holdNextWrite();
    const observed: [boolean, number | undefined][] = [];
    const unsubscribe = useUserStore.subscribe((state, before) => {
      if (state.activeWorkout !== before.activeWorkout || state.onboardingCompleted !== before.onboardingCompleted) {
        observed.push([state.onboardingCompleted, state.activeWorkout?.exercises.length]);
      }
    });
    const saving = read().startFreeWorkoutWithExercises(['0025', '0294', '0025'], expected);
    await entered;
    expect(read()).toMatchObject({ activeWorkout: null, onboardingCompleted: false });
    expect(read().startFreeWorkout().status).toBe('blocked');
    expect(await read().startFreeWorkoutWithExercises(['0025'], expected)).toMatchObject({ status: 'blocked' });
    release();
    expect(await saving).toMatchObject({ status: 'started' });
    unsubscribe();
    expect(observed).toEqual([[true, 2]]);
    const draft = freeDraft();
    expect(draft.exercises.map((row) => row.exerciseId)).toEqual(['0025', '0294']);
    expect(draft.nextExerciseSequence).toBe(2);
    expect(read().profile).toBe(expected.profile);
    expect(stored()).toMatchObject({ onboardingCompleted: true, activeWorkout: draft });
    await useUserStore.persist.rehydrate();
    expect(read()).toMatchObject({
      onboardingCompleted: true, activeWorkout: draft, profile: defaultProfile, bodyWeightRecords: [], plans: [], workoutLogs: [],
    });
    expect(reviewWorkoutDraftCompletion(freeDraft())).toMatchObject({ confirmedSetCount: 0, canComplete: false });
    expect(await read().completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'blocked' });
  });

  it('首次保存失败可原选择重试，保留现有计划，实际确认一组后自由打卡不推进计划', async () => {
    const plan = createPlan('保持轮次', true);
    await useUserStore.setState({ onboardingCompleted: false });
    const plans = read().plans;
    const expected = { ...selection(), completeOnboarding: true };
    rejectNextWrite = true;
    expect(await read().startFreeWorkoutWithExercises(['0025'], expected)).toMatchObject({ status: 'blocked', message: expect.stringContaining('重试') });
    for (const state of [read(), stored()]) expect(state).toMatchObject({ activeWorkout: null, onboardingCompleted: false, plans });
    expect(await read().startFreeWorkoutWithExercises(['0025'], expected)).toMatchObject({ status: 'started' });
    const { id, exercises: [row] } = freeDraft();
    expect(read().applyWorkoutSetCommand({
      draftId: id, exerciseInstanceId: row!.exerciseInstanceId, kind: 'confirm',
      setId: row!.sets[0]!.id, confirmedAt: start, patch: { reps: 8, weightKg: 20 },
    }).status).toBe('changed');
    expect(await read().completeWorkout({ draftId: id })).toMatchObject({ status: 'completed' });
    expect(read().plans).toBe(plans);
    expect(read().activePlanId).toBe(plan.id);
    expect(read().workoutLogs).toMatchObject([{ source: 'free', exercises: [{ exerciseId: '0025', sets: [{ reps: 8, weightKg: 20 }] }] }]);
  });

  it('空选、批内失效、禁忌、归档和选择后变更均不留下草稿或跳过引导', async () => {
    const initial = { ...selection(), completeOnboarding: true };
    for (const ids of [[], ['0294', '已失效']]) {
      expect(await read().startFreeWorkoutWithExercises(ids, initial)).toMatchObject({ status: 'blocked' });
    }
    read().updateProfile({ excludedEquipment: ['barbell'] });
    expect(await read().startFreeWorkoutWithExercises(['0294'], initial)).toMatchObject({ status: 'blocked' });
    expect(await read().startFreeWorkoutWithExercises(['0294', '0025'], selection())).toMatchObject({ status: 'blocked' });
    const added = await read().createCustomExercise({
      chineseName: '我的推举', exerciseType: 'compound', muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral',
    });
    if (added.status !== 'saved') throw new Error('自建动作创建失败');
    const chosen = selection();
    expect(await read().archiveCustomExercise(read().customExercises[0]!)).toMatchObject({ status: 'saved' });
    for (const expected of [chosen, selection()]) {
      expect(await read().startFreeWorkoutWithExercises([added.exercise.id], expected)).toMatchObject({ status: 'blocked' });
    }
    for (const state of [read(), stored()]) expect(state).toMatchObject({ activeWorkout: null, onboardingCompleted: false });
  });

  it('落盘等待中偏好变化使选择过期，恢复最新设置并保留随后出现的计划草稿', async () => {
    const { entered, release } = holdNextWrite();
    const saving = read().startFreeWorkoutWithExercises(['0025'], { ...selection(), completeOnboarding: true });
    await entered;
    read().updateProfile({ avoidedPatterns: ['水平推'] });
    release();
    expect(await saving).toMatchObject({ status: 'blocked' });
    for (const state of [read(), stored()]) {
      expect(state).toMatchObject({ profile: { avoidedPatterns: ['水平推'] }, activeWorkout: null, onboardingCompleted: false });
    }
    expect(await read().startFreeWorkoutWithExercises(['0025'], selection())).toMatchObject({ status: 'blocked' });
    read().updateProfile({ avoidedPatterns: [] });
    const expected = selection();
    const plan = createPlan('切回计划', true);
    read().startWorkout(plan.id);
    const draft = read().activeWorkout;
    if (draft?.source !== 'plan') throw new Error('样例应为计划训练草稿');
    const original = {
      ...draft, conditions: { location: 'gym', equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] } },
    } as const;
    await useUserStore.setState({ activeWorkout: original });
    expect(await read().startFreeWorkoutWithExercises(['0294'], expected)).toMatchObject({ status: 'blocked' });
    expect(read().activeWorkout).toBe(original);
    expect(await read().addWorkoutEntryExercise(original, '0025', expected)).toMatchObject({ status: 'blocked' });
    expect(await read().addWorkoutEntryExercise(original, '0289', expected)).toMatchObject({ status: 'blocked', message: expect.stringContaining('凳') });
    expect(await read().addWorkoutEntryExercise(original, '0662', expected)).toMatchObject({ status: 'changed' });
    expect(read().activeWorkout).toMatchObject({ id: original.id, source: 'plan', exercises: [{ exerciseId: '0025' }, { exerciseId: '0662' }] });
  });

  it('已有自由草稿仅追加一次，写失败可重试，旧回调、重复动作和暂停中申请无效', async () => {
    expect(await read().startFreeWorkoutWithExercises(['0294'], selection())).toMatchObject({ status: 'started' });
    const previous = freeDraft();
    const expected = selection();
    rejectNextWrite = true;
    expect(await read().addWorkoutEntryExercise(previous, '0025', expected)).toMatchObject({ status: 'blocked' });
    expect(freeDraft()).toBe(previous);
    expect(stored().activeWorkout).toEqual(previous);
    const adding = read().addWorkoutEntryExercise(previous, '0025', expected);
    expect(await read().addWorkoutEntryExercise(previous, '0025', expected)).toMatchObject({ status: 'blocked' });
    expect(await adding).toMatchObject({ status: 'changed' });
    const current = freeDraft();
    expect(await read().addWorkoutEntryExercise(previous, '0662', expected)).toMatchObject({ status: 'blocked' });
    expect(await read().addWorkoutEntryExercise(current, '0025', expected)).toMatchObject({ status: 'blocked' });
    await read().setWorkoutPaused(current, true);
    expect(freeDraft().pausedAt).toBe(start);
    expect(await read().addWorkoutEntryExercise(freeDraft(), '0662', expected)).toMatchObject({ status: 'blocked' });
    expect(stored().activeWorkout.exercises.map((row: { exerciseId: string }) => row.exerciseId)).toEqual(['0294', '0025']);
    expect(read().onboardingCompleted).toBe(false);
  });
});

describe('自由训练草稿与提交', () => {
  it('F10 无计划可恢复空草稿，实际组、计时与休息共用投影，失败重试只记一次体重', async () => {
    expect(resolveWorkoutEntry(read(), true)).toMatchObject({ kind: 'start-free' });
    expect(read().startFreeWorkout().status).toBe('started');
    const empty = freeDraft();
    expect(empty).not.toHaveProperty('planId');
    expect(empty).not.toHaveProperty('cycleNumber');
    expect(empty.exercises).toEqual([]);
    await useUserStore.persist.rehydrate();
    expect(freeDraft()).toEqual(empty);
    expect(resolveWorkoutEntry(read(), true)).toMatchObject({ kind: 'resume', draft: { id: empty.id, source: 'free' } });
    expect(await read().completeWorkout({ draftId: empty.id })).toMatchObject({ status: 'blocked' });

    const scope = startFreeAction();
    read().addWorkoutSet(undefined, 'timed', scope);
    const [working, timed] = freeDraft().exercises[0]!.sets;
    expect(read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: working!.id, confirmedAt: start, patch: { reps: 10, weightKg: 20 },
    }).status).toBe('changed');
    const rest = freeDraft().rest;
    expect(rest).toMatchObject({ exerciseInstanceId: scope.exerciseInstanceId, sourceSetId: working!.id, targetSeconds: 90 });
    expect(rest).not.toHaveProperty('planExerciseId');
    await useUserStore.persist.rehydrate();
    expect(freeDraft().rest).toEqual(rest);
    const later = '2026-10-05T11:30:10.000Z';
    vi.setSystemTime(later);
    expect(read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: timed!.id, confirmedAt: later, patch: { durationSeconds: 30 },
    }).status).toBe('changed');
    const ready = freeDraft();
    expect(reviewWorkoutDraftCompletion(ready)).toMatchObject({ confirmedSetCount: 2, effectiveSetCount: 1, timedSeconds: 30, canComplete: true });
    await useUserStore.persist.rehydrate();
    const review = freeDraft();
    const request = { draftId: review.id, reviewedDraft: review, bodyWeightKg: 71.5 };
    rejectNextWrite = true;
    const failed = await Promise.all([read().completeWorkout(request), read().completeWorkout(request)]);
    expect(failed).toMatchObject([{ status: 'pending-save' }, { status: 'pending-save' }]);
    expect(read().workoutLogs).toHaveLength(1);
    expect(read().pendingWorkoutSave?.draft.source).toBe('free');
    expect(await read().startFreeWorkoutWithExercises(['0025'], selection())).toMatchObject({ status: 'blocked' });
    expect(read().startFreeWorkout()).toEqual({ status: 'continued', draftId: review.id });
    expect(await read().completeWorkout({ ...request, bodyWeightKg: 82 })).toMatchObject({ status: 'completed' });
    const saved = read().workoutLogs[0]!;
    expect(saved).toMatchObject({
      source: 'free', id: `log-${review.id}`, sourceDraftId: review.id, localDate: toLocalDateKey(new Date(later)), restSeconds: 10,
      exercises: [{ exerciseId: '0294', sets: [{ id: working!.id, reps: 10, weightKg: 20 }, { id: timed!.id, durationSeconds: 30 }] }],
    });
    for (const key of ['planId', 'planSessionId', 'sessionNameSnapshot', 'cycleNumber', 'completedCycle']) expect(saved).not.toHaveProperty(key);
    expect(read().plans).toEqual([]);
    expect(read().activePlanId).toBeNull();
    expect(read().bodyWeightRecords).toMatchObject([{ weightKg: 71.5, source: 'workout' }]);
    expect(await read().completeWorkout(request)).toMatchObject({ status: 'already-completed', logId: saved.id });
  });

  it('两种训练不能覆盖彼此，创建或编辑计划保留自由草稿，打卡不更新任何计划字段', async () => {
    const plan = createPlan('已有计划', true);
    const readiedPlan = read().startWorkout(plan.id);
    expect(readiedPlan.status).toBe('started');
    const existing = read().activeWorkout;
    expect(read().startFreeWorkout()).toMatchObject({ status: 'blocked' });
    expect(read().activeWorkout).toBe(existing);
    expect(await read().discardWorkout(existing?.id)).toBe(true);
    expect(read().startFreeWorkout().status).toBe('started');
    const empty = freeDraft();
    expect(read().startWorkout(plan.id)).toMatchObject({ status: 'blocked' });
    expect(read().startWorkout()).toEqual({ status: 'continued', draftId: empty.id });
    expect(read().activeWorkout).toBe(empty);

    const second = createPlan('后来启用', true);
    read().activatePlan(plan.id);
    read().archivePlan(second.id);
    read().deletePlan(second.id);
    read().toggleReminder(plan.id);
    read().setNextSession(plan.id, 2);
    read().updatePlan(plan.id, { name: '已经改名', cycleNumber: 3 });
    expect(read().activeWorkout).toBe(empty);
    const plans = read().plans;
    const scope = startFreeAction();
    read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: freeDraft().exercises[0]!.sets[0]!.id, confirmedAt: start, patch: { reps: 8, weightKg: 12 },
    });
    expect(await read().completeWorkout({ draftId: empty.id })).toMatchObject({ status: 'completed' });
    expect(read().plans).toBe(plans);
    expect(read().plans[0]).toMatchObject({ id: plan.id, name: '已经改名', currentSessionIndex: 2, cycleNumber: 3, reminderEnabled: true });
    expect(read().activePlanId).toBe(plan.id);
  });

  it('明确放弃只替换确认时看到的草稿，目标不可用时保留草稿', () => {
    const plan = createPlan('分化计划', true);
    read().startFreeWorkout();
    const stale = freeDraft();
    startFreeAction();
    const current = freeDraft();
    expect(read().startWorkout(plan.id, { discardDraft: stale })).toMatchObject({ status: 'blocked' });
    expect(read().startWorkout('missing', { discardDraft: current })).toMatchObject({ status: 'blocked' });
    expect(freeDraft()).toBe(current);
    const seen: (string | undefined)[] = [];
    const unsubscribe = useUserStore.subscribe(({ activeWorkout }) => { seen.push(activeWorkout?.source); });
    try {
      expect(read().startWorkout(plan.id, { discardDraft: current })).toMatchObject({ status: 'started' });
      expect(read().activeWorkout).toMatchObject({ source: 'plan', planId: plan.id });
      expect(seen).toEqual(['plan']);
    } finally {
      unsubscribe();
    }
    expect(read().workoutLogs).toEqual([]);
  });

  it('只移动相邻未开始动作，移除保持其他组身份和递增实例序号', async () => {
    read().startFreeWorkout();
    const first = startFreeAction();
    const recording = startFreeAction();
    const third = startFreeAction();
    const last = startFreeAction();
    const row = freeDraft().exercises[1]!;
    read().updateWorkoutSet(undefined, row.sets[0]!.id, { weightKg: 0 }, recording);
    expect(freeWorkoutExerciseActions(freeDraft(), recording.exerciseInstanceId)).toEqual({ canRemove: false, canMoveUp: false, canMoveDown: false });
    expect(read().removeFreeWorkoutExercise(recording)).toMatchObject({ status: 'blocked' });
    expect(read().moveFreeWorkoutExercise(third, 'up')).toMatchObject({ status: 'unchanged' });
    expect(read().moveFreeWorkoutExercise(last, 'up')).toMatchObject({ status: 'changed' });
    expect(freeDraft().exercises.map(({ exerciseInstanceId }) => exerciseInstanceId))
      .toEqual([first, recording, last, third].map(({ exerciseInstanceId }) => exerciseInstanceId));
    read().updateWorkoutNote(undefined, '已写备注', last);
    expect(read().removeFreeWorkoutExercise(last)).toMatchObject({ status: 'blocked' });
    read().startRestTimer({ scope: third });
    expect(read().removeFreeWorkoutExercise(third)).toMatchObject({ status: 'blocked' });
    read().stopRestTimer();
    expect(read().removeFreeWorkoutExercise(third)).toMatchObject({ status: 'changed' });
    await useUserStore.persist.rehydrate();
    expect(freeDraft().exercises.map(({ exerciseInstanceId }) => exerciseInstanceId))
      .toEqual([first, recording, last].map(({ exerciseInstanceId }) => exerciseInstanceId));
    expect(freeDraft().exercises[1]!.sets[0]).toMatchObject({ id: row.sets[0]!.id, weightKg: 0 });
    expect(startFreeAction().exerciseInstanceId).toBe('adjusted-4');
    expect(read().removeFreeWorkoutExercise({ ...last, draftId: 'stale' })).toMatchObject({ status: 'blocked' });
  });

  it('v15 只给旧计划记录补来源，备份及模拟同步混合读取并保留本机自由草稿', async () => {
    expect(read().startFreeWorkout().status).toBe('started');
    const scope = startFreeAction();
    read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: freeDraft().exercises[0]!.sets[0]!.id, confirmedAt: start, patch: { reps: 10 },
    });
    const free = freeDraft();
    expect(await read().completeWorkout({ draftId: free.id })).toMatchObject({ status: 'completed' });
    read().startFreeWorkout();
    const snapshot = partializeUserState(read());
    const oldLog = { ...makePartialWorkoutLog(), source: undefined };
    const oldDraft = {
      id: 'old-plan-draft', planId: oldLog.planId, planSessionId: oldLog.planSessionId, cycleNumber: 2,
      startedAt: start, updatedAt: start, exercises: [],
    };
    const oldState = { ...migratePersistedState({}), activeWorkout: oldDraft, workoutLogs: [oldLog] };
    const values = new Map([['workout', JSON.stringify({ version: 15, state: oldState })]]);
    const adapter = createUserStateStorage({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    });
    const upgraded = (await adapter.getItem('workout'))!.state;
    expect(upgraded.activeWorkout).toEqual({ ...oldDraft, source: 'plan' });
    expect(upgraded.workoutLogs).toEqual([makePartialWorkoutLog()]);
    expect(migratePersistedState(upgraded, USER_STATE_VERSION)).toEqual(upgraded);
    const isolated = JSON.parse(values.get(`workout-before-v${USER_STATE_VERSION}`)!);
    expect(isolated).toMatchObject({ version: 15, state: { activeWorkout: oldDraft } });
    expect(isolated.state.workoutLogs[0]).not.toHaveProperty('source');

    let remote = JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion: 15, exportedAt: start, data: oldState });
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    const mixed = (await applyMergeSync(snapshot, config, start, fetchImpl)).merged;
    expect(mixed.activeWorkout).toEqual(snapshot.activeWorkout);
    expect(mixed.workoutLogs.map(({ id, source }) => [id, source])).toEqual([[oldLog.id, 'plan'], [`log-${free.id}`, 'free']]);
    expect((await downloadBackup(config, fetchImpl)).backup.workoutLogs).toEqual(mixed.workoutLogs);
    expect(parseBackup(exportBackup(mixed, start)).data.activeWorkout).toEqual(snapshot.activeWorkout);
    expect((await applyMergeSync(mixed, config, start, fetchImpl)).merged.workoutLogs).toEqual(mixed.workoutLogs);
  });

  it('同一自由草稿已在远端打卡则返回原日志，损坏来源和 v15 伪装的自由草稿无法恢复', async () => {
    read().startFreeWorkout();
    const scope = startFreeAction();
    read().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: freeDraft().exercises[0]!.sets[0]!.id, confirmedAt: start, patch: { reps: 10 },
    });
    const draft = freeDraft();
    const state = partializeUserState(read());
    const remoteLog = { ...createFreeWorkoutLog(draft, start, '2026-10-05'), id: 'remote-free-log' };
    let remote = exportBackup({ ...state, activeWorkout: null, workoutLogs: [remoteLog] }, start);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    await read().mergeRemoteBackup(config, fetchImpl);
    expect(freeDraft()).toEqual(draft);
    expect(await read().completeWorkout({ draftId: draft.id, bodyWeightKg: 70 })).toMatchObject({ status: 'already-completed', logId: remoteLog.id });
    expect(read().bodyWeightRecords).toHaveLength(0);
    expect(read().workoutLogs).toHaveLength(1);

    expect(() => migratePersistedState(state, 15)).toThrow('来源格式无效');
    expect(() => migratePersistedState({ ...state, activeWorkout: { ...draft, planId: 'fake-plan' } }, 16)).toThrow('来源格式无效');
    expect(() => migratePersistedState({ ...state, workoutLogs: [{ ...remoteLog, completedCycle: true }] }, 16)).toThrow('来源格式无效');
    const aggregate = { ...draft.exercises[0]!, sets: [], legacyAggregate: { completed: true, actualSets: 4 } };
    expect(() => migratePersistedState({ ...state, activeWorkout: { ...draft, exercises: [aggregate] } }, 16)).toThrow('自由训练动作');
    expect(() => migratePersistedState({ ...state, workoutLogs: [{ ...remoteLog, exercises: [] }] }, 16)).toThrow('来源格式无效');
  });
});
