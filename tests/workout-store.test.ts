import { exerciseById } from '@/data';
import { aiCredential } from '@/services/ai-credential';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { SyncDraftCancelledError, type FetchLike } from '@/services/sync-service';
import {
  createFreeWorkoutLog, createWorkoutLog, isWorkoutDraftExerciseCompleted, latestWorkoutExerciseReferences, WorkoutDraftConflictError,
  workoutDuration, workoutRestTiming,
} from '@/services/training-cycle-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import type { ManualWorkoutLog, SplitCount, TrainingPlan } from '@/types/training';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const storage = new Map<string, string>();
let rejectNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
      if (rejectNextWrite) {
        rejectNextWrite = false;
        return Promise.reject(new Error('模拟写入失败'));
      }
      storage.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      storage.delete(key);
      return Promise.resolve();
    },
  },
}));

function makePlan() {
  const bench = exerciseById.get('0025')!;
  const squat = exerciseById.get('0032')!;
  const plan = useUserStore.getState().createPlan({
    name: '四分化',
    splitCount: 4,
    sessions: [
      {
        name: '第 1 练',
        exercises: [
          { id: 'pe1', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } },
          { id: 'pe2', exerciseId: squat.id, order: 1, prescription: { sets: 4, repMin: 8, repMax: 10 } },
        ],
      },
      { name: '第 2 练', exercises: [{ id: 'pe3', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 3 练', exercises: [{ id: 'pe4', exerciseId: squat.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 4 练', exercises: [{ id: 'pe5', exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
    ],
  });
  return { plan, bench, squat };
}

const syncConfig = { baseUrl: 'https://fixture.invalid/dav', username: 'fixture', password: 'fixture' };

function freeDraftForSync() {
  const actions = useUserStore.getState();
  const start = actions.startFreeWorkout();
  if (start.status !== 'started') throw new Error('样例应能启动自由训练');
  const { draftId } = start;
  actions.addWorkoutExercise(draftId, 0, '0294');
  const row = useUserStore.getState().activeWorkout!.exercises[0]!;
  const scope = { draftId, exerciseInstanceId: row.exerciseInstanceId, setId: row.sets[0]!.id };
  const confirm = (weightKg: number) => actions.applyWorkoutSetCommand({
    ...scope, kind: 'confirm', confirmedAt: new Date().toISOString(), patch: { reps: 10, weightKg },
  });
  expect(confirm(60).status).toBe('changed');
  const draft = useUserStore.getState().activeWorkout;
  if (draft?.source !== 'free') throw new Error('样例应有自由草稿');
  const remote = exportBackup({ ...parseBackup(actions.createBackup()).data, favorites: ['0025'] }, draft.updatedAt);
  const changeWeight = (kg: number) => {
    actions.applyWorkoutSetCommand({ ...scope, kind: 'undo' });
    confirm(kg);
  };
  return { draft, remote, changeWeight };
}

function draftServer(file: string, duringPut?: () => void) {
  const uploads: string[] = [];
  const fetchImpl: FetchLike = async (_url, request) => {
    const headers = { get: (name: string) => name === 'ETag' ? '"draft-v1"' : null };
    if (request.method === 'GET') return { status: 200, headers, text: async () => uploads.at(-1) ?? file };
    if (request.method !== 'PUT' || !request.body) throw new Error('样例仅允许读取或写入备份');
    uploads.push(request.body);
    duringPut?.();
    return { status: 204, headers, text: async () => '' };
  };
  return { uploads, fetchImpl };
}

describe('训练打卡闭环', () => {
  beforeEach(async () => {
    storage.clear();
    rejectNextWrite = false;
    await useUserStore.persist.rehydrate();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      pendingWorkoutSave: null,
      workoutLogs: [],
      workoutLogRevisions: [],
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      onboardingCompleted: false,
    });
  });

  it('开始训练生成草稿，保存勾选不推进周期', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    expect(draft).toMatchObject({ source: 'plan', planId: plan.id });
    expect(draft.exercises).toHaveLength(2);

    useUserStore.getState().updateWorkoutExercise(draft.exercises[0]!.planExerciseId, { completed: true });
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(0);
  });

  it('跨午夜暂停重启保留休息与加时，旧回调不能重算暂停，次日只结算一次', async ({ onTestFinished }) => {
    const start = new Date(2028, 1, 29, 23, 54).getTime();
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    onTestFinished(() => { vi.useRealTimers(); });
    const { getState: current } = useUserStore;
    const { plan } = makePlan();
    const unit = plan.sessions[0]!;
    const row = unit.exercises[0]!;
    current().updatePlan(plan.id, { sessions: [
      { ...unit, exercises: [{ ...row, prescription: { ...row.prescription, sets: 2, restSeconds: 90 } }] },
      ...plan.sessions.slice(1),
    ] });
    current().startWorkout(plan.id);
    const draft = current().activeWorkout!;
    const bench = draft.exercises[0]!;
    const scope = { draftId: draft.id, exerciseInstanceId: bench.exerciseInstanceId };
    const confirm = (index: number) => current().applyWorkoutSetCommand({
      ...scope, kind: 'confirm', setId: bench.sets[index]!.id, confirmedAt: new Date().toISOString(),
    });
    vi.setSystemTime(start + 300_000);
    expect(confirm(0).status).toBe('changed');
    const rest = current().activeWorkout!.rest!;
    vi.setSystemTime(start + 310_000);
    current().extendRestTimer(15, rest.id);
    const running = current().activeWorkout!;
    const pausing = current().setWorkoutPaused(running, true);
    expect(current().setWorkoutPaused(running, true)).toBe(pausing);
    expect(await pausing).toEqual({ status: 'saved' });
    const frozen = current().activeWorkout!;
    expect(await current().setWorkoutPaused(frozen, true)).toEqual({ status: 'unchanged' });
    expect(confirm(1).status).toBe('blocked');
    expect(current().applyWorkoutSetCommand({ ...scope, kind: 'undo', setId: bench.sets[0]!.id }).status).toBe('blocked');
    expect(current().replaceWorkoutExercise({ draftId: draft.id, exercise: bench, exerciseId: '0289', transferRemaining: true }).status).toBe('blocked');
    current().updateWorkoutNote(row.id, '暂停时不可写入');
    current().extendRestTimer(15, rest.id);
    current().stopRestTimer({ restId: rest.id });
    current().startRestTimer({ targetSeconds: 60 });
    expect(() => current().skipWorkout(plan.id, '跳过')).toThrow('继续或放弃');
    expect(await current().completeWorkout({ draftId: draft.id, reviewedDraft: frozen })).toMatchObject({ status: 'blocked' });
    expect(current().activeWorkout).toBe(frozen);
    expect(current().workoutLogs).toEqual([]);
    const backup = current().createBackup();
    expect(parseBackup(backup).data.activeWorkout).toEqual(frozen);
    vi.setSystemTime(start + 910_000);
    await current().importBackup(backup, frozen);
    await useUserStore.persist.rehydrate();
    const restored = current().activeWorkout!;
    expect(restored).toEqual(frozen);
    expect(current().startWorkout(plan.id)).toEqual({ status: 'continued', draftId: draft.id });
    expect(current().activeWorkout).toBe(restored);
    expect(await current().setWorkoutPaused(frozen, false)).toMatchObject({ status: 'blocked' });
    expect(workoutRestTiming(restored, new Date().toISOString()).remainingSeconds).toBe(95);
    const resuming = current().setWorkoutPaused(restored, false);
    expect(current().setWorkoutPaused(restored, false)).toBe(resuming);
    expect(await resuming).toEqual({ status: 'saved' });
    const resumed = current().activeWorkout!;
    expect(resumed).toMatchObject({ pausedMs: 600_000, rest: { id: rest.id, sourceSetId: bench.sets[0]!.id, addedSeconds: 15 } });
    expect(resumed).not.toHaveProperty('pausedAt');
    expect(workoutRestTiming(resumed, new Date().toISOString()).remainingSeconds).toBe(95);
    expect(await current().setWorkoutPaused(running, true)).toMatchObject({ status: 'blocked' });
    expect(await current().setWorkoutPaused(resumed, false)).toEqual({ status: 'unchanged' });
    vi.setSystemTime(start + 930_000);
    expect(confirm(1).status).toBe('changed');
    expect(await current().completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'completed' });
    expect(await current().completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'already-completed' });
    const [log] = parseBackup(current().createBackup()).data.workoutLogs;
    expect(log).toMatchObject({ localDate: '2028-03-01', pausedMs: 600_000, restSeconds: 30 });
    expect(log).not.toHaveProperty('pausedAt');
    expect(workoutDuration(log!)).toEqual({ elapsedSeconds: 930, pausedSeconds: 600, durationSeconds: 330 });
    expect(current().workoutLogs).toHaveLength(1);
    expect(current().plans[0]).toMatchObject({ currentSessionIndex: 1, cycleNumber: 1 });
  });

  it('开练与跨日替换都排除开练当天补录，更正和撤销仅更新只读参考', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2028, 1, 29, 10) });
    try {
      const { plan } = makePlan();
      const actions = useUserStore.getState();
      const previous = makePartialWorkoutLog();
      previous.localDate = '2028-02-28';
      previous.startedAt = new Date(2028, 1, 28, 8).toISOString();
      previous.completedAt = new Date(2028, 1, 28, 9).toISOString();
      previous.exercises = ['0025', '0289'].map((exerciseId, index) => ({
        exerciseId, exerciseInstanceId: exerciseId, completed: true, setModel: 'confirmed', plannedSetCount: 1,
        chineseNameSnapshot: '推举', englishNameSnapshot: 'Press',
        sets: [{ id: 'set', type: 'working', weightKg: index ? 20 : 60, reps: 8, confirmedAt: previous.completedAt }],
      }));
      const manual: ManualWorkoutLog = {
        id: 'added', entryId: 'manual-1', source: 'manual', localDate: '2028-02-29', recordedAt: new Date().toISOString(),
        exercises: previous.exercises.map(({ exerciseId, chineseNameSnapshot, englishNameSnapshot }) => ({
          exerciseId, exerciseInstanceId: exerciseId, chineseNameSnapshot, englishNameSnapshot, source: { kind: 'temporary' },
          completed: true, setModel: 'manual', sets: [{ id: 'extra', type: 'working', weightKg: 45, reps: 8 }],
        })),
      };
      await useUserStore.setState({ workoutLogs: [previous, manual] });
      expect(actions.startWorkout(plan.id).status).toBe('started');
      const draft = useUserStore.getState().activeWorkout!;
      const bench = draft.exercises[0]!;
      expect(bench.sets[0]?.weightKg).toBe(60);
      const reference = () => latestWorkoutExerciseReferences(selectEffectiveWorkoutLogs(useUserStore.getState()), ['0025'], {
        before: draft.startedAt, excludeDraftId: draft.id,
      }).get('0025');
      const correction = await actions.saveWorkoutLogRevision({
        kind: 'edit', logId: previous.id, expectedHeadId: null, changes: { sets: [{ exerciseKey: 'instance:0025', setId: 'set', weightKg: 62.5 }] },
      });
      if (correction.status !== 'saved') throw new Error(correction.message);
      expect(reference()).toMatchObject({ logId: previous.id, sets: [{ weightKg: 62.5 }] });
      expect(useUserStore.getState().activeWorkout?.exercises[0]?.sets[0]?.weightKg).toBe(60);
      await actions.saveWorkoutLogRevision({ kind: 'undo', logId: previous.id, expectedHeadId: correction.revisionId });
      expect(reference()?.sets[0]?.weightKg).toBe(60);
      expect(useUserStore.getState().activeWorkout).toBe(draft);
      vi.setSystemTime(new Date(2028, 2, 1));
      expect(actions.replaceWorkoutExercise({ draftId: draft.id, exercise: bench, exerciseId: '0289' }).status).toBe('changed');
      const replacement = useUserStore.getState().activeWorkout!.exercises.find((row) => row.exerciseId === '0289')!;
      expect(replacement.sets[0]?.weightKg).toBe(20);
      expect(replacement.sets[0]?.confirmedAt).toBeUndefined();
      expect(selectEffectiveWorkoutLogs(useUserStore.getState())).toContain(manual);
    } finally { vi.useRealTimers(); }
  });

  it('已有进行中草稿时再次调用 startWorkout 保留原 startedAt 与动作数据', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const originalDraft = useUserStore.getState().activeWorkout!;
    const originalStartedAt = originalDraft.startedAt;
    useUserStore.getState().updateWorkoutExercise(originalDraft.exercises[0]!.planExerciseId, { completed: true });

    // 再次调用 startWorkout（模拟点击继续训练或重复进入）
    useUserStore.getState().startWorkout(plan.id);
    const currentDraft = useUserStore.getState().activeWorkout!;
    expect(currentDraft.id).toBe(originalDraft.id);
    expect(currentDraft.startedAt).toBe(originalStartedAt);
    expect(isWorkoutDraftExerciseCompleted(currentDraft.exercises[0]!)).toBe(true);
  });

  it('完成打卡生成日志并推进周期，同一草稿不能完成两次', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }

    useUserStore.getState().completeWorkout();
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().workoutLogs[0]).toMatchObject({ source: 'plan', planNameSnapshot: '四分化', sessionOrderSnapshot: 0 });
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
    expect(useUserStore.getState().activeWorkout).toBeNull();

    // 第二次提交没有草稿，不产生新日志也不推进周期
    useUserStore.getState().completeWorkout();
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
  });

  it('最后一练完成后周期号 +1 并回到第 1 练', async () => {
    const { plan } = makePlan();
    const log = async (target: TrainingPlan) => {
      useUserStore.getState().startWorkout(target.id);
      const draft = useUserStore.getState().activeWorkout!;
      for (const item of draft.exercises) {
        useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
      }
      await useUserStore.getState().completeWorkout();
    };
    for (let i = 0; i < 4; i += 1) await log(plan);
    const state = useUserStore.getState();
    expect(state.plans[0]!.cycleNumber).toBe(2);
    expect(state.plans[0]!.currentSessionIndex).toBe(0);
    expect(state.workoutLogs).toHaveLength(4);
  });

  it('删除计划保留历史快照且不清除已归档日志', () => {
    const { plan } = makePlan();
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();
    useUserStore.getState().deletePlan(plan.id);

    const state = useUserStore.getState();
    expect(state.plans).toHaveLength(0);
    expect(state.workoutLogs).toHaveLength(1);
    expect(state.workoutLogs[0]).toMatchObject({ source: 'plan', planNameSnapshot: '四分化' });
  });

  it('未完成任何动作不能完成打卡', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    useUserStore.getState().completeWorkout();
    expect(useUserStore.getState().workoutLogs).toHaveLength(0);
    expect(useUserStore.getState().activeWorkout).not.toBeNull();
  });

  it('完成打卡触发成就检查并进入提示队列', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();
    const state = useUserStore.getState();
    // 首次打卡解锁 first-workout
    expect(state.achievements.map((item) => item.id)).toContain('first-workout');
    expect(state.achievementToastQueue).toContain('first-workout');
    // 消费队列后再完成一次，不再重复解锁
    useUserStore.getState().clearAchievementToast();
    expect(useUserStore.getState().achievementToastQueue).toEqual([]);
  });

  it('恢复期间不创建草稿，继续其他计划时保留原训练及组输入', async () => {
    const { plan } = makePlan();
    const { plan: other } = makePlan();
    const reload = useUserStore.persist.rehydrate();
    expect(useUserStore.getState().startWorkout(plan.id).status).toBe('blocked');
    await reload;
    const started = useUserStore.getState().startWorkout(plan.id);
    expect(started.status).toBe('started');
    const current = useUserStore.getState().activeWorkout!;
    useUserStore.getState().updateWorkoutSet(current.exercises[0]!.planExerciseId, current.exercises[0]!.sets![0]!.id, { weightKg: 72 });
    await useUserStore.persist.rehydrate();
    const restored = useUserStore.getState().activeWorkout!;
    expect(useUserStore.getState().startWorkout(other.id)).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().startWorkout()).toEqual({ status: 'continued', draftId: current.id });
    expect(useUserStore.getState().activeWorkout).toBe(restored);
    expect(restored.startedAt).toBe(current.startedAt);
    expect(restored.exercises[0]!.sets![0]!.weightKg).toBe(72);
  });

  it('保护草稿关联计划的切换、归档、删除、重排和编辑；删除无关计划不影响草稿', () => {
    const { plan } = makePlan();
    const { plan: other } = makePlan();
    const { plan: unrelated } = makePlan();
    const actions = useUserStore.getState();
    actions.startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    const reordered = [...plan.sessions.slice(1), plan.sessions[0]!];
    if (draft.source !== 'plan') throw new Error('样例应为计划草稿');
    for (const operation of [
      () => actions.activatePlan(other.id),
      () => actions.archivePlan(plan.id),
      () => actions.deletePlan(plan.id),
      () => actions.setNextSession(plan.id, 1),
      () => actions.toggleDeloadSession(plan.id, draft.planSessionId),
      () => actions.updatePlan(plan.id, { sessions: reordered }),
    ]) {
      expect(operation).toThrow(WorkoutDraftConflictError);
      expect(useUserStore.getState().activeWorkout).toBe(draft);
    }
    actions.deletePlan(unrelated.id);
    expect(useUserStore.getState().activeWorkout).toBe(draft);
    expect(() => actions.activatePlan(other.id, 'stale-draft')).toThrow(WorkoutDraftConflictError);
    actions.activatePlan(other.id, draft.id);
    expect(useUserStore.getState()).toMatchObject({ activePlanId: other.id, activeWorkout: null });
  });

  it.each([3, 4, 5, 6, 7] as const)('%i 分化最后一练, 双击与重启都只结算一次', async (splitCount: SplitCount) => {
    const { plan: sample } = makePlan();
    const actions = useUserStore.getState();
    const plan = actions.createPlan({
      name: '本轮末练', splitCount,
      sessions: Array.from({ length: splitCount }, (_, index) => ({ name: `第 ${index + 1} 练`, exercises: sample.sessions[0]!.exercises })),
    });
    actions.updatePlan(plan.id, { currentSessionIndex: splitCount - 1, cycleNumber: 2 });
    actions.startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    actions.updateWorkoutExercise(draft.exercises[0]!.planExerciseId, { completed: true });
    const results = await Promise.all([
      actions.completeWorkout({ draftId: draft.id, bodyWeightKg: 72.5 }),
      actions.completeWorkout({ draftId: draft.id, bodyWeightKg: 72.5 }),
    ]);
    const log = useUserStore.getState().workoutLogs[0]!;
    expect(results).toEqual([{ status: 'completed', logId: log.id }, { status: 'completed', logId: log.id }]);
    expect(log).toMatchObject({ sourceDraftId: draft.id, completedCycle: true, cycleNumber: 2 });
    await useUserStore.persist.rehydrate();
    expect(await actions.completeWorkout({ draftId: draft.id })).toEqual({ status: 'already-completed', logId: log.id });
    const result = useUserStore.getState();
    expect(result.workoutLogs).toHaveLength(1);
    expect(result.bodyWeightRecords).toHaveLength(1);
    expect(result.bodyWeightRecords[0]).toMatchObject({ weightKg: 72.5, recordedAt: log.completedAt, localDate: log.localDate });
    expect(result.plans.find(({ id }) => id === plan.id)).toMatchObject({ cycleNumber: 3, currentSessionIndex: 0 });
  });

  it('周期、单元、已归档或缺失的原计划均阻止结算并保留原草稿', async () => {
    const { plan } = makePlan();
    const actions = useUserStore.getState();
    actions.startWorkout(plan.id);
    const original = useUserStore.getState().activeWorkout!;
    actions.updateWorkoutExercise(original.exercises[0]!.planExerciseId, { completed: true });
    const draft = useUserStore.getState().activeWorkout!;
    for (const plans of [[{ ...plan, cycleNumber: 2 }], [{ ...plan, currentSessionIndex: 1 }], [{ ...plan, archivedAt: '2026-08-05T10:00:00Z' }], []]) {
      useUserStore.setState({ plans });
      expect(await actions.completeWorkout({ draftId: draft.id, bodyWeightKg: 70 })).toMatchObject({ status: 'blocked' });
      expect(useUserStore.getState().activeWorkout).toBe(draft);
      expect(useUserStore.getState().workoutLogs).toEqual([]);
      expect(useUserStore.getState().bodyWeightRecords).toEqual([]);
    }
  });

  it('覆盖备份要求确认当前草稿，确认后变更的草稿也不会被覆盖', async () => {
    const { plan } = makePlan();
    const actions = useUserStore.getState();
    const backup = actions.createBackup();
    actions.startWorkout(plan.id);
    const initial = useUserStore.getState().activeWorkout!;
    await expect(actions.importBackup(backup)).rejects.toThrow('草稿');
    actions.updateWorkoutNote(initial.exercises[0]!.planExerciseId, '打开确认后填写');
    const current = useUserStore.getState().activeWorkout!;
    await expect(actions.importBackup(backup, initial)).rejects.toThrow('草稿');
    expect(useUserStore.getState().activeWorkout).toBe(current);
    expect((await actions.importBackup(backup, current)).plans).toBe(1);
    expect(useUserStore.getState().activeWorkout).toBeNull();
  });

  it('写盘失败只标记等待保存，重试不追加记录、体重或进度', async () => {
    const { plan } = makePlan();
    const actions = useUserStore.getState();
    actions.startWorkout(plan.id);
    const item = useUserStore.getState().activeWorkout!.exercises[0]!;
    actions.updateWorkoutNote(item.planExerciseId, '保留输入');
    actions.updateWorkoutExercise(item.planExerciseId, { completed: true });
    // 等待草稿写盘，下一笔故意只拒绝完成打卡写入。
    await useUserStore.persist.rehydrate();
    const draft = useUserStore.getState().activeWorkout!;
    if (draft.source !== 'plan' || !draft.targetSnapshot) throw new Error('计划开练缺少目标');
    rejectNextWrite = true;
    const result = await actions.completeWorkout({ draftId: draft.id, bodyWeightKg: 69 });
    expect(result).toMatchObject({ status: 'pending-save' });
    const pending = useUserStore.getState().pendingWorkoutSave!;
    expect(pending.draft).toMatchObject({ targetSnapshot: draft.targetSnapshot });
    expect(pending.draft.exercises[0]?.note).toBe('保留输入');
    const fetchImpl = vi.fn<FetchLike>();
    await expect(actions.mergeRemoteBackup(syncConfig, fetchImpl)).rejects.toThrow('请先完成当前保存');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(actions.startWorkout()).toEqual({ status: 'continued', draftId: draft.id });
    expect(useUserStore.getState().pendingWorkoutSave).toBe(pending);
    expect(JSON.parse(storage.get('kinetic-atlas-user-v1')!).state.activeWorkout.id).toBe(draft.id);
    expect(await actions.completeWorkout({ draftId: draft.id })).toEqual({ status: 'completed', logId: pending.logId });
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().workoutLogs[0]).toMatchObject({ targetSnapshot: draft.targetSnapshot });
    expect(useUserStore.getState()).toMatchObject({ pendingWorkoutSave: null, activeWorkout: null });
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().bodyWeightRecords).toHaveLength(1);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
  });

  it('非顺序确认后拆段，草稿与结算日志经备份、模拟同步和更正后保持同一组数与开练目标', async () => {
    const { plan } = makePlan();
    const { getState: current } = useUserStore;
    current().startWorkout(plan.id);
    const draft = current().activeWorkout!;
    if (draft.source !== 'plan' || !draft.targetSnapshot) throw new Error('计划开练缺少目标');
    const { id: draftId, targetSnapshot } = draft;
    const bench = draft.exercises[0]!;
    const confirm = (exerciseInstanceId: string, setId: string) => {
      expect(current().applyWorkoutSetCommand({ kind: 'confirm', draftId, exerciseInstanceId, setId,
        patch: { reps: 8, weightKg: 30 }, confirmedAt: new Date().toISOString(),
      }).status).toBe('changed');
    };
    confirm(bench.exerciseInstanceId, bench.sets[2]!.id);
    expect(current().replaceWorkoutExercise({ draftId, exercise: current().activeWorkout!.exercises[0]!,
      exerciseId: '0289', transferRemaining: true,
    }).status).toBe('changed');
    const split = current().activeWorkout!;
    expect(split.exercises.slice(0, 2)).toMatchObject([
      { plannedSetCount: 1, plannedSequenceLimit: 3 }, { plannedSetCount: 2, exerciseId: '0289' },
    ]);
    const server = draftServer(current().createBackup());
    await useUserStore.setState({ activeWorkout: null });
    await current().mergeRemoteBackup(syncConfig, server.fetchImpl, async () => 'remote');
    expect(parseBackup(server.uploads[0]!).data.activeWorkout).toEqual(split);
    const replacement = current().activeWorkout!.exercises[1]!;
    for (const set of replacement.sets) confirm(replacement.exerciseInstanceId, set.id);
    expect(await current().completeWorkout({ draftId })).toMatchObject({ status: 'completed' });
    const log = current().workoutLogs[0]!;
    expect(log.exercises[0]).toMatchObject({ plannedSetCount: 1, plannedSequenceLimit: 3 });
    expect(log.exercises[1]).not.toHaveProperty('plannedSequenceLimit');
    expect(await current().saveWorkoutLogRevision({ kind: 'edit', logId: log.id, expectedHeadId: null, changes: { sets: [{
      exerciseKey: `instance:${bench.exerciseInstanceId}`, setId: bench.sets[2]!.id, weightKg: 32,
    }] } })).toMatchObject({ status: 'saved' });
    current().deletePlan(plan.id);
    const completed = draftServer(current().createBackup());
    await current().mergeRemoteBackup(syncConfig, completed.fetchImpl);
    expect(parseBackup(completed.uploads[0]!).data.workoutLogs[0]).toEqual(log);
    await useUserStore.persist.rehydrate();
    const effective = selectEffectiveWorkoutLogs(current())[0]!;
    expect(effective).toMatchObject({ targetSnapshot });
    expect(effective.exercises[0]?.sets?.[0]?.weightKg).toBe(32);
    expect(projectWorkoutGoals(effective)).toMatchObject({ originalSets: 7, targetSets: 7, completedSets: 3 });
  });

  it('同一份自由稿仅本机暂停时，同步可各自保留或明确采用另一端的计时状态', async () => {
    const { draft, remote } = freeDraftForSync();
    const { getState: current } = useUserStore;
    const server = draftServer(remote);
    expect(await current().setWorkoutPaused(draft, true)).toMatchObject({ status: 'saved' });
    const paused = current().activeWorkout!;
    await current().mergeRemoteBackup(syncConfig, server.fetchImpl, async (review) => {
      expect(review).toMatchObject({ kind: 'diverged', local: { id: draft.id, paused: true }, remote: { id: draft.id } });
      expect(review.remote?.paused).toBeFalsy();
      return 'separate';
    });
    expect(parseBackup(server.uploads[0]!).data.activeWorkout).toEqual(draft);
    await useUserStore.persist.rehydrate();
    expect(current().activeWorkout).toEqual(paused);
    await current().mergeRemoteBackup(syncConfig, server.fetchImpl, async () => 'local');
    expect(parseBackup(server.uploads[1]!).data.activeWorkout).toEqual(paused);
    expect(await current().discardWorkout(draft.id, current().activeWorkout!)).toBe(true);
    await current().mergeRemoteBackup(syncConfig, server.fetchImpl, async () => 'remote');
    expect(current().activeWorkout).toEqual(paused);
  });

  it('仅远端有稿时取消不写入，明确恢复后重启仍有原组和休息时钟', async () => {
    const { draft, remote } = freeDraftForSync();
    await useUserStore.setState({ activeWorkout: null });
    const { fetchImpl, uploads } = draftServer(remote);
    const { mergeRemoteBackup } = useUserStore.getState();
    await expect(mergeRemoteBackup(syncConfig, fetchImpl, async () => null)).rejects.toBeInstanceOf(SyncDraftCancelledError);
    expect(uploads).toHaveLength(0);
    expect(useUserStore.getState()).toMatchObject({ activeWorkout: null, lastSyncedAt: null, lastRemoteModified: null });
    const revision = useUserStore.getState().backupRestoreRevision;
    await mergeRemoteBackup(syncConfig, fetchImpl, async () => 'remote');
    expect(parseBackup(uploads[0]!).data.activeWorkout).toEqual(draft);
    expect(useUserStore.getState().backupRestoreRevision).toBe(revision + 1);
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().activeWorkout).toEqual(draft);
  });

  it('同 ID 异稿在确认时改为 65 则不上传，上传中改为 67.5 则保留本机新值并合入远端收藏', async () => {
    const { remote, changeWeight } = freeDraftForSync();
    changeWeight(62.5);
    const { fetchImpl, uploads } = draftServer(remote, () => changeWeight(67.5));
    const { mergeRemoteBackup } = useUserStore.getState();
    await expect(mergeRemoteBackup(syncConfig, fetchImpl, async () => {
      changeWeight(65);
      return 'remote';
    })).rejects.toThrow(/变化|重新/);
    expect(uploads).toHaveLength(0);
    expect(useUserStore.getState().activeWorkout?.exercises[0]?.sets[0]?.weightKg).toBe(65);
    expect(await mergeRemoteBackup(syncConfig, fetchImpl, async () => 'remote')).toEqual({ hasNewLocalChanges: true });
    expect(parseBackup(uploads[0]!).data.activeWorkout?.exercises[0]?.sets[0]?.weightKg).toBe(60);
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().activeWorkout?.exercises[0]?.sets[0]?.weightKg).toBe(67.5);
    expect(useUserStore.getState().favorites).toEqual(['0025']);
  });

  it('本机一直无稿，远端草稿对应的打卡记录在确认时或上传中出现都不能复活草稿', async () => {
    const { draft, remote } = freeDraftForSync();
    const log = createFreeWorkoutLog(draft, draft.updatedAt, '2026-08-05');
    const actions = useUserStore.getState();
    await useUserStore.setState({ activeWorkout: null });
    const settle = () => useUserStore.setState({ workoutLogs: [log] });
    const { fetchImpl, uploads } = draftServer(remote, settle);
    await expect(actions.mergeRemoteBackup(syncConfig, fetchImpl, async () => {
      await settle();
      return 'remote';
    })).rejects.toThrow(/变化|重新/);
    expect(uploads).toHaveLength(0);
    await expect(actions.importBackup(remote, null, { now: draft.updatedAt, remoteModified: null })).rejects.toThrow('已打卡');
    await useUserStore.setState({ workoutLogs: [] });
    expect(await actions.mergeRemoteBackup(syncConfig, fetchImpl, async () => 'remote')).toEqual({ hasNewLocalChanges: true });
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState()).toMatchObject({ activeWorkout: null, workoutLogs: [log] });
    expect(await actions.completeWorkout({ draftId: draft.id })).toEqual({ status: 'already-completed', logId: log.id });
  });

  it('远端提交后本机写盘失败，保留原稿和上次同步时间，重新预览才重试', async () => {
    const { draft, remote, changeWeight } = freeDraftForSync();
    changeWeight(62.5);
    const last = '2026-08-01T00:00:00.000Z';
    await useUserStore.setState({ lastSyncedAt: last, lastRemoteModified: last });
    const original = useUserStore.getState().activeWorkout;
    const { fetchImpl, uploads } = draftServer(remote);
    const { mergeRemoteBackup } = useUserStore.getState();
    rejectNextWrite = true;
    await expect(mergeRemoteBackup(syncConfig, fetchImpl, async () => 'remote')).rejects.toThrow(/远端已更新.*本机.*未能保存/);
    expect(uploads).toHaveLength(1);
    expect(parseBackup(uploads[0]!).data.activeWorkout).toEqual(draft);
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState()).toMatchObject({ activeWorkout: original, lastSyncedAt: last, lastRemoteModified: last, favorites: [] });
    await mergeRemoteBackup(syncConfig, fetchImpl, async () => 'remote');
    expect(uploads).toHaveLength(2);
    expect(useUserStore.getState().activeWorkout).toEqual(draft);
  });

  it('合并结果落在最新本地状态，等待期间的草稿、计划编辑、密钥和关闭的授权保留', async () => {
    const { plan } = makePlan();
    const { plan: other } = makePlan();
    const actions = useUserStore.getState();
    actions.startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    const now = '2026-08-05T11:00:00.000Z';
    if (draft.source !== 'plan') throw new Error('样例应为计划草稿');
    const remoteLog = { ...createWorkoutLog(draft, plan, plan.sessions[0]!, now, '2026-08-05', false), id: 'remote-log-id' };
    const remote = exportBackup({
      ...useUserStore.getState(),
      activeWorkout: null,
      workoutLogs: [remoteLog],
      plans: [{ ...plan, currentSessionIndex: 1, updatedAt: '2090-01-01T00:00:00.000Z' }, { ...other, name: '远端计划名', updatedAt: '2090-01-01T00:00:00.000Z' }],
      aiSettings: { ...useUserStore.getState().aiSettings, consentAccepted: true },
    }, now);
    let releaseUpload = () => {};
    let markUploading = () => {};
    const uploading = new Promise<void>((resolve) => { markUploading = resolve; });
    const upload = new Promise<void>((resolve) => { releaseUpload = resolve; });
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'GET') return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
      markUploading();
      await upload;
      return { status: 204, headers: { get: () => null }, text: async () => '' };
    };
    const sync = actions.mergeRemoteBackup({ baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' }, fetchImpl);
    await uploading;
    actions.updateWorkoutNote(draft.exercises[0]!.planExerciseId, '等待上传期间的备注');
    actions.updatePlan(other.id, { name: '本地刚修改' });
    await aiCredential.save('latest-local-fixture');
    actions.updateAISettings({ consentAccepted: false });
    releaseUpload();
    expect(await sync).toEqual({ hasNewLocalChanges: true });
    expect(useUserStore.getState().activeWorkout?.exercises[0]?.note).toBe('等待上传期间的备注');
    expect(useUserStore.getState().aiSettings).toMatchObject({ apiKey: '', consentAccepted: false });
    expect(aiCredential.readKey()).toBe('latest-local-fixture');
    expect(useUserStore.getState().plans.find(({ id }) => id === other.id)?.name).toBe('本地刚修改');
    expect(await actions.completeWorkout({ draftId: draft.id, bodyWeightKg: 55 })).toEqual({ status: 'already-completed', logId: remoteLog.id });
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().bodyWeightRecords).toHaveLength(0);
    expect(useUserStore.getState().plans.find(({ id }) => id === plan.id)?.currentSessionIndex).toBe(1);
  });
});
