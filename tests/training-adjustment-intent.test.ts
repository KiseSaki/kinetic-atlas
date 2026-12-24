import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { requiredExerciseFacilities } from '@/services/exercise-facility-service';
import {
  mergeTrainingAdjustmentIntent, parseTrainingAdjustmentIntent, trainingAdjustmentCoverage,
  trainingAdjustmentIntentOptions, trainingIntentChanges, validateTrainingAdjustmentIntent, type TrainingIntentForm,
} from '@/services/training-adjustment-intent';
import { buildTrainingAdjustment, trainingAdjustmentModelInput, trainingAdjustmentWorkout } from '@/services/training-adjustment-service';
import { adjustmentProfile, makeAdjustmentPlan } from './fixtures/training-adjustment';

const plan = makeAdjustmentPlan(['0289', '0294', '0660'].map((exerciseId, order) => ({
  id: 'row-' + order, exerciseId, order, prescription: { sets: order ? 3 : 4, repMin: 8, repMax: 12, restSeconds: 90 },
})));
const session = plan.sessions[0]!;
const base: TrainingIntentForm = {
  minutesText: '45', strategy: 'priority', lockedRowIds: [],
  conditions: { location: 'gym', equipment: ['body weight', 'dumbbell'], facilities: { available: ['bench', 'rack'], unavailable: ['towel'] } },
};
const sample = { minutes: 15, strategy: 'coverage', keepCount: 3, facilities: { unavailable: ['bench'] } };
const parse = (text: string) => parseTrainingAdjustmentIntent(text, session.exercises.length);
const merge = (text: string, original = base) => mergeTrainingAdjustmentIntent(original, parse(text).intent, session);
function preview(form: TrainingIntentForm, profile = adjustmentProfile) {
  return buildTrainingAdjustment({
    scope: 'session', profile, plan, ...form.conditions, minutes: Number(form.minutesText),
    strategy: form.strategy, lockedRowIds: form.lockedRowIds,
  });
}

