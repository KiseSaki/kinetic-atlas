import { describe, expect, it, vi } from 'vitest';
import { addWorkoutPickerExercises } from '@/services/workout-adjustment-service';
import {
  createExerciseWorkoutLauncher, createWorkoutEntryLauncher, resolveExerciseWorkoutEntry, resolveWorkoutEntry, workoutEntryPosition,
} from '@/services/workout-entry-service';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { CustomExercise } from '@/types/exercise';
import type { PlanWorkoutDraft, TrainingPlan, WorkoutDraft, WorkoutDraftExercise, WorkoutStartOptions, WorkoutStartResult } from '@/types/training';

const now = '2026-12-18T08:30:00.000Z';
const plan: TrainingPlan = {
  id: 'selected-plan', name: '三分化', createdAt: now, updatedAt: now,
  splitCount: 3, currentSessionIndex: 1, cycleNumber: 2,
  sessions: [0, 1, 2].map((order) => ({
    id: `session-${order}`, name: `第 ${order + 1} 练`, order,
    exercises: [{ id: `action-${order}`, exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 10 } }],
  })),
};
const draft: WorkoutDraft = {
  source: 'plan',
  id: 'existing-draft', planId: 'original-plan', planSessionId: 'original-session',
  startedAt: now, updatedAt: now, cycleNumber: 1, exercises: [],
};
const empty = { plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null };
const selected = { ...empty, plans: [plan], activePlanId: plan.id };
const freeDraft: WorkoutDraft = { id: 'free-draft', source: 'free', startedAt: now, updatedAt: now, exercises: [] };

type EntryState = ReturnType<Parameters<typeof createExerciseWorkoutLauncher>[0]>['data'];

function exerciseLauncher(activeWorkout: WorkoutDraft | null = null) {
  const open = vi.fn();
  const frames: (() => void)[] = [];
  const start = vi.fn<EntryState['startFreeWorkoutWithExercises']>();
  const add = vi.fn<EntryState['addWorkoutEntryExercise']>();
  const data: EntryState = {
    ...selected, activeWorkout, profile: defaultProfile, customExercises: [], pendingWorkoutPauseSaveId: null,
    startFreeWorkoutWithExercises: start, addWorkoutEntryExercise: add,
  };
  start.mockImplementation(async (ids, { profile }) => {
    const result = addWorkoutPickerExercises(freeDraft, ids, profile, now);
    if (result.status === 'blocked') return result;
    data.activeWorkout = result.draft;
    return { status: 'started', draftId: result.draft.id };
  });
  add.mockImplementation(async (previous, id, { profile }) => {
    const result = addWorkoutPickerExercises(previous, [id], profile, now);
    if (result.status === 'changed') data.activeWorkout = result.draft;
    return result;
  });
  const launch = createExerciseWorkoutLauncher(() => ({ data, ready: true }), (done) => frames.push(done));
  return { data, open, frames, start, add, launch };
}

function row(exerciseInstanceId: string, exerciseId = '0025', confirmed = false): WorkoutDraftExercise {
  return {
    exerciseInstanceId, exerciseId, chineseNameSnapshot: '动作', englishNameSnapshot: 'Exercise', planExerciseId: exerciseInstanceId,
    plannedSetCount: 1, nextSetSequence: 1, sets: [{ id: exerciseInstanceId + '-1', type: 'working', supersetRound: 0,
      ...(confirmed ? { confirmedAt: now, reps: 8, weightKg: 60 } : {}) }],
  };
}

