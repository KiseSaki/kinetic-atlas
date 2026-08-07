import { describe, expect, it, vi } from 'vitest';
import {
  callDeepSeekAPI,
  extractPlanFromResponse,
  aiPlanToCreateInput,
  testAIConnection,
  generatePlanWithAI,
  chatWithAI,
  type AIFetchLike,
} from '@/services/ai-service';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { defaultProfile } from '@/stores/user-persistence';
import type { AIGeneratedPlan, AIGeneratedPlanPreview } from '@/types/ai';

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

describe('extractPlanFromResponse', () => {
  const validPlan = {
    name: '测试计划',
    splitCount: 4,
    sessions: [
      {
        name: '推力日',
        exercises: [{ exerciseName: '杠铃卧推', sets: 4, repMin: 8, repMax: 12 }],
      },
    ],
  };

  it('解析纯 JSON', () => {
    const result = extractPlanFromResponse(JSON.stringify(validPlan));
    expect(result).not.toBeNull();
    expect(result!.name).toBe('测试计划');
    expect(result!.splitCount).toBe(4);
  });

  it('解析 Markdown 代码块中的 JSON', () => {
    const content = `这是计划：\n\`\`\`json\n${JSON.stringify(validPlan)}\n\`\`\``;
    const result = extractPlanFromResponse(content);
    expect(result).not.toBeNull();
    expect(result!.name).toBe('测试计划');
  });

  it('解析文本中嵌入的 JSON', () => {
    const content = `好的，这是你的计划：${JSON.stringify(validPlan)} 希望有帮助！`;
    const result = extractPlanFromResponse(content);
    expect(result).not.toBeNull();
    expect(result!.name).toBe('测试计划');
  });

  it('无效 JSON 返回 null', () => {
    expect(extractPlanFromResponse('这不是 JSON')).toBeNull();
    expect(extractPlanFromResponse('')).toBeNull();
  });

  it('缺少必要字段返回 null', () => {
    expect(extractPlanFromResponse('{"name":"测试"}')).toBeNull();
    expect(extractPlanFromResponse('{"name":"测试","splitCount":4,"sessions":[]}')).toBeNull();
  });

  it('splitCount 超出范围返回 null', () => {
    const invalid = { ...validPlan, splitCount: 8 };
    expect(extractPlanFromResponse(JSON.stringify(invalid))).toBeNull();
  });
});

describe('callDeepSeekAPI', () => {
  it('空 API Key 抛出错误', async () => {
    await expect(callDeepSeekAPI('', 'deepseek-chat', [])).rejects.toThrow('API Key');
  });

  it('成功返回响应内容', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('你好！')));
    const content = await callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: '你好' }], undefined, mockFetch as unknown as AIFetchLike);
    expect(content).toBe('你好！');
    // 验证请求包含 Authorization 头
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const init = callArgs?.[1];
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
  });

  it('401 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 401)));
    await expect(callDeepSeekAPI('sk-invalid', 'deepseek-chat', [{ role: 'user', content: 'hi' }], undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('API Key 无效');
  });

  it('429 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 429)));
    await expect(callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: 'hi' }], undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('频繁');
  });

  it('500 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 500)));
    await expect(callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: 'hi' }], undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('服务器暂时不可用');
  });

  it('网络错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.reject(new TypeError('network error')));
    await expect(callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: 'hi' }], undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('无法连接');
  });

  it('超时返回中文提示', async () => {
    const mockFetch = vi.fn(() => {
      return new Promise((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 100);
      });
    });
    await expect(
      callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: 'hi' }], { timeoutMs: 10 }, mockFetch as unknown as AIFetchLike),
    ).rejects.toThrow('超时');
  });

  it('空响应内容抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] }),
    } as Response));
    await expect(callDeepSeekAPI('sk-test', 'deepseek-chat', [{ role: 'user', content: 'hi' }], undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('空内容');
  });
});

