import { formatEffectiveSets, formatWorkoutVolume } from '@/components/training/workout-log-display';
import {
  finishReviewedWorkoutDraft, projectWorkoutDraftForCompletion, reviewWorkoutDraftCompletion, summarizeWorkoutLog, summarizeWorkoutLogWithVolumeCoverage,
} from '@/services/training-cycle-service';
import { workoutSummary } from '@/services/workout-summary-service';
import { projectWorkoutGoals } from '@/services/workout-goal-service';
import { useUserStore } from '@/stores/user-store';
import type { WorkoutSetEdit } from '@/types/training';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
const storageKey = 'kinetic-atlas-user-v1';
const confirmedAt = '2026-08-05T10:00:00.000Z';
let writes = 0;
let rejectNextWrite = false;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: async (key: string, value: string) => {
      writes += 1;
      if (rejectNextWrite) {
        rejectNextWrite = false;
        throw new Error('模拟打卡写入失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

function startDraft() {
  const actions = useUserStore.getState();
  const plan = actions.createPlan({
    name: '预览样例计划', splitCount: 3,
    sessions: [
      { name: '四类结果', exercises: [
        { id: 'press', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 10, repMax: 10 } },
        { id: 'timed', exerciseId: '0001', order: 1, prescription: { sets: 1, durationSeconds: 45 } },
        { id: 'pending', exerciseId: '0334', order: 2, prescription: { sets: 1, repMin: 12, repMax: 12 } },
        { id: 'empty', exerciseId: '0043', order: 3, prescription: { sets: 1, repMin: 8, repMax: 8 } },
      ] },
      { name: '第二练', exercises: [{ id: 'second', exerciseId: '0025', order: 0, prescription: { sets: 1, repMin: 8, repMax: 8 } }] },
      { name: '第三练', exercises: [{ id: 'third', exerciseId: '0043', order: 0, prescription: { sets: 1, repMin: 8, repMax: 8 } }] },
    ],
  });
  expect(actions.startWorkout(plan.id).status).toBe('started');
  return plan;
}

function confirmRow(exerciseIndex: number, rowIndex: number, patch?: WorkoutSetEdit): string {
  const { activeWorkout: draft, applyWorkoutSetCommand } = useUserStore.getState();
  const exercise = draft!.exercises[exerciseIndex]!;
  const scope = { draftId: draft!.id, exerciseInstanceId: exercise.exerciseInstanceId };
  const setId = exercise.sets[rowIndex]!.id;
  if (patch) expect(applyWorkoutSetCommand({ ...scope, kind: 'edit', setId, patch }).status).toBe('changed');
  expect(applyWorkoutSetCommand({ ...scope, kind: 'confirm', setId, confirmedAt }).status).toBe('changed');
  return setId;
}

beforeEach(async () => {
  storage.clear();
  writes = 0;
  rejectNextWrite = false;
  await useUserStore.persist.rehydrate();
  useUserStore.setState({ plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null, workoutSummaryReceipt: null, workoutLogs: [], bodyWeightRecords: [] });
});

describe('整场打卡预览确认', () => {
  it('按顺序展示四类结果，关闭预览而不确认时保留草稿和磁盘原值', async () => {
    startDraft();
    confirmRow(0, 0, { weightKg: 20 });
    confirmRow(0, 1, { type: 'warmup', weightKg: 5 });
    confirmRow(1, 0);
    const { activeWorkout: started, updateWorkoutSet } = useUserStore.getState();
    const pending = started!.exercises[2]!;
    updateWorkoutSet(pending.planExerciseId, pending.sets[0]!.id, { weightKg: 7.5 });
    await useUserStore.persist.rehydrate();
    const state = useUserStore.getState();
    const draft = state.activeWorkout!;
    const raw = storage.get(storageKey);
    const beforeWrites = writes;

    const review = reviewWorkoutDraftCompletion(draft, { session: state.plans[0]!.sessions[0]!, references: new Map() });
    expect(review).toMatchObject({ confirmedSetCount: 3, effectiveSetCount: 1, timedSeconds: 45, canComplete: true });
    expect(projectWorkoutGoals(draft)).toMatchObject({
      isDeload: false, originalSets: 6, targetSets: 6, completedSets: 2, warmupSets: 1, timedSets: 1, extraSets: 0,
    });
    expect(review.rows).toMatchObject(draft.exercises.map((exercise, index) => ({
      exerciseInstanceId: exercise.exerciseInstanceId,
      name: exercise.chineseNameSnapshot,
      status: ['partial', 'complete', 'unconfirmed', 'not-started'][index],
      confirmedSetCount: [2, 1, 0, 0][index],
      pendingSetCount: [0, 0, 1, 0][index],
      effectiveSetCount: [1, 0, 0, 0][index],
      timedSeconds: [0, 45, 0, 0][index],
    })));
    // 取消只关闭预览，调用链没有提交事件。
    expect(useUserStore.getState()).toBe(state);
    expect(draft.exercises[0]!.finish).toBeUndefined();
    expect(state.workoutLogs).toEqual([]);
    expect(storage.get(storageKey)).toBe(raw);
    expect(writes).toBe(beforeWrites);
  });

  it('已跳过的预填组不再等待确认，恢复动作后仍保留待确认输入', () => {
    const plan = startDraft();
    const { activeWorkout, applyWorkoutSetCommand, updateWorkoutSet } = useUserStore.getState();
    const draft = activeWorkout!;
    const press = draft.exercises[0]!;
    const pending = draft.exercises[2]!;
    const scope = { draftId: draft.id, exerciseInstanceId: press.exerciseInstanceId };
    const context = {
      session: plan.sessions[0]!,
      references: new Map([[press.exerciseId, { logId: 'pre-filled-log', sets: [{ id: 'last-press', type: 'working' as const, reps: 10 }] }]]),
    };
    updateWorkoutSet(pending.planExerciseId, pending.sets[0]!.id, { weightKg: 7.5 });
    const preview = () => reviewWorkoutDraftCompletion(useUserStore.getState().activeWorkout!, context);
    expect(preview().rows[0]).toMatchObject({ status: 'unconfirmed', pendingSetCount: 3 });

    expect(applyWorkoutSetCommand({ ...scope, kind: 'skip' }).status).toBe('changed');
    const review = preview();
    expect(review.rows[0]).toMatchObject({ status: 'skipped', pendingSetCount: 0 });
    expect(review.rows[2]).toMatchObject({ status: 'unconfirmed', pendingSetCount: 1 });

    expect(applyWorkoutSetCommand({ ...scope, kind: 'reopen' }).status).toBe('changed');
    expect(useUserStore.getState().activeWorkout!.exercises[0]!.sets).toEqual(press.sets);
    expect(preview().rows[0]).toMatchObject({ status: 'unconfirmed', pendingSetCount: 3 });
  });

  it('预览的实做小计保留明确的零，不把旧汇总缺项或待确认值算成已记录', () => {
    startDraft();
    confirmRow(0, 0, { weightKg: 0 });
    const { activeWorkout, updateWorkoutSet } = useUserStore.getState();
    const pending = activeWorkout!.exercises[2]!;
    updateWorkoutSet(pending.planExerciseId, pending.sets[0]!.id, { weightKg: 99 });
    const draft = useUserStore.getState().activeWorkout!;
    const [confirmed, legacyRow, ...others] = draft.exercises;
    const legacy = { ...legacyRow!, sets: [], legacyAggregate: { completed: true } };
    const reviewed = finishReviewedWorkoutDraft({
      ...draft, exercises: [confirmed!, legacy, ...others],
    });
    const totals = summarizeWorkoutLogWithVolumeCoverage(projectWorkoutDraftForCompletion(reviewed));
    expect(totals.exerciseCount).toBe(2);
    expect(formatEffectiveSets(totals.totalSets, totals.groupCountsKnown, totals.hasKnownGroupCount)).toBe('已知 1 个有效组');
    expect(formatWorkoutVolume(totals.totalVolumeKg, totals.volumeComplete)).toBe('已知 0 kg');

    const legacyOnly = summarizeWorkoutLogWithVolumeCoverage(projectWorkoutDraftForCompletion({ ...draft, exercises: [legacy] }));
    expect(formatEffectiveSets(legacyOnly.totalSets, legacyOnly.groupCountsKnown, legacyOnly.hasKnownGroupCount)).toBe('组数未记录');
    expect(formatWorkoutVolume(legacyOnly.totalVolumeKg, legacyOnly.volumeComplete)).toBe('未记录');
  });

  it('拒绝变更后的旧预览，刷新后在一次提交中写入部分结果和已完成计时组', async () => {
    const plan = startDraft();
    const completedSetId = confirmRow(0, 0, { weightKg: 20 });
    const timedSetId = confirmRow(1, 0);
    const { activeWorkout: previous, updateWorkoutSet, completeWorkout } = useUserStore.getState();
    const exercise = previous!.exercises[0]!;
    expect(reviewWorkoutDraftCompletion(previous!).canComplete).toBe(true);
    updateWorkoutSet(exercise.planExerciseId, exercise.sets[1]!.id, { weightKg: 40 });
    const current = useUserStore.getState().activeWorkout!;
    expect(current.id).toBe(previous!.id);
    expect(await completeWorkout({ draftId: current.id, reviewedDraft: previous! })).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().activeWorkout).toBe(current);
    expect(useUserStore.getState().workoutLogs).toEqual([]);
    expect(await completeWorkout({ draftId: current.id })).toMatchObject({ status: 'blocked' });

    expect(reviewWorkoutDraftCompletion(current).confirmedSetCount).toBe(2);
    const result = await completeWorkout({ draftId: current.id, reviewedDraft: current, bodyWeightKg: 72.5 });
    const state = useUserStore.getState();
    const log = state.workoutLogs[0]!;
    expect(result).toEqual({ status: 'completed', logId: log.id });
    expect(current.exercises[0]!.finish).toBeUndefined();
    expect(log.exercises[0]).toMatchObject({ completed: true, plannedSetCount: 3, sets: [{ id: completedSetId, reps: 10, weightKg: 20 }] });
    expect(log.exercises[0]!.sets).toHaveLength(1);
    expect(log.exercises[1]!.sets).toEqual([{ id: timedSetId, type: 'timed', durationSeconds: 45, confirmedAt }]);
    expect(log.exercises.slice(2).every((item) => !item.completed && item.sets === undefined)).toBe(true);
    expect(summarizeWorkoutLog(log)).toEqual({ exerciseCount: 2, totalSets: 1, totalVolumeKg: 200 });
    expect(JSON.parse(storage.get(storageKey)!).state).toMatchObject({
      activeWorkout: null, workoutLogs: [log], bodyWeightRecords: [{ weightKg: 72.5 }],
      plans: [{ id: plan.id, currentSessionIndex: 1 }],
    });
  });

  it('部分结果连点共用一次失败写入，拒绝不同草稿对象重试，原预览可恢复保存', async () => {
    const plan = startDraft();
    const setId = confirmRow(0, 0, { weightKg: 30 });
    await useUserStore.persist.rehydrate();
    const { activeWorkout, completeWorkout } = useUserStore.getState();
    const draft = activeWorkout!;
    expect(reviewWorkoutDraftCompletion(draft).canComplete).toBe(true);
    const beforeBytes = storage.get(storageKey);
    const beforeWrites = writes;
    rejectNextWrite = true;
    const reviewed = { draftId: draft.id, reviewedDraft: draft, bodyWeightKg: 69 };
    const doubleClick = await Promise.all([completeWorkout(reviewed), completeWorkout(reviewed)]);
    const pending = useUserStore.getState().pendingWorkoutSave!;
    expect(doubleClick).toMatchObject([
      { status: 'pending-save', logId: pending.logId }, { status: 'pending-save', logId: pending.logId },
    ]);
    expect(pending.draft).toBe(draft);
    expect(pending.draft.exercises[0]!.finish).toBeUndefined();
    expect(useUserStore.getState().workoutSummaryReceipt).toBeNull();
    expect(storage.get(storageKey)).toBe(beforeBytes);
    expect(writes).toBe(beforeWrites + 1);

    expect(await completeWorkout({ ...reviewed, reviewedDraft: { ...draft } })).toMatchObject({ status: 'blocked' });
    expect(useUserStore.getState().pendingWorkoutSave).toBe(pending);
    expect(writes).toBe(beforeWrites + 1);
    expect(await completeWorkout({ ...reviewed, bodyWeightKg: 80 })).toEqual({ status: 'completed', logId: pending.logId });
    const state = useUserStore.getState();
    expect(state.pendingWorkoutSave).toBeNull();
    expect(state.workoutLogs).toHaveLength(1);
    expect(state.workoutLogs[0]!.exercises[0]).toMatchObject({ sets: [{ id: setId, weightKg: 30 }] });
    expect(state.bodyWeightRecords).toMatchObject([{ weightKg: 69 }]);
    expect(state.plans.find((item) => item.id === plan.id)?.currentSessionIndex).toBe(1);
    const summary = workoutSummary(state.workoutLogs, pending.logId, { receipt: state.workoutSummaryReceipt });
    expect(summary?.nextSession).toMatchObject({ id: plan.sessions[1]!.id, cycleNumber: 1, order: 1 });
    expect(JSON.parse(storage.get(storageKey)!).state.workoutSummaryReceipt).toBeUndefined();
  });

  it('最后一练只推进一次，运行期总结保留成功时的下一练快照', async () => {
    const plan = startDraft();
    useUserStore.setState({ activeWorkout: null, plans: [{ ...plan, currentSessionIndex: 2, cycleNumber: 3 }] });
    expect(useUserStore.getState().startWorkout(plan.id).status).toBe('started');
    confirmRow(0, 0, { weightKg: 20 });
    const { activeWorkout, completeWorkout } = useUserStore.getState();
    const result = await completeWorkout({ draftId: activeWorkout!.id, reviewedDraft: activeWorkout! });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;
    const state = useUserStore.getState();
    const beforeReads = writes;
    const summary = workoutSummary(state.workoutLogs, result.logId, { receipt: state.workoutSummaryReceipt });
    expect(summary?.nextSession).toEqual({ id: plan.sessions[0]!.id, name: plan.sessions[0]!.name, order: 0, cycleNumber: 4 });
    expect(summary?.log).toMatchObject({ completedCycle: true, cycleNumber: 3 });
    expect(workoutSummary(state.workoutLogs, result.logId, { receipt: state.workoutSummaryReceipt })).toEqual(summary);
    expect(workoutSummary(state.workoutLogs, result.logId)?.nextSession).toBeUndefined();
    expect(await completeWorkout({ draftId: activeWorkout!.id })).toEqual({ status: 'already-completed', logId: result.logId });
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().plans[0]).toMatchObject({ currentSessionIndex: 0, cycleNumber: 4 });
    expect(writes).toBe(beforeReads);
  });

  it('预填值无法通过预览提交，已完成旧汇总可提交且没有伪造组', async () => {
    startDraft();
    const { activeWorkout, completeWorkout } = useUserStore.getState();
    const draft = activeWorkout!;
    expect(reviewWorkoutDraftCompletion(draft)).toMatchObject({ confirmedSetCount: 0, effectiveSetCount: 0, canComplete: false });
    expect(await completeWorkout({ draftId: draft.id, reviewedDraft: draft })).toMatchObject({ status: 'blocked' });
    const [first, ...remaining] = draft.exercises;
    const legacyDraft = {
      ...draft,
      exercises: [{ ...first!, sets: [], plannedSetCount: 0, legacyAggregate: { completed: true, actualSets: 2, actualReps: 6, actualWeightKg: 75 } }, ...remaining],
    };
    useUserStore.setState({ activeWorkout: legacyDraft });
    const review = reviewWorkoutDraftCompletion(legacyDraft);
    expect(review).toMatchObject({ confirmedSetCount: 0, effectiveSetCount: 2, timedSeconds: 0, canComplete: true });
    expect(review.rows[0]).toMatchObject({ status: 'complete', confirmedSetCount: 0, pendingSetCount: 0, legacyAggregate: true });
    expect(await completeWorkout({ draftId: legacyDraft.id, reviewedDraft: legacyDraft })).toMatchObject({ status: 'completed' });
    const log = useUserStore.getState().workoutLogs[0]!;
    expect(log.exercises[0]).toMatchObject({ completed: true, actualSets: 2, actualReps: 6, actualWeightKg: 75 });
    expect(log.exercises[0]!.sets).toBeUndefined();
    expect(summarizeWorkoutLog(log)).toEqual({ exerciseCount: 1, totalSets: 2, totalVolumeKg: null });
  });
});
