import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { applyMergeSync, downloadBackup, type FetchLike } from '@/services/sync-service';
import { previewWorkoutPlanSync } from '@/services/workout-plan-sync-service';
import { createUserStateStorage, migratePersistedState, partializeUserState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { TrainingPlan, WorkoutDraftExercise } from '@/types/training';

const storage = new Map<string, string>();
const storageKey = 'kinetic-atlas-user-v1';
let rejectNextWrite = false;
const now = '2026-09-10T10:30:00.000Z';
const config = { baseUrl: 'https://example.com/dav', username: 'fixture', password: 'fixture' };

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (rejectNextWrite) {
        rejectNextWrite = false;
        throw new Error('模拟计划保存失败');
      }
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

function start(sessionName?: string) {
  const actions = useUserStore.getState();
  const plan = actions.createPlan({
    name: '起始计划', splitCount: 3,
    sessions: [
      { name: '胸部训练', exercises: [
        { id: 'press', exerciseId: '0025', order: 0, prescription: { sets: 4, repMin: 8, repMax: 12, restSeconds: 45, note: '计划备注' } },
        { id: 'push', exerciseId: '0662', order: 1, prescription: { sets: 2, repMin: 10, repMax: 12 } },
      ] },
      { name: '第二练', exercises: [{ id: 'other-2', exerciseId: '0043', order: 0, prescription: { sets: 3, repMin: 6, repMax: 8 } }] },
      { name: '第三练', exercises: [{ id: 'other-3', exerciseId: '0294', order: 0, prescription: { sets: 3, repMin: 6, repMax: 8 } }] },
    ],
  });
  if (sessionName !== undefined) actions.updatePlan(plan.id, { sessions: withSession(plan, { name: sessionName }).sessions });
  expect(actions.startWorkout(plan.id).status).toBe('started');
  return plan;
}

const read = () => useUserStore.getState();
const draft = () => {
  const current = read().activeWorkout;
  if (current?.source !== 'plan') throw new Error('样例应为计划草稿');
  return current;
};
const plan = () => read().plans[0]!;

function review() {
  const result = previewWorkoutPlanSync(draft(), plan());
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error(result.message);
  return result.preview;
}

function replace(exercise: WorkoutDraftExercise, exerciseId: string, transferRemaining = false) {
  expect(read().replaceWorkoutExercise({ draftId: draft().id, exercise, exerciseId, transferRemaining }).status).toBe('changed');
}

function confirm(exercise: WorkoutDraftExercise, index: number, weightKg = 60) {
  expect(read().applyWorkoutSetCommand({
    draftId: draft().id, exerciseInstanceId: exercise.exerciseInstanceId, setId: exercise.sets[index]!.id,
    kind: 'confirm', confirmedAt: now, patch: { weightKg, reps: 8 },
  }).status).toBe('changed');
}

function withSession(plan: TrainingPlan, patch: Partial<TrainingPlan['sessions'][number]>): TrainingPlan {
  return { ...plan, sessions: [{ ...plan.sessions[0]!, ...patch }, ...plan.sessions.slice(1)] };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  await useUserStore.persist.rehydrate();
  storage.clear();
  rejectNextWrite = false;
  useUserStore.setState({ plans: [], activePlanId: null, activeWorkout: null, pendingWorkoutSave: null, workoutLogs: [], bodyWeightRecords: [] });
});

afterEach(() => { vi.useRealTimers(); });

