import { describe, expect, it } from 'vitest';
import { workoutTimeMetrics } from '@/components/training/workout-log-display';
import { exerciseById } from '@/data';
import {
  createWorkoutDraftExercises, createWorkoutLog, generatedWarmupSetId, latestWorkoutExerciseReferences, pauseWorkoutDraft,
  workoutSetId, workoutSetReference,
} from '@/services/training-cycle-service';
import { replaceWorkoutDraftExercise } from '@/services/workout-adjustment-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory, resolveWorkoutVolumeTarget } from '@/services/workout-log-revision-service';
import { computeTrainingVolume } from '@/services/statistics-service';
import { createWorkoutTargetSnapshot, projectWorkoutGoals } from '@/services/workout-goal-service';
import { workoutSummary, type WorkoutSummaryReceipt } from '@/services/workout-summary-service';
import type { FreeWorkoutLog, PlanWorkoutDraft, PlanWorkoutLog, TrainingPlan, WorkoutExerciseResult, WorkoutSetDraft } from '@/types/training';

function planLog(day: number, exercises: WorkoutExerciseResult[], overrides: Partial<PlanWorkoutLog> = {}): PlanWorkoutLog {
  const localDate = `2026-08-${String(day).padStart(2, '0')}`;
  return {
    id: `log-${day}`, sourceDraftId: `draft-${day}`, localDate, startedAt: `${localDate}T08:30:00Z`, completedAt: `${localDate}T09:00:00Z`,
    source: 'plan', exercises, planId: 'plan-a', planNameSnapshot: '力量', planSessionId: 'upper', sessionNameSnapshot: '上肢',
    sessionOrderSnapshot: 0, cycleNumber: 1, completedCycle: false, ...overrides,
  };
}

function exercise(day: number, sets: WorkoutSetDraft[], overrides: Partial<WorkoutExerciseResult> = {}): WorkoutExerciseResult {
  const exerciseInstanceId = overrides.exerciseInstanceId ?? 'press-row';
  return {
    exerciseInstanceId, exerciseId: '0025', planExerciseId: 'press', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press',
    completed: true, setModel: 'confirmed', plannedSetCount: sets.length,
    sets: sets.map((set, index) => ({ ...set, id: set.id || workoutSetId({ draftId: `draft-${day}`, exerciseInstanceId }, index), confirmedAt: `2026-08-${String(day).padStart(2, '0')}T08:45:00Z` })),
    ...overrides,
  };
}

function working(reps: number, weightKg = 60, id = ''): WorkoutSetDraft {
  return { id, type: 'working', reps, weightKg };
}

