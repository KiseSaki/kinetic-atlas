import { describe, expect, it } from 'vitest';
import { exercises } from '@/data';
import { emptyFilters, filterExercises, filtersFromRouteParams, matchesSearch } from '@/services/filter-service';
import { muscleAliases } from '@/utils/labels';

describe('搜索与组合筛选', () => {
  it('中文肌肉别名映射覆盖常用叫法', () => {
    expect(muscleAliases.pectorals).toContain('胸大肌');
    expect(muscleAliases.lats).toContain('背阔肌');
    expect(muscleAliases.hamstrings).toContain('大腿后侧');
  });

  it('可用英文名和中文名搜索真实动作', () => {
    const bench = exercises.find((exercise) => exercise.id === '0025');
    expect(bench).toBeDefined();
    expect(matchesSearch(bench!, 'bench press')).toBe(true);
    expect(matchesSearch(bench!, '杠铃卧推')).toBe(true);
  });

  it('支持身体部位、器械、难度与类型组合', () => {
    const result = filterExercises(exercises, '', {
      ...emptyFilters,
      bodyParts: ['chest'],
      equipment: ['dumbbell'],
      difficulties: ['beginner'],
      exerciseTypes: ['compound'],
    });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((item) => item.bodyPart === 'chest')).toBe(true);
    expect(result.every((item) => item.equipment === 'dumbbell')).toBe(true);
    expect(result.every((item) => item.difficulty === 'beginner')).toBe(true);
    expect(result.every((item) => item.exerciseType === 'compound')).toBe(true);
  });

  it('器械筛选不会混入其他器械', () => {
    const result = filterExercises(exercises, '', { ...emptyFilters, equipment: ['kettlebell'] });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((item) => item.equipment === 'kettlebell')).toBe(true);
  });

  it('首页快捷入口参数能转换为完整筛选状态', () => {
    const equipment = filtersFromRouteParams({ equipment: 'dumbbell' });
    expect(equipment.equipment).toEqual(['dumbbell']);
    expect(filterExercises(exercises, '', equipment).every((item) => item.equipment === 'dumbbell')).toBe(true);

    const beginner = filtersFromRouteParams({ beginner: '1' });
    expect(filterExercises(exercises, '', beginner).every((item) => item.isBeginnerFriendly)).toBe(true);

    const compound = filtersFromRouteParams({ type: 'compound' });
    expect(filterExercises(exercises, '', compound).every((item) => item.exerciseType === 'compound')).toBe(true);
  });
});
