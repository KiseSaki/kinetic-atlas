import { describe, expect, it, vi } from 'vitest';
import { createWorkoutDraftExercises, createWorkoutExerciseSetState, createWorkoutLog, latestWorkoutExerciseReferences, workoutSetId } from '@/services/training-cycle-service';
import { dissolveWorkoutSuperset } from '@/services/workout-adjustment-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import {
  applyWorkoutTargetToDraft, assessWorkoutTarget, canApplyWorkoutTarget, compareWorkoutOriginalTargets, compareWorkoutTargetSuperset, draftWorkoutTargetBasis,
  recentWorkoutPerformance, sessionWorkoutTargetBasis, workoutTargetReference, type WorkoutTargetRule,
} from '@/services/workout-target-service';
import { useUserStore } from '@/stores/user-store';
import { selectWorkoutTargetRule, useWorkoutTargetRules } from '@/stores/workout-target-rules';
import type {
  ManualWorkoutLog, PlanSuperset, PlanWorkoutDraft, PlanWorkoutLog, TrainingPlan, WorkoutDraftExercise, WorkoutExerciseResult, WorkoutSetDraft,
} from '@/types/training';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));

const exerciseId = '0025';
const prescription = { sets: 4, repMin: 8, repMax: 10 };
const rule: WorkoutTargetRule = { enabled: true, incrementKg: 2.5, repMin: 8, repMax: 10 };
const startTime = '2026-08-05T09:00:00Z';
const targetPlan: TrainingPlan = {
  id: 'plan-a', name: '原处方样例', splitCount: 3, currentSessionIndex: 0, cycleNumber: 1, createdAt: startTime, updatedAt: startTime,
  sessions: ['upper', 'lower', 'other'].map((id, order) => ({ id, order, name: id, exercises: [{ id: 'bench', exerciseId, order: 0, prescription }] })),
};
const targetSession = targetPlan.sessions[0]!;
const targetSnapshot = createWorkoutTargetSnapshot(targetPlan, targetSession)!;
const opts = { planId: 'plan-a', planSessionId: 'upper', planExerciseId: 'bench', exerciseId, prescription, rule, targetSnapshot, before: startTime };

function supersetFixture(supersets: PlanSuperset[]) {
  const session = { ...targetSession, supersets, exercises: [
    targetSession.exercises[0]!,
    { id: 'pull', exerciseId: '0662', order: 1, prescription },
    { id: 'other-row', exerciseId: '0289', order: 2, prescription },
  ] };
  const plan = { ...targetPlan, sessions: [session, ...targetPlan.sessions.slice(1)] };
  const id = 'super-original';
  const startedAt = '2026-08-02T08:00:00Z';
  const draft: PlanWorkoutDraft = {
    id, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: 1, startedAt, updatedAt: startedAt,
    supersets, targetSnapshot: createWorkoutTargetSnapshot(plan, session)!,
    exercises: createWorkoutDraftExercises(id, session, () => ({ chineseName: '样例动作', englishName: 'Fixture' }), new Map()),
  };
  const finish = (input = draft) => createWorkoutLog({
    ...input, exercises: input.exercises.map((row) => ({ ...row,
      sets: row.sets.map((set) => ({ ...set, weightKg: 60, reps: 10, confirmedAt: startedAt })) })),
  }, plan, session, '2026-08-02T09:00:00Z', '2026-08-02', false);
  return { plan, session, draft, finish };
}

function log(day: number, values: readonly [number, number][] = [[60, 10], [60, 10], [60, 10], [60, 10]], overrides: Partial<WorkoutExerciseResult> = {}): PlanWorkoutLog {
  const localDate = `2026-08-${String(day).padStart(2, '0')}`;
  const completedAt = `${localDate}T09:00:00Z`;
  const scope = { draftId: `draft-${day}`, exerciseInstanceId: 'bench-row' };
  const sets: WorkoutSetDraft[] = values.map(([weightKg, reps], sequence) => ({ id: workoutSetId(scope, sequence), type: 'working', reps, weightKg, confirmedAt: completedAt }));
  return {
    source: 'plan', id: `log-${day}`, sourceDraftId: scope.draftId, localDate, targetSnapshot,
    startedAt: `${localDate}T08:00:00Z`, completedAt, planId: 'plan-a', planNameSnapshot: '力量',
    planSessionId: 'upper', sessionNameSnapshot: '上肢', sessionOrderSnapshot: 0, cycleNumber: 1, completedCycle: false,
    exercises: [{
      exerciseId, planExerciseId: 'bench', exerciseInstanceId: scope.exerciseInstanceId, chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press',
      setModel: 'confirmed', completed: true, plannedSetCount: 4, sets, ...overrides,
    }],
  };
}

