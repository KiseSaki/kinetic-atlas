import { describe, expect, it, vi } from 'vitest';
import { buildAIContext, prepareAIRequest, sendAIRequest } from '@/services/ai-service';
import { readTrainingIntentReply } from '@/services/ai-training-intent';
import { parseTrainingAdjustmentIntent, trainingAdjustmentIntentOptions } from '@/services/training-adjustment-intent';
import { PLAN_TEMPLATES, type PlanTemplate } from '@/services/template-service';
import { workoutSetId } from '@/services/training-cycle-service';
import { createWorkoutTargetSnapshot } from '@/services/workout-goal-service';
import {
  buildTrainingAdjustment, chooseTrainingAdjustmentExercise, readTrainingAdjustmentPreview, trainingAdjustmentModelInput,
  trainingAdjustmentConditions, trainingAdjustmentPlanInput, trainingAdjustmentSlotId, trainingAdjustmentVenue, trainingAdjustmentWorkout,
  selectTrainingAdjustmentSuggestions, trainingAdjustmentSuggestions, trainingAdjustmentTargetBasis, validateTrainingAdjustmentReply,
} from '@/services/training-adjustment-service';
import type { AISettings } from '@/types/ai';
import type { CustomExercise } from '@/types/exercise';
import type { PlanWorkoutLog, TrainingPlan } from '@/types/training';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { adjustmentProfile, makeAdjustmentPlan, makeLocalAdjustment } from './fixtures/training-adjustment';

const settings: AISettings = { enabled: true, apiKey: 'sk-test', selectedModelId: 'deepseek-fixture', consentAccepted: false, sceneConsent: { plan: true, chat: true } };
const context = buildAIContext({ ...adjustmentProfile, heightCm: 181, age: 31 }, null, [makePartialWorkoutLog()], []);

function modelReply(body: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }] }));
}

function previousSession(plan: TrainingPlan, weightKg: number): PlanWorkoutLog {
  const session = plan.sessions[0]!;
  const source = makePartialWorkoutLog();
  const sourceDraftId = 'source-past';
  return {
    ...source, sourceDraftId, id: 'private-source-log', planId: plan.id, planSessionId: session.id,
    targetSnapshot: createWorkoutTargetSnapshot(plan, session)!,
    exercises: session.exercises.map(({ id, exerciseId, prescription }) => {
      const scope = { draftId: sourceDraftId, exerciseInstanceId: `workout-${id}` };
      return {
        exerciseId, chineseNameSnapshot: '推举', englishNameSnapshot: 'Press', completed: true,
        planExerciseId: id, exerciseInstanceId: scope.exerciseInstanceId, setModel: 'confirmed', plannedSetCount: prescription.sets,
        sets: Array.from({ length: prescription.sets }, (_, index) => ({
          id: workoutSetId(scope, index), type: 'working', reps: 10, weightKg, confirmedAt: source.completedAt,
        })),
      };
    }),
  };
}