describe('本次训练调整同步到未来计划', () => {
  it('空白单元名称使用默认练次，重启保留名称快照，后续计划预览也可识别单元', async () => {
    start('  ');
    const id = draft().id;
    expect(draft().planSnapshot?.sessionName).toBe('第 1 练');
    replace(draft().exercises[0]!, '0289');
    await useUserStore.persist.rehydrate();
    expect(draft()).toMatchObject({ id, planSnapshot: { sessionName: '第 1 练' } });
    expect(review().unitName).toBe('第 1 练');
    expect(plan().sessions[0]!.name).toBe('  ');
  });

  it('F11 分组替换默认仅本次，显式提交只改选中行并保留完整处方、开始名称和一次周期推进', async () => {
    const original = start();
    const source = draft().exercises[0]!;
    confirm(source, 0);
    confirm(source, 1);
    read().addWorkoutSet('press', 'warmup', { draftId: draft().id, exerciseInstanceId: source.exerciseInstanceId });
    replace(draft().exercises[0]!, '0289', true);
    replace(draft().exercises.find(({ planExerciseId }) => planExerciseId === 'push')!, '0289');
    expect(read().addWorkoutExercise(draft().id, 2, '0294').status).toBe('changed');
    expect(plan()).toBe(original);

    const opening = review();
    expect(opening.changes.map(({ id, current, proposal }) => [id, current.sets, proposal.sets])).toEqual([['press', 4, 4], ['push', 2, 2]]);
    expect(await read().syncWorkoutPlan(opening, [])).toMatchObject({ status: 'blocked' });
    expect(await read().syncWorkoutPlan(opening, [{ id: 'press' }, { id: 'push' }])).toMatchObject({
      status: 'blocked', message: expect.stringContaining('重复动作'),
    });
    expect(plan()).toBe(original);
    // 同一毫秒改名仍应使旧预览失效。
    read().updatePlan(original.id, { name: '训练中改名' });
    expect(plan().updatedAt).toBe(opening.planVersion);
    expect(await read().syncWorkoutPlan(opening, [{ id: 'press' }])).toMatchObject({ status: 'blocked', message: expect.stringContaining('重新预览') });
    useUserStore.setState({ plans: [withSession(plan(), { name: '训练中改单元名' })] });
    const fresh = review();
    expect(await read().syncWorkoutPlan(fresh, [{ id: 'press' }])).toEqual({ status: 'saved' });
    const applied = plan();
    expect(await read().syncWorkoutPlan(fresh, [{ id: 'press' }])).toEqual({ status: 'already-applied' });
    expect(plan()).toBe(applied);
    expect(applied.sessions[0]!.exercises).toEqual([{ ...original.sessions[0]!.exercises[0], exerciseId: '0289' }, original.sessions[0]!.exercises[1]]);
    expect(applied.sessions.slice(1)).toEqual(original.sessions.slice(1));
    expect([applied.currentSessionIndex, applied.cycleNumber]).toEqual([0, 1]);

    const completed = draft();
    const result = await read().completeWorkout({ draftId: completed.id, reviewedDraft: completed });
    expect(result.status).toBe('completed');
    expect(await read().completeWorkout({ draftId: completed.id, reviewedDraft: completed })).toMatchObject({ status: 'already-completed' });
    const log = read().workoutLogs[0]!;
    expect(log).toMatchObject({ planNameSnapshot: '起始计划', sessionNameSnapshot: '胸部训练', sessionOrderSnapshot: 0 });
    expect(log.exercises[0]).toMatchObject({ exerciseId: '0025', exerciseInstanceId: source.exerciseInstanceId,
      sets: [{ id: source.sets[0]!.id, weightKg: 60 }, { id: source.sets[1]!.id, weightKg: 60 }] });
    expect(log.exercises[1]).toMatchObject({ exerciseId: '0289', source: { kind: 'replacement', originalExerciseId: '0025' } });
    expect(read().workoutLogs).toHaveLength(1);
    expect([plan().currentSessionIndex, plan().cycleNumber]).toEqual([1, 1]);
    read().setNextSession(original.id, 0);
    expect(read().startWorkout(original.id).status).toBe('started');
    expect(draft().exercises.map(({ exerciseId }) => exerciseId)).toEqual(['0289', '0662']);
    expect(draft().exercises[0]!.sets).toHaveLength(4);
  });

  it('明确改目标后同步，备份与模拟 WebDAV 重读保持锚点，重启后允许再明确替换同一行', async () => {
    const original = start();
    replace(draft().exercises[0]!, '0289');
    const first = review();
    const selection = { id: 'press', targets: { sets: 6, repMin: 7, repMax: 11, restSeconds: 45 } };
    expect(await read().syncWorkoutPlan(first, [{ ...selection, targets: { ...selection.targets, sets: 21 } }])).toMatchObject({ status: 'blocked' });
    expect(await read().syncWorkoutPlan(first, [selection])).toEqual({ status: 'saved' });
    expect(draft().exercises[0]!.sets).toHaveLength(4);
    expect(plan().sessions[0]!.exercises[0]!.prescription).toEqual({ ...selection.targets, note: '计划备注' });
    const saved = partializeUserState(read());
    const backup = exportBackup(saved, now);
    await useUserStore.persist.rehydrate();
    expect(draft()).toEqual(saved.activeWorkout);
    expect(parseBackup(backup)).toMatchObject({ stateVersion: USER_STATE_VERSION, data: { activeWorkout: saved.activeWorkout, plans: saved.plans } });
    let remote = exportBackup({ ...saved, plans: [original] }, now);
    const fetchImpl: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    expect((await applyMergeSync(saved, config, now, fetchImpl)).merged.plans).toEqual(saved.plans);
    expect((await downloadBackup(config, fetchImpl)).backup.activeWorkout).toEqual(saved.activeWorkout);

    replace(draft().exercises[0]!, '0662');
    // 同单元中的实际计划动作仍约束后续处方，即使本次已临时替换了另一行。
    expect(await read().syncWorkoutPlan(review(), [{ id: 'press' }])).toMatchObject({ status: 'blocked', message: expect.stringContaining('重复动作') });
    const moved = withSession(plan(), { exercises: plan().sessions[0]!.exercises.filter(({ id }) => id !== 'push') });
    useUserStore.setState({ plans: [moved] });
    const second = review();
    expect(second.changes[0]).toMatchObject({ originalExerciseId: '0289', candidateExerciseId: '0662', current: { sets: 6 } });
    expect(await read().syncWorkoutPlan(second, [{ id: 'press' }])).toEqual({ status: 'saved' });
    expect(draft().syncedPlanExercises).toEqual([{ planExerciseId: 'press', exerciseId: '0662' }]);
    expect(plan().sessions[0]!.exercises[0]!.prescription).toEqual({ ...selection.targets, note: '计划备注' });
  });

  it('拒绝同 ID 外部替换、归档、删除和有歧义的计划／单元／动作行', async () => {
    const original = start();
    replace(draft().exercises[0]!, '0289');
    const opening = review();
    const initialDraft = draft();
    const [unit, next] = original.sessions;
    const [row, other] = unit!.exercises;
    const external = withSession(original, { exercises: [{ ...row!, exerciseId: '0043' }, other!] });
    expect(previewWorkoutPlanSync(initialDraft, external)).toMatchObject({ status: 'blocked', message: expect.stringContaining('原计划动作已被修改') });
    for (const plans of [
      [external], [{ ...original, archivedAt: now }], [], [original, external], [{ ...original, currentSessionIndex: 1 }],
      [{ ...original, sessions: [unit!, { ...next!, id: unit!.id }, ...original.sessions.slice(2)] }],
      [withSession(original, { order: 2 })], [withSession(original, { exercises: [row!, { ...other!, id: row!.id }] })],
    ]) {
      useUserStore.setState({ plans });
      expect(await read().syncWorkoutPlan(opening, [{ id: 'press' }])).toMatchObject({ status: 'blocked' });
      expect(read().plans).toBe(plans);
      expect(draft()).toBe(initialDraft);
    }
  });

  it('写盘失败回退计划和同步标记，保留等待期间的备注，重试后只写一次调整', async () => {
    start();
    replace(draft().exercises[0]!, '0289');
    await useUserStore.persist.rehydrate();
    const original = plan();
    const preview = review();
    const workout = draft();
    const scope = { draftId: workout.id, exerciseInstanceId: workout.exercises[0]!.exerciseInstanceId };
    rejectNextWrite = true;
    const applying = read().syncWorkoutPlan(preview, [{ id: 'press' }]);
    read().updateWorkoutNote('press', '保存期间记录的备注', scope);
    expect(await read().completeWorkout({ draftId: workout.id })).toMatchObject({ status: 'blocked', message: expect.stringContaining('正在保存') });
    expect(await applying).toMatchObject({ status: 'blocked', message: expect.stringContaining('尚未保存') });
    expect(plan()).toBe(original);
    expect(draft().syncedPlanExercises).toBeUndefined();
    expect(draft().exercises[0]?.note).toBe('保存期间记录的备注');
    expect(JSON.parse(storage.get(storageKey)!).state.plans[0].sessions[0].exercises[0].exerciseId).toBe('0025');
    expect(await read().syncWorkoutPlan(preview, [{ id: 'press' }])).toEqual({ status: 'saved' });
    expect(draft().exercises[0]?.note).toBe('保存期间记录的备注');
  });

  it('v14 旧草稿缺少新快照不猜值，升级保留脱敏副本，v15 损坏锚点拒绝导入', async () => {
    start();
    replace(draft().exercises[0]!, '0289');
    const state = partializeUserState(read());
    const legacyDraft = { ...draft() };
    delete legacyDraft.planSnapshot;
    delete legacyDraft.targetSnapshot;
    const legacy = { ...state, activeWorkout: legacyDraft, aiSettings: { ...state.aiSettings, apiKey: 'fixture-v14' } };
    const values = new Map([['fixture', JSON.stringify({ version: 14, state: legacy })]]);
    const adapter = createUserStateStorage({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    });
    const upgraded = (await adapter.getItem('fixture'))!.state;
    expect(upgraded.activeWorkout).toEqual(legacyDraft);
    expect(upgraded.activeWorkout).not.toHaveProperty('planSnapshot');
    expect(upgraded.activeWorkout).not.toHaveProperty('targetSnapshot');
    expect(migratePersistedState(upgraded, USER_STATE_VERSION)).toEqual(upgraded);
    expect(JSON.parse(values.get(`fixture-before-v${USER_STATE_VERSION}`)!)).toMatchObject({
      version: 14, state: { aiSettings: { apiKey: '' }, activeWorkout: legacyDraft },
    });
    const invalid = { ...state, activeWorkout: { ...state.activeWorkout!, syncedPlanExercises: [{ planExerciseId: 'missing', exerciseId: '0289' }] } };
    expect(() => parseBackup(exportBackup(invalid, now))).toThrow('计划同步记录无效');
  });
});
