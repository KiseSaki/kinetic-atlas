import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById } from '@/data';
import {
  computeExerciseSummary,
  createInitialSets,
  formatDuration,
  normalizeExerciseSets,
  recallLastSets,
  totalRestSeconds,
} from '@/services/training-cycle-service';
import { useUserStore } from '@/stores/user-store';
import type { WorkoutSet } from '@/types/training';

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

function startDraft() {
  const { plan } = makePlan();
  useUserStore.getState().activatePlan(plan.id);
  useUserStore.getState().startWorkout(plan.id);
  return plan;
}

describe('逐组数据纯函数', () => {
  it('按目标组数生成初始组行，所有行均带入目标次数', () => {
    const sets = createInitialSets({ prescription: { sets: 3, repMin: 8, repMax: 12 } });
    expect(sets).toHaveLength(3);
    expect(sets[0]).toMatchObject({ type: 'working', reps: 8 });
    expect(sets[1]).toMatchObject({ type: 'working', reps: 8 });
    expect(sets[2]).toMatchObject({ type: 'working', reps: 8 });
  });

  it('计时动作初始组行标记为计时并带目标时长', () => {
    const sets = createInitialSets({ prescription: { sets: 2, durationSeconds: 30 } });
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ type: 'timed', durationSeconds: 30 });
    expect(sets[0]!.reps).toBeUndefined();
  });

  it('带出上次同动作记录且返回可修改的副本', () => {
    const previous: WorkoutSet[] = [
      { id: 'a', type: 'working', reps: 10, weightKg: 20 },
      { id: 'b', type: 'working', reps: 8, weightKg: 22 },
    ];
    const recalled = recallLastSets({ sets: previous }, 3, [{ id: 'x', type: 'working', reps: 8 }]);
    expect(recalled).toHaveLength(3);
    expect(recalled[0]).toMatchObject({ reps: 10, weightKg: 20 });
    expect(recalled[1]).toMatchObject({ reps: 8, weightKg: 22 });
    // 第三行超出上次组数时复用最后一行作为参考
    expect(recalled[2]).toMatchObject({ reps: 8, weightKg: 22 });
    expect(recalled[0]!.id).not.toBe(previous[0]!.id);
  });

  it('无上次记录时回退到初始组行', () => {
    const fallback = createInitialSets({ prescription: { sets: 3, repMin: 8, repMax: 12 } });
    const recalled = recallLastSets(undefined, 3, fallback);
    expect(recalled).toHaveLength(3);
    expect(recalled[0]).toMatchObject({ reps: 8 });
    expect(recalled[1]).toMatchObject({ reps: 8 });
    expect(recalled[2]).toMatchObject({ reps: 8 });
  });

  it('聚合字段只统计正式与递减组，重量取最大，次数取最重组对应次数', () => {
    const exercise = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      sets: [
        { id: 'a', type: 'warmup' as const, reps: 15, weightKg: 10 },
        { id: 'b', type: 'working' as const, reps: 10, weightKg: 40 },
        { id: 'c', type: 'working' as const, reps: 8, weightKg: 45 },
        { id: 'd', type: 'drop' as const, reps: 12, weightKg: 30 },
        { id: 'e', type: 'timed' as const, durationSeconds: 30 },
      ],
    };
    const summary = computeExerciseSummary(exercise);
    expect(summary.actualSets).toBe(3);
    expect(summary.actualWeightKg).toBe(45);
    // 最重的一组（45kg）对应 8 次
    expect(summary.actualReps).toBe(8);
  });

  it('旧动作无逐组记录时回填初始组行并回算聚合', () => {
    const legacy = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      actualSets: 3,
      actualReps: 10,
      actualWeightKg: 40,
    };
    const normalized = normalizeExerciseSets(legacy, { prescription: { sets: 3, repMin: 8, repMax: 12 } });
    expect(normalized.sets).toHaveLength(3);
    expect(normalized.sets![0]).toMatchObject({ type: 'working', reps: 8 });
    expect(normalized.actualSets).toBe(3);
  });

  it('有逐组记录时回算聚合字段覆盖旧聚合', () => {
    const withSets = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      actualSets: 9,
      actualReps: 99,
      actualWeightKg: 999,
      sets: [{ id: 'a', type: 'working' as const, reps: 10, weightKg: 40 }],
    };
    const normalized = normalizeExerciseSets(withSets);
    expect(normalized.actualSets).toBe(1);
    expect(normalized.actualReps).toBe(10);
    expect(normalized.actualWeightKg).toBe(40);
  });

  it('休息秒数与时长格式化', () => {
    expect(totalRestSeconds(60, '2026-08-05T10:00:00.000Z', '2026-08-05T10:00:30.000Z')).toBe(90);
    expect(totalRestSeconds(60, null, '2026-08-05T10:00:30.000Z')).toBe(60);
    expect(formatDuration(75)).toBe('1 分 15 秒');
    expect(formatDuration(3661)).toBe('1 时 1 分');
    expect(formatDuration(20)).toBe('20 秒');
  });
});

