import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById } from '@/data';
import { adjustCurrentSession, clonePlan, createSkipRecord, toggleSessionDeload } from '@/services/training-cycle-service';
import { migratePersistedState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { PlanCreationInput } from '@/types/training';

const storage = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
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

describe('计划复制纯函数', () => {
  it('复制计划重置进度与周期号，动作与单元独立成副本', () => {
    const { plan } = makePlan();
    const copy = clonePlan(plan, '2026-08-05T00:00:00.000Z');
    expect(copy.id).not.toBe(plan.id);
    expect(copy.name).toBe('四分化（副本）');
    expect(copy.splitCount).toBe(plan.splitCount);
    expect(copy.sessions).toHaveLength(plan.sessions.length);
    expect(copy.currentSessionIndex).toBe(0);
    expect(copy.cycleNumber).toBe(1);
    expect(copy.archivedAt).toBeUndefined();
    // 单元与动作 ID 全新
    expect(copy.sessions[0]!.id).not.toBe(plan.sessions[0]!.id);
    expect(copy.sessions[0]!.exercises[0]!.id).not.toBe(plan.sessions[0]!.exercises[0]!.id);
    expect(copy.sessions[0]!.exercises[0]!.exerciseId).toBe('0025');
  });
});

describe('调整下一练纯函数', () => {
  it('合法下标调整成功，越界下标保持不变', () => {
    const { plan } = makePlan();
    expect(adjustCurrentSession(plan, 2).currentSessionIndex).toBe(2);
    expect(adjustCurrentSession(plan, 4).currentSessionIndex).toBe(0);
    expect(adjustCurrentSession(plan, -1).currentSessionIndex).toBe(0);
    expect(adjustCurrentSession(plan, 1.5).currentSessionIndex).toBe(0);
  });
});

describe('跳过记录纯函数', () => {
  it('跳过记录保存原因与名称快照，不改变计划进度', () => {
    const { plan } = makePlan();
    const skip = createSkipRecord(plan, plan.sessions[0]!, '身体疲劳', '2026-08-05T10:00:00.000Z', '2026-08-05');
    expect(skip.planNameSnapshot).toBe('四分化');
    expect(skip.sessionNameSnapshot).toBe('第 1 练');
    expect(skip.reason).toBe('身体疲劳');
    expect(skip.planId).toBe(plan.id);
  });

  it('空原因回退为未填写原因', () => {
    const { plan } = makePlan();
    const skip = createSkipRecord(plan, plan.sessions[0]!, '   ', '2026-08-05T10:00:00.000Z', '2026-08-05');
    expect(skip.reason).toBe('未填写原因');
  });
});

describe('减量单元', () => {
  it('切换减量标记不影响周期推进', () => {
    const { plan } = makePlan();
    const deloaded = toggleSessionDeload(plan.sessions[1]!);
    expect(deloaded.isDeload).toBe(true);
    expect(plan.currentSessionIndex).toBe(0);
  });
});

describe('周期调整与归档 store 闭环', () => {
  beforeEach(async () => {
    storage.clear();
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
      workoutSkips: [],
    });
  });

  it.each([3, 4, 5, 6, 7] as const)('一次提交创建并启用合法的 %i 分化', (splitCount) => {
    const session = {
      name: '训练单元',
      exercises: [{ id: 'exercise', exerciseId: '0025', order: 19, prescription: { sets: 3, repMin: 8, repMax: 12 } }],
    };
    const states: (string | null)[] = [];
    const unsubscribe = useUserStore.subscribe(({ activePlanId }) => states.push(activePlanId));
    const plan = useUserStore.getState().createPlan({ name: '循环', splitCount, sessions: Array(splitCount).fill(session) }, { activate: true });
    unsubscribe();
    expect(plan.sessions.map(({ order }) => order)).toEqual(Array.from({ length: splitCount }, (_, index) => index));
    expect(plan.sessions[0]!.exercises[0]!.order).toBe(0);
    expect(states).toEqual([plan.id]);
    expect(useUserStore.getState().plans).toEqual([plan]);
  });

  it('拒绝缺练、空练、重复、未知动作和无效处方，并保留当前计划', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    const session = plan.sessions[0]!;
    const exercise = session.exercises[0]!;
    const input: PlanCreationInput = { name: '无效计划', splitCount: 3, sessions: [session, session, session] };
    const expectFailedCreation = (sessions: PlanCreationInput['sessions'], message: string) => {
      expect(() => useUserStore.getState().createPlan({ ...input, sessions }, { activate: true })).toThrow(message);
      expect(useUserStore.getState().plans).toEqual([plan]);
      expect(useUserStore.getState().activePlanId).toBe(plan.id);
    };
    expectFailedCreation(input.sessions.slice(0, 2), '分化数一致');
    expectFailedCreation([session, { ...session, exercises: [] }, session], '第 2 练');
    expectFailedCreation([session, { ...session, exercises: [exercise, { ...exercise, id: 'another-row' }] }, session], '重复动作');
    expectFailedCreation([session, { ...session, exercises: [{ ...exercise, exerciseId: 'unknown-id' }] }, session], '找不到的动作');
    expectFailedCreation([session, { ...session, exercises: [{ ...exercise, prescription: { sets: 3 } }] }, session], '次数或时长');
  });

  it('新计划中的空白单元标题使用顺序名称', () => {
    const { plan } = makePlan();
    const sessions = plan.sessions.map((session, index) => ({
      ...session,
      name: ['   ', '\t', '  下肢  ', '核心'][index]!,
    }));
    const created = useUserStore.getState().createPlan({ name: plan.name, splitCount: plan.splitCount, sessions });
    expect(created.sessions.map(({ name }) => name)).toEqual(['第 1 练', '第 2 练', '下肢', '核心']);
  });

  it('复制计划加入列表且不影响原计划', () => {
    const { plan } = makePlan();
    const copy = useUserStore.getState().duplicatePlan(plan.id);
    expect(copy).not.toBeNull();
    expect(useUserStore.getState().plans).toHaveLength(2);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(0);
  });

  it('归档计划停用且保留历史，恢复后重新可用', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    useUserStore.getState().updateWorkoutExercise(draft.exercises[0]!.planExerciseId, { completed: true });
    useUserStore.getState().completeWorkout();

    useUserStore.getState().archivePlan(plan.id);
    let state = useUserStore.getState();
    expect(state.plans[0]!.archivedAt).toBeDefined();
    expect(state.activePlanId).toBeNull();
    expect(state.workoutLogs).toHaveLength(1); // 历史保留

    useUserStore.getState().restorePlan(plan.id);
    state = useUserStore.getState();
    expect(state.plans[0]!.archivedAt).toBeUndefined();
    expect(state.workoutLogs).toHaveLength(1);
  });

  it('手动调整下一练不影响历史与周期号', () => {
    const { plan } = makePlan();
    useUserStore.getState().setNextSession(plan.id, 3);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(3);
    expect(useUserStore.getState().plans[0]!.cycleNumber).toBe(1);
  });

  it('跳过训练只记录原因，不生成日志、不推进周期', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().skipWorkout(plan.id, '时间不足');
    const state = useUserStore.getState();
    expect(state.workoutSkips).toHaveLength(1);
    expect(state.workoutSkips[0]!.reason).toBe('时间不足');
    expect(state.workoutSkips[0]!.sessionOrderSnapshot).toBe(0);
    expect(state.workoutLogs).toHaveLength(0);
    expect(state.plans[0]!.currentSessionIndex).toBe(0);
  });

  it('跳过的是当前下一练，与完成打卡互不影响', () => {
    const { plan } = makePlan();
    useUserStore.getState().skipWorkout(plan.id, '身体疲劳');
    expect(useUserStore.getState().workoutSkips[0]!.sessionOrderSnapshot).toBe(0);
    useUserStore.getState().skipWorkout(plan.id, '其他');
    expect(useUserStore.getState().workoutSkips).toHaveLength(2);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(0);
  });

  it('减量单元与提醒开关独立切换，手动跳转后保留开练时的完整单元顺序和减量标记', async () => {
    const { plan } = makePlan();
    useUserStore.getState().toggleDeloadSession(plan.id, plan.sessions[1]!.id);
    expect(useUserStore.getState().plans[0]!.sessions[1]!.isDeload).toBe(true);
    useUserStore.getState().toggleReminder(plan.id);
    expect(useUserStore.getState().plans[0]!.reminderEnabled).toBe(true);
    const actions = useUserStore.getState();
    actions.setNextSession(plan.id, 1);
    expect(actions.startWorkout(plan.id).status).toBe('started');
    const draft = useUserStore.getState().activeWorkout!;
    const targetSnapshot = { sessionIds: plan.sessions.map(({ id }) => id), isDeload: true, rows: [
      { planExerciseId: plan.sessions[1]!.exercises[0]!.id, originalSets: 3, targetSets: 3, type: 'working' },
    ] };
    expect(draft).toMatchObject({ planSessionId: plan.sessions[1]!.id, targetSnapshot });
    actions.updateWorkoutExercise(draft.exercises[0]!.planExerciseId, { completed: true });
    expect(await actions.completeWorkout({ draftId: draft.id })).toMatchObject({ status: 'completed' });
    actions.toggleDeloadSession(plan.id, plan.sessions[1]!.id);
    expect(useUserStore.getState().plans[0]!.sessions[1]!.isDeload).toBeFalsy();
    expect(useUserStore.getState().workoutLogs[0]).toMatchObject({ targetSnapshot });
  });

  it('旧数据迁移后 workoutSkips 初始化为空', () => {
    const migrated = migratePersistedState({ favorites: ['0025'] });
    expect(migrated.workoutSkips).toEqual([]);
  });
});
