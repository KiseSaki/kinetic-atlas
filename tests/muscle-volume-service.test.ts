import { describe, expect, it } from 'vitest';
import { exerciseById, muscleTaxonomy } from '@/data';
import { buildMuscleVolumeSnapshot, muscleVolumeTargets, type MuscleVolumeSnapshot } from '@/services/muscle-volume-service';
import { summarizeWorkoutLog } from '@/services/training-cycle-service';
import type { FreeWorkoutLog, PlanWorkoutLog, WorkoutExerciseResult, WorkoutSetDraft } from '@/types/training';

const today = '2026-03-08';
const confirmedAt = '2026-03-02T00:30:00+09:00';

function working(id: string, confirmed = true, type: WorkoutSetDraft['type'] = 'working'): WorkoutSetDraft {
  return { id, type, reps: 10, weightKg: 40, ...(confirmed ? { confirmedAt } : {}) };
}

function action(exerciseId: string, sets: WorkoutSetDraft[], extra: Partial<WorkoutExerciseResult> = {}): WorkoutExerciseResult {
  return {
    exerciseId, planExerciseId: `plan-${exerciseId}`, chineseNameSnapshot: `动作 ${exerciseId}`, englishNameSnapshot: exerciseId,
    completed: true, setModel: 'confirmed', plannedSetCount: sets.length, sets, ...extra,
  };
}

function planLog(id: string, localDate: string, exercises: WorkoutExerciseResult[], extra: Partial<PlanWorkoutLog> = {}): PlanWorkoutLog {
  return {
    id, localDate, exercises, source: 'plan', sourceDraftId: `draft-${id}`, planId: 'plan-a', planNameSnapshot: '力量',
    planSessionId: 'unit-a', sessionNameSnapshot: '上肢', sessionOrderSnapshot: 0, cycleNumber: 3, completedCycle: false,
    startedAt: `${localDate}T08:00:00Z`, completedAt: `${localDate}T09:00:00Z`, ...extra,
  };
}

function freeLog(id: string, localDate: string, exercises: WorkoutExerciseResult[]): FreeWorkoutLog {
  return { id, localDate, exercises, source: 'free', sourceDraftId: `draft-${id}`, startedAt: `${localDate}T11:00:00Z`, completedAt: `${localDate}T12:00:00Z` };
}

function region(snapshot: MuscleVolumeSnapshot, id: string) {
  return snapshot.regions.find(({ muscle }) => muscle.id === id)!;
}

