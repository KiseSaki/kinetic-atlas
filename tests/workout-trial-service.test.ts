import { describe, expect, it } from 'vitest';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import {
  applyWorkoutDraftSetCommand, createWorkoutDraftExercises, createWorkoutLog, finishReviewedWorkoutDraft, generatedWarmupSetId, workoutSetId,
} from '@/services/training-cycle-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory, workoutLogEditableRows } from '@/services/workout-log-revision-service';
import { assessWorkoutTrialHistory, captureWorkoutTrialHistory, workoutTrialHistoryBelongsTo } from '@/services/workout-trial-history-service';
import {
  applyWorkoutTrial, assessWorkoutTrial, createWorkoutTrial, readWorkoutTrial, skipWorkoutTrial, undoWorkoutTrial, workoutTrialSources,
  type WorkoutTrial, type WorkoutTrialChange, type WorkoutTrialContext,
} from '@/services/workout-trial-service';
import type { CustomExercise } from '@/types/exercise';
import type { PlanWorkoutDraft, PlanWorkoutLog, WorkoutLogRevision, WorkoutSetDraft } from '@/types/training';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const firstDay = '2026-08-05';
const nextDay = '2026-08-09';
const now = `${nextDay}T10:00:00Z`;
const target = { weightKg: 62.5, reps: 8 };
const prescription = { sets: 2, repMin: 8, repMax: 10 };

function changed(edit: WorkoutTrialChange) {
  if (edit.status !== 'changed') throw new Error(edit.message);
  return edit;
}

function setup(custom?: CustomExercise) {
  const exerciseId = custom?.id ?? '0025';
  const plan = makeAdjustmentPlan(['press-1', 'press-2'].map((id, order) => ({ id, exerciseId, order, prescription })));
  const session = plan.sessions[0]!;
  const makeDraft = (id: string, day: string): PlanWorkoutDraft => ({
    id, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: plan.cycleNumber,
    startedAt: `${day}T08:00:00Z`, updatedAt: `${day}T08:00:00Z`, targetSnapshot: createWorkoutTargetSnapshot(plan, session)!,
    exercises: createWorkoutDraftExercises(id, session, () => ({ chineseName: '卧推', englishName: 'Press' }), new Map()),
  });
  const old = makeDraft('old-draft', firstDay);
  const completedAt = `${firstDay}T09:00:00Z`;
  for (const exercise of old.exercises) {
    exercise.sets = exercise.sets.map((set) => ({
      ...set, confirmedAt: completedAt, weightKg: exercise.planExerciseId === 'press-1' ? 90 : 60, reps: 8,
    }));
  }
  const previous = old.exercises[1]!;
  const scope = { draftId: old.id, exerciseInstanceId: previous.exerciseInstanceId };
  const [first, second] = previous.sets as [WorkoutSetDraft, WorkoutSetDraft];
  previous.sets = [
    { ...first, id: generatedWarmupSetId(scope, 0), type: 'warmup' }, second,
    { ...first, id: workoutSetId(scope, 2) }, first,
  ];
  const sourceLog = createWorkoutLog(old, plan, session, completedAt, firstDay, false);
  const active = makeDraft('new-draft', nextDay);
  active.exercises[0]!.sets = active.exercises[0]!.sets.map((set) => ({ ...set, confirmedAt: active.startedAt, weightKg: 45, reps: 8 }));
  const row = active.exercises[1]!;
  row.sets = [{ ...row.sets[1]!, weightKg: 0 }, row.sets[0]!];
  const context: WorkoutTrialContext = {
    history: resolveWorkoutLogHistory([sourceLog], []), plans: [plan], catalog: exerciseCatalog(custom ? [custom] : []),
    activeWorkout: active, activePlanId: plan.id, now,
  };
  const choices = workoutTrialSources(context, sourceLog.id).choices;
  const source = choices.find((choice) => choice.exerciseNumber === 2 && choice.setNumber === 2)!.source!;
  const trial = changed(createWorkoutTrial(context, source, target)).trial;
  const finish = (draft: PlanWorkoutDraft) =>
    createWorkoutLog(finishReviewedWorkoutDraft(draft) as PlanWorkoutDraft, plan, session, now, nextDay, false);
  return { context, plan, session, choices, source, sourceLog, active, row, trial, finish, makeDraft };
}