describe('近期动作表现', () => {
  it('仅核对三场独立的单组高点，待保存、重复和未完成日志不凑样本', () => {
    const first = log(1);
    const second = log(2);
    const third = log(3);
    expect(recentWorkoutPerformance([third], exerciseId)).toMatchObject({ sameTopSet: false, sessions: [{ logId: 'log-3' }] });
    expect(recentWorkoutPerformance([third, third, second, first], exerciseId, 'log-1').sameTopSet).toBe(false);
    const result = recentWorkoutPerformance([second, log(4, [], { completed: false }), first, third], exerciseId);
    expect(result.sameTopSet).toBe(true);
    expect(result.sessions.map((session) => session.logId)).toEqual(['log-3', 'log-2', 'log-1']);
    expect(result.sameWeight).toEqual({ weightKg: 60, reps: [10, 10, 10] });
  });

  it('在最高重量不同的三场中对比共同重量，并按实际组数显示', () => {
    const result = recentWorkoutPerformance([
      log(1, [[55, 11], [60, 8], [65, 5]]), log(2, [[60, 9]]), log(3, [[60, 10], [67.5, 5]]),
    ], exerciseId);
    expect(result.sameTopSet).toBe(false);
    expect(result.sameWeight).toEqual({ weightKg: 60, reps: [10, 9, 8] });
    expect(result.sessions.map(({ maxWeightKg, repsAtMaxWeight, effectiveSets }) => [maxWeightKg, repsAtMaxWeight, effectiveSets])).toEqual([
      [67.5, 5, 2], [60, 9, 1], [65, 5, 3],
    ]);
  });
  it('单组高点相同仍保留 4→2→1 的组量、缺重和递减组构成', () => {
    const middle = log(2, [[60, 10], [60, 9]]);
    middle.exercises[0]!.sets![0]!.type = 'drop';
    delete middle.exercises[0]!.sets![1]!.weightKg;
    const result = recentWorkoutPerformance([log(1), middle, log(3, [[60, 10]])], exerciseId);
    expect(result.sameTopSet).toBe(true);
    expect(result.sessions.map((s) => [s.effectiveSets, s.comparableSets, s.comparableDrops])).toEqual([
      [1, 1, 0], [2, 1, 1], [4, 4, 0],
    ]);
  });
});

