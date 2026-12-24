import { describe, expect, it } from 'vitest';
import { shiftLocalDateKey } from '@/services/calendar-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { buildWorkoutPeriodReport, type WorkoutPeriod } from '@/services/workout-period-service';
import type { FreeWorkoutLog, PlanWorkoutLog, WorkoutExerciseResult, WorkoutLog, WorkoutLogRevision, WorkoutSetDraft } from '@/types/training';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

function row(exerciseId: string, sets: WorkoutSetDraft[], instance = 'press'): WorkoutExerciseResult {
  return { exerciseId, exerciseInstanceId: instance, chineseNameSnapshot: '测试动作', englishNameSnapshot: 'fixture', completed: true, sets };
}

function free(id: string, localDate: string, exercises: WorkoutExerciseResult[] = [row('0025', [{ id: 'bench-1', type: 'working', reps: 8, weightKg: 50 }])]): FreeWorkoutLog {
  return { id, source: 'free', sourceDraftId: `draft-${id}`, localDate, exercises,
    startedAt: `${localDate}T10:00:00.000Z`, completedAt: `${localDate}T11:00:00.000Z` };
}

function report(logs: WorkoutLog[], period: WorkoutPeriod, day: string, revisions: WorkoutLogRevision[] = []) {
  return buildWorkoutPeriodReport(resolveWorkoutLogHistory(logs, revisions), period, day);
}