describe('AI 只提取待复核的本次条件', () => {
  const text = '只有十五分钟，三项都留，今天没凳子';
  const intent = { text: '  只有十五分钟，三项都留，今天没凳子\n', rowCount: 3, isCurrent: () => true,
    privateTerms: ['公司健身房', 'venue-secret-1', '私人推举', 'custom-secret-2', '私人计划名', '不要再练', '只有哑铃'] };
  const answer = { minutes: 15, strategy: 'coverage', keepCount: 3, facilities: { unavailable: ['bench'] } };
  const input = { scenario: 'plan' as const, intent };

  it('预览等于实际发送，短句和公开枚举之外无计划、私有名称、备注、身体或历史', async () => {
    const preview = prepareAIRequest(input, settings);
    expect(preview.intentText).toBe(text);
    expect(preview.fields.map(({ label }) => label)).toContain('仅提取本次条件');
    expect(preview.history).toBeUndefined();
    expect(preview.messages.map(({ role }) => role)).toEqual(['system', 'user']);
    expect(JSON.parse(preview.messages[1]!.content)).toEqual({ text, options: trainingAdjustmentIntentOptions(3) });
    expect(JSON.stringify(preview)).not.toMatch(/私人|venue-secret|custom-secret|不要再练|只有哑铃|heightCm|weightKg|workoutLogs|planId|sessionId|exerciseId|note|sk-test/u);
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages).toEqual(preview.messages);
      expect(body).toMatchObject({ thinking: { type: 'enabled' }, reasoning_effort: 'high', response_format: { type: 'json_object' } });
      return modelReply(answer);
    });
    await expect(sendAIRequest(preview, { getSettings: () => settings }, { fetchImpl })).resolves.toEqual({
      scenario: 'plan', mode: 'intent', intent: answer,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('超长不截断，已知私有名称、备注、凭据和无法清理的个人信息需改写', () => {
    for (const phrase of ['今天去公司 健身房', '今天在venue-secret-1', '锁住私人推举', 'custom-secret-2',
      '不要再练，只有十五分钟', '只 有 哑 铃', '只有哑铃，练15分钟', 'sk-test', '身高181厘米，练15分钟', '明天到红星路7号']) {
      expect(() => prepareAIRequest({ ...input, intent: { ...intent, text: phrase } }, settings)).toThrow('改用');
    }
    expect(() => prepareAIRequest({ ...input, intent: { ...intent, text: '只'.repeat(241) } }, settings)).toThrow('240');
    expect(() => prepareAIRequest(input, { ...settings, apiKey: '' })).toThrow('配置');
  });

  it('仅补有短句依据的复杂条件，不能给没有哑铃的用户新增时长、取舍或改成只用哑铃', async () => {
    const extra = '今天大概只剩一刻钟，凳子已经被人占用了';
    expect(parseTrainingAdjustmentIntent(extra, 3).intent).toEqual({});
    const preview = prepareAIRequest({ ...input, intent: { ...intent, text: extra } }, settings);
    const expected = { minutes: 15, facilities: { unavailable: ['bench'] } };
    await expect(sendAIRequest(preview, { getSettings: () => settings }, {
      fetchImpl: async () => modelReply(expected),
    })).resolves.toEqual({ scenario: 'plan', mode: 'intent', intent: expected });
    expect(readTrainingIntentReply('{"minutes":30}', '大约半个小时', 3)).toEqual({ minutes: 30 });
    expect(readTrainingIntentReply('{"minutes":30}', '今天不想要半小时', 3)).toBeNull();
    const keep = { minutes: 30, strategy: 'coverage', keepCount: 3 };
    expect(readTrainingIntentReply(JSON.stringify(keep), '三项都留，只有半小时', 3)).toEqual(keep);
    expect(readTrainingIntentReply('{"minutes":30}', '大约一刻钟或半小时', 3)).toBeNull();
    for (const minutes of [15, 30]) {
      expect(readTrainingIntentReply(JSON.stringify({ minutes }), '15分钟，但又想半小时', 3)).toBeNull();
    }
    expect(() => prepareAIRequest({ ...input, intent: { ...intent, text: '十五或三十分钟' } }, settings)).toThrow('时长');
    const remove = { equipment: { remove: ['dumbbell'] } };
    expect(readTrainingIntentReply(JSON.stringify(remove), '今天没有哑铃', 3)).toEqual(remove);
    expect(readTrainingIntentReply(JSON.stringify(remove), '没有哑铃，但也只用哑铃', 3)).toBeNull();
    expect(readTrainingIntentReply('{"facilities":{"unavailable":["bench"]}}', '没有训练凳，想要有训练凳', 3)).toBeNull();
    for (const invalid of [{ ...remove, minutes: 30 }, { ...remove, strategy: 'priority' },
      { ...remove, strategy: 'coverage', keepCount: 2 }, { equipment: { only: ['dumbbell'] } }]) {
      expect(readTrainingIntentReply(JSON.stringify(invalid), '今天没有哑铃', 3)).toBeNull();
    }
  });

  it('拒绝模型扩权、矛盾、越界、未提及的设施或擅自锁定，以及超长和重复字段', async () => {
    for (const invalid of [{}, { ...answer, exerciseId: '0289' }, { ...answer, planId: 'p' }, { ...answer, minutes: 241 },
      { ...answer, minutes: 30 }, { ...answer, keepCount: 4 }, { ...answer, strategy: 'other' },
      { ...answer, equipment: { add: ['dumbbell'], remove: ['dumbbell'] } },
      { ...answer, equipment: { only: ['unknown'] } }, { ...answer, facilities: { available: ['bench'] } },
      { ...answer, facilities: { available: ['rack'], unavailable: ['bench'] } },
      { ...answer, lockPositions: [4] }, { ...answer, lockPositions: [1] }]) {
      expect(readTrainingIntentReply(JSON.stringify(invalid), text, 3)).toBeNull();
    }
    expect(readTrainingIntentReply('{"minutes":10,"minutes":15}', '十五分钟', 3)).toBeNull();
    expect(readTrainingIntentReply(' '.repeat(4097) + '{"minutes":15}', '十五分钟', 3)).toBeNull();
    expect(readTrainingIntentReply('{"minutes":15}', '十五或三十分钟', 3)).toBeNull();
    expect(readTrainingIntentReply('{"lockPositions":[2]}', '换第二个', 3)).toBeNull();
    expect(readTrainingIntentReply('{"lockPositions":[1]}', '锁住第一项原组数', 3)).toEqual({ lockPositions: [1] });
    const preview = prepareAIRequest(input, settings);
    await expect(sendAIRequest(preview, { getSettings: () => settings }, {
      fetchImpl: async () => modelReply({ ...answer, action: 'start' }),
    })).rejects.toThrow('可核对');
  });
});

describe('本地训练前方案', () => {
  it('15 分钟只改今天无凳，锁定冲突点名，手选和模型均不能把训练凳加回来', async () => {
    const plan = makeAdjustmentPlan(['0289', '0294', '0660'].map((exerciseId, order) => ({
      id: 'lift-' + order, exerciseId, order, prescription: { sets: order ? 3 : 4, repMin: 8, repMax: 12, restSeconds: 90 },
    })));
    const profile = { ...adjustmentProfile, location: 'home' as const, availableEquipment: ['barbell'] };
    const venue = { id: 'private-club-only', name: '虚构云杉馆甲', location: 'gym' as const, equipment: ['dumbbell', 'body weight'],
      facilities: { available: ['bench'] as const }, minutes: 45 };
    const input = { scope: 'session' as const, plan, profile, venue, equipment: venue.equipment, location: venue.location, minutes: 15, strategy: 'coverage' as const };
    const company = buildTrainingAdjustment({ ...input, facilities: venue.facilities });
    expect(company.baseProfile).toBe(profile);
    expect(company.sessions[0]!.rows[0]!.exerciseId).toBe('0289');
    expect(company.sessions[0]!.rows[0]!.notice ?? '').not.toContain('需确认训练凳');
    const unknown = buildTrainingAdjustment(input);
    expect(unknown.sessions[0]!.rows[0]!.notice).toContain('需确认训练凳');
    const missing = { unavailable: ['bench' as const] };
    const automatic = buildTrainingAdjustment({ ...input, facilities: missing });
    expect(automatic.sessions[0]!.rows[0]!.exerciseId).not.toBe('0289');
    expect(automatic.sessions[0]!.rows[0]!.alternatives.map(({ id }) => id)).not.toContain('0289');
    const home = buildTrainingAdjustment({ scope: 'session', profile, plan, equipment: venue.equipment, location: 'home',
      minutes: input.minutes, strategy: input.strategy, facilities: missing });
    expect(home.sessions[0]!.rows[0]!.alternatives.map(({ id }) => id)).not.toContain('0289');
    expect(trainingAdjustmentVenue(home)).toBeUndefined();
    const current = buildTrainingAdjustment({ ...input, facilities: missing, preferredChoices: { 's1-r1': '0662' } });
    const locked = buildTrainingAdjustment({ ...input, facilities: missing, lockedRowIds: ['lift-0'] });
    expect(locked.canApply).toBe(false);
    expect(locked.warnings.join('')).toMatch(/哑铃卧推.*缺少训练凳.*解除锁定/);
    expect(current.canApply).toBe(true);
    expect(current.sessions[0]).toMatchObject({ originalSets: 10, originalSeconds: 1380, estimatedSeconds: 828 });
    expect(current.sessions[0]!.rows.map((row) => row.prescription.sets)).toEqual([2, 2, 2]);
    expect(current.sessions[0]!.rows[0]).toMatchObject({ exerciseId: '0662', replacementReason: expect.stringContaining('训练凳') });
    expect(trainingAdjustmentVenue(current)).toBe(venue);
    expect(trainingAdjustmentConditions(current)).toEqual({ location: venue.location, equipment: venue.equipment, facilities: missing });
    missing.unavailable.pop();
    expect(current.facilities.unavailable).toEqual(['bench']);
    expect(venue.facilities).toEqual({ available: ['bench'] });
    expect(profile.availableEquipment).toEqual(['barbell']);
    expect(readTrainingAdjustmentPreview(current, profile, [plan], plan.id)).toBe(true);
    expect(readTrainingAdjustmentPreview(current, { ...profile, avoidedPatterns: ['水平推'] }, [plan], plan.id)).toBe(false);
    expect(chooseTrainingAdjustmentExercise(current, 's1-r1', '0289')).toBe(current);
    const model = trainingAdjustmentModelInput(current)!;
    expect(model.sessions.flat().some(({ candidates }) => candidates.some(({ id }) => id === '0289'))).toBe(false);
    expect(validateTrainingAdjustmentReply(current, JSON.stringify({ slots: [{ slotId: 's1-r1', exerciseIds: ['0289'] }], explanation: '' }))).toBeNull();
    const request = prepareAIRequest({ scenario: 'plan', context, adjustment: current }, settings);
    const fetchImpl = vi.fn(async (_url: unknown, _options?: RequestInit) =>
      modelReply({ slots: [{ slotId: 's1-r1', exerciseIds: ['0662'] }], explanation: '保持本次选择。' }));
    const result = await sendAIRequest(request, { getSettings: () => settings, isTrainingAdjustmentCurrent: () => true }, { fetchImpl });
    if (result.scenario !== 'plan' || !('preview' in result)) throw new Error('应返回已校验的候选');
    expect(trainingAdjustmentVenue(result.preview)).toBe(venue);
    for (const secret of [venue.id, venue.name]) {
      expect(JSON.stringify(current)).not.toContain(secret);
      expect(String(fetchImpl.mock.calls[0]![1]?.body)).not.toContain(secret);
    }
  });

  it('模板从已有手选和锁定开始，切换取舍时保存的是各练的实际组次', () => {
    const template: PlanTemplate = {
      id: 'three', name: '三项', description: '', kind: 'full-body', splitCount: 3, goals: ['hypertrophy'],
      sessions: [1, 2, 3].map((unit) => ({
        name: `第 ${unit} 练`,
        slots: [4, 3, 3].map((sets) => ({
          label: '卧推', prescription: { sets, repMin: 8, repMax: 12, restSeconds: 90 },
          requirements: [{ target: 'pectorals', exerciseTypes: ['compound'], movementPatterns: ['水平推'] }],
        })),
      })),
    };
    const input = { scope: 'template' as const, template, profile: adjustmentProfile, minutes: 15, equipment: ['dumbbell', 'barbell'] };
    const local = buildTrainingAdjustment(input);
    expect(local.sessions[0]).toMatchObject({ originalSets: 10, originalSeconds: 1380, estimatedSeconds: 672, missingCount: 2 });
    const key = trainingAdjustmentSlotId(0, 0);
    const choice = local.sessions[0]!.rows[0]!.alternatives.find(({ id }) => id !== local.sessions[0]!.rows[0]!.exerciseId)!.id;
    const preferredChoices = { [key]: choice };
    const short = buildTrainingAdjustment({ ...input, preferredChoices, strategy: 'coverage' });
    const saved = trainingAdjustmentPlanInput(short, '短方案');
    expect(saved?.sessions[0]?.exercises[0]?.exerciseId).toBe(choice);
    expect(saved?.sessions.map(({ exercises }) => exercises.map(({ prescription }) => prescription.sets))).toEqual([[2, 2, 2], [2, 2, 2], [2, 2, 2]]);
    const locked = buildTrainingAdjustment({ ...input, lockedChoices: preferredChoices, strategy: 'balanced' });
    expect(locked.sessions[0]?.rows[0]).toMatchObject({ exerciseId: choice, locked: true, prescription: { sets: 4 } });
    expect(buildTrainingAdjustment({ ...input, lockedChoices: { [key]: '不存在' } }).canApply).toBe(false);
    expect(buildTrainingAdjustment({ ...input, lockedChoices: { [key]: choice, 's1-r2': choice } }).canApply).toBe(false);
    expect(trainingAdjustmentPlanInput(buildTrainingAdjustment({ ...input, minutes: 1 }), '空方案')).toBeNull();
    const absent = { ...input, equipment: ['dumbbell', 'body weight'], facilities: { unavailable: ['bench'] as const } };
    const conflict = buildTrainingAdjustment({ ...absent, lockedChoices: { [key]: '0289' } });
    expect(conflict.canApply).toBe(false);
    expect(conflict.warnings.join('')).toMatch(/哑铃卧推.*缺少训练凳.*解除锁定/);
    const localOnly = buildTrainingAdjustment({ ...absent, preferredChoices: { [key]: '0289' }, strategy: 'coverage' });
    expect(localOnly.canApply).toBe(true);
    expect(localOnly.sessions.flatMap(({ rows }) => rows).some((row) => row.exerciseId === '0289'
      || row.alternatives.some(({ id }) => id === '0289'))).toBe(false);
    expect(readTrainingAdjustmentPreview(localOnly, adjustmentProfile, [], null)).toBe(true);
    expect(trainingAdjustmentPlanInput(localOnly, '场地调整')?.sessions).toHaveLength(3);
    expect(buildTrainingAdjustment({ ...input, facilities: { available: ['bench'], unavailable: ['bench'] } }).canApply).toBe(false);
  });

  it('保留主项不擅自减组，整项放不下提示可选策略并支持主动改为兼顾', () => {
    const plan = makeAdjustmentPlan([{ id: 'long', order: 0, exerciseId: '0289', prescription: { sets: 20, repMin: 8, repMax: 12 } }]);
    const input = { scope: 'session' as const, plan, profile: adjustmentProfile, minutes: 15, equipment: ['dumbbell'] };
    const initial = buildTrainingAdjustment(input);
    expect(initial.warnings.join('')).toContain('减组');
    expect(trainingAdjustmentWorkout(initial)).toBeNull();
    const balanced = buildTrainingAdjustment({ ...input, strategy: 'balanced' });
    expect(trainingAdjustmentWorkout(balanced)).toMatchObject([{ originalSets: 20, prescription: { sets: 5 } }]);
    expect(buildTrainingAdjustment({ ...input, strategy: 'coverage', lockedRowIds: ['long'] }).canApply).toBe(false);
  });

  it('30 分钟仅哑铃保留锁定和处方，替换与省略有明确差异，无 Key 也能生成', () => {
    const plan = makeAdjustmentPlan();
    const original = JSON.stringify(plan);
    const preview = makeLocalAdjustment(adjustmentProfile, plan);
    expect(preview.canApply).toBe(true);
    expect(preview).toMatchObject({ kind: 'session', minutes: 30, equipment: ['dumbbell'] });
    const [unit] = preview.sessions;
    expect(unit?.estimatedSeconds).toBeLessThanOrEqual(1800);
    expect(unit?.rows).toMatchObject([
      { slotId: 's1-r1', sourceRowId: 'private-locked-row', locked: true, exerciseId: '0289', prescription: { sets: 4, repMin: 8, repMax: 10 } },
      { slotId: 's1-r2', sourceRowId: 'private-bench-row', locked: false, originalExerciseId: '0025', prescription: { sets: 4 } },
    ]);
    expect(unit?.rows[1]?.exerciseId).not.toBe('0025');
    expect(unit?.omittedRows).toMatchObject([{ sourceRowId: 'private-long-row', reason: '按本次可用时间省略。' }]);
    expect(trainingAdjustmentWorkout(preview)).toBe(unit?.rows);
    expect(trainingAdjustmentPlanInput(preview, '不得把本次当长期计划')).toBeNull();
    expect(JSON.stringify(plan)).toBe(original);
    expect(readTrainingAdjustmentPreview(preview, adjustmentProfile, [plan], plan.id)).toBe(true);
    expect(readTrainingAdjustmentPreview(preview, adjustmentProfile, [{ ...plan }], plan.id)).toBe(false);
    expect(readTrainingAdjustmentPreview({ ...preview }, adjustmentProfile, [plan], plan.id)).toBe(false);
  });

  it('锁定动作超时或器械不可用时阻止开练，完整内置模板可另存完整单元', () => {
    const plan = makeAdjustmentPlan();
    expect(buildTrainingAdjustment({
      scope: 'session', profile: adjustmentProfile, plan, minutes: 5, equipment: ['dumbbell'], lockedRowIds: ['private-locked-row'],
    }).canApply).toBe(false);
    expect(buildTrainingAdjustment({
      scope: 'session', profile: adjustmentProfile, plan, minutes: 30, equipment: ['dumbbell'], lockedRowIds: ['private-bench-row'],
    }).canApply).toBe(false);
    const preview = buildTrainingAdjustment({
      scope: 'template', profile: adjustmentProfile, template: PLAN_TEMPLATES[0]!, minutes: 60, equipment: ['dumbbell', 'barbell'],
    });
    const saved = trainingAdjustmentPlanInput(preview, ' 本地方案 ');
    expect(saved).toMatchObject({ name: '本地方案', splitCount: 3 });
    expect(saved?.sessions).toHaveLength(3);
    for (const session of saved?.sessions ?? []) {
      expect(session.exercises.length).toBeGreaterThan(0);
      expect(new Set(session.exercises.map(({ exerciseId }) => exerciseId)).size).toBe(session.exercises.length);
    }
    expect(trainingAdjustmentWorkout(preview)).toBeNull();
  });

  it('B50 只在明确启用且已确认四个计划组时显示下一次目标，历史与实际重量不进入模型', ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-06T12:00:00Z') });
    onTestFinished(() => { vi.useRealTimers(); });
    const plan = makeAdjustmentPlan();
    plan.sessions[0]!.exercises.pop();
    const log = previousSession(plan, 60);
    const input = {
      scope: 'session' as const, profile: adjustmentProfile, plan, minutes: 30, equipment: ['dumbbell', 'barbell', 'body weight'], logs: [log],
      ruleFor: ({ planId, exerciseId }: { planId: string; exerciseId: string }) => planId === plan.id && exerciseId === '0289'
        ? { enabled: true, incrementKg: 2.5, repMin: 8, repMax: 10 } : undefined,
    };
    const preview = buildTrainingAdjustment(input);
    expect(preview.sessions[0]?.rows[0]?.reference).toMatchObject({ reps: 8, weightKg: 62.5, previousLogId: log.id });
    const legacy = { ...log };
    delete legacy.targetSnapshot;
    expect(buildTrainingAdjustment({ ...input, logs: [legacy] }).sessions[0]!.rows[0]!.reference).toBeUndefined();
    const shortened = buildTrainingAdjustment({ ...input, minutes: 15, strategy: 'balanced', lockedRowIds: ['private-locked-row'] });
    const rows = trainingAdjustmentWorkout(shortened)!;
    expect(rows.map(({ prescription }) => prescription.sets)).toEqual([4, 3]);
    expect(rows[0]!.reference).toBeUndefined();
    expect(trainingAdjustmentTargetBasis(shortened, rows[0]!)?.targetSnapshot?.rows.map((row) => row.targetSets)).toEqual([4, 3]);
    expect(trainingAdjustmentTargetBasis(preview, rows[0]!)).toBeUndefined();
    const replaced = chooseTrainingAdjustmentExercise(preview, 's1-r2', '0662');
    expect(replaced.sessions[0]!.rows[1]!.exerciseId).toBe('0662');
    expect(replaced.sessions[0]!.rows[0]!.reference).toBeUndefined();
    const outbound = JSON.stringify(trainingAdjustmentModelInput(preview));
    expect(outbound).not.toContain(log.id);
    expect(outbound).not.toContain('62.5');
  });
});

