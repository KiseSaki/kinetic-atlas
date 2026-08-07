import { describe, expect, it } from 'vitest';
import {
  computeCurrentStreak,
  computeCycleStats,
  computeExerciseFrequency,
  computeTrainingVolume,
  computeVolumeTrend,
  countWorkoutFrequency,
} from '@/services/statistics-service';
import type { WorkoutExerciseResult, WorkoutLog } from '@/types/training';

function makeLog(partial: Partial<WorkoutLog> & Pick<WorkoutLog, 'localDate'>): WorkoutLog {
  return {
    id: `log-${partial.localDate}-${Math.random()}`,
    sourceDraftId: `wd-${partial.localDate}`,
    planId: 'plan-1',
    planNameSnapshot: '四分化',
    planSessionId: 's1',
    sessionNameSnapshot: '第 1 练',
    sessionOrderSnapshot: 0,
    cycleNumber: 1,
    startedAt: `${partial.localDate}T10:00:00.000Z`,
    completedAt: `${partial.localDate}T11:00:00.000Z`,
    exercises: [],
    completedCycle: false,
    ...partial,
  };
}

function makeBench(overrides?: Partial<WorkoutExerciseResult>): WorkoutExerciseResult {
  return {
    planExerciseId: 'pe1',
    exerciseId: '0025',
    chineseNameSnapshot: '杠铃卧推',
    englishNameSnapshot: 'Bench Press',
    completed: true,
    sets: [
      { id: 'a', type: 'working', reps: 10, weightKg: 40 },
      { id: 'b', type: 'working', reps: 8, weightKg: 45 },
    ],
    ...overrides,
  };
}

// 固定“今天”为 2026-08-05（周三），便于周/季度边界断言
const NOW = new Date(2026, 7, 5, 12, 0, 0);

describe('训练次数统计', () => {
  it('正确计算本周、本月、本季与总训练次数', () => {
    const logs = [
      makeLog({ localDate: '2026-08-03' }), // 本周一
      makeLog({ localDate: '2026-08-05' }), // 今天
      makeLog({ localDate: '2026-08-01' }), // 本月
      makeLog({ localDate: '2026-07-20' }), // 本季度（7-9 月）
      makeLog({ localDate: '2026-05-01' }), // 上季度，不计入
    ];
    const stats = countWorkoutFrequency(logs, NOW);
    expect(stats.week).toBe(2);
    expect(stats.month).toBe(3);
    expect(stats.quarter).toBe(4);
    expect(stats.total).toBe(5);
  });

  it('本周日（8 月 9 日）仍计入本周，不与下周一混为一周', () => {
    const logs = [makeLog({ localDate: '2026-08-09' })];
    expect(countWorkoutFrequency(logs, NOW).week).toBe(1);
  });

  it('季度按自然季度 1-3/4-6/7-9/10-12 划分', () => {
    const logs = [makeLog({ localDate: '2026-06-30' }), makeLog({ localDate: '2026-07-01' })];
    expect(countWorkoutFrequency(logs, NOW).quarter).toBe(1); // 仅 7 月 1 日属于 Q3
  });
});

describe('周期统计', () => {
  it('统计周期完成数与平均耗时', () => {
    const logs = [
      makeLog({ localDate: '2026-07-01', completedCycle: true, completedAt: '2026-07-01T11:00:00.000Z' }),
      makeLog({ localDate: '2026-07-04', completedCycle: false, completedAt: '2026-07-04T11:00:00.000Z' }),
      makeLog({ localDate: '2026-07-07', completedCycle: true, completedAt: '2026-07-07T11:00:00.000Z' }),
      makeLog({ localDate: '2026-07-10', completedCycle: false, completedAt: '2026-07-10T11:00:00.000Z' }),
      makeLog({ localDate: '2026-07-12', completedCycle: true, completedAt: '2026-07-12T11:00:00.000Z' }),
    ];
    const stats = computeCycleStats(logs);
    expect(stats.completedCycles).toBe(3);
    // 两个完整周期间隔分别为 6 天与 5 天，平均 5.5 天
    expect(stats.averageDaysPerCycle).toBe(5.5);
  });

  it('不足两个完成周期的平均耗时为 null', () => {
    expect(computeCycleStats([makeLog({ localDate: '2026-07-01', completedCycle: true })]).averageDaysPerCycle).toBeNull();
    expect(computeCycleStats([]).completedCycles).toBe(0);
  });
});