describe('训练总结', () => {
  it('保留相邻场次的不可比原因，单列同单元更早的整场依据且不跨场算涨跌', () => {
    const first = planLog(1, [exercise(1, [working(10)])]);
    const wrongSide = planLog(2, [exercise(2, [{ id: '', type: 'working', split: { left: { reps: 8, weightKg: 60, confirmed: true }, right: {}, endedWith: 'left' } }])]);
    const incomplete = planLog(3, [exercise(3, [{ id: '', type: 'working', reps: 8 }])]);
    const different = planLog(4, [exercise(4, [working(8, 12)], { exerciseId: '0289' })]);
    const legs = planLog(5, [exercise(5, [working(10)])], { planSessionId: 'other' });
    const current = planLog(6, [exercise(6, [working(8, 65)])]);
    const summary = workoutSummary([current, legs, wrongSide, first, incomplete, different], current.id);
    expect(summary?.previous).toMatchObject({ logId: different.id, comparable: false, reason: expect.stringContaining('实际动作不同') });
    expect(summary?.previous?.volumeChangePercent).toBeUndefined();
    expect(summary?.earlierComparable).toEqual({ logId: first.id, localDate: first.localDate });
    const missing = workoutSummary([current, incomplete, first], current.id);
    expect(missing?.previous).toMatchObject({ logId: incomplete.id, volumeComparable: false, volumeComplete: false });
    expect(missing?.earlierComparable?.logId).toBe(first.id);
    expect(workoutSummary([current, first], current.id)?.earlierComparable).toBeUndefined();
    expect(workoutSummary([current, different, wrongSide], current.id)?.earlierComparable).toBeUndefined();
  });

  it('重复日志的身份不能用作对照或下一练回执', () => {
    const earlier = planLog(1, [exercise(1, [working(10)])]);
    const last = planLog(2, [exercise(2, [working(8)])]);
    const current = planLog(3, [exercise(3, [working(9)])]);
    const history = resolveWorkoutLogHistory([earlier, { ...earlier }, last, { ...last }, current], []);
    const summary = workoutSummary(history.logs, current.id, { byLog: history.byLog });
    expect(summary?.previous?.reason).toContain('重复');
    expect(summary?.earlierComparable).toBeUndefined();
    const receipt = { logId: last.id, log: last, nextSession: { id: 'second', name: '下一练', order: 1, cycleNumber: 2 } };
    expect(workoutSummary(history.logs, last.id, { receipt, byLog: history.byLog })?.nextSession).toBeUndefined();
  });

  it('更正训练日保留跨夜经过、累计暂停和训练用时，计时组仍单独取确认秒数', () => {
    const log = planLog(2, [exercise(2, [{ id: '', type: 'timed', durationSeconds: 45 }])], {
      startedAt: '2026-08-01T23:54:00.000+08:00', completedAt: '2026-08-02T00:09:30.000+08:00', pausedMs: 600_000, restSeconds: 30,
    });
    const summary = { elapsedSeconds: 930, pausedSeconds: 600, durationSeconds: 330, timedSeconds: 45, log: { restSeconds: 30, pausedMs: 600_000 } };
    expect(workoutSummary([log], log.id)).toMatchObject(summary);
    expect(workoutTimeMetrics(log, summary)).toEqual([
      { label: '训练用时', value: '5 分 30 秒' }, { label: '整场经过', value: '15 分 30 秒' },
      { label: '暂停', value: '10 分 0 秒' }, { label: '组间休息', value: '30 秒' },
    ]);
    const withoutRest = { ...log };
    delete withoutRest.restSeconds;
    expect(workoutTimeMetrics(withoutRest).at(-1)?.value).toBe('未记录');
    expect(workoutTimeMetrics({ ...log, restSeconds: 0 }).at(-1)?.value).toBe('0 秒');
    const history = resolveWorkoutLogHistory([log], []);
    const result = prepareWorkoutLogRevision(history.byLog.get(log.id), {
      kind: 'edit', logId: log.id, expectedHeadId: null, changes: { localDate: '2026-08-03' },
    }, 'move-day', '2026-08-05T12:00:00.000Z');
    if (result.status !== 'ready') throw new Error('日期更正应成功');
    const changed = resolveWorkoutLogHistory([log], [result.revision]);
    expect(changed.logs[0]?.localDate).toBe('2026-08-03');
    expect(workoutSummary(changed.logs, log.id)).toMatchObject(summary);
    const manual = { source: 'manual' as const, id: 'manual', entryId: 'entry', recordedAt: log.completedAt, localDate: log.localDate, exercises: log.exercises };
    expect(workoutSummary([manual], manual.id)).toMatchObject({ elapsedSeconds: null, pausedSeconds: null, durationSeconds: null, timedSeconds: 45 });
  });

  it('原定 10 组改练 6 组，保留原第 3 组后替换，热身与额外组不补目标，历史仍能定位原第 3 组', () => {
    const startedAt = '2026-08-01T08:30:00.000Z';
    const completedAt = '2026-08-01T09:30:00.000Z';
    const prescription = { sets: 10, repMin: 8, repMax: 10 };
    const session = {
      id: 'upper', order: 0, isDeload: true, name: '上肢', exercises: [{ id: 'press', exerciseId: '0025', order: 0, prescription }],
    };
    const plan: TrainingPlan = {
      id: 'p', name: '计划', splitCount: 3, currentSessionIndex: 0, cycleNumber: 1, createdAt: startedAt, updatedAt: startedAt,
      sessions: [session, { ...session, id: 'second', order: 1 }, { ...session, id: 'third', order: 2 }],
    };
    const reduced = { ...prescription, sets: 6 };
    const snapshot = createWorkoutTargetSnapshot(plan, session, [{ sourceRowId: 'press', exerciseId: '0025', prescription: reduced }])!;
    const draft: PlanWorkoutDraft = {
      id: 'partial', planId: plan.id, planSessionId: session.id, cycleNumber: 1, source: 'plan', startedAt, updatedAt: startedAt, targetSnapshot: snapshot,
      exercises: createWorkoutDraftExercises('partial', { ...session, exercises: [{ ...session.exercises[0]!, prescription: reduced }] },
        () => ({ chineseName: '卧推', englishName: 'Press' }), new Map()),
    };
    const row = draft.exercises[0]!;
    const scope = { draftId: draft.id, exerciseInstanceId: row.exerciseInstanceId };
    row.sets = [
      { id: generatedWarmupSetId(scope, 6), type: 'warmup', reps: 10, weightKg: 20, confirmedAt: startedAt },
      ...row.sets.map((set, index) => index === 2 ? { ...set, weightKg: 62.5, confirmedAt: startedAt } : set),
      { id: workoutSetId(scope, 7), type: 'working', weightKg: 99, reps: 1, confirmedAt: startedAt },
    ];
    row.nextSetSequence = 8;
    const paused = pauseWorkoutDraft(draft, startedAt);
    expect(projectWorkoutGoals(paused)).toMatchObject({ completedSets: 1, targetSets: 6, warmupSets: 1, extraSets: 1 });
    expect(projectWorkoutGoals(paused)).toEqual(projectWorkoutGoals(draft));
    expect(paused.exercises[0]!.finish).toBeUndefined();
    const changed = replaceWorkoutDraftExercise(draft, row, exerciseById.get('0289')!,
      { transferRemaining: true, previous: undefined, targets: reduced, restTargetSeconds: 90 }, startedAt);
    if (changed.status !== 'changed' || changed.draft.source !== 'plan') throw new Error('拆段替换应成功。');
    const next = changed.draft;
    const replacement = next.exercises[1]!;
    expect(projectWorkoutGoals(next)).toMatchObject({ originalSets: 10, targetSets: 6, completedSets: 1, extraSets: 1, warmupSets: 1 });
    replacement.sets = replacement.sets.map((set) => ({ ...set, confirmedAt: completedAt, weightKg: 12 }));
    const preview = projectWorkoutGoals(next);
    expect(preview).toMatchObject({
      isDeload: true, originalSets: 10, targetSets: 6, completedSets: 6, extraSets: 1, warmupSets: 1,
      rows: [{ originalExerciseId: '0025', exerciseId: '0025', actualExerciseIds: ['0025', '0289'] }],
    });
    session.isDeload = false;
    prescription.sets = 15;
    const log = createWorkoutLog(next, plan, session, completedAt, '2026-08-01', false);
    expect(log.exercises[0]).toMatchObject({ plannedSetCount: 1, plannedSequenceLimit: 6 });
    expect(log.exercises[1]).not.toHaveProperty('plannedSequenceLimit');
    expect(workoutSummary([log], log.id)?.goals).toEqual(preview);
    const original = latestWorkoutExerciseReferences([log], ['0025'], { before: completedAt }).get('0025');
    expect(workoutSetReference(original, 0, 'working')).toBeNull();
    expect(workoutSetReference(original, 2, 'working')?.values.weightKg).toBe(62.5);
    expect(workoutSetReference(original, 5, 'working')).toBeNull();
  });

  it('未做一侧、组型不匹配和恢复省略行均不补足本次分母', () => {
    const partial = exercise(1, [
      { id: '', type: 'working', split: { left: { reps: 8, weightKg: 10, confirmed: true }, right: {}, endedWith: 'left' } },
      { id: '', type: 'timed', durationSeconds: 30 },
    ]);
    const restored = exercise(1, [working(8)], { exerciseId: '0289', exerciseInstanceId: 'other', planExerciseId: 'omitted' });
    const log = planLog(1, [partial, restored], {
      targetSnapshot: { sessionIds: ['upper', 'second', 'third'], isDeload: false, rows: [
        { planExerciseId: 'press', originalExerciseId: '0025', exerciseId: '0025', originalSets: 2, targetSets: 2, type: 'working' },
        { planExerciseId: 'omitted', originalExerciseId: '0289', exerciseId: '0289', originalSets: 1, targetSets: 0, type: 'working' },
      ] },
    });
    expect(workoutSummary([log], log.id)?.goals).toMatchObject({
      originalSets: 3, targetSets: 2, completedSets: 0, partialSideSets: 1, timedSets: 1, extraSets: 2,
    });
  });

  it('没有成功记录时没有总结，首次只有实际摘要和已知时长', () => {
    expect(workoutSummary([], 'unknown')).toBeNull();
    const log = planLog(1, [exercise(1, [working(8)])]);
    expect(workoutSummary([log], log.id, { pendingLogId: log.id })).toBeNull();
    const summary = workoutSummary([log], log.id);
    expect(summary).toMatchObject({ durationSeconds: 1800, completedActions: 1, plannedActions: 1, effectiveSets: 1, volumeKg: 480, records: [] });
    expect(summary?.previous).toBeUndefined();
    expect(summary?.nextSession).toBeUndefined();
  });

  it('部分结果不把额外组冒充原组，临时、替换、跳过和未记录按行区分', () => {
    const extraSet = workoutSetId({ draftId: 'draft-2', exerciseInstanceId: 'press-row' }, 5);
    const original = exercise(2, [working(8), working(8, 30, extraSet)], { plannedSetCount: 2 });
    const retained = exercise(2, [working(8, 20)], { planExerciseId: 'retained', exerciseInstanceId: 'retained-original', plannedSetCount: 1 });
    const replaced = exercise(2, [working(9, 20)], {
      exerciseId: '0289', exerciseInstanceId: 'replacement-row', planExerciseId: 'retained', source: { kind: 'replacement', originalExerciseId: '0025' },
    });
    const temporary = { ...exercise(2, [{ id: '', type: 'timed', durationSeconds: 45 }], { exerciseId: '0001', exerciseInstanceId: 'temp', source: { kind: 'temporary' } }) };
    delete temporary.planExerciseId;
    const skipped = { ...exercise(2, [], { planExerciseId: 'skipped', completed: false, skipped: true, exerciseInstanceId: 'skipped' }) };
    const log = planLog(2, [original, retained, replaced, temporary, skipped]);
    const summary = workoutSummary([log], log.id);
    expect(summary).toMatchObject({ completedActions: 4, plannedActions: 3, effectiveSets: 4, volumeKg: 1060, timedSeconds: 45 });
    expect(summary?.rows.map(({ kind, status }) => [kind, status])).toEqual([
      ['planned', 'partial'], ['planned', 'completed'], ['replacement', 'completed'], ['temporary', 'completed'], ['planned', 'skipped'],
    ]);
    expect(summary?.rows[2]?.originalExerciseId).toBe('0025');
  });

  it('只按实际时间与稳定计划单元找到上次，组成变化和容量缺失时不显示增幅', () => {
    const first = planLog(1, [exercise(1, [working(8)])]);
    const other = planLog(2, [exercise(2, [working(10, 45)])], { planSessionId: 'another-upper' });
    const current = planLog(3, [exercise(3, [working(10)])], { sessionNameSnapshot: '改名后的上肢' });
    const future = planLog(4, [exercise(4, [working(10, 100)])]);
    const summary = workoutSummary([future, other, current, first], current.id);
    expect(summary?.previous).toEqual({
      logId: first.id, localDate: first.localDate, effectiveSets: 1, groupCountsKnown: true, volumeKg: 480,
      volumeGaps: { items: [], fieldCount: 0, groupCount: 0, legacyCount: 0 },
      hasKnownGroupCount: true, timedSeconds: 0, timedComparable: false, groupsComparable: true,
      volumeComplete: true, comparable: true, volumeComparable: true, groupsChangePercent: 0, volumeChangePercent: 25,
    });
    expect(summary?.records.filter(({ group }) => group.exerciseId === '0025').map(({ metric }) => metric)).toEqual(['set-volume', 'reps-at-weight']);

    const changed = planLog(3, [exercise(3, [working(10)], { exerciseId: '0289' })]);
    const comparison = workoutSummary([first, changed], changed.id)?.previous;
    expect(comparison).toMatchObject({ logId: first.id, comparable: false });
    expect(comparison?.volumeChangePercent).toBeUndefined();
    expect(comparison?.groupsChangePercent).toBeUndefined();

    const noWeight = planLog(1, [exercise(1, [{ id: '', type: 'working', reps: 8 }])]);
    expect(workoutSummary([noWeight, current], current.id)?.previous).toMatchObject({
      volumeKg: null, volumeComplete: false, comparable: true, volumeComparable: false, groupsChangePercent: 0,
    });
    expect(workoutSummary([noWeight, current], current.id)?.previous?.volumeChangePercent).toBeUndefined();
  });

  it('另一个动作相同也不能把只热身与正式组作对照，附加热身不破坏原有对照', () => {
    const warmup: WorkoutSetDraft = { id: '', type: 'warmup', reps: 5, weightKg: 20 };
    const other = (day: number) => exercise(day, [working(10, 20)], { exerciseInstanceId: 'other', exerciseId: '0289' });
    const previous = planLog(1, [exercise(1, [working(10), working(10)]), other(1)]);
    const light = planLog(2, [exercise(2, [warmup]), other(2)]);
    const summary = workoutSummary([previous, light], light.id);
    expect(summary).toMatchObject({
      effectiveSets: 1, volumeKg: 200,
      previous: { effectiveSets: 3, volumeKg: 1400, comparable: false, groupsComparable: false, volumeComparable: false },
    });
    expect(summary?.previous?.reason).toContain('热身');
    expect(summary?.previous).not.toHaveProperty('volumeChangePercent');
    expect(summary?.previous).not.toHaveProperty('groupsChangePercent');
    const full = planLog(3, [exercise(3, [warmup, working(10), working(10)]), other(3)]);
    expect(workoutSummary([previous, full], full.id)?.previous).toMatchObject({
      comparable: true, groupsComparable: true, volumeComparable: true, groupsChangePercent: 0, volumeChangePercent: 0,
    });
  });

  it('0340 的第二组缺重量时保留两组和已知小计，补齐后容量才可比较', () => {
    const logged = (day: number, complete: boolean) => planLog(day, [exercise(day, [
      working(9, 12.5), complete ? working(8, 12.5) : { id: '', type: 'working', reps: 8 },
    ], { exerciseId: '0340', chineseNameSnapshot: '哑铃仰卧锤式推举' })]);
    for (const previousComplete of [false, true]) {
      const current = logged(2, !previousComplete);
      const summary = workoutSummary([logged(1, previousComplete), current], current.id);
      expect(summary).toMatchObject({
        effectiveSets: 2, volumeComplete: !previousComplete, volumeKg: previousComplete ? 112.5 : 212.5,
        rows: [{ volumeComplete: !previousComplete }],
        previous: {
          effectiveSets: 2, volumeComplete: previousComplete, volumeKg: previousComplete ? 212.5 : 112.5,
          comparable: true, groupsChangePercent: 0, volumeComparable: false,
        },
      });
      expect(summary?.previous?.volumeChangePercent).toBeUndefined();
      expect(summary?.volumeGaps.fieldCount).toBe(previousComplete ? 1 : 0);
      expect(summary?.previous?.volumeGaps.fieldCount).toBe(previousComplete ? 0 : 1);
    }

    const complete = logged(2, true);
    expect(workoutSummary([logged(1, true), complete], complete.id)?.previous).toMatchObject({
      comparable: true, volumeComparable: true, groupsChangePercent: 0, volumeChangePercent: 0,
    });
    const dated = (day: number, complete: boolean) => {
      const log = logged(day, complete);
      const localDate = '2026-12-' + day;
      return { ...log, localDate, startedAt: localDate + 'T08:30:00Z', completedAt: localDate + 'T09:00:00Z',
        exercises: log.exercises.map((row) => ({ ...row, sets: row.sets!.map((set) => ({ ...set, confirmedAt: localDate + 'T08:45:00Z' })) })) };
    };
    const before = dated(19, false);
    const after = dated(22, true);
    const logs = [before, after];
    const detail = workoutSummary(logs, after.id)!.previous!.volumeGaps.items[0]!;
    expect(detail).toMatchObject({ exerciseName: '哑铃仰卧锤式推举', setNumber: 2, reps: 8, field: 'weightKg' });
    const target = detail.target!;
    const view = resolveWorkoutLogHistory(logs, []).byLog.get(before.id);
    const located = resolveWorkoutVolumeTarget(view, target);
    if (located.status !== 'ready') throw new Error('预期定位上一场第二组');
    const prepared = prepareWorkoutLogRevision(view, {
      kind: 'edit', logId: target.logId, expectedHeadId: located.expectedHeadId,
      changes: { sets: [{ exerciseKey: target.exerciseKey, setId: target.setId, weightKg: 12.5 }] },
    }, 'fill', after.completedAt);
    if (prepared.status !== 'ready') throw new Error('预期补记第二组重量');
    const fixed = resolveWorkoutLogHistory(logs, [prepared.revision]);
    expect(computeTrainingVolume(fixed.logs)).toEqual({ totalSets: 4, totalVolumeKg: 425 });
    expect(workoutSummary(fixed.logs, after.id)?.previous).toMatchObject({ volumeChangePercent: 0, volumeGaps: { items: [] } });
    const different = { ...after, exercises: [{ ...after.exercises[0]!, exerciseId: '0025' }] };
    expect(workoutSummary([fixed.logs[0]!, different], after.id)?.previous?.volumeComparable).toBe(false);
    const undo = prepareWorkoutLogRevision(fixed.byLog.get(before.id), {
      kind: 'undo', logId: before.id, expectedHeadId: 'fill',
    }, 'revert', after.completedAt);
    if (undo.status !== 'ready') throw new Error('预期可撤销补记');
    const reverted = resolveWorkoutLogHistory(logs, [prepared.revision, undo.revision]);
    expect(workoutSummary(reverted.logs, after.id)?.previous).toMatchObject({
      volumeKg: 112.5, volumeComparable: false, volumeGaps: { items: [detail] },
    });
    expect(before.exercises[0]!.sets![1]!.weightKg).toBeUndefined();
  });

  it('同一时间按稳定顺序比较，旧动作缺少 ID 或成绩值时保留未知', () => {
    const current = planLog(2, [exercise(2, [working(10)])], { id: 'a-current' });
    const tiedEarlier = planLog(2, [exercise(2, [working(8)])], { id: 'b-earlier', sourceDraftId: 'older-tied-draft' });
    expect(workoutSummary([tiedEarlier, current], current.id)?.previous?.logId).toBe(tiedEarlier.id);
    expect(workoutSummary([current, tiedEarlier], current.id)?.records).toMatchObject([
      { metric: 'set-volume', value: 600 }, { metric: 'reps-at-weight', value: 10 },
    ]);

    const oldRow = exercise(3, []);
    delete oldRow.setModel;
    delete oldRow.planExerciseId;
    const oldLog = planLog(3, [oldRow]);
    const summary = workoutSummary([current, oldLog], oldLog.id);
    expect(summary).toMatchObject({ plannedActions: null, groupCountsKnown: false, rows: [{ groupCountsKnown: false }] });
    expect(summary?.previous?.groupsChangePercent).toBeUndefined();
  });

  it('自由训练没有计划分母或下一练，只有真实成功凭据能展示当时的下一练', () => {
    const log = planLog(1, [exercise(1, [working(8)])], { completedCycle: true });
    const receipt: WorkoutSummaryReceipt = { logId: log.id, log, nextSession: { id: 'first-session', name: '最初的第 1 练', order: 0, cycleNumber: 2 } };
    expect(workoutSummary([log], log.id, { receipt })?.nextSession).toEqual(receipt.nextSession);
    expect(workoutSummary([{ ...log }], log.id, { receipt })?.nextSession).toBeUndefined();

    const free: FreeWorkoutLog = {
      id: log.id, sourceDraftId: 'draft-free', source: 'free', localDate: log.localDate, startedAt: log.startedAt, completedAt: log.completedAt,
      exercises: log.exercises,
    };
    expect(workoutSummary([free], free.id, { receipt })).toMatchObject({ completedActions: 1, plannedActions: null, rows: [{ kind: 'free' }] });
    expect(workoutSummary([free], free.id, { receipt })?.nextSession).toBeUndefined();
    expect(workoutSummary([free], free.id, { receipt })?.previous).toBeUndefined();
  });
});
