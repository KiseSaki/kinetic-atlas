import { describe, expect, it } from 'vitest';
import { exerciseById, getExerciseSourceConflict } from '@/data';
import { isExerciseFacilityAvailability, requiredExerciseFacilities } from '@/services/exercise-facility-service';
import { isExerciseAvailable, isRecommendationCandidate, rankExercises, recommendationEquipmentCondition, recommendationNotice, scoreExercise } from '@/services/recommendation-service';
import { defaultProfile } from '@/stores/user-persistence';

const sample = ['0025', '0662', '0577']
  .map((id) => exerciseById.get(id))
  .filter((item) => item !== undefined);

describe('推荐评分', () => {
  it('分数包含可解释维度和理由', () => {
    const bench = exerciseById.get('0025')!;
    const result = scoreExercise(bench, 'hypertrophy', { ...defaultProfile, location: 'gym', availableEquipment: ['barbell'] });
    expect(result.score).toBeGreaterThan(60);
    expect(result.breakdown.targetMatch).toBeGreaterThan(0);
    expect(result.reasons.length).toBeGreaterThan(0);
    expect(result.limitations[0]).toContain('需确认训练凳、杠铃架');
    expect(result.reasons).not.toContain('器械条件与当前场景匹配');
  });

  it('只排列目前场地与器械合格的动作，明示未知设施并在确认后正常排序', () => {
    const gym = { ...defaultProfile, experience: 'intermediate' as const, location: 'gym' as const, availableEquipment: ['barbell', 'leverage machine'] };
    const strength = rankExercises(sample, 'strength', gym);
    const equipped = rankExercises(sample, 'strength', gym, 20, { available: ['bench', 'rack'] });
    const home = rankExercises(sample, 'home', { ...defaultProfile, location: 'home', availableEquipment: ['body weight'] });
    expect(strength.map((item) => item.exercise.id)).toEqual(['0577', '0025']);
    expect(equipped[0]?.exercise.id).toBe('0025');
    expect(home.map((item) => item.exercise.id)).toEqual(['0662']);
  });

  it.each([
    ['0025', ['bench', 'rack']], ['0289', ['bench']], ['0340', ['bench']], ['1277', ['stability-ball']],
    ['0651', ['neutral-grip-handles']], ['0652', ['pull-up-bar']], ['1374', ['box']], ['0498', ['suspension-trainer']],
    ['0284', ['step-platform', 'stable-support']], ['0658', ['wall']], ['0677', ['rings']],
    ['0372', ['preacher-bench']], ['0329', ['bench']], ['0815', ['stable-support']], ['0490', ['step-platform']],
    ['0488', ['hyperextension-bench']], ['0015', []], ['0410', ['step-platform']], ['3019', ['horizontal-support']],
    ['1766', ['leg-curl-machine']], ['1773', ['towel']], ['0691', ['wall']], ['1373', ['stable-support']],
    ['3158', ['row-grip']], ['3166', ['row-grip']], ['1490', ['step-platform']], ['3168', ['row-support']],
    ['0805', ['suspension-trainer']], ['3314', ['rings']], ['1476', []],
    ['0020', ['balance-board']], ['2963', ['captains-chair']], ['3303', ['vertical-pole']], ['1401', ['vertical-pole']],
    ['0291', ['bench']], ['0074', ['rack']], ['1751', ['rack']], ['0026', ['rack']],
    ['0356', ['stable-support']], ['0409', ['step-platform', 'stable-support']], ['1358', ['stable-support']],
    ['1639', ['preacher-bench']], ['1640', ['preacher-bench']], ['0247', ['stable-support']], ['0137', ['stable-support']],
    ['0044', []], ['1364', []], ['0500', []], ['0697', []], ['0662', []],
    ['0279', ['stable-support']], ['1314', ['stable-support']], ['1334', ['stable-support']], ['3119', []], ['3533', []],
  ])('从原文设置识别 %s 的必要设施', (id, facilities) => {
    expect(requiredExerciseFacilities(exerciseById.get(id)!)).toEqual(facilities);
  });

  it('设施只接受互斥且不重复的可用和缺失列表，未知不推断', () => {
    expect(isExerciseFacilityAvailability({})).toBe(true);
    expect(isExerciseFacilityAvailability({ available: ['bench'], unavailable: ['rack'] })).toBe(true);
    for (const invalid of [null, [], { name: '家' }, { available: ['constructor'] }, { unavailable: 'bench' },
      { available: ['bench', 'bench'] }, { available: ['rack'], unavailable: ['rack'] }]) {
      expect(isExerciseFacilityAvailability(invalid)).toBe(false);
    }
  });

  it('可选的支撑提示不限制动作，普通引体杆不能代替对握把手', () => {
    const pushUp = exerciseById.get('0662')!;
    const optionalBench = {
      ...pushUp,
      instructionSteps: { ...pushUp.instructionSteps, en: ['You can place your hands on a bench if needed.'] },
    };
    expect(requiredExerciseFacilities(optionalBench)).toEqual([]);

    const pullUp = exerciseById.get('0651')!;
    const ordinaryBar = { available: ['pull-up-bar'] } as const;
    expect(isRecommendationCandidate(pullUp, defaultProfile, ordinaryBar)).toBe(true);
    expect(recommendationEquipmentCondition(pullUp, defaultProfile, ordinaryBar)).toContain('需确认可对握的高位把手');
    expect(isRecommendationCandidate(pullUp, defaultProfile, { ...ordinaryBar, unavailable: ['neutral-grip-handles'] })).toBe(false);
    expect(recommendationEquipmentCondition(pullUp, defaultProfile, { available: ['neutral-grip-handles'] })).toBe('');
  });

  it('徒手标签与原文器械要求不符时，只有确认到该器械才判定适配', () => {
    const legCurl = exerciseById.get('1766')!;
    expect(isRecommendationCandidate(legCurl, defaultProfile)).toBe(false);
    expect(recommendationEquipmentCondition(legCurl, defaultProfile)).toContain('原文要求腿弯举器械');
    expect(isRecommendationCandidate(legCurl, defaultProfile, { available: ['leg-curl-machine'] })).toBe(true);
    expect(isRecommendationCandidate(legCurl, { ...defaultProfile, excludedEquipment: ['leverage machine'] }, { available: ['leg-curl-machine'] })).toBe(false);
  });

  it.each([
    ['3156', '哑铃'], ['3162', '哑铃'], ['0628', '弹力带'], ['3193', '臀腿挺身训练器'],
  ])('徒手标注与原文冲突的动作 %s 在复核前退出主动推荐', (id, equipment) => {
    const exercise = exerciseById.get(id)!;
    const profile = { ...defaultProfile, location: exercise.environment[0]!, availableEquipment: ['body weight', 'dumbbell', 'resistance band', 'leverage machine'] };
    expect(isExerciseAvailable(exercise, profile)).toBe(true);
    expect(rankExercises([exercise], 'bodyweight', profile)).toEqual([]);
    expect(getExerciseSourceConflict(id)?.summary).toContain(equipment);
    expect(recommendationEquipmentCondition(exercise, profile)).toBe(`器械标注待复核，原文要求${equipment}`);
  });

  it('来源冲突只退出主动推荐，难度越级在合格候选中次选', () => {
    const conflicted = exerciseById.get('0292')!;
    expect(isExerciseAvailable(conflicted, defaultProfile)).toBe(true);
    expect(isRecommendationCandidate(conflicted, defaultProfile)).toBe(false);
    expect(recommendationNotice(conflicted, defaultProfile)).toContain('动作资料有分歧');

    const pushUp = exerciseById.get('0662')!;
    const advanced = { ...pushUp, id: 'fixture-advanced', difficulty: 'advanced' as const, confidence: 'curated' as const };
    const ranked = rankExercises([advanced, conflicted, pushUp], 'strength', defaultProfile);
    expect(ranked.map(({ exercise }) => exercise.id)).toEqual([pushUp.id, advanced.id]);
    expect(ranked[1]?.reasons[0]).toContain('难度高于当前经验');
  });
});
