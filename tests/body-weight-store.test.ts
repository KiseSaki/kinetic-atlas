import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUserStore } from '@/stores/user-store';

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

describe('体重记录 store 闭环', () => {
  beforeEach(async () => {
    storage.clear();
    await useUserStore.persist.rehydrate();
    await useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
      workoutSkips: [],
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      bodyWeightDeletions: [],
      onboardingCompleted: false,
    });
  });

  it('addBodyWeight 添加记录并保留一位小数', () => {
    useUserStore.getState().addBodyWeight(70.56, 'manual');
    const records = useUserStore.getState().bodyWeightRecords;
    expect(records).toHaveLength(1);
    expect(records[0]!.weightKg).toBe(70.6);
    expect(records[0]!.source).toBe('manual');
  });

  it('addBodyWeight 默认来源为 manual', () => {
    useUserStore.getState().addBodyWeight(70);
    expect(useUserStore.getState().bodyWeightRecords[0]!.source).toBe('manual');
  });

  it('deleteBodyWeight 按 ID 删除记录', async () => {
    useUserStore.getState().addBodyWeight(70);
    const id = useUserStore.getState().bodyWeightRecords[0]!.id;
    await expect(useUserStore.getState().deleteBodyWeight(id)).resolves.toBe(true);
    expect(useUserStore.getState().bodyWeightRecords).toHaveLength(0);
  });

  it('updateProfileHeight 更新身高并保留一位小数', () => {
    useUserStore.getState().updateProfileHeight(175.6);
    expect(useUserStore.getState().profile.heightCm).toBe(175.6);
  });
});

describe('打卡完成时记录体重', () => {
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
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      onboardingCompleted: false,
    });
  });

  it('completeWorkout 传入体重时生成 source=workout 的体重记录', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout({ bodyWeightKg: 72.5 });

    const records = useUserStore.getState().bodyWeightRecords;
    expect(records).toHaveLength(1);
    expect(records[0]!.weightKg).toBe(72.5);
    expect(records[0]!.source).toBe('workout');
  });

  it('completeWorkout 不传体重时不生成体重记录', () => {
    const { plan } = makePlan();
    useUserStore.getState().activatePlan(plan.id);
    useUserStore.getState().startWorkout(plan.id);
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();

    expect(useUserStore.getState().bodyWeightRecords).toHaveLength(0);
  });
});

function makePlan() {
  const plan = useUserStore.getState().createPlan({
    name: '四分化',
    splitCount: 4,
    sessions: [
      {
        name: '第 1 练',
        exercises: [
          { id: 'pe1', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } },
        ],
      },
      { name: '第 2 练', exercises: [{ id: 'pe2', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 3 练', exercises: [{ id: 'pe3', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '第 4 练', exercises: [{ id: 'pe4', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
    ],
  });
  return { plan };
}
