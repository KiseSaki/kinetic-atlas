import { describe, expect, it, vi } from 'vitest';
import { buildAIContext, prepareAIRequest, sendAIRequest } from '@/services/ai-service';
import { buildAITrainingContext } from '@/services/ai-workout-context-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { buildWorkoutReview, workoutReviewChoices } from '@/services/workout-review-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { AISettings } from '@/types/ai';
import type { FreeWorkoutLog, ManualWorkoutLog, PlanWorkoutLog, TrainingPlan } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const id = 'review-plan';
const settings: AISettings = { enabled: true, consentAccepted: false, selectedModelId: 'deepseek-test', apiKey: 'sk-test', sceneConsent: { analysis: true } };

function log(cycle: number, index: number, date: string, weightKg = 50): PlanWorkoutLog {
  const { exercises } = makePartialWorkoutLog();
  const name = '训练单元 ' + (index + 1);
  const time = date + 'T10:00:00.000Z';
  const sourceDraftId = 'draft-' + name + '-' + date;
  const exerciseInstanceId = 'bench-instance';
  return {
    ...makePartialWorkoutLog(), id: name + '-' + date, sourceDraftId,
    planId: id, planNameSnapshot: '季度计划', planSessionId: 'unit-' + index, localDate: date,
    cycleNumber: cycle, sessionNameSnapshot: name, sessionOrderSnapshot: index, completedCycle: index === 2, startedAt: time, completedAt: time,
    targetSnapshot: { sessionIds: ['unit-0', 'unit-1', 'unit-2'], isDeload: false, rows: [
      { planExerciseId: 'bench', exerciseId: '0025', originalExerciseId: '0025', originalSets: 10, targetSets: 10, type: 'working' },
    ] },
    exercises: [{ ...exercises[0]!, exerciseInstanceId, planExerciseId: 'bench', exerciseId: '0025', plannedSetCount: 10, setModel: 'confirmed', sets: [
      { id: workoutSetId({ draftId: sourceDraftId, exerciseInstanceId }, 0), type: 'working', reps: 8, weightKg, confirmedAt: time },
    ] }],
  };
}

function timed(cycle: number, date: string, durationSeconds = 45) {
  const workout = log(cycle, 2, date);
  workout.targetSnapshot!.rows[0]!.type = 'timed';
  workout.exercises[0]!.sets = [{ id: workout.exercises[0]!.sets![0]!.id, type: 'timed', confirmedAt: workout.completedAt, durationSeconds }];
  return workout;
}

function activePlan(cycleNumber: number): TrainingPlan {
  return { id, name: '季度计划', splitCount: 3, sessions: [], currentSessionIndex: 0, cycleNumber, createdAt: '', updatedAt: '' };
}

