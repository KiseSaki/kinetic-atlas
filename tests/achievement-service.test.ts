import { describe, expect, it } from 'vitest';
import { checkAchievements, computeAchievementMetrics, longestStreakOf } from '@/services/achievement-service';
import type { WorkoutLog, WorkoutSet } from '@/types/training';

function workingSet(weightKg: number): WorkoutSet {
  return { id: 's1', type: 'working', reps: 10, weightKg };
}

function makeLogs(count: number, options: { localDates?: string[]; completedCycles?: boolean[]; exercises?: WorkoutLog['exercises'] } = {}): WorkoutLog[] {
  return Array.from({ length: count }, (_, index) => {
    const localDate = options.localDates?.[index] ?? `2026-08-${(index + 1).toString().padStart(2, '0')}`;
    const completedCycle = options.completedCycles?.[index] ?? false;
    return {
      source: 'plan',
      id: `log-${index}`,
      sourceDraftId: `wd-${index}`,
      planId: 'plan-1',
      planNameSnapshot: '四分化',
      planSessionId: 's1',
      sessionNameSnapshot: '第 1 练',
      sessionOrderSnapshot: 0,
      cycleNumber: 1,
      localDate,
      startedAt: `${localDate}T10:00:00.000Z`,
      completedAt: `${localDate}T11:00:00.000Z`,
      exercises: options.exercises ?? [{ planExerciseId: 'pe1', exerciseId: '0025', chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press', completed: true, sets: [workingSet(50)] }],
      completedCycle,
    };
  });
}

describe('成就指标重算', () => {
  it('首次打卡解锁第一成就', () => {
    const logs = makeLogs(1);
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' });
    expect(unlocked.map((item) => item.id)).toEqual(['first-workout']);
  });

  it('累计 10 次打卡解锁十次成就', () => {
    const logs = makeLogs(10);
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' });
    const ids = unlocked.map((item) => item.id);
    expect(ids).toContain('first-workout');
    expect(ids).toContain('workouts-10');
    expect(ids).not.toContain('workouts-100');
  });

  it('已解锁成就不会重复返回', () => {
    const logs = makeLogs(10);
    const first = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' });
    const second = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' }, first);
    expect(second).toEqual([]);
  });

  it('完成周期次数统计周期成就', () => {
    const logs = makeLogs(6, { completedCycles: [true, true, true, true, true, false] });
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' });
    const ids = unlocked.map((item) => item.id);
    expect(ids).toContain('cycles-1');
    expect(ids).toContain('cycles-5');
    expect(ids).not.toContain('cycles-20');
  });

  it('历史最长连续天数达到阈值解锁连续成就', () => {
    // 8 天连续，应解锁连续一周但不到连续一月
    const dates = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05', '2026-07-06', '2026-07-07', '2026-07-08'];
    const logs = makeLogs(8, { localDates: dates });
    expect(longestStreakOf(logs)).toBe(8);
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-07-09' });
    const ids = unlocked.map((item) => item.id);
    expect(ids).toContain('streak-7');
    expect(ids).not.toContain('streak-30');
  });

  it('30 天连续解锁连续一月成就', () => {
    const start = new Date(2026, 6, 1);
    const dates = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const month = (date.getMonth() + 1).toString().padStart(2, '0');
      const day = date.getDate().toString().padStart(2, '0');
      return `${date.getFullYear()}-${month}-${day}`;
    });
    const logs = makeLogs(31, { localDates: dates });
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-01' });
    expect(unlocked.map((item) => item.id)).toContain('streak-30');
  });

  it('不同动作数量与容量分别触发对应成就', () => {
    const exercises = Array.from({ length: 100 }, (_, index) => ({
      planExerciseId: `pe${index}`,
      exerciseId: `ex-${index.toString().padStart(4, '0')}`,
      chineseNameSnapshot: `动作${index}`,
      englishNameSnapshot: `Exercise ${index}`,
      completed: true,
      sets: [workingSet(100)],
    }));
    // 单条日志包含 100 个不同动作，容量 = 100 × 10 × 100 = 100000
    const logs = [makeLogs(1)[0]!];
    logs[0]!.exercises = exercises;
    const metrics = computeAchievementMetrics(logs);
    expect(metrics.uniqueExercises).toBe(100);
    expect(metrics.totalVolumeKg).toBeGreaterThanOrEqual(10000);
    const unlocked = checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' });
    const ids = unlocked.map((item) => item.id);
    expect(ids).toContain('exercises-100');
    expect(ids).toContain('volume-10k');
  });

  it('未勾选的动作不参与动作数与容量统计', () => {
    const logs = makeLogs(1);
    logs[0]!.exercises = [
      { planExerciseId: 'pe1', exerciseId: 'ex-1', chineseNameSnapshot: 'A', englishNameSnapshot: 'A', completed: false, sets: [workingSet(100)] },
    ];
    const metrics = computeAchievementMetrics(logs);
    expect(metrics.uniqueExercises).toBe(0);
    expect(metrics.totalVolumeKg).toBeNull();
  });

  it('热身、计时以及旧汇总都不产生负重容量成就', () => {
    const logs = makeLogs(1);
    const exercise = logs[0]!.exercises[0]!;
    logs[0]!.exercises = [
      { ...exercise, sets: [{ id: 's1', type: 'timed', durationSeconds: 60 }, { id: 's2', type: 'warmup', reps: 8, weightKg: 50 }] },
      { planExerciseId: 'pe-summary', exerciseId: '0032', chineseNameSnapshot: '深蹲', englishNameSnapshot: 'Squat', completed: true, actualSets: 9, actualReps: 200, actualWeightKg: 90 },
    ];
    const metrics = computeAchievementMetrics(logs);
    expect(metrics.uniqueExercises).toBe(2);
    expect(metrics.totalVolumeKg).toBeNull();
    expect(checkAchievements({ workoutLogs: logs, workoutSkips: [], todayKey: '2026-08-06' }).map(({ id }) => id)).not.toContain('volume-10k');
  });
});