describe('从发前手选逐项核对模型建议', () => {
  const options = { scope: 'session' as const, profile: adjustmentProfile, equipment: ['body weight', 'dumbbell'], minutes: 30 };
  const press = { id: 'press', order: 0, exerciseId: '0025', prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 75 } };
  const choice = (slotId: string, ...exerciseIds: string[]) => ({ slotId, exerciseIds });
  const reply = (...slots: ReturnType<typeof choice>[]) => JSON.stringify({ slots, explanation: '请按本次情况核对。' });

  it('原定杠铃、手选哑铃、建议俯卧撑。仅采纳后才获得可提交预览，恢复原动作时找回参考', ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-06T12:00:00Z') });
    onTestFinished(() => { vi.useRealTimers(); });
    const plan = makeAdjustmentPlan([press]);
    const venue = { name: '私有场地' };
    const log = previousSession(plan, 35);
    const rule = { enabled: true, incrementKg: 2.5, repMin: 8, repMax: 10 };
    const initial = buildTrainingAdjustment({ ...options, plan, venue, equipment: [...options.equipment, 'barbell'], logs: [log],
      ruleFor: ({ planId, exerciseId }) => planId === plan.id && (exerciseId === '0289' || exerciseId === '0025') ? rule : undefined });
    expect(initial.sessions[0]!.rows[0]!.exerciseId).toBe('0025');
    expect(initial.sessions[0]!.rows[0]!.reference?.weightKg).toBe(37.5);
    const base = chooseTrainingAdjustmentExercise(initial, 's1-r1', '0289');
    const response = validateTrainingAdjustmentReply(base, reply(choice('s1-r1', '0662', '0289')))!;
    const proposed = response.preview;
    const changes = trainingAdjustmentSuggestions(base, proposed);
    expect(changes).toMatchObject([{
      sessionName: plan.sessions[0]!.name, sessionIndex: 0, rowIndex: 0, slotId: 's1-r1', originalExerciseId: '0025',
      before: { exerciseId: '0289', prescription: press.prescription, notice: expect.stringContaining('训练凳') },
      after: { exerciseId: '0662', prescription: press.prescription },
    }]);
    expect(changes![0]!.before.reference).toBeUndefined();
    expect(changes![0]!.after.reference).toBeUndefined();
    expect(changes![0]!.after.notice ?? '').not.toContain('训练凳');
    expect(Object.isFrozen(changes)).toBe(true);
    expect(trainingAdjustmentWorkout(proposed)).toBeNull();
    expect(readTrainingAdjustmentPreview(proposed, adjustmentProfile, [plan], plan.id)).toBe(false);
    expect(trainingAdjustmentSuggestions(initial, proposed)).toBeNull();
    expect(trainingAdjustmentSuggestions(base, { ...proposed })).toBeNull();
    expect(trainingAdjustmentSuggestions(base, chooseTrainingAdjustmentExercise(base, 's1-r1', '0662'))).toBeNull();
    const selected = selectTrainingAdjustmentSuggestions(base, proposed, ['s1-r1']);
    if (selected.status !== 'ready') throw new Error(selected.message);
    expect(selected.preview).not.toBe(proposed);
    expect(trainingAdjustmentVenue(selected.preview)).toBe(venue);
    expect(trainingAdjustmentWorkout(selected.preview)?.[0]).toMatchObject({ exerciseId: '0662', originalExerciseId: '0025' });
    expect(readTrainingAdjustmentPreview(selected.preview, adjustmentProfile, [plan], plan.id)).toBe(true);
    expect(selectTrainingAdjustmentSuggestions(selected.preview, proposed, ['s1-r1']).status).toBe('blocked');
    const restored = selectTrainingAdjustmentSuggestions(base, proposed, []);
    if (restored.status !== 'ready') throw new Error(restored.message);
    expect(restored.preview).toBe(base);
    expect(restored.preview.sessions[0]!.rows[0]!.reference).toBeUndefined();
    expect(chooseTrainingAdjustmentExercise(restored.preview, 's1-r1', '0025').sessions[0]!.rows[0]!.reference?.weightKg).toBe(37.5);
    expect(plan.sessions[0]!.exercises).toEqual([press]);
    const same = validateTrainingAdjustmentReply(base, reply(choice('s1-r1', '0289', '0662')))!;
    expect(same.preview).toBe(base);
    expect(trainingAdjustmentSuggestions(base, same.preview)).toEqual([]);
    expect(selectTrainingAdjustmentSuggestions(base, proposed, ['s1-r1']).status).toBe('blocked');
    const explain = validateTrainingAdjustmentReply(base, reply())!;
    expect(explain.preview).toBe(base);
    expect(trainingAdjustmentSuggestions(base, explain.preview)).toEqual([]);
  });

  it('0662 和 1274 同练互换只勾一项会冲突，两项从同一手选同时计算，重复、锁定和无关位置不能混入', () => {
    const plan = makeAdjustmentPlan([
      { ...press, exerciseId: '0662' }, { ...press, id: 'deep', order: 1, exerciseId: '1274', prescription: { ...press.prescription, sets: 2 } },
      { ...press, id: 'curl', order: 2, exerciseId: '0294' },
    ]);
    plan.sessions[0]!.supersets = [{ exerciseIds: ['press', 'curl'], restSeconds: 60 }];
    const base = buildTrainingAdjustment({ ...options, plan, lockedRowIds: ['curl'], facilities: { unavailable: ['bench', 'wall', 'stable-support'] } });
    const first = choice('s1-r1', '1274');
    const second = choice('s1-r2', '0662');
    expect(trainingAdjustmentModelInput(base)?.sessions[0]?.map(({ selectedId, candidates }) => ({
      selectedId, ids: candidates.map(({ id }) => id),
    }))).toEqual([
      { selectedId: '0662', ids: expect.arrayContaining(['1274']) },
      { selectedId: '1274', ids: expect.arrayContaining(['0662']) },
      { selectedId: '0294', ids: ['0294'] },
    ]);
    expect(validateTrainingAdjustmentReply(base, reply(first))).toBeNull();
    expect(validateTrainingAdjustmentReply(base, reply(first, first, second))).toBeNull();
    const proposed = validateTrainingAdjustmentReply(base, reply(second, first, choice('s1-r3', '0294')))!.preview;
    expect(trainingAdjustmentSuggestions(base, proposed)?.map(({ slotId }) => slotId)).toEqual(['s1-r1', 's1-r2']);
    const select = (...slots: string[]) => selectTrainingAdjustmentSuggestions(base, proposed, slots);
    expect(select('s1-r1')).toMatchObject({ status: 'blocked', message: expect.stringMatching(/深幅俯卧撑.*互换/) });
    expect(select('s1-r2')).toMatchObject({ status: 'blocked', message: expect.stringContaining('重复') });
    for (const invalid of [['s1-r1', 's1-r1', 's1-r2'], ['s1-r3'], ['s2-r1'], ['unknown']]) {
      expect(select(...invalid).status).toBe('blocked');
    }
    const selected = select('s1-r2', 's1-r1');
    if (selected.status !== 'ready') throw new Error(selected.message);
    expect(selected.preview.sessions[0]!.rows).toMatchObject([
      { exerciseId: '1274', sourceRowId: 'press', prescription: { sets: 4 } },
      { exerciseId: '0662', sourceRowId: 'deep', prescription: { sets: 2 } },
      { exerciseId: '0294', sourceRowId: 'curl', locked: true },
    ]);
    expect(selected.preview.basePlan).toBe(plan);
    expect(selected.preview.sessions[0]!.estimatedSeconds).toBe(base.sessions[0]!.estimatedSeconds);
    expect(base.sessions[0]!.rows.map(({ exerciseId }) => exerciseId)).toEqual(['0662', '1274', '0294']);
  });

  it('模板按练内位置只采纳勾选的一项，交接原选与手选分别保留，不从另一练借用候选', () => {
    const template: PlanTemplate = {
      id: 'three', name: '三练模板', kind: 'full-body', splitCount: 3, goals: ['hypertrophy'], description: '',
      sessions: [0, 1, 2].map((index) => ({
        name: '第 ' + (index + 1) + ' 练',
        slots: [{ label: '卧推', prescription: press.prescription,
          requirements: [{ target: 'pectorals', exerciseTypes: ['compound'], movementPatterns: ['水平推'] }] }],
      })),
    };
    const base = buildTrainingAdjustment({ ...options, scope: 'template', template, equipment: [...options.equipment, 'barbell'],
      originalChoices: { 's1-r1': '0025' }, preferredChoices: { 's1-r1': '0289', 's2-r1': '1274' }, lockedChoices: { 's3-r1': '0289' } });
    expect(validateTrainingAdjustmentReply(base, reply(choice('s3-r1', '0662')))).toBeNull();
    const proposed = validateTrainingAdjustmentReply(base, reply(choice('s2-r1', '0662'), choice('s1-r1', '0662')))!.preview;
    const changes = trainingAdjustmentSuggestions(base, proposed)!;
    expect(changes).toMatchObject([
      { slotId: 's1-r1', originalExerciseId: '0025', before: { exerciseId: '0289' }, after: { exerciseId: '0662' } },
      { slotId: 's2-r1', before: { exerciseId: '1274' }, after: { exerciseId: '0662' } },
    ]);
    expect(changes[1]).not.toHaveProperty('originalExerciseId');
    expect(trainingAdjustmentPlanInput(proposed, template.name)).toBeNull();
    const partial = selectTrainingAdjustmentSuggestions(base, proposed, ['s1-r1']);
    if (partial.status !== 'ready') throw new Error(partial.message);
    const saved = trainingAdjustmentPlanInput(partial.preview, template.name);
    expect(saved?.sessions.map(({ exercises }) => exercises[0]!.exerciseId)).toEqual(['0662', '1274', '0289']);
    expect(readTrainingAdjustmentPreview(partial.preview, adjustmentProfile, [], null)).toBe(true);
  });
});