function revise(log: PlanWorkoutLog, setId: string, reps: number, id: string): WorkoutLogRevision {
  const view = resolveWorkoutLogHistory([log], []).byLog.get(log.id)!;
  const exerciseKey = workoutLogEditableRows(log).find((row) => row.sets.some((item) => item.setId === setId))!.exerciseKey;
  const edit = prepareWorkoutLogRevision(view, {
    kind: 'edit', logId: log.id, expectedHeadId: null, changes: { sets: [{ exerciseKey, setId, reps }] },
  }, id, now);
  if (edit.status !== 'ready') throw new Error(edit.message);
  return edit.revision;
}

function attempt() {
  const data = setup();
  const edit = changed(applyWorkoutTrial(data.context, data.trial));
  const { draft, trial } = edit;
  const adoption = trial.adoption!;
  const confirm = applyWorkoutDraftSetCommand(draft!, { ...adoption, kind: 'confirm', confirmedAt: now, patch: { reps: 7 } }, now);
  if (confirm.status !== 'changed' || confirm.draft.source !== 'plan') throw new Error('应确认采用的目标组。');
  const log = data.finish(confirm.draft);
  const result = (revisions: WorkoutLogRevision[] = [], logs = [data.sourceLog, log], value: WorkoutTrial = trial) =>
    assessWorkoutTrial({ ...data.context, activeWorkout: null, history: resolveWorkoutLogHistory(logs, revisions) }, value);
  return { ...data, trial, log, result, adoption, confirmed: confirm.draft };
}