describe('本地短句填入可核对的条件', () => {
  it.each([
    '只有十五分钟，三项都留，今天没凳子', '十五分钟 三项都留 今天没凳子', '15 分钟 · 尽量保留动作 · 没有训练凳',
    '15分钟，留三项，没凳', '只有十五分钟三项都留今天没凳子', '１５分钟；三个动作都留；今天无卧推凳',
  ])('识别 %s 后与手选 15 分钟无凳方案等价', (text) => {
    expect(parse(text)).toEqual({ intent: sample, unresolved: [] });
    const next = merge(text);
    const manual: TrainingIntentForm = {
      ...base, minutesText: '15', strategy: 'coverage',
      conditions: { ...base.conditions, facilities: { available: ['rack'], unavailable: ['towel', 'bench'] } },
    };
    expect(next).toMatchObject(manual);
    expect(next.keepCount).toBe(3);
    const result = preview(next);
    expect(result.sessions).toEqual(preview(manual).sessions);
    expect(result.sessions[0]).toMatchObject({ estimatedSeconds: 828, originalSeconds: 1380 });
    expect(trainingAdjustmentWorkout(result)?.map(({ prescription }) => prescription.sets)).toEqual([2, 2, 2]);
    expect(trainingAdjustmentCoverage(result, next.keepCount)).toEqual({ requested: 3, actual: 3, met: true, reasons: [] });
  });

  it('可以回到手选值，重新编辑后的差异不沿用旧识别结果', () => {
    const next = merge('今天只有十五分钟，三项都留，今天没有训练凳');
    expect(next.changes).toEqual([
      { field: 'minutes', label: '可用时间', before: '45 分钟', after: '15 分钟' },
      { field: 'strategy', label: '时间不够时', before: '保留主项', after: '尽量保留动作' },
      { field: 'keepCount', label: '希望保留', before: '未指定', after: '3 项' },
      { field: 'facilities', label: '附属设施', before: '训练凳 有', after: '训练凳 没有' },
    ]);
    expect(trainingIntentChanges(base, { ...next, minutesText: '30' }, session)[0]?.after).toBe('30 分钟');
    expect(trainingIntentChanges(base, base, session)).toEqual([]);
    expect(merge('兼顾前几项', next)).toMatchObject({ keepCount: 3, strategy: 'balanced', minutesText: '15' });
    expect(base.conditions.facilities.available).toEqual(['bench', 'rack']);
  });

  it.each([['一分钟', 1], ['十分钟', 10], ['二十六分钟', 26], ['一百零五分钟', 105], ['两百四十分钟', 240], ['240 分钟', 240]] as const)(
    '只更改 %s', (text, minutes) => {
      expect(parse(text)).toEqual({ intent: { minutes }, unresolved: [] });
      expect(merge(text).conditions).toEqual(base.conditions);
    },
  );

  it.each(['零分钟', '0分钟', '241分钟', '三百分钟', '15.5分钟', '-5分钟', '不要不带凳的', '换第二个',
    '每组休息2分钟', '热身5分钟', '以后都这样', '锁定第四项', '解锁第一项', '锁住卧推', '四项都留',
    '有训练凳，没有训练凳', '只用哑铃，不用哑铃', '保留主项，兼顾前几项', '没有哑铃，有哑铃',
    '锁定第一项'.repeat(60)])('不擅自处理 %s', (text) => {
    const result = parse(text);
    expect(result.intent).toEqual({});
    expect(result.unresolved.length).toBeGreaterThan(0);
    expect(result.unresolved.some(({ allowAI }) => allowAI)).toBe(false);
  });

  it.each(['十五或三十分钟', '15 或 30', '15分钟 或者 30分钟', '15分钟，30分钟'])('多种时间 %s 只列候选并保留独立条件', (text) => {
    const result = parse(text + '，今天没凳子');
    expect(result.intent).toEqual({ facilities: { unavailable: ['bench'] } });
    expect(result.unresolved).toMatchObject([{ field: 'minutes', minutes: [15, 30] }]);
    expect(mergeTrainingAdjustmentIntent(base, result.intent, session).minutesText).toBe('45');
  });

  it('区分仅用、增加、扣除器械，清除未知设施两边的旧记录', () => {
    expect(parse('没 有 训练凳').intent).toEqual({ facilities: { unavailable: ['bench'] } });
    expect(parse('只 有 哑 铃').intent).toEqual({ equipment: { only: ['dumbbell'] } });
    expect(merge('只用哑铃').conditions.equipment).toEqual(['dumbbell']);
    expect(merge('只有哑铃和壶铃').conditions.equipment).toEqual(['dumbbell', 'kettlebell']);
    expect(merge('没有哑铃').conditions.equipment).toEqual(['body weight']);
    expect(merge('有杠铃，没哑铃').conditions.equipment).toEqual(['body weight', 'barbell']);
    expect(merge('训练凳未确认，毛巾不确定，有单杠，没有对握把手').conditions.facilities)
      .toEqual({ available: ['rack', 'pull-up-bar'], unavailable: ['neutral-grip-handles'] });
    expect(merge('今天有训练凳', merge('没凳子')).conditions.facilities.available).toContain('bench');
    const excluded = preview(merge('只用哑铃'), { ...adjustmentProfile, excludedEquipment: ['dumbbell'] });
    expect(excluded.canApply).toBe(false);
    expect(excluded.warnings.join('')).toContain('排除哑铃');
  });

  it.each([
    '没有哑铃，但也只用哑铃', '虽然没哑铃但只用哑铃', '没有哑铃，但其实想用哑铃',
    '没有训练凳，想要有训练凳', '今天有凳子，不要不带凳的', '今天没有双杠，不过双杠也要用',
  ])('不取矛盾条件的一半，也不交给 AI 选择，仍保留时间 %s', (text) => {
    const result = parse('15分钟，' + text);
    expect(result.intent).toEqual({ minutes: 15 });
    expect(result.unresolved.length).toBeGreaterThan(0);
    expect(result.unresolved.every(({ allowAI }) => !allowAI)).toBe(true);
  });

  it('没有明确冲突的复杂句可以主动请求识别，不擅自改表单', () => {
    const result = parse('今天大概只剩十五分钟，凳子已经被人占用了');
    expect(result.intent).toEqual({});
    expect(result.unresolved.map(({ allowAI }) => allowAI)).toEqual([true, true]);
  });

  it('保留动作的愿望与锁定原组数独立，重名时只取位置，不解开手选锁定', () => {
    const repeated = { ...session, exercises: session.exercises.map((row) => ({ ...row, exerciseId: '0289' })) };
    const previous = { ...base, lockedRowIds: ['row-2'] };
    const intent = parse('尽量都练到，锁住第一项原组数，锁定第一项').intent;
    expect(intent).toEqual({ keepCount: 3, strategy: 'coverage', lockPositions: [1] });
    expect(mergeTrainingAdjustmentIntent(previous, intent, repeated).lockedRowIds).toEqual(['row-2', 'row-0']);
    expect(mergeTrainingAdjustmentIntent(previous, parse('锁住哑铃卧推').intent, repeated).lockedRowIds).toEqual(previous.lockedRowIds);
    expect(merge('第2项原组数不变').lockedRowIds).toEqual(['row-1']);
    expect(merge('尽量保留动作').lockedRowIds).toEqual([]);
    expect(merge('保留主项').strategy).toBe('priority');
  });

  it('时间与资格导致不足三项时按真实预览说明缺口', () => {
    const time = merge('5分钟，三项都留');
    const short = trainingAdjustmentCoverage(preview(time), time.keepCount);
    expect(short).toMatchObject({ requested: 3, actual: 1, met: false });
    expect(short?.reasons.join('')).toContain('时间');
    const gear = merge('15分钟，三项都留，今天没有哑铃');
    const blocked = trainingAdjustmentCoverage(preview(gear), gear.keepCount);
    expect(blocked?.met).toBe(false);
    expect(blocked?.reasons.length).toBeGreaterThan(0);
    expect(trainingAdjustmentCoverage(preview(gear))).toBeNull();
  });

  it('今天没有双杠，1430 不可原样保留、手选或作为模型候选', () => {
    const dip = '1430';
    expect(requiredExerciseFacilities(exerciseById.get(dip)!)).toEqual(['parallel-bars']);
    const current = makeAdjustmentPlan([{ ...session.exercises[0]!, exerciseId: dip }, session.exercises[1]!]);
    const form = merge('今天没有双杠');
    expect(form.conditions.facilities.unavailable).toContain('parallel-bars');
    const result = buildTrainingAdjustment({ scope: 'session', profile: adjustmentProfile, plan: current, ...form.conditions, minutes: 45 });
    expect(result.canApply).toBe(true);
    expect(result.sessions[0]!.rows.some(({ exerciseId, alternatives }) =>
      exerciseId === dip || alternatives.some(({ id }) => id === dip))).toBe(false);
    expect(JSON.stringify(trainingAdjustmentModelInput(result))).not.toContain(dip);
  });

  it('对外只提供公开枚举及练内序号，严格拒绝越权与冲突字段', () => {
    expect(trainingAdjustmentIntentOptions(3).positions).toEqual([1, 2, 3]);
    expect(validateTrainingAdjustmentIntent(sample, 3)).toEqual(sample);
    for (const value of [null, {}, [], { exerciseId: '0289' }, { lockedRowIds: ['row-1'] }, { minutes: 0 }, { minutes: 1.5 },
      { minutes: '15' }, { lockPositions: [0] }, { lockPositions: [1, 1] }, { lockPositions: ['1'] }, { lockPositions: [] },
      { strategy: 'coverage', keepCount: 8 }, { facilities: { unknown: ['bench'], unavailable: ['bench'] } },
      { equipment: { only: ['dumbbell'], add: ['barbell'] } }, { equipment: { remove: ['dumbbell', 'dumbbell'] } },
      { equipment: { add: ['constructor'] } }, { facilities: { available: ['bench'], venueId: ['private'] } }]) {
      expect(validateTrainingAdjustmentIntent(value, 3)).toBeNull();
    }
  });
});
