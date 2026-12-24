import { findWorkoutExerciseCandidates, workoutAdditionEligibility, workoutReplacementEligibility } from '@/services/workout-exercise-eligibility';
import { addWorkoutPickerExercises } from '@/services/workout-adjustment-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { UserProfile } from '@/types/profile';
import type { PlanWorkoutDraft, WorkoutConditions } from '@/types/training';
import { describe, expect, it } from 'vitest';

function replace(candidateExerciseId: string, profile: UserProfile = defaultProfile, originalExerciseId = '0025') {
  return workoutReplacementEligibility({ originalExerciseId, candidateExerciseId, profile });
}

describe('训练草稿动作的候选资格', () => {
  it('无凳时自动和手选遵守同一限制，含资料冲突的原动作和最终批量添加', () => {
    const profile = { ...defaultProfile, availableEquipment: ['barbell'] };
    const conditions: WorkoutConditions = { location: 'gym', equipment: ['dumbbell', 'body weight'], facilities: { unavailable: ['bench'] } };
    const request = { profile, conditions, kind: 'replace' as const, originalExerciseId: '0025' };
    const candidates = findWorkoutExerciseCandidates(request, '').candidates;
    expect(candidates.some(({ exercise }) => exercise.id === '0662')).toBe(true);
    expect(candidates.some(({ exercise }) => exercise.id === '0289')).toBe(false);
    const searched = findWorkoutExerciseCandidates(request, '哑铃卧推');
    expect(searched.blockedMatch).toMatchObject({ exercise: { id: '0289' }, reason: expect.stringContaining('缺少训练凳') });
    expect(workoutReplacementEligibility({ ...request, manual: true, candidateExerciseId: '0289' }).eligible).toBe(false);
    expect(workoutAdditionEligibility({ ...request, candidateExerciseId: '0291' })).toMatchObject({ eligible: false, reason: expect.stringContaining('训练凳') });
    const now = '2026-08-02T10:20:00.000Z';
    const draft: PlanWorkoutDraft = { id: 'plan-draft', source: 'plan', planId: 'p', planSessionId: 's', cycleNumber: 1,
      conditions, startedAt: now, updatedAt: now, exercises: [] };
    expect(addWorkoutPickerExercises(draft, ['0662', '0289'], profile, now)).toMatchObject({ status: 'blocked', message: expect.stringContaining('训练凳') });
    expect(draft.exercises).toHaveLength(0);
    expect(addWorkoutPickerExercises(draft, ['0662'], profile, now)).toMatchObject({ status: 'changed', draft: { conditions } });
    expect(addWorkoutPickerExercises(draft, ['0662'], { ...profile, avoidedPatterns: ['水平推'] }, now)).toMatchObject({ status: 'blocked', message: expect.stringContaining('回避') });
    expect(addWorkoutPickerExercises(draft, ['0294'], { ...profile, excludedEquipment: ['dumbbell'] }, now)).toMatchObject({ status: 'blocked', message: expect.stringContaining('排除') });
  });

  it('本次有凳或未确认分别给出不同说明，旧稿仍用最新偏好', () => {
    const profile = { ...defaultProfile, availableEquipment: [] };
    const input = { candidateExerciseId: '0289', profile };
    const conditions: WorkoutConditions = { location: 'gym', equipment: ['dumbbell'], facilities: {} };
    expect(workoutAdditionEligibility(input).eligible).toBe(false);
    expect(workoutAdditionEligibility({ ...input, conditions })).toMatchObject({ eligible: true, reason: expect.stringContaining('需确认训练凳') });
    expect(workoutAdditionEligibility({ ...input, conditions: { ...conditions, facilities: { available: ['bench'] } } }))
      .toMatchObject({ eligible: true, reason: expect.not.stringContaining('需确认训练凳') });
    const bar = { location: 'gym' as const, equipment: ['body weight'], facilities: { available: ['pull-up-bar'] as const } };
    expect(workoutAdditionEligibility({ candidateExerciseId: '0651', profile, conditions: bar }).reason).toContain('需确认可对握的高位把手');
    expect(workoutAdditionEligibility({ candidateExerciseId: '0651', profile,
      conditions: { ...bar, facilities: { ...bar.facilities, unavailable: ['neutral-grip-handles'] } } }).eligible).toBe(false);
  });

  it('杠铃卧推可在居家换成哑铃卧推或徒手俯卧撑', () => {
    expect(replace('0289')).toEqual({ eligible: true, reason: expect.stringMatching(/同练胸肌 · 水平推 · .*训练凳/) });
    expect(replace('0662').eligible).toBe(true);
    expect(replace('0025').eligible).toBe(false);
  });

  it('共用原动作主目标和实际模式，不用相邻肌群、拉伸或未知模式填补', () => {
    // 窄距俯卧撑的原库次要部位含胸，主要目标仍是肱三头肌。
    expect(replace('0259')).toMatchObject({ eligible: false, reason: '主要训练目标与原动作不同。' });
    expect(replace('1271')).toMatchObject({ eligible: false, reason: '训练类型与原动作不同。' });
    expect(replace('0307', defaultProfile, '0989')).toMatchObject({ eligible: false, reason: '训练类型与原动作不同。' });
    expect(replace('0309', defaultProfile, '0310')).toMatchObject({ eligible: false, reason: '没有可核对的一致动作模式。' });
    // 同为臀肌复合动作，硬拉与深蹲仍归不同模式。
    expect(replace('0300', defaultProfile, '0043')).toMatchObject({ eligible: false, reason: '没有可核对的一致动作模式。' });
  });

  it('分别拒绝不可用器械、显式排除、场地不符和回避模式', () => {
    expect(replace('0151', { ...defaultProfile, location: 'gym' })).toMatchObject({ eligible: false, reason: expect.stringContaining('可用清单') });
    expect(replace('0289', { ...defaultProfile, excludedEquipment: ['dumbbell'] })).toMatchObject({ eligible: false, reason: expect.stringContaining('已排除') });
    expect(replace('0047', { ...defaultProfile, availableEquipment: ['barbell'] })).toMatchObject({ eligible: false, reason: '当前训练场地不适用。' });
    expect(replace('0662', { ...defaultProfile, avoidedPatterns: ['核心抗伸展'] })).toMatchObject({ eligible: false, reason: expect.stringContaining('回避') });
    expect(replace('0662', { ...defaultProfile, availableEquipment: [] }).eligible).toBe(false);
  });

  it('临时添加独立于原动作，仍判断当前环境和已有动作 ID', () => {
    const add = (candidateExerciseId: string) => workoutAdditionEligibility({ candidateExerciseId, profile: defaultProfile });
    expect(add('0294').eligible).toBe(true);
    expect(add('1271').eligible).toBe(true);
    expect(add('3563').eligible).toBe(false);
    expect(add('missing')).toMatchObject({ eligible: false, reason: '未找到候选动作。' });
  });

  it('手动记录显示偏好外的搜索结果，计划临时添加和原动作替换依旧受器械与场地限制', () => {
    const search = '杠铃卧推';
    const request = { profile: defaultProfile, kind: 'free-add' } as const;
    expect(findWorkoutExerciseCandidates(request, search).candidates[0]).toMatchObject({
      exercise: { id: '0025' }, reason: '仅本次 · 超出器械或场地偏好',
    });
    expect(findWorkoutExerciseCandidates({ ...request, kind: 'add' }, search).candidates.some(({ exercise }) => exercise.id === '0025')).toBe(false);
    expect(replace('0025', defaultProfile, '0289')).toMatchObject({ eligible: false, reason: expect.stringContaining('可用清单') });
  });

  it('冲突动作退出首选替代，明确搜索仍保留原限制与提示', () => {
    const profile = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['cable', 'body weight'] };
    const request = { kind: 'replace', originalExerciseId: '0025', profile } as const;
    expect(findWorkoutExerciseCandidates(request, '').candidates.some(({ exercise }) => exercise.id === '0151')).toBe(false);
    expect(replace('0151', profile)).toMatchObject({ eligible: false, reason: expect.stringContaining('分歧') });
    expect(findWorkoutExerciseCandidates(request, '绳索卧推').candidates[0]).toMatchObject({
      exercise: { id: '0151' }, reason: expect.stringContaining('分歧'),
    });
    expect(findWorkoutExerciseCandidates({ ...request, profile: { ...profile, avoidedPatterns: ['水平推'] } }, '绳索卧推')
      .candidates.some(({ exercise }) => exercise.id === '0151')).toBe(false);
  });

  it('复用动作库中文搜索，在没有合格匹配时保留明确原因', () => {
    const request = { kind: 'replace', originalExerciseId: '0025', profile: defaultProfile } as const;
    const replacement = findWorkoutExerciseCandidates(request, '哑铃卧推');
    expect(replacement.candidates[0]?.exercise.id).toBe('0289');
    const mismatched = findWorkoutExerciseCandidates(request, '胸肩前侧拉伸');
    expect(mismatched.candidates).toEqual([]);
    expect(mismatched.blockedMatch).toMatchObject({ exercise: { id: '1271' }, reason: '训练类型与原动作不同。' });
    expect(findWorkoutExerciseCandidates({ kind: 'add', profile: defaultProfile }, '哑铃弯举').candidates[0]?.exercise.id).toBe('0294');
    expect(findWorkoutExerciseCandidates(request, '没有这个动作')).toEqual({ candidates: [], blockedMatch: undefined });
  });
});
