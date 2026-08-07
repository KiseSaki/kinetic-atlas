import { describe, expect, it } from 'vitest';
import {
  buildAIContext,
  buildPlanGenerationPrompt,
  buildChatSystemPrompt,
  buildAnalysisPrompt,
  filterExercisesForAI,
  type AIContext,
} from '@/services/ai-prompt-builder';
import { defaultProfile } from '@/stores/user-persistence';
import type { BodyWeightRecord } from '@/types/body-weight';
import type { WorkoutLog } from '@/types/training';
import type { NormalizedExercise } from '@/types/exercise';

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
    secondaryMuscles: [],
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

function makeLog(id: string, date: string): WorkoutLog {
  return {
    id,
    sourceDraftId: `wd-${id}`,
    planId: 'plan-1',
    planNameSnapshot: '测试计划',
    planSessionId: 's1',
    sessionNameSnapshot: '第 1 练',
    sessionOrderSnapshot: 0,
    cycleNumber: 1,
    localDate: date,
    startedAt: `${date}T10:00:00.000Z`,
    completedAt: `${date}T11:00:00.000Z`,
    exercises: [{ planExerciseId: 'pe1', exerciseId: '0001', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press', completed: true, actualSets: 4 }],
    completedCycle: false,
  };
}

function makeWeight(id: string, weightKg: number, date: string): BodyWeightRecord {
  return { id, weightKg, localDate: date, recordedAt: `${date}T08:00:00.000Z`, source: 'manual' };
}

const exercises: NormalizedExercise[] = [
  makeExercise({ id: '0001', name: 'Bench Press', chineseName: '杠铃卧推', bodyPart: 'chest' }),
  makeExercise({ id: '0002', name: 'Dumbbell Curl', chineseName: '哑铃弯举', bodyPart: 'upper arms', target: 'biceps', equipment: 'dumbbell' }),
  makeExercise({ id: '0003', name: 'Barbell Squat', chineseName: '杠铃深蹲', bodyPart: 'upper legs', target: 'quads', equipment: 'barbell' }),
];

describe('buildAIContext', () => {
  it('构建包含所有必要字段的上下文', () => {
    const profile = { ...defaultProfile, gender: 'male' as const, age: 30, heightCm: 175 };
    const weight = makeWeight('bw-1', 70, '2026-08-01');
    const logs = [makeLog('log-1', '2026-08-01')];
    const context = buildAIContext(profile, weight, logs, exercises);
    expect(context.profile).toBe(profile);
    expect(context.latestWeight).toBe(weight);
    expect(context.workoutLogs).toBe(logs);
    expect(context.exercises).toBe(exercises);
  });

  it('latestWeight 为 null 时正常构建', () => {
    const context = buildAIContext(defaultProfile, null, [], exercises);
    expect(context.latestWeight).toBeNull();
  });
});

describe('filterExercisesForAI', () => {
  it('排除用户排除的器械', () => {
    const profile = { ...defaultProfile, excludedEquipment: ['barbell'] };
    const filtered = filterExercisesForAI(exercises, profile, 10);
    expect(filtered.find((ex) => ex.id === '0001')).toBeUndefined();
    expect(filtered.find((ex) => ex.id === '0002')).toBeDefined();
  });

  it('遵守 limit 限制', () => {
    const filtered = filterExercisesForAI(exercises, defaultProfile, 2);
    expect(filtered.length).toBeLessThanOrEqual(2);
  });

  it('空动作库返回空数组', () => {
    const filtered = filterExercisesForAI([], defaultProfile, 10);
    expect(filtered).toEqual([]);
  });
});

describe('buildPlanGenerationPrompt', () => {
  const context: AIContext = {
    profile: { ...defaultProfile, gender: 'male', age: 30, heightCm: 175, availableDaysPerWeek: 4, preferredSessionDurationMin: 60 },
    latestWeight: makeWeight('bw-1', 70, '2026-08-01'),
    workoutLogs: [makeLog('log-1', '2026-08-01')],
    exercises,
  };

  it('包含用户训练目标', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).toContain('增肌');
  });

  it('包含身体数据', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).toContain('男');
    expect(prompt).toContain('30');
    expect(prompt).toContain('175');
    expect(prompt).toContain('70');
  });

  it('包含历史训练摘要', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).toContain('2026-08-01');
    expect(prompt).toContain('第 1 练');
  });

  it('包含动作库子集', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).toContain('杠铃卧推');
    expect(prompt).toContain('Bench Press');
    expect(prompt).toContain('0001');
  });

  it('不包含图片和 GIF 路径', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).not.toContain('imagePath');
    expect(prompt).not.toContain('gifPath');
    expect(prompt).not.toContain('mediaId');
  });

  it('指定分化数时包含约束', () => {
    const prompt = buildPlanGenerationPrompt(context, 4);
    expect(prompt).toContain('4');
  });

  it('包含 JSON 输出格式说明', () => {
    const prompt = buildPlanGenerationPrompt(context);
    expect(prompt).toContain('json');
    expect(prompt).toContain('exerciseName');
    expect(prompt).toContain('splitCount');
  });
});

describe('buildChatSystemPrompt', () => {
  const context: AIContext = {
    profile: defaultProfile,
    latestWeight: null,
    workoutLogs: [],
    exercises,
  };

  it('包含用户信息', () => {
    const prompt = buildChatSystemPrompt(context);
    expect(prompt).toContain('增肌');
  });

  it('包含回答要求约束', () => {
    const prompt = buildChatSystemPrompt(context);
    expect(prompt).toContain('医疗诊断');
  });
});

describe('buildAnalysisPrompt', () => {
  const context: AIContext = {
    profile: defaultProfile,
    latestWeight: null,
    workoutLogs: [makeLog('log-1', '2026-08-01')],
    exercises,
  };

  it('包含分析要求', () => {
    const prompt = buildAnalysisPrompt(context);
    expect(prompt).toContain('训练频率');
    expect(prompt).toContain('渐进超负荷');
  });

  it('包含历史训练数据', () => {
    const prompt = buildAnalysisPrompt(context);
    expect(prompt).toContain('2026-08-01');
  });
});