describe('逐组打卡闭环', () => {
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
      workoutSkips: [],
      workoutRestStartedAt: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('开始训练后每动作生成逐组行并支持修改', () => {
    const plan = startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const first = draft.exercises[0]!;
    expect(first.sets).toHaveLength(3);
    expect(first.sets![0]).toMatchObject({ type: 'working', reps: 8 });

    useUserStore.getState().updateWorkoutSet(first.planExerciseId, first.sets![0]!.id, { reps: 10, weightKg: 40 });
    useUserStore.getState().updateWorkoutSet(first.planExerciseId, first.sets![1]!.id, { reps: 8, weightKg: 42.5 });
    const updated = useUserStore.getState().activeWorkout!.exercises[0]!;
    expect(updated.sets![0]).toMatchObject({ reps: 10, weightKg: 40 });
    // 聚合字段同步回算：3 行正式组均计入组数，次数取最重组（42.5kg）对应的 8 次
    expect(updated.actualSets).toBe(3);
    expect(updated.actualWeightKg).toBe(42.5);
    expect(updated.actualReps).toBe(8);
    expect(plan.currentSessionIndex).toBe(0);
  });

  it('可以新增与删除逐组行', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const first = draft.exercises[0]!;
    useUserStore.getState().addWorkoutSet(first.planExerciseId, 'drop');
    useUserStore.getState().addWorkoutSet(first.planExerciseId, 'warmup');
    let sets = useUserStore.getState().activeWorkout!.exercises[0]!.sets!;
    expect(sets.map((set) => set.type)).toEqual(['working', 'working', 'working', 'drop', 'warmup']);

    useUserStore.getState().removeWorkoutSet(first.planExerciseId, sets[3]!.id);
    sets = useUserStore.getState().activeWorkout!.exercises[0]!.sets!;
    expect(sets).toHaveLength(4);
    expect(sets.some((set) => set.type === 'drop')).toBe(false);
  });

  it('计时动作添加计时组并支持时长', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const second = draft.exercises[1]!;
    useUserStore.getState().addWorkoutSet(second.planExerciseId, 'timed');
    const sets = useUserStore.getState().activeWorkout!.exercises[1]!.sets!;
    const timed = sets[sets.length - 1]!;
    expect(timed.type).toBe('timed');
    useUserStore.getState().updateWorkoutSet(second.planExerciseId, timed.id, { durationSeconds: 45 });
    expect(useUserStore.getState().activeWorkout!.exercises[1]!.sets![sets.length - 1]).toMatchObject({ durationSeconds: 45 });
  });

  it('完成打卡后日志保存逐组数据与累计休息秒数', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-05T10:00:00.000Z'));
    const plan = startDraft();
    vi.setSystemTime(new Date('2026-08-05T10:00:45.000Z'));
    useUserStore.getState().startRestTimer();
    vi.setSystemTime(new Date('2026-08-05T10:01:30.000Z'));
    useUserStore.getState().stopRestTimer();
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();

    const log = useUserStore.getState().workoutLogs[0]!;
    expect(log.exercises[0]!.sets).toHaveLength(3);
    expect(log.exercises[0]!.actualSets).toBe(3);
    expect(log.restSeconds).toBe(45);
    expect(useUserStore.getState().plans[0]!.currentSessionIndex).toBe(1);
    expect(plan.cycleNumber).toBe(1);
  });

  it('勾选完成后可重复逐组编辑且不产生重复日志', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    const first = draft.exercises[0]!;
    useUserStore.getState().updateWorkoutExercise(first.planExerciseId, { completed: true });
    useUserStore.getState().completeWorkout();
    expect(useUserStore.getState().workoutLogs).toHaveLength(1);
  });

  it('开始下一练时带出上一次同动作记录', () => {
    startDraft();
    const draft = useUserStore.getState().activeWorkout!;
    for (const item of draft.exercises) {
      for (const set of item.sets ?? []) {
        if (set.type === 'working') {
          useUserStore.getState().updateWorkoutSet(item.planExerciseId, set.id, { reps: 10, weightKg: 50 });
        }
      }
      useUserStore.getState().updateWorkoutExercise(item.planExerciseId, { completed: true });
    }
    useUserStore.getState().completeWorkout();

    // 进入第 2 练（动作 bench），草稿应带出上次的逐组重量
    useUserStore.getState().startWorkout(useUserStore.getState().plans[0]!.id);
    const nextDraft = useUserStore.getState().activeWorkout!;
    const bench = nextDraft.exercises.find((item) => item.exerciseId === '0025')!;
    expect(bench.sets![0]).toMatchObject({ weightKg: 50 });
  });
});
