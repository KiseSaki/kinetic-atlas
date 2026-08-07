import { describe, expect, it, vi } from 'vitest';
import { generateAndMatchPlan, aiPlanToCreateInput, type AIFetchLike } from '@/services/ai-service';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { defaultProfile } from '@/stores/user-persistence';
import type { NormalizedExercise } from '@/types/exercise';

const TEST_MODEL = 'deepseek-v4-flash';

/** 创建模拟 fetch 响应 */
function mockFetchResponse(content: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve({
      choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    }),
  } as Response;
}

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

const exercises: NormalizedExercise[] = [
  makeExercise({ id: '0001', name: 'Bench Press', chineseName: '杠铃卧推', bodyPart: 'chest' }),
  makeExercise({ id: '0002', name: 'Dumbbell Curl', chineseName: '哑铃弯举', bodyPart: 'upper arms', target: 'biceps', equipment: 'dumbbell' }),
  makeExercise({ id: '0003', name: 'Barbell Squat', chineseName: '杠铃深蹲', bodyPart: 'upper legs', target: 'quads', equipment: 'barbell' }),
  makeExercise({ id: '0004', name: 'Cable Fly', chineseName: '绳索飞鸟', bodyPart: 'chest', target: 'pectorals', equipment: 'cable' }),
  makeExercise({ id: '0005', name: 'Lat Pulldown', chineseName: '高位下拉', bodyPart: 'back', target: 'lats', equipment: 'cable' }),
];

describe('generateAndMatchPlan', () => {
  it('完整流程：API 返回计划 -> 解析 -> 匹配动作库', async () => {
    const planJson = {
      name: 'AI 推拉腿三分化',
      splitCount: 3,
      sessions: [
        {
          name: '推力日',
          exercises: [
            { exerciseName: '杠铃卧推', sets: 4, repMin: 8, repMax: 12, restSeconds: 90 },
            { exerciseName: '绳索飞鸟', sets: 3, repMin: 12, repMax: 15, restSeconds: 60 },
          ],
        },
        {
          name: '拉力日',
          exercises: [
            { exerciseName: '高位下拉', sets: 4, repMin: 8, repMax: 12, restSeconds: 90 },
            { exerciseName: '哑铃弯举', sets: 3, repMin: 12, repMax: 15, restSeconds: 60 },
          ],
        },
        {
          name: '腿部日',
          exercises: [
            { exerciseName: '杠铃深蹲', sets: 5, repMin: 5, repMax: 8, restSeconds: 120 },
          ],
        },
      ],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, 3, mockFetch as unknown as AIFetchLike);

    expect(preview.plan.name).toBe('AI 推拉腿三分化');
    expect(preview.plan.splitCount).toBe(3);
    expect(preview.plan.sessions).toHaveLength(3);
    // 全部匹配
    expect(preview.unmatchedCount).toBe(0);
    expect(preview.warnings).toEqual([]);
    // 验证匹配结果
    expect(preview.matches[0]![0]!.exerciseId).toBe('0001');
    expect(preview.matches[0]![1]!.exerciseId).toBe('0004');
    expect(preview.matches[1]![0]!.exerciseId).toBe('0005');
    expect(preview.matches[1]![1]!.exerciseId).toBe('0002');
    expect(preview.matches[2]![0]!.exerciseId).toBe('0003');
  });

  it('部分未匹配时正确统计和警告', async () => {
    const planJson = {
      name: '混合计划',
      splitCount: 3,
      sessions: [
        {
          name: '推力日',
          exercises: [
            { exerciseName: '杠铃卧推', sets: 4 },
            { exerciseName: '不存在的动作', sets: 3 },
          ],
        },
      ],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, undefined, mockFetch as unknown as AIFetchLike);

    expect(preview.unmatchedCount).toBe(1);
    expect(preview.warnings).toHaveLength(1);
    expect(preview.warnings[0]).toContain('不存在的动作');
    expect(preview.matches[0]![0]!.matched).toBe(true);
    expect(preview.matches[0]![1]!.matched).toBe(false);
  });

  it('API 返回格式异常时抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('这不是JSON')));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    await expect(
      generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, undefined, mockFetch as unknown as AIFetchLike),
    ).rejects.toThrow('格式异常');
  });

  it('API 返回网络错误时抛出可读错误', async () => {
    const mockFetch = vi.fn(() => Promise.reject(new TypeError('network error')));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    await expect(
      generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, undefined, mockFetch as unknown as AIFetchLike),
    ).rejects.toThrow('无法连接');
  });

  it('从 Markdown 代码块中提取计划并匹配', async () => {
    const planJson = {
      name: 'Markdown 计划',
      splitCount: 4,
      sessions: [
        { name: '胸肩日', exercises: [{ exerciseName: '杠铃卧推', sets: 4 }] },
      ],
    };
    const content = `好的，这是你的计划：\n\`\`\`json\n${JSON.stringify(planJson)}\n\`\`\``;
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(content)));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, 4, mockFetch as unknown as AIFetchLike);

    expect(preview.plan.name).toBe('Markdown 计划');
    expect(preview.matches[0]![0]!.exerciseId).toBe('0001');
    expect(preview.unmatchedCount).toBe(0);
  });

  it('请求使用用户选择的模型 ID 和思考模式', async () => {
    const planJson = {
      name: '模型验证计划',
      splitCount: 3,
      sessions: [{ name: '第1练', exercises: [{ exerciseName: '杠铃卧推', sets: 4 }] }],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    await generateAndMatchPlan('sk-test', 'deepseek-v4-pro', context, exercises, 3, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.model).toBe('deepseek-v4-pro');
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });
});