describe('只试一次的原组与采用', () => {
  it('同动作同单元按原行区分，热身和额外组不占位，60 × 8 可自行设置 62.5 × 8', () => {
    const { context, choices, source, trial, row, plan, active } = setup();
    expect(choices.map((item) => item.source?.sequence)).toEqual([0, 1, undefined, 1, undefined, 0]);
    expect(choices[2]?.reason).toBeTruthy();
    expect(choices[4]?.reason).toBeTruthy();
    expect(source).toMatchObject({ planExerciseId: 'press-2', sequence: 1, weightKg: 60, reps: 8, headId: null });
    expect(assessWorkoutTrial(context, trial)).toMatchObject({
      status: 'ready', sourcePosition: { exerciseNumber: 2, setNumber: 2, setId: source.setId },
      scope: { draftId: active.id, exerciseInstanceId: row.exerciseInstanceId, setId: row.sets[0]!.id },
    });
    const edit = changed(applyWorkoutTrial(context, trial));
    expect(edit.trial.adoption).toMatchObject({ previous: { weightKg: 0, reps: row.sets[0]!.reps } });
    expect(edit.draft!.exercises[0]).toBe(active.exercises[0]);
    expect(edit.draft!.exercises[1]!.sets[0]).toMatchObject(target);
    expect(edit.draft!.exercises[1]!.sets[0]!.confirmedAt).toBeUndefined();
    expect(edit.draft!.exercises[1]!.sets[1]).toEqual(row.sets[1]);
    expect(edit.draft!.rest).toBeUndefined();
    expect(plan.sessions[0]!.exercises[1]!.prescription).toEqual({ sets: 2, repMin: 8, repMax: 10 });
    const after = { ...context, activeWorkout: edit.draft! };
    expect(applyWorkoutTrial(after, edit.trial).status).toBe('blocked');
    const cancelled = changed(undoWorkoutTrial(after, edit.trial));
    expect(cancelled.draft!.exercises).toEqual(active.exercises);
    expect(cancelled.trial).toEqual(trial);
    const manual = applyWorkoutDraftSetCommand(edit.draft!, { ...edit.trial.adoption!, kind: 'edit', patch: { reps: 7 } }, now);
    if (manual.status !== 'changed') throw new Error('预期手动改值。');
    expect(undoWorkoutTrial({ ...context, activeWorkout: manual.draft }, edit.trial).status).toBe('blocked');
  });

  it('数值相同也必须主动采用，略过限本稿，原本未填的数值撤回后仍为空', () => {
    const { context, trial, active, row } = setup();
    const skipped = changed(skipWorkoutTrial(context, trial)).trial;
    expect(assessWorkoutTrial(context, skipped)).toMatchObject({ status: 'skipped', scope: { setId: row.sets[0]!.id } });
    expect(applyWorkoutTrial(context, skipped).status).toBe('blocked');
    expect(assessWorkoutTrial(context, { ...skipped, skippedDraftId: 'earlier' }).status).toBe('ready');
    row.sets = [{ ...row.sets[0]!, ...target }, row.sets[1]!];
    expect(assessWorkoutTrial(context, trial).status).toBe('ready');
    expect(changed(applyWorkoutTrial(context, trial)).trial.adoption?.previous).toEqual(target);
    row.sets = [{ id: row.sets[0]!.id, type: 'working' }, row.sets[1]!];
    const edit = changed(applyWorkoutTrial(context, trial));
    expect(edit.trial.adoption?.previous).toEqual({});
    expect(changed(undoWorkoutTrial({ ...context, activeWorkout: edit.draft! }, edit.trial)).draft?.exercises).toEqual(active.exercises);
  });

  it('非当前、暂停、跳过、换计划、临时缩掉本组、组已确认或原行被替换时不投给相同数字的其他组', () => {
    const { context, active, trial, row, plan, source } = setup();
    const first = active.exercises[0]!;
    const slot = { draftId: active.id, exerciseInstanceId: row.exerciseInstanceId };
    const shorter = {
      ...active.targetSnapshot!, rows: active.targetSnapshot!.rows.map((item, i) => i === 0 ? item : { ...item, targetSets: 1 }),
    };
    for (const draft of [
      { ...active, pausedAt: now }, { ...active, planSessionId: 'session-2' }, { ...active, cycleNumber: active.cycleNumber + 1 },
      { ...active, exercises: [{ ...first, sets: [{ ...row.sets[0]! }] }, row] },
      { ...active, exercises: [first, { ...row, finish: 'skipped' as const }] },
      { ...active, exercises: [first, { ...row, sets: [...row.sets].reverse() }] },
      { ...active, exercises: [first, { ...row, source: { kind: 'replacement' as const, originalExerciseId: source.exerciseId } }] },
      { ...active, exercises: [first, { ...row, sets: [{ ...row.sets[0]!, confirmedAt: now }, row.sets[1]!] }] },
      { ...active, exercises: [first, { ...row, sets: [{ ...row.sets[0]!, id: workoutSetId(slot, 2) }, row.sets[1]!] }] },
      { ...active, targetSnapshot: shorter, exercises: [first, { ...row, plannedSetCount: 1 }] },
    ]) expect(applyWorkoutTrial({ ...context, activeWorkout: draft }, trial).status).toBe('blocked');
    expect(applyWorkoutTrial({ ...context, activePlanId: 'other' }, trial).status).toBe('blocked');
    expect(applyWorkoutTrial({ ...context, plans: [{ ...plan, currentSessionIndex: 1 }] }, trial).status).toBe('blocked');
    expect(assessWorkoutTrial({ ...context, plans: [] }, trial).status).toBe('review');
  });

  it('旧来源、缺重量、计时、分侧、替换和减量给出不可用原因，未决来源分支不能取共同基线', () => {
    const { context, sourceLog, source, trial } = setup();
    const row = sourceLog.exercises[1]!;
    const set = row.sets![1]!;
    const legacy = { ...sourceLog };
    delete legacy.targetSnapshot;
    const unweighted = { ...set };
    delete unweighted.weightKg;
    for (const log of [
      legacy, { ...sourceLog, targetSnapshot: { ...sourceLog.targetSnapshot!, isDeload: true } },
      { ...sourceLog, exercises: [{ ...row, source: { kind: 'replacement' as const, originalExerciseId: source.exerciseId } }] },
      ...[unweighted, { ...set, type: 'timed' as const }, { ...set, split: { left: {}, right: {} } }].map((item) =>
        ({ ...sourceLog, exercises: [{ ...row, sets: [item] }] })),
    ]) {
      const samples = workoutTrialSources({ ...context, history: resolveWorkoutLogHistory([log], []) }, log.id);
      expect(samples.reason).toBeTruthy();
      expect(samples.choices.some((item) => item.source)).toBe(false);
    }
    const revision = revise(sourceLog, source.setId, 7, 'r1');
    const corrected = { ...context, history: resolveWorkoutLogHistory([sourceLog], [revision]) };
    expect(assessWorkoutTrial(corrected, trial)).toMatchObject({ status: 'review', sourcePosition: { setId: source.setId } });
    expect(createWorkoutTrial(corrected, source, target).status).toBe('blocked');
    expect(workoutTrialSources(corrected, sourceLog.id).choices[3]?.source).toMatchObject({ headId: 'r1', reps: 7 });
    const conflict = resolveWorkoutLogHistory([sourceLog], [revision, revise(sourceLog, source.setId, 6, 'r2')]);
    expect(workoutTrialSources({ ...context, history: conflict }, source.logId).reason).toContain('冲突');
    expect(applyWorkoutTrial({ ...context, history: conflict }, trial).status).toBe('blocked');
    const imported = resolveWorkoutLogHistory([{ ...sourceLog, planId: 'other' }], []);
    const lost = assessWorkoutTrial({ ...context, history: imported }, trial);
    expect(lost.status).toBe('review');
    expect(lost.sourcePosition).toBeUndefined();
  });

  it('计划原处方、开练所选处方和当前休息有具体变化时，阻止采用和重新选择旧来源', () => {
    const { context, plan, active, row, trial, source, sourceLog } = setup();
    const update = structuredClone(plan);
    update.sessions[0]!.exercises[1]!.prescription = { ...prescription, repMin: 12, repMax: 15, restSeconds: 60 };
    const changedPlan = { ...context, plans: [update] };
    expect(assessWorkoutTrial(changedPlan, trial)).toMatchObject({ status: 'review', message: expect.stringContaining('8–10 次→12–15 次') });
    expect(applyWorkoutTrial(changedPlan, trial)).toMatchObject({ status: 'blocked', message: expect.stringContaining('90→60 秒') });
    expect(createWorkoutTrial(changedPlan, source, target).status).toBe('blocked');
    const snapshot = sourceLog.targetSnapshot!;
    const chosen = snapshot.rows.map((item) => item.planExerciseId !== 'press-2' ? item : { ...item,
      prescriptionEvidence: { original: item.prescriptionEvidence!.original, target: { ...item.prescriptionEvidence!.target!, restSeconds: 0 } },
    });
    const adjusted = { ...context, history: resolveWorkoutLogHistory([{ ...sourceLog, targetSnapshot: { ...snapshot, rows: chosen } }], []) };
    expect(assessWorkoutTrial(adjusted, trial)).toMatchObject({ status: 'review', message: expect.stringContaining('开练所选处方已调整') });
    const activeWorkout = { ...active, exercises: [active.exercises[0]!, { ...row, restTargetSeconds: 0 }] };
    expect(applyWorkoutTrial({ ...context, activeWorkout }, trial)).toMatchObject({ status: 'blocked', message: expect.stringContaining('本组目标已变化') });
  });

  it('旧开练快照没有具体处方仍可由本人设置，带入前明确标注未知', () => {
    const { context, trial, sourceLog } = setup();
    const snapshot = { ...sourceLog.targetSnapshot! };
    const rows = snapshot.rows.map((item) => {
      const legacy = { ...item };
      delete legacy.prescriptionEvidence;
      return legacy;
    });
    const legacy = { ...context, history: resolveWorkoutLogHistory([{ ...sourceLog, targetSnapshot: { ...snapshot, rows } }], []) };
    const choice = workoutTrialSources(legacy, sourceLog.id).choices.find(({ source }) => source?.setId === trial.source.setId)!;
    expect(choice.prescriptionUnknown).toBe(true);
    const manual = changed(createWorkoutTrial(legacy, choice.source!, target)).trial;
    expect(assessWorkoutTrial(legacy, manual)).toMatchObject({ status: 'ready', prescriptionUnknown: true, message: expect.stringContaining('证据不全') });
    expect(applyWorkoutTrial(legacy, manual).status).toBe('changed');
  });

  it('同一动作加入超级组、换序、改变轮休或训练中解组时需重核对', () => {
    const { context, plan, active, trial, sourceLog } = setup();
    const groups = [{ exerciseIds: ['press-1', 'press-2'], restSeconds: 60 }];
    const grouped = structuredClone(plan);
    const session = grouped.sessions[0]!;
    session.supersets = groups;
    expect(assessWorkoutTrial({ ...context, plans: [grouped] }, trial)).toMatchObject({ status: 'review', message: expect.stringContaining('超级组') });
    const snapshot = createWorkoutTargetSnapshot(grouped, session)!;
    const history = resolveWorkoutLogHistory([{ ...sourceLog, targetSnapshot: snapshot }], []);
    for (const supersets of [{ exerciseIds: ['press-2', 'press-1'], restSeconds: 60 }, { ...groups[0]!, restSeconds: 45 }]) {
      const fresh = structuredClone(grouped);
      fresh.sessions[0]!.supersets = [supersets];
      expect(assessWorkoutTrial({ ...context, history, plans: [fresh] }, trial)).toMatchObject({ status: 'review', message: expect.stringContaining('超级组') });
    }
    const ungrouped = { ...context, history, plans: [grouped], activeWorkout: { ...active, targetSnapshot: snapshot, supersets: [] } };
    expect(applyWorkoutTrial(ungrouped, trial)).toMatchObject({ status: 'blocked', message: expect.stringContaining('超级组') });
    const altered = resolveWorkoutLogHistory([{ ...sourceLog, targetSnapshot: { ...snapshot, supersetsChanged: true as const } }], []);
    expect(createWorkoutTrial({ ...ungrouped, history: altered }, trial.source, target)).toMatchObject({ status: 'blocked', message: expect.stringContaining('曾调整超级组') });
    const old = { ...sourceLog.targetSnapshot! };
    delete old.supersets;
    const unknown = { ...context, history: resolveWorkoutLogHistory([{ ...sourceLog, targetSnapshot: old }], []) };
    expect(assessWorkoutTrial(unknown, trial)).toMatchObject({ status: 'ready', prescriptionUnknown: true });
  });

  it('同名自建动作只接受已知、未归档、同一创建身份的可比动作', () => {
    const custom: CustomExercise = {
      id: 'custom-press-a', chineseName: '卧推', createdAt: '2026-08-01T08:00:00Z', updatedAt: now,
      exerciseType: 'compound', laterality: 'bilateral', equipment: 'barbell', muscleId: 'pectoralis-major',
    };
    const { context, trial } = setup(custom);
    expect(assessWorkoutTrial(context, trial).status).toBe('ready');
    for (const other of [
      { ...custom, id: 'custom-press-b' }, { ...custom, createdAt: now }, { ...custom, archivedAt: now },
      { ...custom, laterality: 'unilateral' as const },
    ]) expect(assessWorkoutTrial({ ...context, catalog: exerciseCatalog([other]) }, trial).status).toBe('review');
  });
});