describe('按当地日期生成可追溯周期报告', () => {
  it('周一跨年，闰年上月完整，对照期紧邻且等长，本期只到今天', () => {
    const logs = [free('a', '2023-12-31'), free('b', '2024-01-01'), free('c', '2024-01-02'), free('future', '2024-01-03')];
    const week = report(logs, 'this-week', '2024-01-02');
    expect(week.range).toEqual({ startDate: '2024-01-01', endDate: '2024-01-02', isPartial: true });
    expect(week.previous).toMatchObject({ startDate: '2023-12-30', endDate: '2023-12-31', logCount: 1 });
    expect(week.current.logCount).toBe(2);
    expect(week.facts.find(({ kind }) => kind === 'comparison')?.sources.map(({ logId }) => logId)).toEqual(['c', 'b', 'a']);
    const lastWeek = report(logs, 'last-week', '2024-01-02');
    expect(lastWeek.range).toEqual({ startDate: '2023-12-25', endDate: '2023-12-31', isPartial: false });
    expect(lastWeek.previous.days).toHaveLength(7);
    expect(lastWeek.current.logCount).toBe(1);
    const thisMonth = report([], 'this-month', '2024-03-02');
    expect(thisMonth.range).toEqual({ startDate: '2024-03-01', endDate: '2024-03-02', isPartial: true });
    expect(thisMonth.previous).toMatchObject({ startDate: '2024-02-28', endDate: '2024-02-29' });
    const leap = report([free('leap', '2024-02-29'), free('bogus', '2024-02-30')], 'last-month', '2024-03-02');
    expect(leap.range).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29', isPartial: false });
    expect(leap.previous).toMatchObject({ startDate: '2024-01-03', endDate: '2024-01-31' });
    expect(leap.current.days).toHaveLength(29);
    expect(leap.current.logCount).toBe(1);
    expect(report([], 'last-month', '2024-01-02').range).toEqual({ startDate: '2023-12-01', endDate: '2023-12-31', isPartial: false });
  });

  it('超过 20 场不裁切，同一天多练都计，重复高点能回到每场一组', () => {
    const logs = Array.from({ length: 24 }, (_, index) => free(`l${index}`, shiftLocalDateKey('2024-02-01', Math.floor(index / 2))));
    const result = report(logs, 'last-month', '2024-03-02');
    expect(result.trainingDays).toBe(12);
    expect(result.current).toMatchObject({ logCount: 24, totalSets: 24, totalVolumeKg: 9600 });
    expect(result.current.days[0]).toMatchObject({ localDate: '2024-02-01', logCount: 2 });
    expect(result.current.days[12]).toMatchObject({ logCount: 0, hasKnownGroupCount: false, totalVolumeKg: null });
    expect(result.coverage).toEqual({ planSessions: 0, knownSessions: 0, originalSets: null, targetSets: null, completedSets: null });
    const high = result.facts.find(({ kind }) => kind === 'repeat-high');
    expect(high).toMatchObject({ metrics: { sessions: 24, days: 12, weightKg: 50, reps: 8 }, modelEligible: true });
    expect(high?.sources).toHaveLength(24);
    expect(high?.sources[0]).toMatchObject({ exerciseId: '0025', exerciseInstanceId: 'press', setId: 'bench-1' });
    expect(result.facts.find(({ kind }) => kind === 'distribution')).toMatchObject({ metrics: { knownSets: 24, totalKnownSets: 24, sessions: 24 } });
  });

  it('区分没有记录、组数或容量未知、实录 0、分侧与计时，不用估计补齐缺项', () => {
    const empty = report([], 'this-month', '2024-03-02');
    expect(empty.current).toMatchObject({ logCount: 0, hasKnownGroupCount: false, totalVolumeKg: null });
    expect(empty.facts).toHaveLength(0);
    expect(empty.nextSteps[0]?.kind).toBe('view-history');
    const timed = row('0659', [{ id: 'timed', type: 'timed', durationSeconds: 45 }, { id: 'old-timed', type: 'timed' }], 'timed-row');
    const timedOnly = report([free('time', '2024-03-01', [timed])], 'this-month', '2024-03-02');
    expect(timedOnly.current).toMatchObject({ totalSets: 0, hasKnownGroupCount: true, groupCountsKnown: true, totalVolumeKg: null, timedSeconds: 45 });
    expect(timedOnly.facts.find(({ kind }) => kind === 'missing')?.metrics.timedSets).toBe(1);
    expect(timedOnly.facts.find(({ kind }) => kind === 'timed')?.sources).toMatchObject([{ logId: 'time', exerciseInstanceId: 'timed-row', setId: 'timed' }]);
    const zero = report([free('zero', '2024-03-01', [row('0659', [{ id: 'zero', type: 'working', reps: 8, weightKg: 0 }])])], 'this-month', '2024-03-02');
    expect(zero.current).toMatchObject({ totalVolumeKg: 0, volumeComplete: true });
    expect(zero.facts.find(({ kind }) => kind === 'effort')?.metrics.volumeKg).toBe(0);
    const partial = free('partial', '2024-03-01', [
      row('0659', [{ id: 'unknown', type: 'working', reps: 9 }], 'no-weight'),
      row('0025', [], 'old-summary'),
      row('0289', [{ id: 'side', type: 'working', split: { left: { reps: 7, weightKg: 12, confirmed: true }, right: {}, endedWith: 'left' } }], 'split-row'),
    ]);
    const mixed = report([partial], 'this-month', '2024-03-02');
    expect(mixed.current).toMatchObject({ hasKnownGroupCount: true, groupCountsKnown: false, totalSets: 2, totalVolumeKg: 84, volumeComplete: false });
    expect(mixed.current.volumeGaps).toMatchObject({ fieldCount: 1, legacyCount: 1 });
    expect(mixed.current.volumeGaps.items).toContainEqual(expect.objectContaining({ target: { logId: 'partial', exerciseKey: 'instance:no-weight', setId: 'unknown', field: 'weightKg' } }));
    expect(mixed.nextSteps[0]?.kind).toBe('complete-record');
  });

  it('只以开练分母计计划覆盖，额外组和没有分母的旧计划场次不能补足', () => {
    const plan = makeAdjustmentPlan([{ id: 'original', order: 0, exerciseId: '0025', prescription: { sets: 3, repMin: 8, repMax: 10 } }]);
    const session = plan.sessions[0]!;
    const chosen = [{ sourceRowId: 'original', exerciseId: '0025', prescription: { sets: 2, repMin: 8, repMax: 10 } }];
    const targetSnapshot = createWorkoutTargetSnapshot(plan, session, chosen)!;
    const scope = { draftId: 'draft-known', exerciseInstanceId: 'original-1' };
    const makeSet = (sequence: number): WorkoutSetDraft => ({ id: workoutSetId(scope, sequence), type: 'working', reps: 8, weightKg: 50, confirmedAt: '2024-02-02T10:05:00Z' });
    const planLog: PlanWorkoutLog = { ...free('known', '2024-02-02', [{ ...row('0025', [makeSet(0), makeSet(2)], scope.exerciseInstanceId),
      planExerciseId: 'original', setModel: 'confirmed', plannedSetCount: 2 }]), source: 'plan', planId: plan.id, planSessionId: session.id,
      planNameSnapshot: plan.name, sessionNameSnapshot: session.name, sessionOrderSnapshot: 0, cycleNumber: 1, completedCycle: false, targetSnapshot };
    const legacy = { ...planLog, id: 'legacy-plan' };
    delete legacy.targetSnapshot;
    const result = report([planLog, legacy, free('only-free', '2024-02-02')], 'last-month', '2024-03-04');
    expect(result.trainingDays).toBe(1);
    expect(result.coverage).toEqual({ planSessions: 2, knownSessions: 1, originalSets: 3, targetSets: 2, completedSets: 1 });
    expect(result.facts.find(({ kind }) => kind === 'coverage')?.sources.map(({ logId }) => logId)).toEqual(expect.arrayContaining(['known', 'legacy-plan']));
    expect(result.facts.find(({ kind }) => kind === 'missing')?.metrics.planSessions).toBe(1);
  });

  it('同重量只比较实做正式组，不把热身、更低次数或换重量当重复高点', () => {
    const first = free('first', '2024-02-03', [row('0025', [
      { id: 'more', type: 'working', weightKg: 60, reps: 10 }, { id: 'warm', type: 'warmup', weightKg: 80, reps: 10 },
    ])]);
    const second = free('second', '2024-02-06', [row('0025', [{ id: 'less', type: 'working', weightKg: 60, reps: 8 }])]);
    const third = free('third', '2024-02-08', [row('0025', [{ id: 'lower', type: 'working', weightKg: 55, reps: 12 }])]);
    const result = report([first, second, third], 'last-month', '2024-03-01');
    expect(result.facts.find(({ kind }) => kind === 'repeat-high')).toBeUndefined();
    expect(result.facts.find(({ kind }) => kind === 'performance-gap')).toMatchObject({
      metrics: { weightKg: 60, bestReps: 10, comparisonReps: 8 }, sources: [{ logId: 'first', setId: 'more' }, { logId: 'second', setId: 'less' }],
    });
  });

  it('更正和撤销重算，更正日期可移出窗口，冲突和异常来源只给本机核对', () => {
    const log = free('corrected', '2024-02-03');
    const change: WorkoutLogRevision = { id: 'edit', logId: log.id, parentId: null, createdAt: '2024-03-01T09:00:00Z',
      changes: { sets: [{ exerciseKey: 'instance:press', setId: 'bench-1', weightKg: 70 }] } };
    const undo: WorkoutLogRevision = { ...change, id: 'undo', parentId: change.id, undoes: change.id, createdAt: '2024-03-01T10:30:00Z',
      changes: { sets: [{ exerciseKey: 'instance:press', setId: 'bench-1', weightKg: 50 }] } };
    const original = report([log], 'last-month', '2024-03-02');
    const edited = report([log], 'last-month', '2024-03-02', [change]);
    const restored = report([log], 'last-month', '2024-03-02', [change, undo]);
    expect(edited.current.totalVolumeKg).toBe(560);
    expect(edited.facts[0]?.sources).toMatchObject([{ logId: log.id, headId: 'edit' }]);
    expect(restored.current.totalVolumeKg).toBe(original.current.totalVolumeKg);
    expect(restored.revision).not.toBe(original.revision);
    expect(report([log], 'last-month', '2024-03-03').revision).not.toBe(original.revision);
    const moved: WorkoutLogRevision = { ...change, id: 'move', changes: { localDate: '2024-03-01', effectiveCompletedAt: '2024-03-01T11:00:00Z' } };
    expect(report([log], 'last-month', '2024-03-02', [moved]).current.logCount).toBe(0);
    const conflicted = report([log], 'last-month', '2024-03-02', [change, moved]);
    expect(conflicted.conflictedSessions).toBe(1);
    expect(conflicted.facts.some(({ modelEligible }) => modelEligible)).toBe(false);
    expect(conflicted.nextSteps[0]).toMatchObject({ kind: 'review-source', sources: [{ logId: log.id }] });
    const orphan: WorkoutLogRevision = { ...change, id: 'bad', parentId: 'missing' };
    const bad = report([log], 'last-month', '2024-03-02', [orphan]);
    expect(bad.facts.find(({ kind }) => kind === 'conflict')?.modelEligible).toBe(false);
    expect(bad.facts.find(({ kind }) => kind === 'effort')?.modelEligible).toBe(false);
    const duplicate = report([log, { ...log }], 'last-month', '2024-03-02');
    expect(duplicate.current.logCount).toBe(1);
    expect(duplicate.nextSteps[0]?.sources).toMatchObject([{ logId: log.id, canOpenLog: false }]);
  });
});
