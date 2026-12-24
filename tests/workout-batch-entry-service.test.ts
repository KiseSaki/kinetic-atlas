import { describe, expect, it } from 'vitest';
import { exerciseCatalog } from '@/services/custom-exercise-service';
import {
  applyWorkoutDraftSetCommand, createWorkoutDraftExercises, createWorkoutExerciseSetState, generatedWarmupSetId,
  projectWorkoutDraftForCompletion, workoutSetId,
} from '@/services/training-cycle-service';
import {
  applyWorkoutBatchEntry, parseWorkoutBatchEntry, parseWorkoutBatchNumber, previewWorkoutBatchEntry, undoWorkoutBatchEntry,
  workoutBatchEntryIssue, type WorkoutBatchEntryValue,
} from '@/services/workout-batch-entry-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import type { FreeWorkoutDraft, PlanWorkoutDraft, WorkoutDraft, WorkoutSetDraft } from '@/types/training';
import { makeAdjustmentPlan } from './fixtures/training-adjustment';

const now = '2026-08-05T08:00:00Z';
const later = '2026-08-05T08:01:00Z';
const values: WorkoutBatchEntryValue[] = [
  { weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 }, { weightKg: 60, reps: 7, effort: { unit: 'rir', value: 2 } },
];

function free(): FreeWorkoutDraft {
  const scope = { draftId: 'free', exerciseInstanceId: 'press' };
  const state = createWorkoutExerciseSetState(scope, { sets: 1 });
  return {
    id: scope.draftId, source: 'free', startedAt: now, updatedAt: now,
    exercises: [{
      exerciseId: '0025', exerciseInstanceId: scope.exerciseInstanceId, chineseNameSnapshot: '卧推', englishNameSnapshot: 'Press',
      plannedSetCount: 0, nextSetSequence: state.nextSetSequence, sets: state.sets,
    }],
  };
}

function planned(): PlanWorkoutDraft {
  const plan = makeAdjustmentPlan();
  const session = plan.sessions[0]!;
  const id = 'planned';
  const exercises = createWorkoutDraftExercises(id, session, () => ({ chineseName: '卧推', englishName: 'Press' }), new Map());
  const first = exercises[0]!;
  const scope = { draftId: id, exerciseInstanceId: first.exerciseInstanceId };
  const warmup: WorkoutSetDraft = { id: generatedWarmupSetId(scope, 0), type: 'warmup', confirmedAt: now, weightKg: 10, reps: 10 };
  first.sets = [
    warmup, { ...first.sets[0]!, weightKg: 45, confirmedAt: now },
    { ...first.sets[1]!, weightKg: 0, effort: { unit: 'rpe', value: 7.5 } },
    first.sets[2]!, { ...first.sets[3]!, effort: { unit: 'rir', value: 0 } },
  ];
  return {
    id, source: 'plan', planId: plan.id, planSessionId: session.id, cycleNumber: plan.cycleNumber,
    startedAt: now, updatedAt: now, exercises, targetSnapshot: createWorkoutTargetSnapshot(plan, session)!,
    rest: { id: 'rest', startedAt: now, targetSeconds: 90, addedSeconds: 30, sourceSetId: first.sets[1]!.id, exerciseInstanceId: first.exerciseInstanceId },
  };
}

function preview(draft: WorkoutDraft, input = values) {
  const result = previewWorkoutBatchEntry(draft, draft.exercises[0]!.exerciseInstanceId, input);
  if (result.status !== 'ready') throw new Error(result.message);
  return result.preview;
}

function apply(draft: WorkoutDraft, initial = preview(draft)) {
  const result = applyWorkoutBatchEntry(draft, initial, later);
  if (result.status !== 'changed') throw new Error(result.message);
  return result;
}

