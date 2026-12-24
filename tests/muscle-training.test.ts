import { describe, expect, it } from 'vitest';
import { exerciseById, exercises, muscleTaxonomy } from '@/data';
import { filterExercises, emptyFilters } from '@/services/filter-service';
import { availableMuscleExercises, getMuscleTrainingScope, hasMuscleTrainingMaterial, rankAvailableMuscleExercises } from '@/services/muscle-training';
import { isExerciseAvailable } from '@/services/recommendation-service';
import { defaultProfile } from '@/stores/user-persistence';

const chest = muscleTaxonomy.find(({ id }) => id === 'pectoralis-major')!;
const obliques = muscleTaxonomy.find(({ id }) => id === 'obliques')!;
const trapezius = muscleTaxonomy.find(({ id }) => id === 'trapezius')!;

describe('图谱的可用动作', () => {
  it('增肌和新手筛选使用主肌群、真实场地和器械，不回退到拉伸或辅助器械', () => {
    const chestMatches = availableMuscleExercises(exercises, chest, 'hypertrophy', defaultProfile);
    expect(chestMatches.length).toBeGreaterThan(0);
    expect(chestMatches.every((exercise) => exercise.target === 'pectorals'
      && isExerciseAvailable(exercise, defaultProfile)
      && ['compound', 'isolation'].includes(exercise.exerciseType) && !/stretch/i.test(exercise.name))).toBe(true);
    expect(chestMatches.some(({ id }) => id === '1259')).toBe(false);

    const beginners = rankAvailableMuscleExercises(exercises, chest, 'beginner', defaultProfile, 20);
    expect(beginners.length).toBeGreaterThan(0);
    expect(beginners.every(({ exercise }) => chestMatches.includes(exercise) && exercise.isBeginnerFriendly)).toBe(true);
    expect(filterExercises(exercises, '颈后胸部拉伸', emptyFilters).map(({ id }) => id)).toContain('1259');
  });

  it('动作库追加搜索和器械筛选时只取同一肌群范围，范围之外仍可普通搜索', () => {
    const scope = getMuscleTrainingScope('pectoralis-major', 'dumbbell', defaultProfile);
    expect(scope).toMatchObject({ goal: 'dumbbell', muscle: { id: 'pectoralis-major' } });
    if (!scope) throw new Error('缺少胸大肌筛选范围');
    const candidates = availableMuscleExercises(exercises, scope.muscle, scope.goal, defaultProfile);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every(({ equipment }) => equipment === 'dumbbell')).toBe(true);
    expect(filterExercises(candidates, '哑铃卧推', emptyFilters).map(({ id }) => id)).toContain('0289');
    expect(filterExercises(candidates, '', { ...emptyFilters, equipment: ['barbell'] })).toEqual([]);
    expect(getMuscleTrainingScope('old-unknown', '', defaultProfile)).toBeNull();
  });

  it('肌群主动推荐排除冲突动作，主动查找仍保留动作资料', () => {
    const items = [exerciseById.get('0151')!];
    const profile = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['cable'] };
    const candidates = availableMuscleExercises(items, chest, 'hypertrophy', profile);
    expect(filterExercises(candidates, '绳索卧推', emptyFilters).map(({ id }) => id)).toEqual(['0151']);
    expect(rankAvailableMuscleExercises(items, chest, 'hypertrophy', profile, 3)).toEqual([]);
  });

  it('腹斜肌使用精确资料，上背部动作不自动划入斜方肌', () => {
    const abdominal = availableMuscleExercises(exercises, obliques, 'hypertrophy', defaultProfile);
    expect(abdominal.map(({ id }) => id)).toContain('0464');
    expect(abdominal.map(({ id }) => id)).not.toContain('0001');

    const gym = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['body weight', 'dumbbell', 'barbell', 'cable'] };
    const upperBack = availableMuscleExercises(exercises, trapezius, 'hypertrophy', gym);
    expect(upperBack.length).toBeGreaterThan(0);
    expect(upperBack.every(({ target }) => target === 'traps')).toBe(true);
  });

  it('能够区分确有资料但器械不匹配与缺少专项资料', () => {
    expect(hasMuscleTrainingMaterial(exercises, chest)).toBe(true);
    expect(availableMuscleExercises(exercises, chest, 'hypertrophy', { ...defaultProfile, availableEquipment: [] })).toEqual([]);
    for (const id of ['upper-chest', 'lower-chest', 'rhomboids']) {
      const muscle = muscleTaxonomy.find((item) => item.id === id)!;
      expect(hasMuscleTrainingMaterial(exercises, muscle)).toBe(false);
    }
  });
});
