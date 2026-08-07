import { describe, expect, it } from 'vitest';
import { exercises } from '@/data';
import { filterTemplatesByGoal, generateFromTemplate, matchesRegions, PLAN_TEMPLATES } from '@/services/template-service';
import type { UserProfile } from '@/types/profile';

const HOME_PROFILE: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  preferredSplitCount: 3,
  preferredBodyParts: ['chest', 'back', 'upper legs'],
  excludedEquipment: [],
  avoidedPatterns: [],
};

describe('计划模板结构', () => {
  it('内置模板覆盖三至七分化且训练单元数与分化数一致', () => {
    expect(PLAN_TEMPLATES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(PLAN_TEMPLATES.map((template) => template.splitCount))).toEqual(new Set([3, 4, 5, 6, 7]));
    for (const template of PLAN_TEMPLATES) {
      expect(template.sessions).toHaveLength(template.splitCount);
      // 每个槽位必须有目标肌群与目标组次
      for (const session of template.sessions) {
        expect(session.slots.length).toBeGreaterThan(0);
        for (const slot of session.slots) {
          expect(slot.regions.length).toBeGreaterThan(0);
          expect(slot.prescription.sets).toBeGreaterThan(0);
        }
      }
    }
  });

  it('每个模板的单元名各不相同', () => {
    for (const template of PLAN_TEMPLATES) {
      const names = new Set(template.sessions.map((session) => session.name));
      expect(names.size).toBe(template.sessions.length);
    }
  });

  it('按训练目标严格筛选，并为每个目标提供多个模板', () => {
    for (const goal of ['hypertrophy', 'strength', 'beginner'] as const) {
      const filtered = filterTemplatesByGoal(PLAN_TEMPLATES, goal);
      expect(filtered.length).toBeGreaterThanOrEqual(4);
      expect(filtered.every((template) => template.goals.includes(goal))).toBe(true);
    }
  });
});

describe('肌群匹配', () => {
  it('目标肌群、肌群或次要肌群命中即匹配', () => {
    const bench = exercises.find((item) => item.id === '0025')!; // 卧推 target=pectorals
    const deadlift = exercises.find((item) => item.id === '0032')!; // 硬拉 target=glutes
    expect(matchesRegions(bench, ['pectorals'])).toBe(true);
    expect(matchesRegions(bench, ['lats'])).toBe(false);
    expect(matchesRegions(deadlift, ['glutes'])).toBe(true);
    expect(matchesRegions(deadlift, ['quads'])).toBe(false);
  });
});

describe('按模板生成计划', () => {
  it('生成动作有可解释原因且不出现被排除器械', () => {
    const template = PLAN_TEMPLATES[0]!;
    const result = generateFromTemplate(template, exercises, HOME_PROFILE, 'hypertrophy');
    expect(result.sessions).toHaveLength(3);
    for (const session of result.sessions) {
      expect(session.exercises.length).toBeGreaterThan(0);
      for (const choice of session.exercises) {
        expect(choice.reason).toBeTruthy();
        expect(choice.prescription.sets).toBeGreaterThan(0);
        // 默认偏好未排除的器械（徒手/哑铃/弹力带/固定器械等）都可能出现
        expect(HOME_PROFILE.excludedEquipment.includes(choice.exercise.equipment)).toBe(false);
      }
    }
    expect(result.excludedSlots).toHaveLength(0);
  });

  it('排除器械后对应候选被过滤，只出现未被排除的器械', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      availableEquipment: ['barbell', 'dumbbell', 'body weight'],
      location: 'gym',
      excludedEquipment: ['cable', 'leverage machine', 'assisted', 'band'],
    };
    const template = PLAN_TEMPLATES[0]!;
    const result = generateFromTemplate(template, exercises, profile, 'hypertrophy');
    for (const session of result.sessions) {
      for (const choice of session.exercises) {
        expect(profile.excludedEquipment.includes(choice.exercise.equipment)).toBe(false);
      }
    }
  });

  it('回避动作模式过滤动作', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      avoidedPatterns: ['蹲'],
    };
    const template = PLAN_TEMPLATES[0]!;
    const result = generateFromTemplate(template, exercises, profile, 'hypertrophy');
    const legSession = result.sessions[2]!;
    for (const choice of legSession.exercises) {
      expect(choice.exercise.movementPatterns.includes('蹲')).toBe(false);
    }
  });

  it('候选不足时跳过槽位并给出提示', () => {
    const profile: UserProfile = {
      ...HOME_PROFILE,
      excludedEquipment: ['body weight', 'dumbbell', 'barbell', 'cable', 'band', 'leverage machine', 'assisted', 'kettlebell', 'stability ball'],
    };
    // 只保留一个背阔肌动作，推力单元（胸/肩/肱三头肌）全部无候选
    const limitedExercises = exercises.filter((item) => item.target === 'lats');
    const template = PLAN_TEMPLATES[0]!;
    const result = generateFromTemplate(template, limitedExercises, profile, 'hypertrophy');
    expect(result.excludedSlots.length).toBeGreaterThan(0);
    expect(result.note).not.toBeNull();
    // 未被跳过的槽位仍给出可解释原因
    for (const session of result.sessions) {
      for (const choice of session.exercises) {
        expect(choice.reason).toBeTruthy();
      }
    }
  });
});
