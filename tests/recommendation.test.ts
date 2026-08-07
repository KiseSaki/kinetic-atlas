import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { rankExercises, scoreExercise } from '@/services/recommendation-service';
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
    expect(result.limitations.length).toBeGreaterThan(0);
  });

  it('不同训练目标会改变排序', () => {
    const strength = rankExercises(sample, 'strength', { ...defaultProfile, location: 'gym', availableEquipment: ['barbell', 'leverage machine'] });
    const home = rankExercises(sample, 'home', { ...defaultProfile, location: 'home', availableEquipment: ['body weight'] });
    expect(strength[0]?.exercise.id).toBe('0025');
    expect(home[0]?.exercise.id).toBe('0662');
    expect(strength.map((item) => item.exercise.id)).not.toEqual(home.map((item) => item.exercise.id));
  });
});