describe('采用后只读核对', () => {
  it('之后修改计划次数和休息，照常审阅已经打卡的实际结果', () => {
    const { context, trial, log, sourceLog, plan } = attempt();
    const changedPlan = structuredClone(plan);
    changedPlan.sessions[0]!.exercises[1]!.prescription = { ...prescription, repMin: 12, repMax: 15, restSeconds: 60 };
    const after = { ...context, plans: [changedPlan], activeWorkout: null, history: resolveWorkoutLogHistory([sourceLog, log], []) };
    expect(assessWorkoutTrial(after, trial)).toMatchObject({ status: 'result', result: { logId: log.id, weightKg: 62.5, reps: 7 } });
    expect(captureWorkoutTrialHistory(after, trial)).toBeDefined();
  });

  it('本机重启后只按实际采用组读取，按更正和撤回依次显示 7、8、7 次，分支冲突需复核', () => {
    const { trial, log, adoption, result, sourceLog } = attempt();
    const restored = readWorkoutTrial(JSON.parse(JSON.stringify(trial)))!;
    expect(restored).toEqual(trial);
    expect(result([], [sourceLog, log], restored)).toMatchObject({
      status: 'result', result: { logId: log.id, exerciseNumber: 2, setNumber: 1, setId: adoption.setId, weightKg: 62.5, reps: 7, headId: null },
    });
    const edit = revise(log, adoption.setId, 8, 'to-eight');
    expect(result([edit]).result).toMatchObject({ reps: 8, headId: edit.id });
    const view = resolveWorkoutLogHistory([log], [edit]).byLog.get(log.id)!;
    const undo = prepareWorkoutLogRevision(view, { kind: 'undo', logId: log.id, expectedHeadId: edit.id }, 'undo', now);
    if (undo.status !== 'ready') throw new Error(undo.message);
    expect(result([edit, undo.revision]).result).toMatchObject({ reps: 7, headId: 'undo' });
    expect(result([edit, revise(log, adoption.setId, 6, 'to-six')]).status).toBe('review');
    expect(result([], [log]).status).toBe('review');
    expect(result([], [sourceLog, log, { ...log, id: 'same-draft' }]).status).toBe('review');
    expect(result([], [sourceLog, log, { ...log }]).status).toBe('review');
    expect(trial.target).toEqual(target);
  });

  it('尚未打卡、撤销确认、放弃、不同草稿、实例、替换或追加的同值组都不产生结果', () => {
    const { trial, context, confirmed, adoption, log, finish, sourceLog, result } = attempt();
    expect(assessWorkoutTrial({ ...context, activeWorkout: confirmed }, trial).status).toBe('adopted');
    const undone = applyWorkoutDraftSetCommand(confirmed, { ...adoption, kind: 'undo' }, now);
    if (undone.status !== 'changed' || undone.draft.source !== 'plan') throw new Error('应能撤回本组确认。');
    expect(result([], [sourceLog, finish(undone.draft)]).status).toBe('unused');
    expect(result([], [sourceLog]).status).toBe('unused');
    const row = log.exercises[1]!;
    const set = row.sets![0]!;
    const extra = { ...set, id: workoutSetId(adoption, 2) };
    for (const similar of [
      { ...log, sourceDraftId: 'different' },
      { ...log, exercises: [{ ...row, exerciseInstanceId: 'different' }] },
      { ...log, exercises: [{ ...row, sets: [extra] }] },
      { ...log, exercises: [{ ...row, source: { kind: 'replacement' as const, originalExerciseId: row.exerciseId } }] },
    ]) expect(result([], [sourceLog, similar]).result).toBeUndefined();
    const different = { ...log, exercises: [{ ...row, sets: [extra, { ...set, weightKg: 55 }] }] };
    expect(result([], [sourceLog, different]).result).toMatchObject({ weightKg: 55, reps: 7, setNumber: 2 });
  });

  it('拒绝未知字段、乱序伪造标识、采用与略过并存及不合法目标', () => {
    const { context, trial, adoption, source } = attempt();
    expect(readWorkoutTrial({ ...trial, unknown: '不应保留' })).toBeUndefined();
    expect(readWorkoutTrial({ ...trial, target: { ...target, note: '备注' } })).toBeUndefined();
    expect(readWorkoutTrial({ ...trial, source: { ...source, sequence: 0 } })).toBeUndefined();
    expect(readWorkoutTrial({ ...trial, adoption: { ...adoption, setId: source.setId } })).toBeUndefined();
    expect(readWorkoutTrial({ ...trial, skippedDraftId: adoption.draftId })).toBeUndefined();
    for (const invalid of [{ ...target, weightKg: 0 }, { ...target, weightKg: Infinity }, { ...target, reps: 7.5 }]) {
      expect(createWorkoutTrial(context, source, invalid).status).toBe('blocked');
    }
  });
});

