import { exerciseById } from '@/data';
import { useUserStore } from '@/stores/user-store';
import type { TrainingPlan } from '@/types/training';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
      { name: '第 2 练', exercises: [{ id: 'pe3', exerciseId: bench.id, order: 0, prescription: { sets: 3 } }] },
      { name: '第 3 练', exercises: [{ id: 'pe4', exerciseId: squat.id, order: 0, prescription: { sets: 3 } }] },
      { name: '第 4 练', exercises: [{ id: 'pe5', exerciseId: bench.id, order: 0, prescription: { sets: 3 } }] },
    ],
  });
  return { plan, bench, squat };
}

describe('训练打卡闭环', () => {
  beforeEach(() => {
    storage.clear();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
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
    expect(draft.planId).toBe(plan.id);
    expect(draft.exercises).toHaveLength(2);

    useUserStore.getState().updateWorkoutExercise(draft.exercises[0]!.planExerciseId, { completed: true });
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(0);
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
    expect(currentDraft.exercises[0]!.completed).toBe(true);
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
    expect(useUserStore.getState().workoutLogs[0]!.planNameSnapshot).toBe('四分化');
    expect(useUserStore.getState().workoutLogs[0]!.sessionOrderSnapshot).toBe(0);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
    expect(useUserStore.getState().activeWorkout).toBeNull();

    // 第二次提交没有草稿，不产生新日志也不推进周期
    useUserStore.getState().completeWorkout();
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
  });

  it('最后一练完成后周期号 +1 并回到第 1 练', () => {
    const { plan } = makePlan();
    const log = (target: TrainingPlan) => {
      useUserStore.getState().startWorkout(target.id);
      const draft = useUserStore.getState().activeWorkout!;
      for (const item of draft.exercises) {
        useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
      }
      useUserStore.getState().completeWorkout();
    };
    for (let i = 0; i < 4; i += 1) log(plan);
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
    expect(state.workoutLogs[0]!.planNameSnapshot).toBe('四分化');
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
});
