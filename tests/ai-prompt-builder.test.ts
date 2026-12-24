import { describe, expect, it } from 'vitest';
import {
  buildAIContext,
  buildPlanGenerationPrompt,
  buildChatSystemPrompt,
  buildAnalysisPrompt,
  type AIContext,
} from '@/services/ai-prompt-builder';
import { AI_WORKOUT_DATA_MARKER, buildAITrainingContext, getAIWorkoutChoices } from '@/services/ai-workout-context-service';
import { computeExerciseFrequency, computeTrainingVolume } from '@/services/statistics-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { BodyWeightRecord } from '@/types/body-weight';
import type { PlanWorkoutLog } from '@/types/training';
import type { NormalizedExercise } from '@/types/exercise';
import { makePartialWorkoutLog, partialWorkoutExpected } from './fixtures/correctness-baseline';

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

function makeLog(id: string, date: string): PlanWorkoutLog {
  return {
    source: 'plan',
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

describe('buildPlanGenerationPrompt', () => {
  it('只允许按精确候选 ID 排序并要求固定处方和锁定', () => {
    const prompt = buildPlanGenerationPrompt();
    for (const value of ['精确候选 ID', '保留锁定', '不改变组次', 'slots', 'explanation']) expect(prompt).toContain(value);
  });
});

describe('buildChatSystemPrompt', () => {
  const context: AIContext = {
    profile: defaultProfile,
    latestWeight: null,
    workoutLogs: [],
    exercises,
  };

  it('仅明确选择后包含训练偏好', () => {
    expect(buildChatSystemPrompt(context)).not.toContain('增肌');
    expect(buildChatSystemPrompt(context, { includePreferences: true })).toContain('增肌');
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
    const prompt = buildAnalysisPrompt();
    expect(prompt).toContain('训练频率');
    expect(prompt).toContain('渐进超负荷');
  });

  it('系统提示仅解释结构化数据的规则，不夹带历史记录', () => {
    const prompt = buildAnalysisPrompt();
    expect(prompt).toContain(AI_WORKOUT_DATA_MARKER);
    expect(prompt).toContain('勿称为最近两次');
    expect(prompt).toContain('仅在有 cycleComparison 时');
    expect(prompt).toContain('所选样本内的最高值');
    expect(prompt).toContain('禁止宣称个人纪录');
    expect(prompt).not.toContain('2026-08-01');
  });

  it('聊天和分析分别判断组数与容量可比性，禁止从小计和明细推算增幅', () => {
    for (const prompt of [buildChatSystemPrompt(context), buildAnalysisPrompt()]) {
      expect(prompt).toContain('volumeComplete 为 false 时，volumeKg 只表示已知容量小计');
      expect(prompt).toContain('按 groupsComparable 和 volumeComparable 分别判断组数与容量');
      expect(prompt).toContain('勿从小计或明细推算增幅');
      expect(prompt).toContain('knownEffectiveSets 仅是已知小计');
      expect(prompt).toContain('仅在 timedComparable 为 true');
      expect(prompt).toContain('不据此判断强度');
    }
  });

  it('部分完成的 4/3/3 组旧日志在本地和授权摘要中只统计已完成项', () => {
    const log = makePartialWorkoutLog();
    const local = {
      exerciseCount: computeExerciseFrequency([log]).length,
      totalSets: computeTrainingVolume([log]).totalSets,
    };
    expect(local).toEqual(partialWorkoutExpected);
    for (const scenario of ['chat', 'analysis'] as const) {
      const { payload } = buildAITrainingContext([log], [log.id], scenario);
      expect(payload.workouts[0]).toMatchObject({ completedActions: local.exerciseCount, effectiveSets: local.totalSets });
      expect(payload.workouts[0]?.exercises).toHaveLength(1);
    }
  });

  it('乱序导入且含时区偏移时按实际完成时间截取最近 20 条', () => {
    const recent = Array.from({ length: 19 }, (_, index) => {
      const date = `2026-08-${String(index + 2).padStart(2, '0')}`;
      return { ...makeLog(`log-${date}`, date), sessionNameSnapshot: `训练 ${date}` };
    });
    const earlier = makeLog('older', '2026-08-01');
    const later = makeLog('recent', '2026-08-01');
    const excluded = { ...earlier, sessionNameSnapshot: '时区较早', completedAt: '2026-08-01T09:00:00+07:00',
      exercises: earlier.exercises.map((exercise) => ({ ...exercise, actualSets: 9 })),
    };
    const included = { ...later, sessionNameSnapshot: '最近第 20 场', completedAt: '2026-08-01T01:30:00-03:00',
      exercises: later.exercises.map((exercise) => ({ ...exercise, actualSets: 7 })),
    };
    const logs = [recent[18]!, excluded, included, ...recent.slice(0, 18)];
    const originals = logs.map(({ id }) => id);
    const choices = getAIWorkoutChoices(logs, 'analysis');
    const { payload, range } = buildAITrainingContext(logs, logs.map(({ id }) => id), 'analysis');
    expect(choices).toHaveLength(20);
    expect(range).toMatchObject({ includedCount: 20, omittedCount: 1, truncated: true });
    expect(payload.workouts.map(({ localDate }) => localDate)).toEqual(
      [...recent.map(({ localDate }) => localDate).reverse(), included.localDate],
    );
    expect(payload.workouts.at(-1)).toMatchObject({ completedActions: 1, effectiveSets: 7 });
    expect(JSON.stringify(payload)).not.toContain(included.sessionNameSnapshot);
    expect(JSON.stringify(payload)).not.toContain(excluded.sessionNameSnapshot);
    expect(logs.map(({ id }) => id)).toEqual(originals);
  });
});