describe('选择留存后复盘', () => {
  it('从实际采用的任意合格旧记录留存，只写约定值与两端身份', () => {
    const { context, plan, session, trial, sourceLog, adoption, log, makeDraft } = attempt();
    const day = '2026-08-07';
    const completedAt = day + 'T09:00:00Z';
    const intermediate = makeDraft('intermediate-draft', day);
    const row = intermediate.exercises[1]!;
    row.sets = row.sets.map((set) => ({ ...set, confirmedAt: completedAt, weightKg: 64, reps: 8 }));
    const later = createWorkoutLog(intermediate, plan, session, completedAt, day, false);
    const saved = { ...context, activeWorkout: null, history: resolveWorkoutLogHistory([sourceLog, later, log], []) };
    expect(workoutTrialSources(saved, later.id).choices.some((choice) => choice.source?.sequence === trial.source.sequence)).toBe(true);
    const entry = captureWorkoutTrialHistory(saved, trial);
    expect(entry).toEqual({
      planId: trial.source.planId, planSessionId: trial.source.planSessionId, planExerciseId: 'press-2', exerciseId: '0025',
      source: { logId: sourceLog.id, draftId: trial.source.sourceDraftId, exerciseInstanceId: trial.source.exerciseInstanceId, setId: trial.source.setId },
      result: { logId: log.id, draftId: adoption.draftId, exerciseInstanceId: adoption.exerciseInstanceId, setId: adoption.setId },
      target,
    });
    expect(captureWorkoutTrialHistory(context, trial)).toBeUndefined();
    expect(captureWorkoutTrialHistory(saved, { source: trial.source, target })).toBeUndefined();
    expect(workoutTrialHistoryBelongsTo(saved.history, entry!, sourceLog.id)).toBe(true);
    expect(workoutTrialHistoryBelongsTo(saved.history, entry!, log.id)).toBe(true);
    expect(workoutTrialHistoryBelongsTo(saved.history, entry!, later.id)).toBe(false);
    const otherSource = { ...trial.source, planId: 'other' };
    expect(captureWorkoutTrialHistory(saved, { ...trial, source: otherSource })).toBeUndefined();
  });

  it('原组和实做在更正和撤回后重新读取，切换计划以及当前目录不影响两个旧场次', () => {
    const { context, trial, sourceLog, adoption, log } = attempt();
    const logs = [sourceLog, log];
    const before = resolveWorkoutLogHistory(logs, []);
    const entry = captureWorkoutTrialHistory({ ...context, history: before }, trial)!;
    expect(assessWorkoutTrialHistory(before, entry)).toMatchObject({
      ready: true, source: { position: { setNumber: 2 }, values: { weightKg: 60, reps: 8 } },
      result: { position: { setNumber: 1 }, values: { weightKg: 62.5, reps: 7 } },
    });
    const originalEdit = revise(sourceLog, trial.source.setId, 9, 'source-edit');
    const actualEdit = revise(log, adoption.setId, 8, 'actual-edit');
    const edited = resolveWorkoutLogHistory(logs, [originalEdit, actualEdit]);
    expect(assessWorkoutTrialHistory(edited, entry)).toMatchObject({
      ready: true, source: { values: { reps: 9 } }, result: { values: { reps: 8 } },
    });
    const undone = prepareWorkoutLogRevision(edited.byLog.get(log.id)!, { kind: 'undo', logId: log.id, expectedHeadId: actualEdit.id }, 'undo-edit', now);
    if (undone.status !== 'ready') throw new Error(undone.message);
    const after = resolveWorkoutLogHistory(logs, [originalEdit, actualEdit, undone.revision]);
    expect(assessWorkoutTrialHistory(after, entry)).toMatchObject({ ready: true, source: { values: { reps: 9 } }, result: { values: { reps: 7 } } });
  });

  it('丢失、分支冲突、同草稿和身份不符分别复核两端，只给可定位的记录链接', () => {
    const { context, trial, sourceLog, adoption, log } = attempt();
    const logs = [sourceLog, log];
    const entry = captureWorkoutTrialHistory({ ...context, history: resolveWorkoutLogHistory(logs, []) }, trial)!;
    const missing = assessWorkoutTrialHistory(resolveWorkoutLogHistory([log], []), entry);
    expect(missing).toMatchObject({ ready: false, source: { issue: expect.stringContaining('找不到') }, result: { logId: log.id, values: { reps: 7 } } });
    expect(missing.source.logId).toBeUndefined();
    const conflict = resolveWorkoutLogHistory(logs, [
      revise(log, adoption.setId, 8, 'actual-a'), revise(log, adoption.setId, 6, 'actual-b'),
    ]);
    expect(assessWorkoutTrialHistory(conflict, entry)).toMatchObject({
      ready: false, source: { values: { reps: 8 } }, result: { logId: log.id, issue: expect.stringContaining('冲突') },
    });
    expect(assessWorkoutTrialHistory(conflict, entry).result.values).toBeUndefined();
    const duplicate = assessWorkoutTrialHistory(resolveWorkoutLogHistory([...logs, { ...log, id: 'other-id' }], []), entry);
    expect(duplicate.result.issue).toContain('同一草稿');
    const differentPlan = resolveWorkoutLogHistory([sourceLog, { ...log, planId: 'another-plan' }], []);
    const replaced = assessWorkoutTrialHistory(differentPlan, entry);
    expect(replaced.result).toEqual({ issue: '场次身份已不匹配。' });
    expect(workoutTrialHistoryBelongsTo(differentPlan, entry, log.id)).toBe(false);
    const removed = { ...log, exercises: log.exercises.map((row) => ({ ...row, sets: row.sets!.filter((set) => set.id !== adoption.setId) })) };
    expect(assessWorkoutTrialHistory(resolveWorkoutLogHistory([sourceLog, removed], []), entry).result)
      .toMatchObject({ logId: log.id, issue: expect.stringContaining('找不到原动作组') });
  });
});