describe('肌群训练量归因', () => {
  it('明确细分优先，一个主目标只选一项；不使用渲染兜底猜测主目标', () => {
    const bench = exerciseById.get('0025')!;
    const mixed = { ...bench, secondaryMuscles: ['chest', 'upper chest', 'pectorals', 'triceps', 'Triceps brachii', 'forearms', 'wrist flexors'] };
    expect(muscleVolumeTargets(mixed)).toEqual({ primary: 'mid-chest', secondary: ['upper-chest', 'triceps', 'forearms'] });
    expect(muscleVolumeTargets(exerciseById.get('0334')).primary).toBe('side-deltoid');
    expect(muscleVolumeTargets(exerciseById.get('0405')).primary).toBeUndefined();
    expect(muscleVolumeTargets(exerciseById.get('1372')).primary).toBeUndefined();
    expect(muscleVolumeTargets(exerciseById.get('0027')).primary).toBeUndefined();
    expect(muscleVolumeTargets({ ...bench, id: 'broad-chest', target: 'pectorals' }).primary).toBe('pectoralis-major');
  });

  it('实际替换、同场同动作多行和旧汇总按真实 ID 归集，有效组总量守恒', () => {
    const workingAndDrop = action('0025', [working('one'), working('drop', true, 'drop')], {
      source: { kind: 'replacement', originalExerciseId: '0585' },
    });
    const originalAnotherLine = action('0025', [working('other'), working('unconfirmed', false), working('warmup', true, 'warmup')]);
    const legacy = action('0585', []);
    delete legacy.setModel;
    delete legacy.sets;
    const legacyAggregate = { ...legacy, actualSets: 3 };
    const log = planLog('today', today, [
      workingAndDrop, originalAnotherLine, legacyAggregate, action('unknown-id', [working('unknown')]),
      action('0405', [working('ambiguous')]), action('0334', [working('input')], { completed: false }),
      action('0001', [{ id: 'hold', type: 'timed', durationSeconds: 40, confirmedAt }]),
    ]);
    const snapshot = buildMuscleVolumeSnapshot([log], { range: 'latest', today });
    expect(snapshot.regions.map(({ muscle }) => muscle.id)).toEqual(muscleTaxonomy.map(({ id }) => id));
    expect(snapshot.totalSets).toBe(summarizeWorkoutLog(log).totalSets);
    expect(snapshot.totalSets).toBe(snapshot.regions.reduce((count, item) => count + item.primarySets, 0) + snapshot.unclassifiedSets);
    expect(snapshot).toMatchObject({ totalSets: 8, unclassifiedSets: 2, logCount: 1 });
    expect(region(snapshot, 'mid-chest').primary).toMatchObject([{ logId: 'today', exerciseId: '0025', sets: 3 }]);
    expect(region(snapshot, 'triceps').secondary).toMatchObject([
      { logId: 'today', exerciseId: '0025', sets: 3 }, { logId: 'today', exerciseId: '0405', sets: 1 },
    ]);
    expect(region(snapshot, 'triceps').primarySets).toBe(0);
    expect(region(snapshot, 'quadriceps').primary).toMatchObject([{ exerciseId: '0585', sets: 3 }]);
    expect(snapshot.unclassified.map(({ exerciseId, sets }) => [exerciseId, sets])).toEqual([['unknown-id', 1], ['0405', 1]]);
  });

  it('近 7/30 天按原记录本地日包含今天，周期只选实际计划与轮次', () => {
    const start = planLog('boundary-7', '2026-03-02', [action('0025', [working('a')])], { completedAt: '2026-03-02T00:30:00+09:00' });
    const lastMonth = planLog('boundary-30', '2026-02-07', [action('0025', [working('b')])]);
    const older = planLog('older', '2026-02-06', [action('0585', [working('older')])]);
    const dayBefore = planLog('outside-7', '2026-03-01', [action('0025', [working('c')])]);
    const sameDayFree = freeLog('free', today, [action('0025', [working('free')])]);
    const todayOtherPlan = planLog('other-plan', today, [action('0025', [working('other')])], { planId: 'not-plan-a' });
    const otherCycle = planLog('other-cycle', today, [action('0025', [working('cycle')])], { cycleNumber: 2, completedAt: '2026-03-08T22:00:00-08:00' });
    const future = planLog('outside-calendar', '2026-03-09', [action('0025', [working('future')])], { planId: 'other' });
    const pending = planLog('pending', today, [action('0025', [working('pending')])]);
    const logs = [dayBefore, lastMonth, start, older, sameDayFree, todayOtherPlan, otherCycle, future, pending];
    const week = buildMuscleVolumeSnapshot(logs, { range: '7-days', today, pendingLogId: pending.id });
    const month = buildMuscleVolumeSnapshot(logs, { range: '30-days', today, pendingLogId: pending.id });
    const cycle = buildMuscleVolumeSnapshot(logs, { range: 'cycle', today, cycle: { planId: 'plan-a', cycleNumber: 3 }, pendingLogId: pending.id });
    expect(week).toMatchObject({ startDate: '2026-03-02', endDate: today, logCount: 4, totalSets: 4 });
    expect(month).toMatchObject({ startDate: '2026-02-07', endDate: today, logCount: 6, totalSets: 6 });
    expect(cycle).toMatchObject({ startDate: '2026-02-06', endDate: '2026-03-02', logCount: 4, totalSets: 4 });
    expect(region(week, 'mid-chest').primary.map(({ logId }) => logId)).toEqual(['other-cycle', 'free', 'other-plan', 'boundary-7']);
    expect(region(cycle, 'mid-chest').primary.map(({ logId }) => logId)).toEqual(['boundary-7', 'outside-7', 'boundary-30']);
  });

  it('空历史、范围无命中和近期只有计时组是不同状态，仍可定位长期未练的最近记录', () => {
    const oldDay = '2026-01-22';
    const earlier = planLog('old', oldDay, [action('0585', [working('earlier')])]);
    const latest = freeLog('timed', today, [action('0001', [{ id: 'timed', type: 'timed', durationSeconds: 45, confirmedAt }])]);
    expect(buildMuscleVolumeSnapshot([], { range: 'latest', today })).toMatchObject({ hasHistory: false, logCount: 0 });
    expect(buildMuscleVolumeSnapshot([earlier], { range: '7-days', today })).toMatchObject({ hasHistory: true, logCount: 0, totalSets: 0 });
    const snapshot = buildMuscleVolumeSnapshot([earlier, latest], { range: 'latest', today });
    expect(snapshot).toMatchObject({
      hasHistory: true, logCount: 1, totalSets: 0, startDate: today, endDate: today,
      groupCountsKnown: true, hasKnownGroupCount: true, timedSeconds: 45, missingGroupLogIds: [],
    });
    expect(region(snapshot, 'quadriceps')).toMatchObject({
      primarySets: 0, lastPrimaryDate: oldDay, lastPrimaryDays: 45, lastPrimary: { logId: 'old', sets: 1 },
    });
    expect(region(snapshot, 'triceps').lastPrimary).toBeUndefined();
  });

  it('只对选中范围列出缺组原记录，混合计时与热身保留已知零组且不归入主练或参与肌群', () => {
    const legacy = action('0025', []);
    delete legacy.setModel;
    delete legacy.sets;
    const unknown = planLog('unknown', today, [legacy, legacy]);
    const zero = planLog('zero', '2026-03-07', [action('0025', [
      working('prep', true, 'warmup'), { id: 'timer', type: 'timed', durationSeconds: 70, confirmedAt },
      { id: 'waiting', type: 'timed', durationSeconds: 888 },
    ])]);
    const older = planLog('older', '2026-03-05', [legacy]);
    const outside = planLog('outside', '2026-03-01', [legacy, ...zero.exercises]);
    const pending = planLog('pending', today, [legacy]);
    const logs = [outside, older, zero, unknown, pending, unknown];
    const options = { today, pendingLogId: pending.id };
    expect(buildMuscleVolumeSnapshot(logs, { ...options, range: 'latest' })).toMatchObject({
      totalSets: 0, groupCountsKnown: false, hasKnownGroupCount: false, timedSeconds: 0, missingGroupLogIds: ['unknown'],
    });
    const week = buildMuscleVolumeSnapshot(logs, { ...options, range: '7-days' });
    expect(week).toMatchObject({
      totalSets: 0, logCount: 3, unclassifiedSets: 0, groupCountsKnown: false, hasKnownGroupCount: true,
      timedSeconds: 70, missingGroupLogIds: ['unknown', 'older'],
    });
    expect(week.regions.every(({ primarySets, secondarySets, lastPrimary }) => !primarySets && !secondarySets && !lastPrimary)).toBe(true);
  });
});