describe('从首次选择和动作教学进入训练', () => {
  it('只查看选择不写入，额外器械可以手记，有计划也只启动带动作的自由训练', async () => {
    const { data, start, open, launch } = exerciseLauncher();
    expect(resolveExerciseWorkoutEntry(data, false, '0025').kind).toBe('restoring');
    expect(resolveExerciseWorkoutEntry(data, true, '0025')).toMatchObject({
      kind: 'start-free', label: '用这个动作记一组', note: expect.stringMatching(/自由训练，不推进计划.*仅本次/u),
    });
    expect(data.activeWorkout).toBeNull();
    expect(start).not.toHaveBeenCalled();
    const expected = { ...data };
    const first = launch(expected, { initialIds: ['0025', '0662'] }, open);
    expect(await launch(expected, { initialIds: ['0025'] }, open)).toContain('稍候');
    expect(await first).toBeUndefined();
    expect(start).toHaveBeenCalledExactlyOnceWith(['0025', '0662'], {
      profile: defaultProfile, customExercises: data.customExercises, completeOnboarding: true,
    });
    expect(open).toHaveBeenCalledExactlyOnceWith({ draftId: freeDraft.id, instance: 'adjusted-0' });
    expect(data.activeWorkout?.exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0025', '0662']);
    expect(workoutEntryPosition(data.activeWorkout, freeDraft.id, 'adjusted-0', false)).toMatchObject({ field: 'weightKg' });
  });

  it('开练失败原选择可重试，选择期间草稿、排除、目录和偏好变化不写入', async () => {
    const { data, open, start, launch } = exerciseLauncher();
    const request = { initialIds: ['0025'] };
    const expected = { ...data };
    data.activeWorkout = draft;
    expect(await launch(expected, request, open)).toContain('草稿已变化');
    data.activeWorkout = null;
    data.profile = { ...defaultProfile, excludedEquipment: ['barbell'] };
    expect(await launch(expected, request, open)).toContain('排除');
    data.profile = { ...defaultProfile, location: 'gym' };
    expect(await launch(expected, request, open)).toContain('偏好');
    data.profile = defaultProfile;
    const custom: CustomExercise = {
      id: 'private', chineseName: '自建', exerciseType: 'compound', muscleId: 'chest', equipment: 'barbell',
      laterality: 'bilateral', createdAt: now, updatedAt: now,
    };
    data.customExercises = [{ ...custom, archivedAt: now }];
    expect(await launch({ ...expected, customExercises: [custom] }, { initialIds: [custom.id] }, open)).toContain('已归档');
    expect(await launch(expected, { exerciseId: 'missing' }, open)).toContain('未找到');
    expect(start).not.toHaveBeenCalled();
    data.customExercises = expected.customExercises;
    start.mockResolvedValueOnce({ status: 'blocked', message: '保存失败' });
    expect(await launch(expected, request, open)).toBe('保存失败');
    expect(data.activeWorkout).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(await launch(expected, request, open)).toBeUndefined();
    expect(open).toHaveBeenCalledOnce();
  });

  it('两个实例按真实顺序和确认组数区分，教学优先原实例且不追加，外部定位不能跨草稿', async () => {
    const active = { ...freeDraft, exercises: [row('a', '0025', true), row('b', '0032'), row('c')] };
    const { data, open, start, add, launch, frames } = exerciseLauncher(active);
    const origin = { workout: active.id, instance: 'c' };
    const exerciseId = '0025';
    expect(resolveExerciseWorkoutEntry(data, true, exerciseId, origin)).toMatchObject({
      kind: 'locate', preferredInstanceId: 'c', choices: [
        { order: 1, confirmedSets: 1, exerciseInstanceId: 'a' }, { order: 3, confirmedSets: 0, exerciseInstanceId: 'c' },
      ],
    });
    expect(await launch(data, { exerciseId, origin: { ...origin, workout: 'old' } }, open)).toContain('请选择');
    expect(await launch(data, { exerciseId, instance: 'b' }, open)).toContain('请选择');
    await launch(data, { exerciseId, origin }, open);
    expect(open).toHaveBeenCalledExactlyOnceWith({ draftId: active.id, instance: 'c' });
    frames.shift()?.();
    await launch(data, { exerciseId, instance: 'a' }, open);
    expect(open).toHaveBeenLastCalledWith({ draftId: active.id, instance: 'a' });
    expect(workoutEntryPosition(active, active.id, 'a', false)).toEqual({ instance: 'a', anchor: 'a', field: undefined });
    expect(workoutEntryPosition(active, 'other', 'c', false)).toBeUndefined();
    expect(workoutEntryPosition(active, active.id, 'missing', false)).toBeUndefined();
    expect(add).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('暂停只能定位，待保存优先，恢复后计时动作定位至首个可填秒数', async () => {
    const timed = { ...row('timer'), sets: [
      { id: 't1', type: 'timed' as const, durationSeconds: 20, confirmedAt: now }, { id: 't2', type: 'timed' as const },
    ] };
    const active = { ...freeDraft, exercises: [timed] };
    const paused = { ...active, pausedAt: now };
    const { data, start, add, open, launch, frames } = exerciseLauncher(paused);
    expect(resolveExerciseWorkoutEntry(data, true, '0025').kind).toBe('locate');
    expect(workoutEntryPosition(paused, paused.id, 'timer', false)).toMatchObject({ anchor: 'paused-timer', field: undefined });
    expect(workoutEntryPosition(active, active.id, 'timer', false)).toMatchObject({ anchor: 't2', field: 'durationSeconds' });
    expect(await launch(data, { exerciseId: '0662' }, open)).toBeUndefined();
    expect(open).toHaveBeenCalledWith({ draftId: paused.id });
    frames.shift()?.();
    data.pendingWorkoutSave = { draft: active };
    expect(resolveExerciseWorkoutEntry(data, true, '0025')).toMatchObject({ kind: 'resume', label: '继续保存打卡' });
    await launch(data, { exerciseId: '0025' }, open);
    expect(open).toHaveBeenLastCalledWith({ draftId: active.id });
    expect(add).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('计划沿用本次场地，只添加允许的动作，失败可重试，不能改动超级组当前组和休息', async () => {
    const active: PlanWorkoutDraft = {
      ...draft, exercises: [row('a', '0292', true), row('b', '0032')], nextExerciseSequence: 5,
      rest: { id: 'r', startedAt: now, targetSeconds: 90, addedSeconds: 30 },
      supersets: [{ exerciseIds: ['a', 'b'], restSeconds: 45 }],
      conditions: { equipment: ['dumbbell', 'body weight'], location: 'home', facilities: { unavailable: ['bench'] } },
    };
    const current = currentWorkoutFocus(active.exercises, active.supersets);
    const { data, add, start, open, launch } = exerciseLauncher(active);
    expect(resolveExerciseWorkoutEntry(data, true, '0289')).toMatchObject({ kind: 'blocked', note: expect.stringContaining('凳') });
    expect(resolveExerciseWorkoutEntry(data, true, '0662').kind).toBe('add');
    add.mockResolvedValueOnce({ status: 'blocked', message: '未保存' });
    expect(await launch(data, { exerciseId: '0662' }, open)).toBe('未保存');
    expect(open).not.toHaveBeenCalled();
    expect(await launch(data, { exerciseId: '0662' }, open)).toBeUndefined();
    const result = data.activeWorkout;
    if (result?.source !== 'plan') throw new Error('应保留计划草稿');
    expect(open).toHaveBeenCalledExactlyOnceWith({ draftId: active.id, instance: 'adjusted-5' });
    expect(workoutEntryPosition(result, active.id, 'adjusted-5', false)?.field).toBe('weightKg');
    expect(result.rest).toBe(active.rest);
    expect(result.supersets).toBe(active.supersets);
    expect(currentWorkoutFocus(result.exercises, result.supersets)).toEqual(current);
    expect(start).not.toHaveBeenCalled();
  });
});

function launchedFrom(data: Parameters<typeof resolveWorkoutEntry>[0], ready = true) {
  const frames: (() => void)[] = [];
  const open = vi.fn();
  const startWorkout = vi.fn<(planId?: string, options?: WorkoutStartOptions) => WorkoutStartResult>()
    .mockReturnValue({ status: 'started', draftId: 'new' });
  const startFreeWorkout = vi.fn<(options?: WorkoutStartOptions) => WorkoutStartResult>()
    .mockReturnValue({ status: 'started', draftId: 'new-free' });
  const launch = createWorkoutEntryLauncher(() => ({ data, ready, startWorkout, startFreeWorkout }), (release) => { frames.push(release); });
  return { frames, startWorkout, startFreeWorkout, open, launch };
}

describe('入口根据恢复状态、草稿和明确选择解析', () => {
  it.each([
    ['没有计划', empty, 'empty'],
    ['计划未启用', { ...selected, activePlanId: null }, 'unselected'],
    ['当前 ID 已过期，即使排列第一的计划可用', { ...selected, activePlanId: 'expired' }, 'unavailable'],
    ['已选计划归档，其他有效计划仍需手选', {
      ...selected, plans: [{ ...plan, archivedAt: now }, { ...plan, id: 'another-plan' }],
    }, 'unavailable'],
    ['全部归档', { ...selected, plans: [{ ...plan, archivedAt: now }] }, 'archived'],
    ['缺当前单元', { ...selected, plans: [{ ...plan, currentSessionIndex: 4 }] }, 'unavailable'],
    ['当前单元无动作', { ...selected, plans: [{ ...plan, sessions: plan.sessions.map((session) => ({ ...session, exercises: [] })) }] }, 'unavailable'],
  ] as const)('%s 时主页主操作直接开始自由训练', (_name, data, reason) => {
    const { frames, launch, open, startWorkout, startFreeWorkout } = launchedFrom(data);
    expect(resolveWorkoutEntry(data, true)).toMatchObject({ kind: 'start-free', reason });
    expect(launch(open)).toEqual({ status: 'opened' });
    expect(launch(open)).toEqual({ status: 'busy' });
    expect(open.mock.calls).toEqual([['/workout/active']]);
    expect(startWorkout).not.toHaveBeenCalled();
    expect(startFreeWorkout).toHaveBeenCalledOnce();
    frames.shift()?.();
  });

  it('已有计划时，首页仍可直接开始自由训练', () => {
    const { launch, open, startWorkout, startFreeWorkout } = launchedFrom(selected);
    expect(launch(open, 'free')).toEqual({ status: 'opened' });
    expect(startFreeWorkout).toHaveBeenCalledOnce();
    expect(startWorkout).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith('/workout/active');
  });

  it('恢复中阻止开练，恢复完成后选中的下一练可正常开始', () => {
    let ready = false;
    const startWorkout = vi.fn<(planId?: string) => WorkoutStartResult>()
      .mockReturnValue({ status: 'started', draftId: 'new' });
    const open = vi.fn();
    const launch = createWorkoutEntryLauncher(() => ({ data: selected, ready, startWorkout, startFreeWorkout: vi.fn() }), vi.fn());
    expect(resolveWorkoutEntry(selected, false)).toMatchObject({ kind: 'restoring' });
    expect(launch(open)).toMatchObject({ status: 'blocked' });
    expect(open).not.toHaveBeenCalled();
    expect(startWorkout).not.toHaveBeenCalled();
    ready = true;
    expect(resolveWorkoutEntry(selected, true)).toMatchObject({ kind: 'start', session: { id: 'session-1' } });
    expect(launch(open)).toEqual({ status: 'opened' });
    expect(startWorkout).toHaveBeenCalledWith(plan.id);
    expect(open).toHaveBeenCalledWith('/workout/active');
  });

  it('已切换当前计划时，仍使用原草稿', () => {
    const data = { ...selected, activeWorkout: draft };
    const { launch, startWorkout, open } = launchedFrom(data);
    startWorkout.mockReturnValue({ status: 'continued', draftId: draft.id });
    expect(resolveWorkoutEntry(data, true)).toMatchObject({ kind: 'resume', plan: undefined, draft, pendingSave: false });
    expect(launch(open)).toEqual({ status: 'opened' });
    expect(startWorkout.mock.calls).toEqual([[]]);
    expect(open).toHaveBeenCalledWith('/workout/active');
  });

  it.each([draft, freeDraft])('打开已暂停的 $source 草稿只定位原稿', (original) => {
    const activeWorkout = { ...original, pausedAt: now };
    const data = { ...selected, activeWorkout };
    const { launch, startWorkout, startFreeWorkout, open } = launchedFrom(data);
    startWorkout.mockReturnValue({ status: 'continued', draftId: activeWorkout.id });
    expect(resolveWorkoutEntry(data, true)).toMatchObject({ kind: 'resume', label: '查看已暂停的训练', draft: activeWorkout });
    expect(launch(open)).toEqual({ status: 'opened' });
    expect(open).toHaveBeenCalledWith('/workout/active');
    expect(startWorkout.mock.calls).toEqual([[]]);
    expect(startFreeWorkout).not.toHaveBeenCalled();
    expect(activeWorkout.pausedAt).toBe(now);
  });

  it('待保存打卡优先，沿用打卡页重试入口', () => {
    const data = { ...selected, pendingWorkoutSave: { draft } };
    const { launch, startWorkout, open } = launchedFrom(data);
    startWorkout.mockReturnValue({ status: 'continued', draftId: draft.id });
    expect(resolveWorkoutEntry(data, true)).toMatchObject({ kind: 'resume', label: '继续保存打卡', draft, pendingSave: true });
    expect(launch(open, 'free', draft)).toEqual({ status: 'opened' });
    expect(startWorkout.mock.calls).toEqual([[]]);
    expect(open).toHaveBeenCalledWith('/workout/active');
  });

  it('显式切换模式先保护已有草稿，继续或确认放弃必须用对应请求', () => {
    const fromFree = launchedFrom({ ...selected, activeWorkout: freeDraft });
    const request = { planId: plan.id };
    expect(fromFree.launch(fromFree.open, request)).toEqual({ status: 'conflict', draft: freeDraft, request });
    expect(fromFree.startWorkout).not.toHaveBeenCalled();
    expect(fromFree.launch(fromFree.open, request, freeDraft)).toEqual({ status: 'opened' });
    expect(fromFree.startWorkout).toHaveBeenCalledWith(plan.id, { discardDraft: freeDraft });

    const fromPlan = launchedFrom({ ...selected, activeWorkout: draft });
    expect(fromPlan.launch(fromPlan.open, 'free')).toEqual({ status: 'conflict', draft, request: 'free' });
    expect(fromPlan.startFreeWorkout).not.toHaveBeenCalled();
    expect(fromPlan.launch(fromPlan.open, 'primary')).toEqual({ status: 'opened' });
    expect(fromPlan.startWorkout).toHaveBeenCalledWith();
    expect(fromPlan.startFreeWorkout).not.toHaveBeenCalled();
  });

  it('确认前有新草稿输入时重新询问，旧的切换请求优先恢复待保存训练', () => {
    let data: Parameters<typeof resolveWorkoutEntry>[0] = { ...selected, activeWorkout: draft };
    const mocks = launchedFrom(data);
    const launch = createWorkoutEntryLauncher(() => ({ data, ready: true,
      startWorkout: mocks.startWorkout, startFreeWorkout: mocks.startFreeWorkout }), vi.fn());
    expect(launch(mocks.open, 'free')).toEqual({ status: 'conflict', draft, request: 'free' });
    const updatedDraft = { ...draft, updatedAt: '2026-12-18T08:31:00.000Z' };
    data = { ...selected, activeWorkout: updatedDraft };
    expect(launch(mocks.open, 'free', draft)).toEqual({ status: 'conflict', draft: updatedDraft, request: 'free' });
    expect(mocks.startFreeWorkout).not.toHaveBeenCalled();
    data = { ...empty, pendingWorkoutSave: { draft: freeDraft } };
    expect(launch(mocks.open, 'free', updatedDraft)).toEqual({ status: 'opened' });
    expect(mocks.startWorkout.mock.calls).toEqual([[]]);
    expect(mocks.startFreeWorkout).not.toHaveBeenCalled();
    expect(mocks.open).toHaveBeenCalledWith('/workout/active');
  });

  it('同一轮两个入口连续按下只开始和跳转一次，返回后可继续', () => {
    const { frames, launch, open, startWorkout } = launchedFrom(selected);
    const openFromHome = () => launch(open);
    const openFromTraining = () => launch(open);
    expect(openFromHome()).toEqual({ status: 'opened' });
    expect(openFromTraining()).toEqual({ status: 'busy' });
    expect(startWorkout).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    frames.shift()?.();
    expect(openFromTraining()).toEqual({ status: 'opened' });
    expect(startWorkout).toHaveBeenCalledTimes(2);
    expect(open.mock.calls).toEqual([['/workout/active'], ['/workout/active']]);
  });

  it('启动被拒绝或路由抛错时释放入口，下次点击仍可开练', () => {
    const { frames, launch, startWorkout, open } = launchedFrom(selected);
    startWorkout.mockReturnValueOnce({ status: 'blocked', message: '当前训练单元没有可用动作。' });
    expect(launch(open)).toEqual({ status: 'blocked', message: '当前训练单元没有可用动作。' });
    expect(open).not.toHaveBeenCalled();
    expect(launch(() => { throw new Error('测试路由失败'); })).toMatchObject({ status: 'blocked' });
    expect(frames).toHaveLength(0);
    expect(launch(open)).toEqual({ status: 'opened' });
    expect(open).toHaveBeenCalledOnce();
  });
});