describe('下次参考', () => {
  it('4 组同为 60 kg 且达到 10 次时，按手动启用的步长建议 62.5 kg × 8', () => {
    const logs = [log(1), log(2), log(3)];
    expect(workoutTargetReference(logs, opts)).toEqual({
      weightKg: 62.5, reps: 8, previousWeightKg: 60, previousLogId: 'log-3', previousLocalDate: '2026-08-03',
      targetSets: 4, achievedReps: 10, incrementKg: 2.5,
    });
    expect(workoutTargetReference(logs, { ...opts, rule: undefined })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, rule: { ...rule, enabled: false } })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, rule: { enabled: true, repMin: 8, repMax: 10 } })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, rule: { enabled: true, incrementKg: 2.5, repMax: 10 } })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, rule: { ...rule, repMax: 12 } })).toBeNull();
    const differentRule = { ...rule, repMin: 6, repMax: 9 };
    const review = assessWorkoutTarget(logs, opts, differentRule, opts);
    expect(review).toMatchObject({ status: 'review', reason: expect.stringContaining('原计划次数 8–10 次，当前规则 6–9 次') });
    expect(workoutTargetReference(logs, { ...opts, rule: differentRule })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, rule: differentRule, reviewed: review })).toMatchObject({ reps: 6, weightKg: 62.5 });
    expect(workoutTargetReference(logs, { ...opts, prescription: undefined })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, prescription: { sets: 4, durationSeconds: 30 } })).toBeNull();
    expect(workoutTargetReference(logs, { ...opts, before: '2026-08-02T09:00:00Z' })?.previousLogId).toBe('log-2');
  });

  it('同名同组不等同原处方一致，分别核对次数、计时时长和休息', () => {
    const entry = log(2);
    const nextRow = { ...targetSession.exercises[0]!, prescription: { sets: 4, repMin: 6, repMax: 8, restSeconds: 0 } };
    const session = { ...targetSession, exercises: [nextRow] };
    const current = { ...targetPlan, sessions: [session, ...targetPlan.sessions.slice(1)] };
    const assessment = assessWorkoutTarget([entry], sessionWorkoutTargetBasis(current, session, nextRow), rule, { before: startTime });
    expect(assessment).toMatchObject({ status: 'blocked', reason: expect.stringContaining('次数 8–10 次 → 6–8 次，组间休息 90 秒 → 0 秒') });
    expect(assessment.reference).toBeUndefined();

    const timed = { ...nextRow, prescription: { sets: 4, durationSeconds: 30, restSeconds: 0 } };
    const timedSession = { ...targetSession, exercises: [timed] };
    const timedPlan = { ...targetPlan, sessions: [timedSession, ...targetPlan.sessions.slice(1)] };
    const longer = { ...timedSession, exercises: [{ ...timed, prescription: { ...timed.prescription, durationSeconds: 45 } }] };
    expect(compareWorkoutOriginalTargets(createWorkoutTargetSnapshot(timedPlan, timedSession)!, createWorkoutTargetSnapshot(timedPlan, longer)!))
      .toMatchObject({ status: 'different', reason: expect.stringContaining('时长 30 秒 → 45 秒') });
  });

  it('最近旧快照不能被更早的完整证据顶替，组数不变的临时休息也阻止加重', () => {
    const unknownSnapshot = { ...targetSnapshot, rows: targetSnapshot.rows.map(({ prescriptionEvidence: _evidence, ...row }) => row) };
    const newest = { ...log(3), targetSnapshot: unknownSnapshot };
    expect(compareWorkoutOriginalTargets(unknownSnapshot, unknownSnapshot)).toMatchObject({ status: 'unknown' });
    expect(assessWorkoutTarget([log(2), newest], opts, rule)).toMatchObject({ status: 'blocked', reason: expect.stringContaining('缺少本次或上次的原处方证据') });
    const adjusted = createWorkoutTargetSnapshot(targetPlan, targetSession, [
      { sourceRowId: 'bench', exerciseId, prescription: { ...prescription, restSeconds: 0 } },
    ])!;
    expect(assessWorkoutTarget([log(2)], { ...opts, targetSnapshot: adjusted }, rule)).toMatchObject({
      status: 'blocked', reason: expect.stringContaining('组间休息 90 秒 → 0 秒'),
    });
    expect(assessWorkoutTarget([log(2), { ...log(3), targetSnapshot: adjusted }], opts, rule)).toMatchObject({
      status: 'blocked', reason: expect.stringContaining('开练时临时调整了处方'),
    });
  });

  it('轮休或组序变化会阻止加重，双方同样的超级组和明确无组仍可核对', () => {
    const group = { exerciseIds: ['bench', 'pull'], restSeconds: 90 };
    const old = supersetFixture([{ ...group, exerciseIds: [...group.exerciseIds] }]);
    const original = old.finish();
    expect(original.targetSnapshot?.supersets).toEqual([group]);
    expect(original.targetSnapshot?.supersets?.[0]?.exerciseIds).not.toBe(old.session.supersets[0]?.exerciseIds);
    const assess = (current: ReturnType<typeof supersetFixture>, source = original) =>
      assessWorkoutTarget([source], sessionWorkoutTargetBasis(current.plan, current.session, current.session.exercises[0]!), rule, { before: startTime });
    expect(assess(supersetFixture([group]))).toMatchObject({ status: 'ready', reference: { weightKg: 62.5 } });
    const lowered = supersetFixture([{ ...group, restSeconds: 30 }]);
    expect(assess(lowered)).toMatchObject({ status: 'blocked', reason: expect.stringContaining('90 秒 → 30 秒') });
    const reordered = supersetFixture([{ ...group, exerciseIds: ['pull', 'bench'] }]);
    expect(assess(reordered)).toMatchObject({ status: 'blocked', reason: expect.stringContaining('成员或顺序') });
    const changedMember = supersetFixture([{ ...group, exerciseIds: ['bench', 'other-row'] }]);
    expect(assess(changedMember)).toMatchObject({ status: 'blocked', reason: expect.stringContaining('成员或顺序') });
    const none = supersetFixture([]);
    expect(assess(none)).toMatchObject({ status: 'blocked', reason: expect.stringContaining('取消了超级组') });
    expect(assess(old, none.finish())).toMatchObject({ status: 'blocked', reason: expect.stringContaining('增加了超级组') });
    expect(assess(none, none.finish()).status).toBe('ready');
    const legacy = { ...original.targetSnapshot! };
    delete legacy.supersets;
    expect(assess(old, { ...original, targetSnapshot: legacy })).toMatchObject({ status: 'blocked', reason: expect.stringContaining('缺少本次或上次的超级组证据') });
    expect(compareWorkoutTargetSuperset(old.draft.targetSnapshot!, lowered.draft.targetSnapshot!, 'other-row')).toEqual({ status: 'same' });
    expect(compareWorkoutTargetSuperset(old.draft.targetSnapshot!, lowered.draft.targetSnapshot!, 'bench').status).toBe('different');
  });

  it('训练中主动解组后当前稿和打卡均不能按完整原超级组提供进阶参考', () => {
    const fixture = supersetFixture([{ exerciseIds: ['bench', 'pull'], restSeconds: 90 }]);
    const result = dissolveWorkoutSuperset(fixture.draft, fixture.draft.exercises[0]!.exerciseInstanceId, '2026-08-02T08:05:00Z');
    if (result.status !== 'changed' || result.draft.source !== 'plan') throw new Error('样例应能解组');
    const edited = result.draft;
    const firstRow = edited.exercises[0]!;
    const source = fixture.finish(edited);
    expect(source.targetSnapshot).toMatchObject({ supersets: fixture.draft.supersets, supersetsChanged: true });
    expect(edited.targetSnapshot?.supersetsChanged).toBeUndefined();
    expect(canApplyWorkoutTarget(edited, firstRow, firstRow.sets[0]!.id)).toBe(false);
    expect(assessWorkoutTarget([], draftWorkoutTargetBasis(edited, firstRow, firstRow.sets[0]!.id), rule, { before: startTime }))
      .toMatchObject({ status: 'blocked', reason: expect.stringContaining('与开练安排不同') });
    expect(assessWorkoutTarget([source], sessionWorkoutTargetBasis(fixture.plan, fixture.session, fixture.session.exercises[0]!), rule, { before: startTime }))
      .toMatchObject({ status: 'blocked', reason: expect.stringContaining('开练后变化') });
  });

  it('最新来源有无效的更正时不显示加重，非来源日志的诊断不取消参考', () => {
    const newest = log(3);
    const older = log(2);
    const byLatest = resolveWorkoutLogHistory([older, newest], [{ kind: 'quarantined', id: 'invalid', logId: newest.id, reason: 'invalid-shape' }]);
    expect(assessWorkoutTarget(byLatest.logs, opts, rule, { before: opts.before, byLog: byLatest.byLog })).toMatchObject({
      status: 'blocked', reason: expect.stringContaining('无效或不完整的更正'),
    });
    const byOlder = resolveWorkoutLogHistory([older, newest], [{ kind: 'quarantined', id: 'invalid', logId: older.id, reason: 'invalid-shape' }]);
    expect(assessWorkoutTarget(byOlder.logs, opts, rule, { before: opts.before, byLog: byOlder.byLog })).toMatchObject({ status: 'ready', evidence: { logId: newest.id } });
  });

  it('本次或最新来源标为减量时不建议增加重量，不回退到更早达标场次', () => {
    const earlier = log(1);
    const deload = log(2);
    deload.targetSnapshot = { ...targetSnapshot, isDeload: true };
    expect(workoutTargetReference([earlier], { ...opts, targetSnapshot: deload.targetSnapshot })).toBeNull();
    expect(workoutTargetReference([earlier, deload], opts)).toBeNull();
    expect(latestWorkoutExerciseReferences([earlier, deload], [exerciseId]).get(exerciseId)?.logId).toBe(deload.id);
  });

  it('最近同单元换走原动作、没有开练目标或最近该动作另有来源，都不能跳回更早完整记录', () => {
    const earlier = log(1);
    const replaced = log(2, undefined, { exerciseId: '0289', source: { kind: 'replacement', originalExerciseId: exerciseId } });
    replaced.targetSnapshot = { ...targetSnapshot, rows: [{ ...targetSnapshot.rows[0]!, exerciseId: '0289' }] };
    const legacy = log(2);
    delete legacy.targetSnapshot;
    for (const latest of [replaced, legacy, { ...log(2), planId: 'other-plan' }, { ...log(2), planSessionId: 'lower' }]) {
      expect(workoutTargetReference([earlier, latest], opts)).toBeNull();
    }
    expect(latestWorkoutExerciseReferences([earlier, replaced], [exerciseId], opts).get(exerciseId)?.logId).toBe(earlier.id);
    expect(workoutTargetReference([earlier], { ...opts, targetSnapshot: undefined })).toBeNull();
    const history = resolveWorkoutLogHistory([earlier, { ...earlier }], []);
    expect(workoutTargetReference(history.logs, { ...opts, byLog: history.byLog })).toBeNull();
  });

  it('按本地日历天计间隔，13 天给出原组依据，14 天核对前隐藏数值，更正、规则变化或跨日需重看', () => {
    const source = log(1);
    const now = new Date(2026, 7, 15, 0, 1).toISOString();
    const ready = assessWorkoutTarget([source], opts, rule, { now: new Date(2026, 7, 14, 23, 59).toISOString() });
    expect(ready).toMatchObject({
      status: 'ready', reference: { weightKg: 62.5 }, evidence: {
        intervalDays: 13, logId: source.id, planId: source.planId, planSessionId: source.planSessionId, planExerciseId: 'bench',
        exerciseInstanceId: 'bench-row', exerciseNumber: 1, setNumber: 1, setId: source.exercises[0]!.sets![0]!.id,
      },
    });
    const reviewed = assessWorkoutTarget([source], opts, rule, { now });
    expect(reviewed).toMatchObject({ status: 'review', evidence: { intervalDays: 14 } });
    expect(reviewed.reference).toBeUndefined();
    expect(assessWorkoutTarget([source], opts, rule, { now, reviewed }).reference?.weightKg).toBe(62.5);
    expect(assessWorkoutTarget([source], opts, rule, { now, reviewed: { ...reviewed } }).status).toBe('review');
    expect(assessWorkoutTarget([{ ...source }], opts, rule, { now, reviewed }).status).toBe('review');
    expect(assessWorkoutTarget([source], opts, { ...rule }, { now, reviewed }).status).toBe('review');
    expect(assessWorkoutTarget([source], opts, rule, { now: new Date(2026, 7, 16, 0, 1).toISOString(), reviewed }).status).toBe('review');
    expect(assessWorkoutTarget([log(1, [[60, 8]])], opts, rule, { now, reviewed }).status).toBe('blocked');
  });

  it('直接按记录的小数精度加步长，带入值没有浮点尾差', () => {
    const previous = log(1, [[20.1, 10], [20.1, 10], [20.1, 10], [20.1, 10]]);
    expect(workoutTargetReference([previous], { ...opts, rule: { ...rule, incrementKg: 0.2 } })?.weightKg).toBe(20.3);
  });

  it('最新部分完成、负重不一致或额外组补位时，即使前一场完整也不给加量', () => {
    const earlier = log(1);
    const partial = log(2, [[60, 10], [60, 10], [60, 10]]);
    expect(workoutTargetReference([earlier, partial], opts)).toBeNull();
    expect(workoutTargetReference([earlier, log(2, [[60, 10], [60, 10], [60, 10], [60, 9]])], opts)).toBeNull();
    expect(workoutTargetReference([earlier, log(2, [[60, 10], [60, 10], [60, 10], [62.5, 10]])], opts)).toBeNull();
    const row = partial.exercises[0]!;
    const extra = { ...row.sets![0]!, id: workoutSetId({ draftId: partial.sourceDraftId!, exerciseInstanceId: row.exerciseInstanceId! }, 4) };
    expect(workoutTargetReference([earlier, { ...partial, exercises: [{ ...row, sets: [...row.sets!, extra] }] }], opts)).toBeNull();
    expect(workoutTargetReference([earlier, log(2, [], { completed: false, skipped: true })], opts)).toBeNull();
  });

  it('来源为自由训练、旧汇总、计时或辅助动作时不推算参考', () => {
    const previous = log(1);
    const free = { ...log(2), source: 'free' as const, sourceDraftId: 'draft-2' };
    const aggregate = { ...log(2).exercises[0]! };
    delete aggregate.setModel;
    delete aggregate.sets;
    const timed = log(2, [], { sets: [{ id: 'timer', type: 'timed', durationSeconds: 45, confirmedAt: startTime }] });
    expect(workoutTargetReference([previous, free], opts)).toBeNull();
    expect(workoutTargetReference([previous, { ...log(2), exercises: [{ ...aggregate, actualSets: 4, actualWeightKg: 60, actualReps: 10 }] }], opts)).toBeNull();
    expect(workoutTargetReference([previous, timed], opts)).toBeNull();
    expect(workoutTargetReference([log(1, undefined, { exerciseId: '0017' })], { ...opts, exerciseId: '0017' })).toBeNull();
    expect(workoutTargetReference([log(1, undefined, { source: { kind: 'replacement', originalExerciseId: '0289' } })], opts)).toBeNull();
  });

  it('开练前参考和加量共用截止日，不让同日补录、待保存、本稿或旧异常未来日期抢占最新场次', () => {
    const today = new Date(2026, 7, 6, 12);
    const manual: ManualWorkoutLog = {
      id: 'manual', source: 'manual', entryId: 'entry', recordedAt: today.toISOString(), localDate: '2026-08-06',
      exercises: [{
        exerciseId, chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench press', source: { kind: 'temporary' },
        setModel: 'manual', completed: true, sets: [{ id: 'manual-set', type: 'working', weightKg: 45, reps: 10 }],
      }],
    };
    const logs = [manual, { ...log(5), localDate: '2099-01-01' }, log(4), log(3), log(2)];
    const filter = { before: today.toISOString(), pendingLogId: 'log-4', excludeDraftId: 'draft-3' };
    const latest = (before: string) => latestWorkoutExerciseReferences(logs, [exerciseId], { ...filter, before }).get(exerciseId);
    expect(latest(filter.before)).toMatchObject({ logId: 'log-2' });
    expect(workoutTargetReference(logs, { ...opts, ...filter })).toMatchObject({ previousLogId: 'log-2', previousWeightKg: 60 });
    const tomorrow = new Date(2026, 7, 7, 0).toISOString();
    expect(latest(tomorrow)).toMatchObject({ logId: 'manual', sets: [{ weightKg: 45 }] });
    expect(workoutTargetReference(logs, { ...opts, ...filter, before: tomorrow })).toBeNull();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(today);
      expect(workoutTargetReference([manual, log(2), log(10)], { ...opts, before: undefined })?.previousLogId).toBe('log-2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('点击只写当前组输入，规则过期、选错组和已确认后不可重复盖写', async ({ onTestFinished }) => {
    await useUserStore.persist.rehydrate();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(startTime) });
    onTestFinished(() => { vi.useRealTimers(); });
    const actions = useUserStore.getState();
    const plan = actions.createPlan({
      name: '参考样例', splitCount: 3,
      sessions: ['上肢', '第二练', '第三练'].map((name, index) => ({
        name, exercises: [{ id: `bench-${index}`, exerciseId, order: 0, prescription }],
      })),
    });
    const scope = { draftId: 'current-draft', exerciseInstanceId: 'current-exercise' };
    const sets = createWorkoutExerciseSetState(scope, prescription);
    const item: WorkoutDraftExercise = {
      exerciseId, planExerciseId: plan.sessions[0]!.exercises[0]!.id, chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press',
      exerciseInstanceId: scope.exerciseInstanceId, plannedSetCount: sets.plannedSetCount, nextSetSequence: sets.nextSetSequence,
      prescriptionTargets: { repMin: 8, repMax: 10 }, restTargetSeconds: 90, sets: sets.sets,
    };
    const snapshot = createWorkoutTargetSnapshot(plan, plan.sessions[0]!)!;
    const draft: PlanWorkoutDraft = {
      id: scope.draftId, source: 'plan', planId: plan.id, planSessionId: plan.sessions[0]!.id, cycleNumber: plan.cycleNumber, targetSnapshot: snapshot,
      startedAt: startTime, updatedAt: startTime, exercises: [item],
    };
    const logs = [log(1), log(2), log(3)].map((entry) => ({
      ...entry, planId: plan.id, planSessionId: draft.planSessionId, targetSnapshot: snapshot,
      exercises: entry.exercises.map((exercise) => ({ ...exercise, planExerciseId: item.planExerciseId! })),
    }));
    useUserStore.setState({ activeWorkout: draft, workoutLogs: logs, plans: [plan] });
    const row = { ...scope, setId: item.sets[0]!.id };
    const basis = draftWorkoutTargetBasis(draft, item, row.setId);
    const old = assessWorkoutTarget(logs, basis, rule).reference!;
    expect(actions.applyWorkoutTargetReference(row, old).status).toBe('blocked');
    useWorkoutTargetRules.getState().setRule(basis!, { ...rule, incrementKg: 5 });
    expect(actions.applyWorkoutTargetReference(row, old).status).toBe('blocked');
    useWorkoutTargetRules.getState().setRule(basis!, rule);
    const currentRule = selectWorkoutTargetRule(useWorkoutTargetRules.getState(), basis!)!;
    const proposal = assessWorkoutTarget(logs, basis, currentRule).reference!;
    const edited = { ...item, sets: [{ ...item.sets[0]!, weightKg: 47.5 }, ...item.sets.slice(1)] };
    expect(applyWorkoutTargetToDraft({ ...draft, exercises: [edited] }, row, proposal, logs, currentRule, startTime).status).toBe('blocked');
    expect(applyWorkoutTargetToDraft(draft, row, proposal, logs.map((entry) => ({ ...entry })), currentRule, startTime).status).toBe('blocked');
    expect(applyWorkoutTargetToDraft(draft, row, proposal, logs, currentRule, '2026-08-06T09:00:00Z').status).toBe('blocked');
    const delayed = '2026-08-18T09:00:00Z';
    const reviewed = assessWorkoutTarget(logs, basis, currentRule, { now: delayed });
    expect(reviewed.status).toBe('review');
    const reviewedProposal = assessWorkoutTarget(logs, basis, currentRule, { now: delayed, reviewed }).reference!;
    expect(applyWorkoutTargetToDraft(draft, row, reviewedProposal, logs, currentRule, delayed).status).toBe('changed');
    expect(useUserStore.getState().activeWorkout).toBe(draft);
    expect(actions.applyWorkoutTargetReference(row, { ...proposal, previousLocalDate: '2026-08-01' }).status).toBe('blocked');
    expect(actions.applyWorkoutTargetReference({ ...row, draftId: 'other-draft' }, proposal).status).toBe('blocked');
    expect(actions.applyWorkoutTargetReference({ ...row, setId: item.sets[1]!.id }, proposal).status).toBe('blocked');
    expect(canApplyWorkoutTarget(draft, item, workoutSetId(scope, 4))).toBe(false);
    expect(actions.applyWorkoutTargetReference(row, proposal).status).toBe('changed');
    const next = useUserStore.getState().activeWorkout!;
    expect(next.exercises[0]?.sets[0]).toEqual({ type: 'working', id: row.setId, weightKg: 62.5, reps: 8 });
    expect(next.exercises[0]?.sets.slice(1)).toEqual(item.sets.slice(1));
    expect(useUserStore.getState().plans[0]).toBe(plan);
    expect(useUserStore.getState().workoutLogs).toBe(logs);
    expect(actions.applyWorkoutSetCommand({ ...row, kind: 'confirm', confirmedAt: startTime }).status).toBe('changed');
    expect(actions.applyWorkoutTargetReference(row, proposal).status).toBe('blocked');
  });
});