describe('动作频率与容量统计', () => {
  it('动作训练频率按训练次数降序且同一动作同日志只计一次', () => {
    const logs = [
      makeLog({ localDate: '2026-08-01', exercises: [makeBench(), makeBench()] }), // 同动作重复出现只计 1 次
      makeLog({ localDate: '2026-08-03', exercises: [makeBench(), { ...makeBench(), exerciseId: '0032', chineseNameSnapshot: '杠铃深蹲' }] }),
    ];
    const frequency = computeExerciseFrequency(logs);
    expect(frequency[0]).toMatchObject({ exerciseId: '0025', name: '杠铃卧推', workouts: 2 });
    expect(frequency[1]).toMatchObject({ exerciseId: '0032', workouts: 1 });
  });

  it('总组数与容量只统计完成动作，容量 = 重量 × 次数之和', () => {
    const logs = [
      makeLog({ localDate: '2026-08-01', exercises: [makeBench()] }),
      makeLog({ localDate: '2026-08-03', exercises: [{ ...makeBench(), completed: false }] }),
    ];
    const volume = computeTrainingVolume(logs);
    expect(volume.totalSets).toBe(2);
    expect(volume.totalVolumeKg).toBe(40 * 10 + 45 * 8);
  });

  it('无逐组数据的旧日志回退到动作级组数', () => {
    const legacyExercise: WorkoutExerciseResult = {
      planExerciseId: 'pe1',
      exerciseId: '0025',
      chineseNameSnapshot: '杠铃卧推',
      englishNameSnapshot: 'Bench Press',
      completed: true,
      actualSets: 4,
      actualReps: 10,
      actualWeightKg: 40,
    };
    const volume = computeTrainingVolume([makeLog({ localDate: '2026-08-01', exercises: [legacyExercise] })]);
    expect(volume.totalSets).toBe(4);
    // 无逐组重量数据，容量为 0
    expect(volume.totalVolumeKg).toBe(0);
  });
});

describe('容量趋势', () => {
  it('近 4 周趋势从本周向前聚合，无记录周返回 0', () => {
    const logs = [
      makeLog({ localDate: '2026-07-13', exercises: [makeBench()] }), // 4 周前
      makeLog({ localDate: '2026-07-20', exercises: [makeBench()] }), // 3 周前
      makeLog({ localDate: '2026-08-05', exercises: [makeBench()] }), // 本周
    ];
    const trend = computeVolumeTrend(logs, NOW, 4);
    expect(trend).toHaveLength(4);
    expect(trend[0]!.totalSets).toBe(2);
    expect(trend[1]!.totalSets).toBe(2);
    expect(trend[2]!.totalSets).toBe(0);
    expect(trend[3]!.totalSets).toBe(2);
    expect(trend[3]!.totalVolumeKg).toBe(40 * 10 + 45 * 8);
  });
});

describe('连续训练轻量反馈', () => {
  it('今天与昨天连成 streak', () => {
    const logs = [makeLog({ localDate: '2026-08-05' }), makeLog({ localDate: '2026-08-04' }), makeLog({ localDate: '2026-08-03' })];
    expect(computeCurrentStreak(logs, '2026-08-05')).toBe(3);
  });

  it('昨天开始也算连续，今天缺练从昨天起算', () => {
    const logs = [makeLog({ localDate: '2026-08-04' }), makeLog({ localDate: '2026-08-03' })];
    expect(computeCurrentStreak(logs, '2026-08-05')).toBe(2);
  });

  it('今天和昨天都没训练则 streak 为 0', () => {
    const logs = [makeLog({ localDate: '2026-08-02' })];
    expect(computeCurrentStreak(logs, '2026-08-05')).toBe(0);
  });
});