describe('aiPlanToCreateInput 完整转换', () => {
  it('从完整预览转换为可创建的输入', async () => {
    const planJson = {
      name: '完整转换测试',
      splitCount: 3,
      sessions: [
        {
          name: '第1练',
          exercises: [
            { exerciseName: '杠铃卧推', sets: 4, repMin: 8, repMax: 12, restSeconds: 90, note: '注意控制' },
            { exerciseName: '哑铃弯举', sets: 3, repMin: 12, repMax: 15, restSeconds: 60 },
          ],
        },
        {
          name: '第2练',
          exercises: [
            { exerciseName: '杠铃深蹲', sets: 5, repMin: 5, repMax: 8, restSeconds: 120 },
          ],
        },
      ],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, 3, mockFetch as unknown as AIFetchLike);
    const input = aiPlanToCreateInput(preview);

    expect(input).not.toBeNull();
    expect(input!.name).toBe('完整转换测试');
    expect(input!.splitCount).toBe(3);
    expect(input!.sessions).toHaveLength(2);
    expect(input!.sessions[0]!.name).toBe('第1练');
    expect(input!.sessions[0]!.exercises).toHaveLength(2);
    expect(input!.sessions[0]!.exercises[0]!.exerciseId).toBe('0001');
    expect(input!.sessions[0]!.exercises[0]!.prescription.sets).toBe(4);
    expect(input!.sessions[0]!.exercises[0]!.prescription.repMin).toBe(8);
    expect(input!.sessions[0]!.exercises[0]!.prescription.repMax).toBe(12);
    expect(input!.sessions[0]!.exercises[0]!.prescription.restSeconds).toBe(90);
    expect(input!.sessions[0]!.exercises[0]!.prescription.note).toBe('注意控制');
    expect(input!.sessions[1]!.exercises[0]!.exerciseId).toBe('0003');
  });

  it('部分未匹配时转换只包含已匹配动作', async () => {
    const planJson = {
      name: '部分匹配转换',
      splitCount: 3,
      sessions: [
        {
          name: '混合练',
          exercises: [
            { exerciseName: '杠铃卧推', sets: 4 },
            { exerciseName: '未知动作A', sets: 3 },
            { exerciseName: '哑铃弯举', sets: 3 },
            { exerciseName: '未知动作B', sets: 3 },
          ],
        },
      ],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, 3, mockFetch as unknown as AIFetchLike);
    const input = aiPlanToCreateInput(preview);

    expect(input).not.toBeNull();
    expect(input!.sessions[0]!.exercises).toHaveLength(2);
    expect(input!.sessions[0]!.exercises[0]!.exerciseId).toBe('0001');
    expect(input!.sessions[0]!.exercises[1]!.exerciseId).toBe('0002');
  });

  it('全部未匹配时返回 null', async () => {
    const planJson = {
      name: '全部未匹配',
      splitCount: 3,
      sessions: [
        {
          name: '空练',
          exercises: [
            { exerciseName: '未知动作A', sets: 3 },
            { exerciseName: '未知动作B', sets: 3 },
          ],
        },
      ],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], exercises);
    const preview = await generateAndMatchPlan('sk-test', TEST_MODEL, context, exercises, 3, mockFetch as unknown as AIFetchLike);
    const input = aiPlanToCreateInput(preview);

    expect(input).toBeNull();
  });
});