describe('testAIConnection', () => {
  it('成功返回 true', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    const result = await testAIConnection('sk-test', mockFetch as unknown as AIFetchLike);
    expect(result).toBe(true);
  });

  it('空 Key 抛出错误', async () => {
    await expect(testAIConnection('')).rejects.toThrow('API Key');
  });
});

describe('generatePlanWithAI', () => {
  it('成功返回解析后的计划', async () => {
    const planJson = {
      name: 'AI 计划',
      splitCount: 3,
      sessions: [{ name: '第1练', exercises: [{ exerciseName: '杠铃卧推', sets: 4 }] }],
    };
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse(JSON.stringify(planJson))));
    const context = buildAIContext(defaultProfile, null, [], []);
    const plan = await generatePlanWithAI('sk-test', context, undefined, mockFetch as unknown as AIFetchLike);
    expect(plan.name).toBe('AI 计划');
    expect(plan.splitCount).toBe(3);
  });

  it('返回非计划 JSON 时抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('{"hello":"world"}')));
    const context = buildAIContext(defaultProfile, null, [], []);
    await expect(generatePlanWithAI('sk-test', context, undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('格式异常');
  });
});

describe('chatWithAI', () => {
  it('成功返回回复', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('这是 AI 回复')));
    const context = buildAIContext(defaultProfile, null, [], []);
    const reply = await chatWithAI('sk-test', [], context, mockFetch as unknown as AIFetchLike);
    expect(reply).toBe('这是 AI 回复');
  });
});

describe('aiPlanToCreateInput', () => {
  const plan: AIGeneratedPlan = {
    name: '测试计划',
    splitCount: 3,
    sessions: [
      {
        name: '推力日',
        exercises: [
          { exerciseName: '杠铃卧推', sets: 4, repMin: 8, repMax: 12, restSeconds: 90 },
          { exerciseName: '未匹配动作', sets: 3 },
        ],
      },
    ],
  };

  const preview: AIGeneratedPlanPreview = {
    plan,
    matches: [
      [
        { exerciseId: '0001', exerciseName: '杠铃卧推', matched: true, confidence: 'exact', normalizedName: null },
        { exerciseId: null, exerciseName: '未匹配动作', matched: false, confidence: 'none', normalizedName: null },
      ],
    ],
    unmatchedCount: 1,
    warnings: ['「推力日」中的「未匹配动作」未匹配到动作库'],
  };

  it('包含匹配成功的动作', () => {
    const result = aiPlanToCreateInput(preview);
    expect(result).not.toBeNull();
    expect(result!.sessions[0]!.exercises).toHaveLength(1);
    expect(result!.sessions[0]!.exercises[0]!.exerciseId).toBe('0001');
    expect(result!.sessions[0]!.exercises[0]!.prescription.sets).toBe(4);
  });

  it('过滤未匹配的动作', () => {
    const result = aiPlanToCreateInput(preview);
    expect(result!.sessions[0]!.exercises.find((ex) => ex.exerciseId === null)).toBeUndefined();
  });

  it('保留 prescription 中的可选字段', () => {
    const result = aiPlanToCreateInput(preview);
    const prescription = result!.sessions[0]!.exercises[0]!.prescription;
    expect(prescription.repMin).toBe(8);
    expect(prescription.repMax).toBe(12);
    expect(prescription.restSeconds).toBe(90);
  });

  it('全部未匹配时返回 null', () => {
    const allUnmatchedPreview: AIGeneratedPlanPreview = {
      plan,
      matches: [[
        { exerciseId: null, exerciseName: '杠铃卧推', matched: false, confidence: 'none', normalizedName: null },
        { exerciseId: null, exerciseName: '未匹配动作', matched: false, confidence: 'none', normalizedName: null },
      ]],
      unmatchedCount: 2,
      warnings: [],
    };
    expect(aiPlanToCreateInput(allUnmatchedPreview)).toBeNull();
  });

  it('正确传递计划名称和分化数', () => {
    const result = aiPlanToCreateInput(preview);
    expect(result!.name).toBe('测试计划');
    expect(result!.splitCount).toBe(3);
  });
});