describe('同单元及整轮训练复盘', () => {
  it('跨周不切分一轮，自由和补录不计入计划场次，未完轮单列且不显示假百分比', () => {
    const old = [log(1, 0, '2026-08-01'), log(1, 1, '2026-08-03'), log(1, 2, '2026-08-05')];
    const current = [log(2, 0, '2026-08-08', 60), log(2, 1, '2026-08-10', 60)];
    const from = current[0]!;
    const free: FreeWorkoutLog = { id: 'free', localDate: from.localDate, exercises: from.exercises, source: 'free', sourceDraftId: 'f', startedAt: from.startedAt, completedAt: from.completedAt };
    const manual: ManualWorkoutLog = { id: 'manual', localDate: from.localDate, exercises: from.exercises, source: 'manual', entryId: 'm', recordedAt: from.completedAt };
    const report = buildWorkoutReview([old[2]!, ...current, ...old.slice(0, 2), free, manual], [activePlan(2)], { planId: id, mode: 'cycle' });
    expect(report).toMatchObject({ latestCycle: 2, previousCycle: 1, currentComplete: false });
    expect(report.current).toMatchObject({ count: 2, effectiveSets: 2, volumeKg: 960, from: '2026-08-08', to: '2026-08-10' });
    expect(report.previous).toMatchObject({ count: 3, effectiveSets: 3, volumeKg: 1200, from: '2026-08-01', to: '2026-08-05' });
    expect(report.volumeChange).toBeUndefined();
    expect(report.reviewCycles).toBeUndefined();
    expect(report.comparisonNote).toContain('本轮尚未结束');
    expect(report.allowedLogIds).not.toContain(free.id);
    expect(report.allowedLogIds).not.toContain(manual.id);
  });

  it('计划删除后仍按原单元身份比较，单场无对照；日期和更正确认值可直接重算', () => {
    const old = log(3, 0, '2026-08-08');
    const corrected = log(3, 0, '2026-08-10', 62.5);
    expect(workoutReviewChoices([old], [])).toEqual([{ id, name: old.planNameSnapshot, deleted: true }]);
    const single = buildWorkoutReview([old], [], { planId: id, sessionId: old.planSessionId, mode: 'unit' });
    expect(single.comparisonNote).toContain('至少需要两次');
    expect(single.volumeChange).toBeUndefined();
    const report = buildWorkoutReview([corrected, old, log(3, 1, '2026-08-11')], [], {
      planId: id, sessionId: old.planSessionId, mode: 'unit',
    });
    expect(report.current).toMatchObject({ count: 2, from: '2026-08-08', to: '2026-08-10', effectiveSets: 2, volumeKg: 900 });
    expect(report.groupsChange).toBe(0);
    expect(report.volumeChange).toBe(25);
    expect(report.records.some(({ logId, record }) => logId === corrected.id && record.value === 62.5)).toBe(true);
    const cycle = buildWorkoutReview([old], [], { planId: id, mode: 'cycle' });
    expect(cycle.comparisonNote).toContain('暂无上一轮结束时的记录');
  });

  it('完训已回绕到第三轮，仍可选择前两轮完整训练并看实际对照', () => {
    const history = [
      log(1, 0, '2026-08-01'), log(1, 1, '2026-08-03'), log(1, 2, '2026-08-05'),
      log(2, 0, '2026-08-08', 60), log(2, 1, '2026-08-10', 60), log(2, 2, '2026-08-12', 60),
    ];
    const fallback = buildWorkoutReview(history, [activePlan(3)], { planId: id, mode: 'cycle' });
    expect(fallback).toMatchObject({ latestCycle: 3, previousCycle: 2, currentComplete: false });
    expect(fallback.volumeChange).toBeUndefined();
    const comparison = buildWorkoutReview(history, [activePlan(3)], { planId: id, mode: 'cycle', cycleWindow: 'completed' });
    expect(comparison).toMatchObject({ latestCycle: 2, previousCycle: 1, currentComplete: true, groupsChange: 0, volumeChange: 20 });
    expect(comparison.current.count).toBe(3);
    expect(comparison.previous.count).toBe(3);
    expect(comparison.current).toMatchObject({
      coverage: { wrapped: true, covered: 3, total: 3, status: 'complete' },
      goals: { completedSets: 3, targetSets: 30, originalSets: 30 },
    });
    expect(comparison.reviewCycles).toBeDefined();
    const preview = (ids: string[]) => buildAITrainingContext(history, ids, 'analysis', undefined, comparison.reviewCycles);
    const all = preview(comparison.allowedLogIds);
    expect(all.payload.cycleComparison).toMatchObject({
      current: { sessions: [1, 2, 3], effectiveSets: 3, volumeKg: 1440 },
      previous: { sessions: [4, 5, 6], effectiveSets: 3, volumeKg: 1200 },
      groupsChangePercent: 0, volumeChangePercent: 20,
    });
    expect(all.range.evidence.cycleComparison).toEqual(all.payload.cycleComparison);
    expect(all.range.summaryCount).toBe(1);
    for (const value of [id, history[0]!.id, history[0]!.planNameSnapshot, history[0]!.sessionNameSnapshot]) {
      expect(JSON.stringify(all.payload)).not.toContain(value);
    }
    expect(preview(comparison.allowedLogIds.slice(1)).payload.cycleComparison).toBeUndefined();
    expect(preview([...comparison.allowedLogIds, 'omitted']).payload.cycleComparison).toBeUndefined();
    const skippedUnit = history.filter(({ sessionOrderSnapshot }) => sessionOrderSnapshot !== 1);
    const partial = buildWorkoutReview(skippedUnit, [activePlan(3)], { planId: id, mode: 'cycle', cycleWindow: 'completed' });
    expect(partial.reviewCycles).toBeUndefined();
    expect(partial.current.coverage).toEqual({ wrapped: true, covered: 2, total: 3, status: 'partial' });
    expect(partial.previous.coverage).toEqual(partial.current.coverage);
    expect(partial.volumeChange).toBeUndefined();
    expect(partial.currentComplete).toBe(false);
    const duplicate = buildWorkoutReview([...skippedUnit, log(2, 0, '2026-08-09')], [], { planId: id, mode: 'cycle' });
    expect(duplicate.current).toMatchObject({
      count: 3, goals: { completedSets: 3 }, coverage: { covered: 2, total: 3, status: 'duplicate' },
    });
    expect(duplicate.volumeChange).toBeUndefined();
    const changed = history.map((item, index) => index === 3 ? {
      ...item, targetSnapshot: { ...item.targetSnapshot!, sessionIds: ['unit-0', 'changed', 'unit-2'] },
    } : item);
    const edited = buildWorkoutReview(changed, [], { planId: id, mode: 'cycle' });
    expect(edited.current.coverage.status).toBe('changed');
    expect(edited.comparisonNote).toContain('轮内计划有变化');
    expect(buildAITrainingContext(changed, comparison.allowedLogIds, 'analysis', undefined, comparison.reviewCycles).payload.cycleComparison).toBeUndefined();
    const legacy = history.map(({ targetSnapshot: _old, ...entry }) => entry);
    const unknown = buildWorkoutReview(legacy, [activePlan(2)], { planId: id, mode: 'cycle' });
    expect(unknown.current).toMatchObject({ count: 3, volumeKg: 1440, coverage: { wrapped: true, status: 'unknown', total: null } });
    expect(unknown.current.goals).toBeUndefined();
    expect(unknown.volumeChange).toBeUndefined();
    expect(unknown.reviewCycles).toBeUndefined();
    expect(buildWorkoutReview(legacy, [], { planId: id, mode: 'unit', sessionId: 'unit-1' }).volumeChange).toBe(20);
    const warmup = log(2, 1, '2026-08-10', 60);
    warmup.exercises[0]!.sets![0]!.type = 'warmup';
    const changedMode = history.map((item) => item.id === warmup.id ? warmup : item);
    const different = buildWorkoutReview(changedMode, [], { planId: id, mode: 'cycle' });
    expect(different.current.coverage.status).toBe('complete');
    expect(different.groupsChange).toBeUndefined();
    expect(different.volumeChange).toBeUndefined();
    expect(different.reviewCycles).toBeUndefined();
    expect(buildAITrainingContext(changedMode, comparison.allowedLogIds, 'analysis', undefined, comparison.reviewCycles).payload.cycleComparison).toBeUndefined();
  });

  it('同日 50、85、60 只选首尾，所选容量增长 20%，完整报告下降 29.4%，60 不是个人纪录', () => {
    const logs = [50, 85, 60].map((weight, index) => {
      const entry = log(1, 0, '2026-08-01', weight);
      const time = new Date(Date.parse(entry.completedAt) + index * 3600_000).toISOString();
      return { ...entry, id: 'private-' + index, sourceDraftId: 'draft-' + index, startedAt: time, completedAt: time };
    });
    const report = buildWorkoutReview(logs, [], { planId: id, mode: 'unit' });
    const preview = prepareAIRequest({
      scenario: 'analysis', context: buildAIContext(defaultProfile, null, logs, []), reviewLogIds: report.allowedLogIds,
      workoutHistory: resolveWorkoutLogHistory(logs, []),
      selectedLogIds: [logs[0]!.id, logs[2]!.id],
    }, settings);
    expect(report.volumeChange).toBeCloseTo(-29.4, 1);
    expect(report.records.some(({ logId }) => logId === logs[2]!.id)).toBe(false);
    expect(preview.history?.evidence.unitComparison?.volumeChangePercent).toBe(20);
    expect(preview.history?.evidence.sampleHighs[0]?.weightKg).toBe(60);
    expect(JSON.stringify(preview.messages)).not.toMatch(/private-|\b85\b|\b680\b|-29\.4/);
  });

  it('单元计时 45 到 70 秒，更正和撤销后按生效的逐组秒数重算', () => {
    const latest = timed(2, '2026-08-12', 70);
    const logs = [timed(1, '2026-08-05'), latest];
    const selection = { planId: id, mode: 'unit' as const, sessionId: latest.planSessionId };
    const original = resolveWorkoutLogHistory(logs, []);
    const report = buildWorkoutReview(original.logs, [], selection);
    expect(report.current).toMatchObject({
      groupCountsKnown: true, knownEffectiveSets: 0, effectiveSets: 0, timedSeconds: 115, rows: [{ timedSeconds: 70 }, { timedSeconds: 45 }],
    });
    expect(report.timedComparison).toEqual({ previousSeconds: 45, currentSeconds: 70 });
    expect(report.groupsChange).toBeUndefined();
    expect(report.volumeChange).toBeUndefined();
    const fix = prepareWorkoutLogRevision(original.byLog.get(latest.id), {
      kind: 'edit', logId: latest.id, expectedHeadId: null,
      changes: { sets: [{ exerciseKey: 'instance:bench-instance', setId: latest.exercises[0]!.sets![0]!.id, durationSeconds: 65 }] },
    }, 'edit-time', '2026-08-13T00:00:00Z');
    if (fix.status !== 'ready') throw new Error('计时更正失败');
    const revised = resolveWorkoutLogHistory(logs, [fix.revision]);
    expect(buildWorkoutReview(revised.logs, [], selection).timedComparison).toEqual({ previousSeconds: 45, currentSeconds: 65 });
    const undo = prepareWorkoutLogRevision(revised.byLog.get(latest.id), {
      kind: 'undo', logId: latest.id, expectedHeadId: 'edit-time',
    }, 'undo-time', '2026-08-13T00:01:00Z');
    if (undo.status !== 'ready') throw new Error('计时更正撤销失败');
    const restored = resolveWorkoutLogHistory(logs, [fix.revision, undo.revision]);
    expect(buildWorkoutReview(restored.logs, [], selection).timedComparison).toEqual(report.timedComparison);
  });

  it('整轮遍历第八条之后的场次，同单元对照只核对两场，近期实做按五场核对', () => {
    const entries = Array.from({ length: 10 }, (_, index) => {
      const workout = log(2, 0, '2026-08-' + String(index + 1).padStart(2, '0'));
      if ([0, 1, 5, 8].includes(index)) delete workout.exercises[0]!.sets![0]!.weightKg;
      return workout;
    });
    const prior = log(1, 2, '2026-07-30');
    delete prior.exercises[0]!.sets![0]!.weightKg;
    const logs = [prior, ...entries];
    const plan = [activePlan(2)];
    const cycle = buildWorkoutReview(logs, plan, { planId: id, mode: 'cycle' });
    expect(cycle.current.volumeGaps.items.map(({ logId }) => logId)).toEqual([8, 5, 1, 0].map((index) => entries[index]!.id));
    expect(cycle.previous.volumeGaps.items).toMatchObject([{ logId: prior.id }]);
    const unit = buildWorkoutReview(logs, plan, { planId: id, mode: 'unit', sessionId: 'unit-0' });
    expect(unit.current.volumeGaps.items.map(({ logId }) => logId)).toEqual([entries[8]!.id, entries[5]!.id]);
    expect(unit.comparisonCurrentGaps.items).toEqual([]);
    expect(unit.previous.volumeGaps.items).toMatchObject([{ logId: entries[8]!.id }]);
  });

  it('较早练次有已做侧缺重时，整轮和该单元保留组数对比及容量小计', () => {
    const split = (cycle: number, date: string, complete: boolean) => {
      const workout = log(cycle, 0, date);
      workout.exercises[0]!.sets = [{ id: 'split', type: 'working', confirmedAt: workout.completedAt, split: {
        left: { confirmed: true, reps: 8, weightKg: 10 },
        right: { confirmed: true, reps: 6, ...(complete ? { weightKg: 10 } : {}) },
      } }];
      return workout;
    };
    const previous = [split(1, '2026-08-01', true), log(1, 1, '2026-08-03'), timed(1, '2026-08-05')];
    const missingSide = split(2, '2026-08-08', false);
    const later = [log(2, 1, '2026-08-10'), timed(2, '2026-08-12', 70)];
    const history = [...previous, missingSide, ...later];
    const plan = [activePlan(3)];
    const cycle = buildWorkoutReview(history, plan, { planId: id, mode: 'cycle', cycleWindow: 'completed' });
    expect(cycle).toMatchObject({
      groupsChange: 0, current: { effectiveSets: 2, volumeKg: 480, volumeComplete: false },
      previous: { effectiveSets: 2, volumeKg: 540, volumeComplete: true },
    });
    expect(cycle.volumeChange).toBeUndefined();
    expect(cycle.comparisonNote).toContain('容量无法比较');
    expect(cycle.timedComparison).toEqual({ previousSeconds: 45, currentSeconds: 70 });
    const selected = buildAITrainingContext(history, cycle.allowedLogIds, 'analysis', undefined, cycle.reviewCycles);
    expect(selected.payload.cycleComparison).toMatchObject({
      current: { volumeComplete: false, timedSeconds: 70 }, previous: { timedSeconds: 45 }, groupsChangePercent: 0,
      groupsComparable: true, volumeComparable: false, timedComparable: true,
    });
    expect(selected.payload.cycleComparison).not.toHaveProperty('volumeChangePercent');
    expect(cycle.current.rows.find(({ id }) => id === missingSide.id)).toMatchObject({ volumeKg: 80, volumeComplete: false });
    expect(cycle.current.volumeGaps.items).toMatchObject([{
      logId: missingSide.id, reps: 6, target: { exerciseKey: 'instance:bench-instance', setId: 'split', side: 'right', field: 'weightKg' },
    }]);
    expect(JSON.stringify(selected.payload)).not.toContain('instance:bench-instance');

    const sameUnit = buildWorkoutReview(history, plan, { planId: id, mode: 'unit', sessionId: missingSide.planSessionId });
    expect(sameUnit.groupsChange).toBe(0);
    expect(sameUnit.volumeChange).toBeUndefined();
    expect(sameUnit.comparisonCurrentGaps).toEqual(cycle.current.volumeGaps);

    const complete = [...previous, split(2, '2026-08-08', true), ...later];
    expect(buildWorkoutReview(complete, plan, { planId: id, mode: 'cycle', cycleWindow: 'completed' })).toMatchObject({
      groupsChange: 0, volumeChange: 0, current: { volumeKg: 540, volumeComplete: true },
    });
  });

  it('复盘 AI 只发送本次在报告范围内重新选中的数据，失败不影响本机报告', async () => {
    const selected = log(1, 0, '2026-08-08');
    const outside = log(1, 1, '2026-08-09');
    const logs = [outside, selected];
    const report = buildWorkoutReview(logs, [], { planId: id, sessionId: selected.planSessionId, mode: 'unit' });
    const context = buildAIContext(defaultProfile, null, logs, []);
    const workoutHistory = resolveWorkoutLogHistory(logs, []);
    const request = prepareAIRequest({
      scenario: 'analysis', context, workoutHistory, reviewLogIds: report.allowedLogIds, selectedLogIds: [selected.id, outside.id],
    }, settings);
    expect(request.history).toMatchObject({ includedCount: 1, omittedCount: 1, includedLogIds: [selected.id] });
    expect(JSON.stringify(request.messages)).not.toContain(outside.localDate);
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    await expect(sendAIRequest(request, { getSettings: () => settings, getWorkoutLogHistory: () => workoutHistory }, { fetchImpl })).rejects.toThrow('服务器暂时不可用');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(report.current).toMatchObject({ count: 1, effectiveSets: 1, volumeKg: 400 });
  });
});
