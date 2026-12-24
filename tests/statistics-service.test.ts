import { describe, expect, it } from 'vitest';
import { toLocalDateKey } from '@/services/calendar-service';
import {
  computeCurrentStreak,
  computeCycleStats,
  computeExerciseFrequency,
  computeTrainingVolume,
  computeVolumeTrend,
  countWorkoutFrequency,
  readWorkoutExerciseSession,
  trainingLogsForDate,
  trainingProgressOverview,
  trainingWindowComparison,
} from '@/services/statistics-service';
import { readRecordedExercise, summarizeWorkoutLog } from '@/services/training-cycle-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { FreeWorkoutLog, PlanWorkoutLog, WorkoutExerciseResult } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

function makeLog(partial: Partial<PlanWorkoutLog> & Pick<PlanWorkoutLog, 'localDate'>): PlanWorkoutLog {
  return {
    source: 'plan',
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

  it('周日仍计入本周，截止今天，不计次日的记录', () => {
    const logs = [makeLog({ localDate: '2026-08-09' }), makeLog({ localDate: '2026-08-10' })];
    expect(countWorkoutFrequency(logs, new Date(2026, 7, 9, 12)).week).toBe(1);
    expect(countWorkoutFrequency(logs, NOW).week).toBe(0);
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

  it('无逐组数据的旧日志回退到动作级组数，容量未知且不补建组行', () => {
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
    expect(volume.totalVolumeKg).toBeNull();
    expect(readRecordedExercise(legacyExercise)).toEqual({
      sets: [], summary: { actualSets: 4, actualReps: 10, actualWeightKg: 40 }, totalSets: 4, volumeKg: null, volumeComplete: false,
      groupCountsKnown: true, timedSeconds: 0,
    });
    const legacyWithEmptyRows = { ...legacyExercise, sets: [] };
    expect(readRecordedExercise(legacyWithEmptyRows)).toMatchObject({ sets: [], totalSets: 4, volumeKg: null });
    expect(computeTrainingVolume([makeLog({ localDate: '2026-08-05', exercises: [legacyWithEmptyRows] })])).toEqual({ totalSets: 4, totalVolumeKg: null });
  });

  it('历史只显示已完成动作的组行，热身与计时仍是记录但没有有效组', () => {
    const partial = makePartialWorkoutLog();
    expect(readRecordedExercise(partial.exercises[0]!)?.sets).toHaveLength(4);
    expect(readRecordedExercise(partial.exercises[1]!)).toBeNull();
    expect(readRecordedExercise(partial.exercises[2]!)).toBeNull();
    const warmup = { id: 'warmup', type: 'warmup' as const, reps: 10, weightKg: 20 };
    const timed = { id: 'timed', type: 'timed' as const, durationSeconds: 45 };
    const light = makeBench({ sets: [warmup, timed], actualSets: 99 });
    const log = makeLog({ localDate: '2026-08-05', exercises: [light] });
    expect(summarizeWorkoutLog(log)).toEqual({ exerciseCount: 1, totalSets: 0, totalVolumeKg: null });
    expect(readRecordedExercise(light)).toEqual({
      sets: [warmup, timed], summary: {}, totalSets: 0, groupCountsKnown: true, timedSeconds: 45, volumeKg: null, volumeComplete: true,
    });

    light.sets!.push({ id: 'work', type: 'working', reps: 8, weightKg: 60 }, { id: 'drop', type: 'drop', reps: 6, weightKg: 40 });
    expect(computeTrainingVolume([log])).toEqual({ totalSets: 2, totalVolumeKg: 720 });
    expect(computeVolumeTrend([log], NOW, 1)[0]).toMatchObject({ totalSets: 2, totalVolumeKg: 720 });
  });

  it('明确零重量与缺少重量不同，容量在汇总后舍入', () => {
    const logFor = (weightKg?: number) => makeLog({ localDate: '2026-08-05', exercises: [makeBench({
      sets: [{ id: 'a', type: 'working', reps: 1, ...(weightKg === undefined ? {} : { weightKg }) }],
    })] });
    expect(computeTrainingVolume([logFor(0)])).toEqual({ totalSets: 1, totalVolumeKg: 0 });
    expect(computeTrainingVolume([logFor()])).toEqual({ totalSets: 1, totalVolumeKg: null });
    expect(computeTrainingVolume([logFor(-10), logFor(Infinity)])).toEqual({ totalSets: 2, totalVolumeKg: null });
    const fractional = [logFor(0.04), logFor(0.04)];
    expect(computeTrainingVolume(fractional).totalVolumeKg).toBe(0.1);
    expect(computeVolumeTrend(fractional, NOW, 1)[0]?.totalVolumeKg).toBe(0.1);
  });

  it('明确以一侧结束时，未做的一侧不影响容量完整性', () => {
    const exercise = makeBench({ setModel: 'confirmed', sets: [{
      id: 'left-only', type: 'working', confirmedAt: '2026-08-05T10:00:00Z',
      split: { left: { confirmed: true, reps: 8, weightKg: 10 }, right: {}, endedWith: 'left' },
    }] });
    expect(readRecordedExercise(exercise)).toMatchObject({ totalSets: 1, volumeKg: 80, volumeComplete: true });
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

describe('数据中心概览', () => {
  it('无日志只有开始状态，首次有真实摘要但不绘制趋势', () => {
    expect(trainingProgressOverview([], NOW)).toEqual({ kind: 'empty' });
    const first = makeLog({ localDate: '2026-08-05', exercises: [makeBench()] });
    expect(trainingProgressOverview([first], NOW)).toMatchObject({
      kind: 'recorded',
      frequency: { week: 1, month: 1, quarter: 1, total: 1 },
      volume: { totalSets: 2, totalVolumeKg: 760 },
      frequentExercises: [{ exerciseId: '0025', workouts: 1 }],
      history: [first],
      trend: [],
    });
  });

  it('多条日志保留真实顺序，计时周的零组与空周不同', () => {
    const earlier = makeLog({ localDate: '2026-05-01', exercises: [makeBench()], completedCycle: true });
    const timed = makeLog({ localDate: '2026-08-05', exercises: [makeBench({ sets: [{ id: 'timed', type: 'timed', durationSeconds: 45 }] })] });
    const timedTrend = trainingProgressOverview([earlier, timed], NOW);
    expect(timedTrend).toMatchObject({
      kind: 'recorded',
      cycle: { completedCycles: 1 },
      history: [timed, earlier],
    });
    if (timedTrend.kind !== 'recorded') return;
    expect(timedTrend.trend.at(-1)).toMatchObject({ totalSets: 0, logCount: 1 });
    expect(timedTrend.trend.at(-2)).toMatchObject({ totalSets: 0, logCount: 0 });
    const current = makeLog({ localDate: '2026-08-04', exercises: [makeBench()] });
    const result = trainingProgressOverview([earlier, current, timed], NOW);
    expect(result.kind).toBe('recorded');
    if (result.kind !== 'recorded') return;
    expect(result.trend).toHaveLength(8);
    expect(result.trend.at(-1)?.totalSets).toBe(2);
  });
});

describe('自然窗口与日期下钻', () => {
  it('本地午夜后进新日期，闰年 3 月的前一等长窗口包含 2 月 29 日', () => {
    const beforeMidnight = toLocalDateKey(new Date(2024, 1, 29, 23, 59));
    const afterMidnight = toLocalDateKey(new Date(2024, 2, 1, 0, 1));
    expect([beforeMidnight, afterMidnight]).toEqual(['2024-02-29', '2024-03-01']);
    const old = makeLog({ localDate: beforeMidnight });
    const next = makeLog({ localDate: afterMidnight });
    const { current, previous, changes } = trainingWindowComparison([old, next], 'month', '2024-03-02');
    expect(current).toMatchObject({ startDate: '2024-03-01', endDate: '2024-03-02', logCount: 1 });
    expect(previous).toMatchObject({ startDate: '2024-02-28', endDate: '2024-02-29', logCount: 1 });
    expect(current.days.map(({ localDate, logCount }) => [localDate, logCount])).toEqual([['2024-03-01', 1], ['2024-03-02', 0]]);
    expect(previous.days.map(({ localDate, logCount }) => [localDate, logCount])).toEqual([['2024-02-28', 0], ['2024-02-29', 1]]);
    expect(changes).toEqual({ logCount: 0 });
  });

  it('跨年按自然季度和日期比较，计划才计完成周期，空档与无样本不补增长值', () => {
    const old = makeLog({ localDate: '2025-12-31', completedCycle: true });
    const complete = makeLog({ localDate: '2026-01-01', completedCycle: true });
    const other = makeLog({ localDate: '2026-01-02', completedCycle: true });
    const future = makeLog({ localDate: '2026-01-03', completedCycle: true });
    const free: FreeWorkoutLog = { source: 'free', id: 'free', sourceDraftId: 'free-draft', localDate: '2026-01-02', startedAt: '2026-01-02T06:00:00Z', completedAt: '2026-01-02T07:00:00Z', exercises: [] };
    const all = [old, free, complete, other, future];
    const { current, previous, changes } = trainingWindowComparison(all, 'quarter', '2026-01-02');
    expect(current).toMatchObject({ startDate: '2026-01-01', endDate: '2026-01-02', logCount: 3, completedCycles: 2 });
    expect(previous).toMatchObject({ startDate: '2025-12-30', endDate: '2025-12-31', logCount: 1, completedCycles: 1 });
    expect(changes).toEqual({ logCount: 200, completedCycles: 100 });
    expect(trainingWindowComparison([complete], 'quarter', '2026-01-02').changes).toEqual({});
    expect(trainingWindowComparison([old], 'quarter', '2026-01-02').changes).toEqual({});
  });

  it('夏令时当地日保留且同日两场均下钻，计时和热身不加负重容量', () => {
    const saturday = makeLog({ id: 'sat', localDate: '2024-03-09', completedAt: '2024-03-09T23:59:00-05:00' });
    const night = makeLog({
      id: 'night', localDate: '2024-03-10', completedAt: '2024-03-10T00:01:00-05:00',
      exercises: [makeBench({ sets: [{ id: 'hold', type: 'timed', durationSeconds: 30 }] })],
    });
    const morning = makeLog({
      id: 'after-clock-change', localDate: '2024-03-10', completedAt: '2024-03-10T03:01:00-04:00',
      exercises: [makeBench({ sets: [{ id: 'warmup', type: 'warmup', reps: 10, weightKg: 50 }] })],
    });
    const logs = [morning, saturday, night];
    const result = trainingWindowComparison(logs, 'week', '2024-03-10');
    expect(result.current).toMatchObject({ startDate: '2024-03-04', endDate: '2024-03-10', totalSets: 0, logCount: 3, totalVolumeKg: null });
    expect(result.previous).toMatchObject({ startDate: '2024-02-26', endDate: '2024-03-03', logCount: 0 });
    expect(result.previous.days.some(({ localDate }) => localDate === '2024-02-29')).toBe(true);
    expect(result.current.days.at(-1)).toMatchObject({ localDate: '2024-03-10', logCount: 2 });
    expect(computeCurrentStreak(logs, '2024-03-10')).toBe(2);
    expect(trainingLogsForDate(logs, '2024-03-10').map(({ id }) => id)).toEqual(['after-clock-change', 'night']);
    expect(trainingLogsForDate(logs, '2024-03-10', morning.id).map(({ id }) => id)).toEqual(['night']);
  });

  it('明确零容量保留，空周无记录，周截止今天且避免逐日舍入累积误差', () => {
    const januaryZero = makeLog({ localDate: '2026-01-31', exercises: [makeBench({ sets: [{ id: 'zero', type: 'working', reps: 1, weightKg: 0 }] })] });
    const februaryWeighted = makeLog({ localDate: '2026-02-01', exercises: [makeBench()] });
    const compare = trainingWindowComparison([januaryZero, februaryWeighted], 'month', '2026-02-01');
    expect(compare.previous).toMatchObject({ totalVolumeKg: 0, volumeComplete: true });
    expect(compare.current.totalVolumeKg).toBe(760);
    expect(compare.changes.totalVolumeKg).toBeUndefined();

    const fractional = [
      makeLog({ localDate: '2026-08-03', exercises: [makeBench({ sets: [{ id: 'tiny', type: 'working', reps: 1, weightKg: 0.04 }] })] }),
      makeLog({ localDate: '2026-08-04', exercises: [makeBench({ sets: [{ id: 'tiny', type: 'working', reps: 1, weightKg: 0.04 }] })] }),
      makeLog({ localDate: '2026-08-06', exercises: [makeBench()] }),
    ];
    const [empty, partialWeek] = computeVolumeTrend(fractional, NOW, 2);
    expect(empty).toMatchObject({ logCount: 0, totalSets: 0, totalVolumeKg: null });
    expect(partialWeek).toMatchObject({ weekKey: '2026-08-03', endDate: '2026-08-05', logCount: 2, totalSets: 2, totalVolumeKg: 0.1 });
    expect(partialWeek?.days.map((day) => day.totalVolumeKg)).toEqual([0, 0, null]);
  });

  it.each(['week', 'month', 'quarter'] as const)('%s 仅在组数完整时比较。未知与真实计时零组分别处理', (range) => {
    const today = '2026-08-05';
    const previousDate = { week: '2026-08-02', month: '2026-07-31', quarter: '2026-06-30' }[range];
    const previous = makeLog({ localDate: previousDate, exercises: [makeBench()] });
    const unknown = makeBench({ sets: [], actualReps: 10 });
    const noCount = makeLog({ localDate: today, exercises: [unknown] });
    const incomplete = trainingWindowComparison([previous, noCount], range, today);
    expect(incomplete.previous).toMatchObject({ totalSets: 2, groupCountsKnown: true });
    expect(incomplete.current).toMatchObject({ totalSets: 0, groupCountsKnown: false, hasKnownGroupCount: false });
    expect(incomplete.changes).toEqual({ logCount: 0 });
    const timed = makeBench({ exerciseId: '0032', sets: [{ id: 'timer', type: 'timed', durationSeconds: 70 }] });
    const timeLog = makeLog({ localDate: today, exercises: [timed] });
    const measured = trainingWindowComparison([previous, timeLog], range, today);
    expect(measured.current).toMatchObject({ timedSeconds: 70, totalSets: 0, groupCountsKnown: true, hasKnownGroupCount: true });
    expect(measured.changes).toEqual({ logCount: 0, totalSets: -100 });
    const mixed = trainingWindowComparison([previous, noCount, timeLog], range, today);
    expect(mixed.current.days.at(-1)).toMatchObject({
      logCount: 2, groupCountsKnown: false, hasKnownGroupCount: true, totalSets: 0, timedSeconds: 70,
    });
    expect(mixed.changes).toEqual({ logCount: 100 });
    const missingPrior = trainingWindowComparison([previous, { ...noCount, localDate: previousDate }, timeLog], range, today);
    expect(missingPrior.previous).toMatchObject({ totalSets: 2, groupCountsKnown: false, hasKnownGroupCount: true });
    expect(missingPrior.changes.totalSets).toBeUndefined();
  });

  it('同一动作混合旧汇总与逐组实做时，明细、总览和八周趋势保留相同小计', () => {
    const mixed = makeLog({ localDate: '2026-08-05', exercises: [
      makeBench(), makeBench({ sets: [] }), makeBench({ setModel: 'confirmed', sets: [
        { id: 'timer', type: 'timed', confirmedAt: '2026-08-05T10:00:00Z', durationSeconds: 45 },
        { id: 'waiting', type: 'timed', durationSeconds: 999 },
      ] }),
    ] });
    const subtotal = { groupCountsKnown: false, totalSets: 2, totalVolumeKg: 760, timedSeconds: 45, volumeComplete: false };
    expect(readWorkoutExerciseSession(mixed, '0025')).toMatchObject(subtotal);
    const overview = trainingProgressOverview([mixed, makeLog({ localDate: '2026-08-04' })], NOW);
    if (overview.kind !== 'recorded') throw new Error('预期有训练记录');
    expect(overview.volume).toMatchObject({ ...subtotal, hasKnownGroupCount: true });
    expect(overview.trend).toHaveLength(8);
    expect(overview.trend.at(-1)).toMatchObject({ ...subtotal, hasKnownGroupCount: true });
    expect(overview.trend.at(-1)?.days.at(-1)).toMatchObject(subtotal);
    expect(overview.trend[0]).toMatchObject({ logCount: 0, hasKnownGroupCount: false, timedSeconds: 0 });
  });

  it('本周与上期分别列出同日同名同刻的各场和补录，改日后只在新窗口出现', () => {
    const today = '2026-08-05';
    const exercise = makeBench({ sets: [{ id: 'first', type: 'working', reps: 8 }] });
    const a = makeLog({ id: 'a', localDate: today, exercises: [exercise] });
    const b = makeLog({ id: 'b', localDate: today, exercises: [exercise] });
    const manual = { id: 'manual', source: 'manual' as const, entryId: 'entry', recordedAt: a.completedAt, localDate: today, exercises: [exercise] };
    const prior = makeLog({ id: 'prior', localDate: '2026-08-02', exercises: [makeBench({ sets: [{ id: 'zero', type: 'working', weightKg: 0 }] })] });
    const outside = makeLog({ id: 'outside', localDate: '2026-07-30', exercises: [exercise] });
    const logs = [b, outside, manual, prior, a];
    const range = trainingWindowComparison(logs, 'week', today);
    const gaps = range.current.volumeGaps.items;
    expect(gaps.map(({ logId }) => logId)).toEqual(['a', 'b', 'manual']);
    expect(new Set(gaps.map(({ sessionLabel }) => sessionLabel)).size).toBe(3);
    expect(gaps[2]?.sessionLabel).toContain('补录');
    expect(gaps[2]?.sessionLabel).not.toContain('完成');
    expect(gaps[2]?.sessionLabel).not.toContain('当日第');
    const early = { ...a, startedAt: today + 'T08:10:00', completedAt: today + 'T08:50:00' };
    const late = { ...b, startedAt: today + 'T09:10:00', completedAt: today + 'T09:35:00' };
    const manual2 = { ...manual, id: 'manual2', entryId: 'entry2' };
    const ordered = [manual2, early, late, manual];
    const labels = trainingWindowComparison(ordered, 'week', today).current.volumeGaps.items;
    expect(labels.map(({ logId }) => logId)).toEqual(['b', 'a', 'manual', 'manual2']);
    expect(labels[0]?.sessionLabel).toContain('完成 09:35 · 当日第 2 场');
    expect(labels[1]?.sessionLabel).toContain('完成 08:50 · 当日第 1 场');
    expect(labels.slice(2).map(({ sessionLabel }) => sessionLabel)).toEqual(['补录训练 · 编号 1', '补录训练 · 编号 2']);
    const fixed = { ...early, exercises: [makeBench({ sets: [{ id: 'first', type: 'working', reps: 8, weightKg: 10 }] })] };
    const later = { ...late, id: 'c', completedAt: today + 'T12:30:00' };
    const remaining = trainingWindowComparison([fixed, late, later, manual, manual2], 'week', today).current.volumeGaps.items;
    expect(remaining[1]).toEqual(labels[0]);
    expect(range.previous.volumeGaps.items).toMatchObject([{ logId: 'prior', field: 'reps', weightKg: 0 }]);
    const view = resolveWorkoutLogHistory(logs, []).byLog.get(b.id);
    const move = prepareWorkoutLogRevision(view, {
      kind: 'edit', logId: b.id, expectedHeadId: null, changes: { localDate: '2026-08-02' },
    }, 'move-day', b.completedAt);
    if (move.status !== 'ready') throw new Error('预期可以更正日期');
    const changed = trainingWindowComparison(resolveWorkoutLogHistory(logs, [move.revision]).logs, 'week', today);
    expect(changed.current.volumeGaps.items.map(({ logId }) => logId)).toEqual(['a', 'manual']);
    expect(changed.previous.volumeGaps.items.map(({ logId }) => logId).sort()).toEqual(['b', 'prior']);
    expect(b.localDate).toBe(today);
  });

  it('窗口与图表保留已知小计和有效组，补齐缺项后才恢复容量变化', () => {
    const logged = (localDate: string, complete: boolean) => {
      const confirmedAt = `${localDate}T10:00:00Z`;
      return makeLog({ localDate, exercises: [makeBench({ exerciseId: '0340', setModel: 'confirmed', sets: [
        { id: 'first', type: 'working', reps: 9, weightKg: 12.5, confirmedAt },
        { id: 'second', type: 'drop', reps: 8, confirmedAt, ...(complete ? { weightKg: 12.5 } : {}) },
        { id: 'pending', type: 'working', reps: 8 },
      ] })] });
    };
    const current = logged('2026-08-05', true);
    const history = [logged('2026-07-31', false), current];
    const result = trainingWindowComparison(history, 'month', current.localDate);
    expect(result.previous).toMatchObject({ totalSets: 2, totalVolumeKg: 112.5, volumeComplete: false });
    expect(result.previous.volumeGaps.items).toMatchObject([{
      setNumber: 2, reps: 8, target: { exerciseKey: 'plan:pe1', setId: 'second', field: 'weightKg' },
    }]);
    expect(result.current.volumeGaps.items).toEqual([]);
    expect(result.previous.days.at(-1)).toMatchObject({ totalVolumeKg: 112.5, volumeComplete: false });
    expect(result.current).toMatchObject({ totalSets: 2, totalVolumeKg: 212.5, volumeComplete: true });
    expect(result.changes).toEqual({ logCount: 0, totalSets: 0 });
    expect(trainingProgressOverview(history, NOW)).toMatchObject({ volume: { totalVolumeKg: 325, volumeComplete: false } });

    const complete = [logged('2026-07-31', true), current];
    expect(trainingWindowComparison(complete, 'month', current.localDate).changes.totalVolumeKg).toBe(0);
    expect(trainingProgressOverview(complete, NOW)).toMatchObject({ volume: { totalVolumeKg: 425, volumeComplete: true } });
  });
});
