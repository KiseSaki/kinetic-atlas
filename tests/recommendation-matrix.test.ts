import { describe, expect, it } from 'vitest';
import { exercises, getExerciseSourceConflict } from '@/data';
import {
  createTemplatePreview, filterTemplatesByGoal, getTemplateCandidates, PLAN_TEMPLATES, type TemplateGoal,
} from '@/services/template-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { UserProfile } from '@/types/profile';

// 与体验复评的五个场景使用相同条件。按位置计数，同一动作出现在不同练次要分别统计。
const scenarios: [string, TemplateGoal, Partial<UserProfile>][] = [
  ['居家增肌', 'hypertrophy', {}],
  ['仅徒手', 'hypertrophy', { availableEquipment: ['body weight'] }],
  ['新手目标', 'beginner', {}],
  ['力量目标', 'strength', {}],
  ['健身房增肌', 'hypertrophy', {
    location: 'gym', experience: 'intermediate',
    availableEquipment: ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell'],
  }],
];

describe('模板自动推荐的来源核验', () => {
  it.each(scenarios)('%s 的所有候选和首选均没有登记的资料分歧', (name, goal, overrides) => {
    const profile = { ...defaultProfile, goal, ...overrides };
    const pools = filterTemplatesByGoal(PLAN_TEMPLATES, goal)
      .map((template) => getTemplateCandidates(template, exercises, profile, goal));
    const slots = pools.flatMap((pool) => pool.slots);
    const results = pools.map((pool) => {
      const { result } = createTemplatePreview(pool);
      // 同一练已有的动作不能复用，其余可用候选均不应被无故跳过。
      for (const { sessionIndex, slotIndex } of result.excludedSlots) {
        const used = new Set(result.sessions[sessionIndex]!.exercises.map(({ exercise }) => exercise.id));
        const remaining = pool.sessions[sessionIndex]![slotIndex]!.candidates.filter(({ exercise }) => !used.has(exercise.id));
        expect(remaining, pool.template.id).toEqual([]);
      }
      return result;
    });
    const chosen = results.flatMap((result) => result.sessions.flatMap((session) => session.exercises));
    const omitted = results.reduce((sum, result) => sum + result.excludedSlots.length, 0);
    const conflictIds = (ids: string[]) => ids.filter((id) => getExerciseSourceConflict(id));
    const chosenConflictIds = conflictIds(chosen.map(({ exercise }) => exercise.id));
    const poolConflictIds = conflictIds(slots.flatMap((slot) => slot.candidates.map(({ exercise }) => exercise.id)));
    expect([...new Set(poolConflictIds)]).toEqual([]);
    expect(chosenConflictIds).toEqual([]);
    expect(chosen.length + omitted).toBe(slots.length);
    expect(chosen.length).toBeGreaterThan(0);
    console.log(name, {
      槽位: slots.length, 填入: chosen.length, 缺项: omitted, 分歧: chosenConflictIds.length,
      进阶: chosen.filter(({ exercise }) => exercise.difficulty === 'intermediate').length,
      高级: chosen.filter(({ exercise }) => exercise.difficulty === 'advanced').length,
    });
  });
});