describe('AI 只能解释和排序已核对的训练候选', () => {
  it('自建动作在本地保留，模型只看公开动作且不能操作自建位置，归档或器械不符时复核失败', () => {
    const custom: CustomExercise = {
      id: 'custom-press', chineseName: '私人推举', note: '不传的备注', exerciseType: 'compound',
      muscleId: 'pectoralis-major', equipment: 'dumbbell', laterality: 'bilateral',
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    };
    const prescription = { sets: 2, repMin: 6, repMax: 8 };
    const customRow = { id: 'personal', order: 0, exerciseId: custom.id, prescription };
    const plan = makeAdjustmentPlan([customRow, { id: 'public', order: 1, exerciseId: '0289', prescription }]);
    const input = { scope: 'session' as const, plan, profile: adjustmentProfile, minutes: 15, equipment: ['dumbbell'],
      customExercises: [custom], lockedRowIds: ['personal'] };
    const mixed = buildTrainingAdjustment(input);
    expect(trainingAdjustmentWorkout(mixed)).toMatchObject([{ exerciseId: custom.id, locked: true }, { exerciseId: '0289' }]);
    const sent = trainingAdjustmentModelInput(mixed);
    expect(sent?.sessions[0]?.map(({ slotId }) => slotId)).toEqual(['s1-r2']);
    for (const value of [custom.id, custom.chineseName, custom.note!, 's1-r1']) expect(JSON.stringify(sent)).not.toContain(value);
    expect(validateTrainingAdjustmentReply(mixed, JSON.stringify({
      slots: [{ slotId: 's1-r1', exerciseIds: ['0289'] }], explanation: '',
    }))).toBeNull();
    expect(readTrainingAdjustmentPreview(mixed, input.profile, [plan], plan.id, input.customExercises)).toBe(true);
    expect(readTrainingAdjustmentPreview(mixed, input.profile, [plan], plan.id, [{ ...custom, archivedAt: custom.createdAt }])).toBe(false);
    expect(buildTrainingAdjustment({ ...input, equipment: ['barbell'] }).canApply).toBe(false);
    const localOnly = buildTrainingAdjustment({ ...input, plan: makeAdjustmentPlan([customRow]) });
    expect(localOnly.canApply).toBe(true);
    expect(trainingAdjustmentModelInput(localOnly)).toBeNull();
  });

  it('原计划的资料冲突项仍可本地保留，模型不能把它作为候选回传', () => {
    const plan = makeAdjustmentPlan([{
      id: 'original', order: 0, exerciseId: '0291', prescription: { sets: 3, repMin: 8, repMax: 10 },
    }]);
    const local = buildTrainingAdjustment({ scope: 'session', plan, profile: adjustmentProfile, minutes: 30, equipment: ['dumbbell'] });
    expect(trainingAdjustmentWorkout(local)?.[0]?.exerciseId).toBe('0291');
    expect(local.sessions[0]!.rows[0]!.notice).toContain('需确认训练凳');
    const occupied = buildTrainingAdjustment({
      scope: 'session', plan, profile: adjustmentProfile, minutes: 30, equipment: ['dumbbell'], facilities: { unavailable: ['bench'] },
    });
    expect(occupied.sessions[0]!.rows.some(({ exerciseId }) => exerciseId === '0291')).toBe(false);
    const slot = trainingAdjustmentModelInput(local)?.sessions[0]?.[0];
    expect(slot).toMatchObject({ selectedId: '0291', retained: { id: '0291', notice: expect.stringContaining('资料') } });
    expect(slot?.candidates.some(({ id }) => id === '0291')).toBe(false);
    expect(validateTrainingAdjustmentReply(local, JSON.stringify({
      slots: [{ slotId: 's1-r1', exerciseIds: ['0291'] }], explanation: '',
    }))).toBeNull();
    expect(validateTrainingAdjustmentReply(local, JSON.stringify({ slots: [], explanation: '沿用原计划。' }))?.preview).toBe(local);
  });

  it('主器械可用仍会让模型说明原动作附属设施待确认', () => {
    const plan = makeAdjustmentPlan([{
      id: 'original', order: 0, exerciseId: '0651', prescription: { sets: 3, repMin: 8, repMax: 10 },
    }]);
    const local = buildTrainingAdjustment({ scope: 'session', plan, profile: adjustmentProfile, minutes: 30, equipment: ['body weight'] });
    const slot = trainingAdjustmentModelInput(local)?.sessions[0]?.[0];
    expect(slot).toMatchObject({ selectedId: '0651' });
    expect(slot?.candidates[0]).toMatchObject({ id: '0651', notice: expect.stringContaining('对握') });
  });

  it('排序只按发送列表中的精确 ID，重复、拉力器、越权处方和锁定改变全部拒绝', () => {
    const local = makeLocalAdjustment();
    const second = trainingAdjustmentModelInput(local)?.sessions[0]?.[1];
    const alternative = second?.candidates.find(({ id }) => id !== second.selectedId && id !== '0289');
    expect(alternative).toBeDefined();
    const accept = validateTrainingAdjustmentReply(local, JSON.stringify({
      slots: [{ slotId: 's1-r2', exerciseIds: [alternative!.id] }], explanation: '器械相同，保持同一模式。',
    }));
    expect(accept?.preview.sessions[0]?.rows[1]?.exerciseId).toBe(alternative?.id);
    expect(chooseTrainingAdjustmentExercise(local, 's1-r2', alternative!.id).sessions[0]?.rows[1]?.exerciseId).toBe(alternative?.id);
    const rejected = [
      { slots: [{ slotId: 's1-r2', exerciseIds: ['0231'] }], explanation: '推荐拉力器' },
      { slots: [{ slotId: 's1-r2', exerciseIds: [alternative!.id, alternative!.id] }], explanation: '' },
      { slots: [{ slotId: 's1-r2', exerciseIds: [alternative!.id], sets: 0 }], explanation: '' },
      { slots: [{ slotId: 's1-r1', exerciseIds: [alternative!.id] }], explanation: '' },
      { slots: [], splitCount: 8, explanation: '' },
      { slots: [], sessions: [[]], explanation: '' },
    ];
    for (const value of rejected) expect(validateTrainingAdjustmentReply(local, JSON.stringify(value))).toBeNull();
    expect(chooseTrainingAdjustmentExercise(local, 's1-r2', '0231')).toBe(local);
  });

  it('B67 仍复验授权与本地来源，模拟请求只含公开候选和固定处方，网络失败保留本地', async () => {
    const local = makeLocalAdjustment();
    const preview = prepareAIRequest({ scenario: 'plan', context, adjustment: local }, settings);
    const data = preview.messages[1]!.content;
    expect(data).toContain('本机合格候选（JSON）');
    const payload = JSON.parse(data.split('\n')[1]!);
    expect(payload).toMatchObject({ minutes: 30, equipment: ['dumbbell'], sessions: [[{ selectedId: '0289', locked: true }, { slotId: 's1-r2' }]] });
    expect(payload.sessions.flat().flatMap((row: { candidates: { equipment: string }[] }) => row.candidates)
      .every((item: { equipment: string }) => item.equipment === 'dumbbell')).toBe(true);
    for (const absent of ['私人', 'private-', '2026-08-05', '181 cm', 'gifPath']) expect(data).not.toContain(absent);
    const authority = { getSettings: () => settings, isTrainingAdjustmentCurrent: () => true };
    const fetchImpl = vi.fn(async (_url: unknown, _options?: RequestInit) => modelReply({ slots: [], explanation: '保持本地方案。' }));
    await expect(sendAIRequest(preview, authority, { fetchImpl })).resolves.toMatchObject({ scenario: 'plan', preview: local, explanation: '保持本地方案。' });
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    expect(body).toMatchObject({ model: settings.selectedModelId, messages: preview.messages, thinking: { type: 'enabled' }, response_format: { type: 'json_object' } });
    const expired = prepareAIRequest({ scenario: 'plan', context, adjustment: local }, settings);
    await expect(sendAIRequest(expired, { ...authority, isTrainingAdjustmentCurrent: () => false }, { fetchImpl })).rejects.toThrow('方案已变化');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const changing = prepareAIRequest({ scenario: 'plan', context, adjustment: local }, settings);
    let current = true;
    await expect(sendAIRequest(changing, { ...authority, isTrainingAdjustmentCurrent: () => current }, {
      fetchImpl: async () => {
        current = false;
        return modelReply({ slots: [], explanation: '迟到的排序' });
      },
    })).rejects.toThrow('方案已变化');
    const rejected = prepareAIRequest({ scenario: 'plan', context, adjustment: local }, settings);
    await expect(sendAIRequest(rejected, authority, { fetchImpl: async () => modelReply({ slots: [{ slotId: 's1-r2', exerciseIds: ['0231'] }], explanation: '' }) }))
      .rejects.toThrow('超出本地候选');
    expect(trainingAdjustmentWorkout(local)).toHaveLength(2);
  });

  it('问答返回的计划 JSON 仅是文本，不能变成计划预览', async () => {
    const untrusted = { name: '模型计划', splitCount: 3, sessions: [{ name: '第一练', exercises: [{ exerciseName: '杠铃卧推', sets: 4 }] }] };
    const preview = prepareAIRequest({ scenario: 'chat', context, message: '生成练法' }, settings);
    await expect(sendAIRequest(preview, { getSettings: () => settings }, { fetchImpl: async () => modelReply(untrusted) }))
      .resolves.toEqual({ scenario: 'chat', text: JSON.stringify(untrusted) });
  });
});
