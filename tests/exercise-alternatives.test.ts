import { describe, expect, it } from 'vitest';
import { exerciseById, exercises, getExerciseSourceConflict, getExerciseTeaching } from '@/data';
import { exerciseAlternatives, exercisePurpose, rankLibraryRecommendations } from '@/services/exercise-service';
import { defaultProfile } from '@/stores/user-persistence';

const bench = exerciseById.get('0025')!;
const sitUp = exerciseById.get('0001')!;
const stretch = exerciseById.get('1714')!;
const chestStretch = exerciseById.get('1259')!;

describe('动作教学的替代动作', () => {
  it('默认居家条件优先展示设施条件明确的卧推替代，排除拉伸、冲突和器械不符的动作', () => {
    const alternatives = exerciseAlternatives(bench, 'sameTarget', defaultProfile);
    expect(alternatives[0]?.exercise.id).toBe('0662');
    expect(alternatives.every(({ exercise }) => exercise.target === 'pectorals' && exercise.environment.includes('home')
      && defaultProfile.availableEquipment.includes(exercise.equipment)
      && ['compound', 'isolation'].includes(exercise.exerciseType) && !/stretch/i.test(exercise.name) && !getExerciseSourceConflict(exercise.id))).toBe(true);
    expect(alternatives.some(({ exercise }) => exercise.id === '1259')).toBe(false);
  });

  it('有相同主目标时仍分开拉伸与力量，也不会把同模式的其他主目标算进来', () => {
    const gym = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['assisted', 'body weight', 'dumbbell', 'barbell'] };
    expect(stretch.target).toBe(sitUp.target);
    const resistance = exerciseAlternatives(sitUp, 'samePattern', gym);
    expect(resistance.length).toBeGreaterThan(0);
    expect(resistance.every(({ exercise }) => exercise.target === sitUp.target
      && exercise.movementPatterns.includes('核心') && !/stretch/i.test(exercise.name))).toBe(true);
    expect(exerciseAlternatives(stretch, 'sameTarget', gym)).toEqual([]);
    const mobility = exerciseAlternatives(chestStretch, 'sameTarget', gym);
    expect(mobility.length).toBeGreaterThan(0);
    expect(mobility.every(({ exercise }) => exercise.exerciseType === 'mobility' || /stretch/i.test(exercise.name))).toBe(true);
  });

  it('排除器械与回避动作模式属于硬条件，没有匹配时不放宽', () => {
    expect(exerciseAlternatives(bench, 'dumbbell', { ...defaultProfile, excludedEquipment: ['dumbbell'] })).toEqual([]);
    expect(exerciseAlternatives(bench, 'samePattern', { ...defaultProfile, avoidedPatterns: ['水平推'] })).toEqual([]);
  });

  it('进退阶只展示专项关系中的可用动作，缺少专项资料时保持空白', () => {
    const teaching = getExerciseTeaching(bench);
    expect(exerciseAlternatives(bench, 'regression', defaultProfile)).toMatchObject([
      { exercise: { id: '0289' }, reason: expect.stringContaining('需确认训练凳') },
    ]);
    expect(exerciseAlternatives(bench, 'progression', defaultProfile)).toEqual([]);
    const gym = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['barbell'] };
    expect(exerciseAlternatives(bench, 'progression', gym).map(({ exercise }) => exercise.id).sort()).toEqual([...teaching.progressions].sort());
    expect(exerciseAlternatives(stretch, 'progression', gym)).toEqual([]);
  });
});

describe('动作库的按目标推荐', () => {
  it('将坐姿宽角式序列归入活动度，不因教学提到拉伸就误伤哑铃飞鸟', () => {
    expect(exercisePurpose(exerciseById.get('1587')!)).toBe('mobility');
    expect(exercisePurpose(exerciseById.get('0308')!)).toBe('resistance');
  });

  it.each([
    { label: '仅徒手', availableEquipment: ['body weight'] },
    { label: '徒手和哑铃', availableEquipment: ['body weight', 'dumbbell'] },
  ])('居家$label增肌的六项首选覆盖不同主目标并排除拉伸和有氧', ({ availableEquipment }) => {
    const ranked = rankLibraryRecommendations(exercises, 'hypertrophy', { ...defaultProfile, availableEquipment });
    expect(ranked).toHaveLength(6);
    expect(new Set(ranked.map(({ exercise }) => exercise.target)).size).toBe(6);
    expect(ranked.every(({ exercise }) => exercisePurpose(exercise) === 'resistance' && !getExerciseSourceConflict(exercise.id))).toBe(true);
  });

  it('同等条件先选偏好部位，覆盖主目标后再补同部位动作，无合格候选时留空', () => {
    const pushUp = exerciseById.get('0662')!;
    const suggestions = [pushUp, { ...pushUp, id: 'fixture-push', chineseName: '另一个俯卧撑' },
      { ...pushUp, id: 'fixture-legs', bodyPart: 'upper legs', target: 'quads' }];
    const profile = { ...defaultProfile, preferredBodyParts: ['upper legs'] };
    const ranked = rankLibraryRecommendations(suggestions, 'hypertrophy', profile);
    expect(ranked.map(({ exercise }) => exercise.id)).toEqual(['fixture-legs', '0662', 'fixture-push']);
    expect(rankLibraryRecommendations(suggestions, 'hypertrophy', { ...profile, availableEquipment: [] })).toEqual([]);
  });
});
