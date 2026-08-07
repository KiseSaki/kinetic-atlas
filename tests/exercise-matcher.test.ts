import { describe, expect, it } from 'vitest';
import { matchExerciseByName, matchExercisesByName } from '@/services/exercise-matcher';
import type { NormalizedExercise } from '@/types/exercise';
import type { AIGeneratedPlan } from '@/types/ai';

function makeExercise(overrides: Partial<NormalizedExercise> = {}): NormalizedExercise {
  return {
    id: '0001',
    name: 'Bench Press',
    chineseName: '杠铃卧推',
    category: 'strength',
    bodyPart: 'chest',
    equipment: 'barbell',
    target: 'pectorals',
    muscleGroup: 'chest',
    secondaryMuscles: ['triceps', 'delts'],
    instructions: { en: '', zh: '' },
    instructionSteps: { en: [], zh: [] },
    imagePath: '',
    gifPath: '',
    attribution: '',
    mediaId: '',
    createdAt: '',
    difficulty: 'intermediate',
    movementPatterns: ['水平推'],
    exerciseType: 'compound',
    laterality: 'bilateral',
    environment: ['gym'],
    isBeginnerFriendly: false,
    confidence: 'curated',
    searchText: '',
    ...overrides,
  };
}

const exercises: NormalizedExercise[] = [
  makeExercise({ id: '0001', name: 'Bench Press', chineseName: '杠铃卧推' }),
  makeExercise({ id: '0002', name: 'Dumbbell Curl', chineseName: '哑铃弯举', bodyPart: 'upper arms', target: 'biceps', equipment: 'dumbbell' }),
  makeExercise({ id: '0003', name: 'Barbell Squat', chineseName: '杠铃深蹲', bodyPart: 'upper legs', target: 'quads', equipment: 'barbell' }),
  makeExercise({ id: '0004', name: 'Cable Fly', chineseName: '绳索飞鸟', bodyPart: 'chest', target: 'pectorals', equipment: 'cable' }),
];

describe('matchExerciseByName', () => {
  it('精确匹配中文名', () => {
    const result = matchExerciseByName('杠铃卧推', exercises);
    expect(result.matched).toBe(true);
    expect(result.exerciseId).toBe('0001');
    expect(result.confidence).toBe('exact');
  });

  it('精确匹配英文名', () => {
    const result = matchExerciseByName('Bench Press', exercises);
    expect(result.matched).toBe(true);
    expect(result.exerciseId).toBe('0001');
    expect(result.confidence).toBe('exact');
  });

  it('精确匹配忽略大小写和首尾空格', () => {
    const result = matchExerciseByName('  bench press  ', exercises);
    expect(result.matched).toBe(true);
    expect(result.exerciseId).toBe('0001');
    expect(result.confidence).toBe('exact');
  });

  it('模糊匹配：包含关系', () => {
    const result = matchExerciseByName('杠铃卧推推', exercises);
    expect(result.matched).toBe(true);
    expect(result.exerciseId).toBe('0001');
    expect(result.confidence).toBe('fuzzy');
  });

  it('模糊匹配：相似度', () => {
    const result = matchExerciseByName('杠铃卧退', exercises);
    expect(result.matched).toBe(true);
    expect(result.exerciseId).toBe('0001');
    expect(result.confidence).toBe('fuzzy');
  });

  it('未匹配时返回 confidence 为 none', () => {
    const result = matchExerciseByName('完全不存在的动作名称', exercises);
    expect(result.matched).toBe(false);
    expect(result.exerciseId).toBeNull();
    expect(result.confidence).toBe('none');
    expect(result.normalizedName).toBeNull();
  });

  it('空字符串返回未匹配', () => {
    const result = matchExerciseByName('', exercises);
    expect(result.matched).toBe(false);
    expect(result.confidence).toBe('none');
  });

  it('空动作库返回未匹配', () => {
    const result = matchExerciseByName('杠铃卧推', []);
    expect(result.matched).toBe(false);
    expect(result.confidence).toBe('none');
  });
});

describe('matchExercisesByName', () => {
  const plan: AIGeneratedPlan = {
    name: '测试计划',
    splitCount: 3,
    sessions: [
      {
        name: '推力日',
        exercises: [
          { exerciseName: '杠铃卧推', sets: 4, repMin: 8, repMax: 12, restSeconds: 90 },
          { exerciseName: '不存在', sets: 3, repMin: 10, repMax: 15 },
        ],
      },
      {
        name: '拉力日',
        exercises: [
          { exerciseName: '哑铃弯举', sets: 3, repMin: 12, repMax: 15 },
        ],
      },
    ],
  };

  it('返回按 session 分组的匹配结果', () => {
    const preview = matchExercisesByName(plan, exercises);
    expect(preview.matches).toHaveLength(2);
    expect(preview.matches[0]).toHaveLength(2);
    expect(preview.matches[1]).toHaveLength(1);
  });

  it('正确统计未匹配数量', () => {
    const preview = matchExercisesByName(plan, exercises);
    expect(preview.unmatchedCount).toBe(1);
  });

  it('生成未匹配警告', () => {
    const preview = matchExercisesByName(plan, exercises);
    expect(preview.warnings).toHaveLength(1);
    expect(preview.warnings[0]).toContain('不存在');
    expect(preview.warnings[0]).toContain('推力日');
  });

  it('全部匹配时无警告', () => {
    const allMatchPlan: AIGeneratedPlan = {
      name: '全匹配',
      splitCount: 3,
      sessions: [{ name: '第1练', exercises: [{ exerciseName: '杠铃卧推', sets: 3 }] }],
    };
    const preview = matchExercisesByName(allMatchPlan, exercises);
    expect(preview.unmatchedCount).toBe(0);
    expect(preview.warnings).toEqual([]);
  });

  it('保留原始计划数据', () => {
    const preview = matchExercisesByName(plan, exercises);
    expect(preview.plan.name).toBe('测试计划');
    expect(preview.plan.splitCount).toBe(3);
  });
});