describe('有界批量输入', () => {
  const bench = { exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Barbell Bench Press' };
  const wall = { exerciseId: '0659', chineseNameSnapshot: '靠墙俯卧撑', englishNameSnapshot: 'Wall Push-up' };

  it('口述的全名或已核对简称、重复组和逐组次数都只解析当前动作', () => {
    for (const sentence of ['卧推六十公斤做了八个，还能再做两个', '杠铃卧推，60 公斤做了 8 次，还能再做 2 次。', '卧推，六十公斤，做了八个，还能再做两个。']) {
      expect(parseWorkoutBatchEntry(sentence, false, bench)).toEqual({
        status: 'ready', values: [{ weightKg: 60, reps: 8, effort: { unit: 'rir', value: 2 } }],
      });
    }
    expect(parseWorkoutBatchEntry('60 公斤做了三组，每组 8 次', false, bench)).toEqual({ status: 'ready', values: Array(3).fill({ weightKg: 60, reps: 8 }) });
    expect(parseWorkoutBatchEntry('60 公斤做了三组，每组 8 次')).toEqual({ status: 'ready', values: Array(3).fill({ weightKg: 60, reps: 8 }) });
    expect(parseWorkoutBatchEntry('60公斤做了三组，分别8次、7次、6次，末组还能再做零次', false, bench)).toEqual({
      status: 'ready', values: [{ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 7 }, { weightKg: 60, reps: 6, effort: { unit: 'rir', value: 0 } }],
    });
    expect(parseWorkoutBatchEntry('60公斤做了8、8、7次', false, bench)).toEqual({
      status: 'ready', values: [{ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 }, { weightKg: 60, reps: 7 }],
    });
    expect(parseWorkoutBatchEntry('卧推 60kg×8', false, bench)).toEqual({ status: 'ready', values: [{ weightKg: 60, reps: 8 }] });
  });

  it('口述未说重量与明确 0 分开，歧义和错误整句拒绝', () => {
    expect(parseWorkoutBatchEntry('靠墙俯卧撑做了八个，还能再做两个', false, wall)).toEqual({
      status: 'ready', values: [{ weightKg: null, reps: 8, effort: { unit: 'rir', value: 2 } }],
    });
    expect(parseWorkoutBatchEntry('靠墙俯卧撑零公斤做了八个，还能再做零个', false, wall)).toEqual({
      status: 'ready', values: [{ weightKg: 0, reps: 8, effort: { unit: 'rir', value: 0 } }],
    });
    for (const raw of [
      '哑铃卧推六十公斤做了八个', '靠墙俯卧撑做了八个', '卧推六十公斤做了八个，又做了深蹲八个',
      '卧推60斤做了8个', '卧推60磅做了8个', '卧推60lb做了8个', '卧推60做了8个', '卧推60公斤132磅做了8个',
      '卧推60公斤做了大概八个', '卧推60公斤做了八九个', '卧推60公斤做了八个，不对，是九个',
      '60公斤做了三组', '60公斤做了三组，分别8、8次', '60公斤做了三组，每组8、8、7次',
      '60公斤做了三组，每组8次，还能再做两个', '60公斤做了十三组，每组8次', '60公斤做了0次',
      '卧推60公斤做了八个，还能再做两个吧', '卧推60公斤做了八个，还能再做一两个',
    ]) expect(parseWorkoutBatchEntry(raw, false, bench), raw).toMatchObject({ status: 'invalid', position: expect.any(Number) });
    const catalog = exerciseCatalog();
    const duplicate = { ...catalog.byId.get('0025')!, id: 'custom-copy', chineseName: '卧推' };
    expect(parseWorkoutBatchEntry('卧推60公斤做了8次', false, bench, { ...catalog, all: [...catalog.all, duplicate] })).toMatchObject({ status: 'invalid' });
  });

  it('中文整数、半角和全角逐组写法同义，末组余力只给最后一组', () => {
    for (const raw of [
      '60 公斤，8、8、7，最后余力 2 次', '六十公斤，八、八、七，最后余力二次',
      '６０ＫＧ ｘ ８，６０公斤＊８，６０千克×７　ＲＩＲ ２', '60kg×8，60KG×8，60kg×7，末组 RIR 2',
    ]) expect(parseWorkoutBatchEntry(raw)).toEqual({ status: 'ready', values });
    expect(parseWorkoutBatchEntry('六十公斤，八、八、七')).toMatchObject({ values: [values[0], values[1], { weightKg: 60, reps: 7 }] });
    for (const raw of ['60kg×8，60kg×8，57.5kg×7', '六十公斤×8，六十公斤×8，五十七点五公斤×7']) {
      expect(parseWorkoutBatchEntry(raw)).toEqual({ status: 'ready', values: [values[0], values[1], { weightKg: 57.5, reps: 7 }] });
    }
    expect(parseWorkoutBatchEntry('零点二五公斤，八')).toEqual({ status: 'ready', values: [{ weightKg: 0.25, reps: 8 }] });
  });

  it('明确的 kg 0、RIR 0 与空值分开，位数过多导致精度丢失时保留手填出口', () => {
    expect(parseWorkoutBatchEntry('０．０ 公斤，八，RIR 0')).toEqual({
      status: 'ready', values: [{ weightKg: 0, reps: 8, effort: { unit: 'rir', value: 0 } }],
    });
    expect(parseWorkoutBatchNumber('　', 'weightKg')).toEqual({ kind: 'empty' });
    expect(parseWorkoutBatchNumber('００５７．５０', 'weightKg')).toEqual({ kind: 'value', value: 57.5 });
    expect(parseWorkoutBatchNumber('0.00000012', 'weightKg')).toEqual({ kind: 'value', value: 0.00000012 });
    for (const raw of ['60.000000000000001', '9007199254740992', '0.100000000000000001']) {
      expect(parseWorkoutBatchNumber(raw, 'weightKg').kind).toBe('invalid');
      expect(parseWorkoutBatchEntry(raw + 'kg×8').status).toBe('invalid');
    }
  });

  it('只有清晰的重量乘次数可在确认后补 kg，其他不完整、歧义或附加文字整句拒绝', () => {
    const missing = ' 60×8，60×8，60×7 RIR 2';
    expect(parseWorkoutBatchEntry(missing)).toMatchObject({ status: 'confirm-unit', position: 2 });
    expect(parseWorkoutBatchEntry(missing, true)).toEqual({ status: 'ready', values });
    for (const raw of [
      '', '60kg', '60，8、8、7', '8、8、7', '60kg,8,,7', '60kg×8，', '60kg×8、57.5×7', '60kg×8、60lb×7',
      '60或65公斤，8', '60kg×8～10', '60-65kg×8', '60 公斤，-8', '-0kg×8', '60kg×0', '60kg×8.5', '60kg×1e3',
      '60kg×8 最后RIR-1', '60kg×8 RIR2.5', '60kg×8 RIR1,60kg×7', '60kg×8 RIR2 RIR1', '60kg×8、再加一组',
      '两点五十公斤×8', '一点二点三公斤×8', '点二公斤×8', '零点公斤×8', '60kg×八点五', '60kg×8 RIR零点二', '五十七点五磅×8',
      '60kg×8，哑铃弯举20kg×8', '总重60kg×8，单只20kg×8', '60kg×8 已确认', '60kg×8,60kg', '60kg×9007199254740993',
    ]) expect(parseWorkoutBatchEntry(raw, true), raw).toMatchObject({ status: 'invalid', message: expect.any(String), position: expect.any(Number) });
    expect(parseWorkoutBatchEntry('60kg×8，  错')).toMatchObject({ position: 10 });
  });

  it('最多 240 字和 12 组，不截断后再应用', () => {
    expect(parseWorkoutBatchEntry('60kg×8'.padEnd(240)).status).toBe('ready');
    expect(parseWorkoutBatchEntry('60kg×8'.padEnd(241))).toMatchObject({ status: 'invalid', position: 241 });
    const full = '60公斤，' + Array(12).fill('8').join('、');
    expect(parseWorkoutBatchEntry(full).status).toBe('ready');
    expect(parseWorkoutBatchEntry(full + '、7')).toMatchObject({ status: 'invalid', position: full.length + 2 });
  });
});

describe('一次填几组', () => {
  it('从自由训练的一组加到三组，改末次为 6，撤销还原组 ID 且下次追加不复用旧序号', () => {
    const draft = free();
    const original = draft.exercises[0]!;
    const first = preview(draft);
    expect(first.rows.map(({ setNumber, appended }) => [setNumber, appended])).toEqual([[1, false], [2, true], [3, true]]);
    expect(first.rows[2]!.after.reps).toBe(7);
    const edited = preview(draft, [values[0]!, values[1]!, { ...values[2]!, reps: 6 }]);
    const { draft: applied, undo } = apply(draft, edited);
    const exercise = applied.exercises[0]!;
    expect(exercise.sets).toEqual(edited.rows.map(({ after }) => after));
    expect(exercise.sets.map(({ confirmedAt }) => confirmedAt)).toEqual([undefined, undefined, undefined]);
    expect(exercise.sets[2]).toMatchObject({ reps: 6, effort: { unit: 'rir', value: 2 } });
    expect(exercise.plannedSetCount).toBe(0);
    expect(projectWorkoutDraftForCompletion(applied).exercises[0]!.completed).toBe(false);
    expect(original.sets).toHaveLength(1);
    expect(applyWorkoutBatchEntry(applied, edited, later).status).toBe('blocked');
    const cancelled = undoWorkoutBatchEntry(applied, undo, later);
    if (cancelled.status !== 'changed') throw new Error(cancelled.message);
    expect(cancelled.draft.exercises[0]).toEqual({ ...original, nextSetSequence: 3 });
    expect(undoWorkoutBatchEntry(cancelled.draft, undo, later).status).toBe('blocked');
    expect(preview(cancelled.draft).rows[1]!.setId).toBe(workoutSetId(undo, 3));
  });

  it('已确认的热身与正式组、评分、其他动作、分母和加时休息保持，显式评分冲突逐行标明', () => {
    const draft = planned();
    const exercise = draft.exercises[0]!;
    const proposal = preview(draft);
    expect(proposal).toMatchObject({ exerciseName: '卧推', confirmedCount: 2 });
    expect(proposal.rows.map(({ setNumber, overwrites, effortConflict }) => [setNumber, overwrites, effortConflict])).toEqual([
      [3, true, false], [4, false, false], [5, true, true],
    ]);
    expect(proposal.rows[0]!.before).toMatchObject({ weightKg: 0 });
    expect(proposal.rows[0]!.after.effort).toEqual({ unit: 'rpe', value: 7.5 });
    expect(proposal.rows[2]!.before?.effort).toEqual({ unit: 'rir', value: 0 });
    const applied = apply(draft, proposal);
    if (applied.draft.source !== 'plan') throw new Error('预期保持训练类型。');
    expect(applied.draft.targetSnapshot).toBe(draft.targetSnapshot);
    expect(applied.draft.rest).toBe(draft.rest);
    expect(applied.draft.exercises[1]).toBe(draft.exercises[1]);
    expect(applied.draft.exercises[0]!.sets.slice(0, 2)).toEqual(exercise.sets.slice(0, 2));
    expect(applied.draft.exercises[0]!.plannedSetCount).toBe(exercise.plannedSetCount);
    expect(undoWorkoutBatchEntry(applied.draft, applied.undo, later)).toMatchObject({ status: 'changed', draft: { exercises: draft.exercises } });
    const clear = preview(draft, [{ ...values[0]!, effort: null }]);
    expect(clear.rows[0]!.after.effort).toBeUndefined();
    expect(clear.rows[0]!.effortConflict).toBe(true);
    expect(apply(draft, clear).draft.exercises[0]!.sets.slice(3)).toEqual(exercise.sets.slice(3));
  });

  it('只在真实当前普通组开放，当前为非普通组或超级组不绕过，后排非普通行保留', () => {
    const draft = planned();
    const exercise = draft.exercises[0]!;
    const instance = exercise.exerciseInstanceId;
    const current = exercise.sets[2]!;
    const split = { ...current, split: { left: {}, right: {} } };
    for (const item of [split, ...(['warmup', 'timed', 'drop'] as const).map((type) => ({ ...current, type }))]) {
      const altered = { ...draft, exercises: [{ ...exercise, sets: [item, exercise.sets[3]!] }] };
      expect(workoutBatchEntryIssue(altered, instance)).toBeTruthy();
      expect(previewWorkoutBatchEntry(altered, instance, values).status).toBe('blocked');
    }
    expect(workoutBatchEntryIssue({ ...draft, pausedAt: now }, instance)).toBeTruthy();
    expect(workoutBatchEntryIssue(draft, draft.exercises[1]!.exerciseInstanceId)).toBeTruthy();
    expect(workoutBatchEntryIssue({
      ...draft, supersets: [{ exerciseIds: draft.exercises.map((item) => item.planExerciseId!), restSeconds: 45 }],
    }, instance)).toBeTruthy();
    const rest = { ...exercise, sets: [
      current, { ...split, id: exercise.sets[3]!.id }, { ...exercise.sets[4]!, confirmedAt: now },
    ] };
    const mixed = { ...draft, exercises: [rest] };
    expect(preview(mixed).rows.map(({ setNumber }) => setNumber)).toEqual([1, 4, 5]);
    expect(apply(mixed).draft.exercises[0]!.sets.slice(1, 3)).toEqual(rest.sets.slice(1, 3));
  });

  it('非法结构和序号耗尽整批失败，旧版、复制或换组的预览不能写，写入失败可按原稿重试', () => {
    const draft = free();
    const original = structuredClone(draft);
    const proposal = preview(draft);
    for (const invalid of [
      { weightKg: -1, reps: 7 }, { weightKg: 90, reps: 0 }, { weightKg: 20, reps: 8, effort: { unit: 'rir' as const, value: -1 } },
    ]) expect(previewWorkoutBatchEntry(draft, 'press', [...values, invalid]).status).toBe('blocked');
    expect(previewWorkoutBatchEntry(draft, 'press', Array(13).fill(values[0])).status).toBe('blocked');
    expect(previewWorkoutBatchEntry({ ...draft, exercises: [{ ...draft.exercises[0]!, nextSetSequence: Number.MAX_SAFE_INTEGER - 1 }] },
      'press', values).status).toBe('blocked');
    expect(draft).toEqual(original);
    expect(applyWorkoutBatchEntry(draft, { ...proposal }, later).status).toBe('blocked');
    expect(applyWorkoutBatchEntry(original, proposal, later).status).toBe('blocked');
    expect(apply(draft, proposal).draft).toEqual(apply(draft, proposal).draft);
    draft.exercises[0]!.sets[0]!.weightKg = 75;
    expect(applyWorkoutBatchEntry(draft, proposal, later).status).toBe('blocked');
  });

  it('后续手改、确认、切换、重启都不能用旧撤销覆盖新训练', () => {
    const { draft, undo } = apply(free());
    const setId = draft.exercises[0]!.sets[0]!.id;
    for (const command of [
      { ...undo, setId, kind: 'edit' as const, patch: { reps: 9 } },
      { ...undo, setId, kind: 'confirm' as const, confirmedAt: later },
    ]) {
      const next = applyWorkoutDraftSetCommand(draft, command, later);
      if (next.status !== 'changed') throw new Error('预期手动编辑生效。');
      expect(undoWorkoutBatchEntry(next.draft, undo, later).status).toBe('blocked');
    }
    expect(undoWorkoutBatchEntry(draft, { ...undo }, later).status).toBe('blocked');
    expect(undoWorkoutBatchEntry(structuredClone(draft), undo, later).status).toBe('blocked');
    expect(undoWorkoutBatchEntry(free(), undo, later).status).toBe('blocked');
  });
});
