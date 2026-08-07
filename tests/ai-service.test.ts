import { describe, expect, it, vi } from 'vitest';
import {
  callDeepSeekAPI,
  extractPlanFromResponse,
  aiPlanToCreateInput,
  testAIConnection,
  generatePlanWithAI,
  chatWithAI,
  analyzeTrainingWithAI,
  listDeepSeekModels,
  type AIFetchLike,
} from '@/services/ai-service';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { defaultProfile } from '@/stores/user-persistence';
import type { AIGeneratedPlan, AIGeneratedPlanPreview } from '@/types/ai';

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

/** 创建包含 reasoning_content 的模拟响应（思考模式） */
function mockFetchResponseWithReasoning(content: string, reasoningContent: string): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({
      choices: [{ message: { role: 'assistant', content, reasoning_content: reasoningContent }, finish_reason: 'stop' }],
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
    await expect(callDeepSeekAPI('', TEST_MODEL, [], { thinking: 'disabled' })).rejects.toThrow('API Key');
  });

  it('空模型 ID 抛出错误', async () => {
    await expect(callDeepSeekAPI('sk-test', '', [], { thinking: 'disabled' })).rejects.toThrow('模型');
  });

  it('成功返回响应内容', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('你好！')));
    const content = await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: '你好' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
    expect(content).toBe('你好！');
    // 验证请求包含 Authorization 头
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const init = callArgs?.[1];
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
  });

  it('401 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 401)));
    await expect(callDeepSeekAPI('sk-invalid', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('API Key 无效');
  });

  it('429 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 429)));
    await expect(callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('频繁');
  });

  it('500 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 500)));
    await expect(callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('服务器暂时不可用');
  });

  it('网络错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.reject(new TypeError('network error')));
    await expect(callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('无法连接');
  });

  it('超时返回中文提示', async () => {
    const mockFetch = vi.fn(() => {
      return new Promise((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 100);
      });
    });
    await expect(
      callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { timeoutMs: 10, thinking: 'disabled' }, mockFetch as unknown as AIFetchLike),
    ).rejects.toThrow('超时');
  });

  it('空响应内容抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] }),
    } as Response));
    await expect(callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('空内容');
  });

  it('思考模式响应含 reasoning_content 时只返回 content', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponseWithReasoning('最终回复', '思考过程...')));
    const content = await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', reasoningEffort: 'high' }, mockFetch as unknown as AIFetchLike);
    expect(content).toBe('最终回复');
  });
});

describe('请求体模式映射', () => {
  it('非思考模式包含 thinking.disabled 且可传 temperature', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled', temperature: 0.7 }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.temperature).toBe(0.7);
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('非思考模式不传 temperature 时不包含该字段', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.temperature).toBeUndefined();
  });

  it('思考模式包含 thinking.enabled 和 reasoning_effort=high，不传 temperature', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', reasoningEffort: 'high', temperature: 0.5 }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });

  it('思考模式默认 reasoning_effort 为 high', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled' }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.reasoning_effort).toBe('high');
  });

  it('JSON 模式包含 response_format', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('{}')));
    await callDeepSeekAPI('sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', jsonMode: true }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('请求体包含用户选择的模型 ID', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callDeepSeekAPI('sk-test', 'deepseek-v4-pro', [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.model).toBe('deepseek-v4-pro');
  });
});

describe('testAIConnection', () => {
  it('成功返回 true', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    const result = await testAIConnection('sk-test', TEST_MODEL, mockFetch as unknown as AIFetchLike);
    expect(result).toBe(true);
    // 验证使用非思考模式
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('空 Key 抛出错误', async () => {
    await expect(testAIConnection('', TEST_MODEL)).rejects.toThrow('API Key');
  });

  it('空模型抛出错误', async () => {
    await expect(testAIConnection('sk-test', '')).rejects.toThrow('模型');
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
    const plan = await generatePlanWithAI('sk-test', TEST_MODEL, context, undefined, mockFetch as unknown as AIFetchLike);
    expect(plan.name).toBe('AI 计划');
    expect(plan.splitCount).toBe(3);
    // 验证使用思考模式
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('返回非计划 JSON 时抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('{"hello":"world"}')));
    const context = buildAIContext(defaultProfile, null, [], []);
    await expect(generatePlanWithAI('sk-test', TEST_MODEL, context, undefined, mockFetch as unknown as AIFetchLike)).rejects.toThrow('格式异常');
  });
});

describe('chatWithAI', () => {
  it('成功返回回复', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('这是 AI 回复')));
    const context = buildAIContext(defaultProfile, null, [], []);
    const reply = await chatWithAI('sk-test', TEST_MODEL, [], context, mockFetch as unknown as AIFetchLike);
    expect(reply).toBe('这是 AI 回复');
    // 验证使用非思考模式
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.reasoning_effort).toBeUndefined();
  });
});

describe('analyzeTrainingWithAI', () => {
  it('成功返回分析报告', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('分析报告...')));
    const context = buildAIContext(defaultProfile, null, [], []);
    const report = await analyzeTrainingWithAI('sk-test', TEST_MODEL, context, mockFetch as unknown as AIFetchLike);
    expect(report).toBe('分析报告...');
    // 验证使用思考模式
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });
});

describe('listDeepSeekModels', () => {
  it('成功解析模型列表并按 ID 排序', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        object: 'list',
        data: [
          { id: 'deepseek-v4-pro', object: 'model', owned_by: 'deepseek' },
          { id: 'deepseek-v4-flash', object: 'model', owned_by: 'deepseek' },
        ],
      }),
    } as Response));
    const models = await listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike);
    expect(models).toHaveLength(2);
    expect(models[0]!.id).toBe('deepseek-v4-flash');
    expect(models[1]!.id).toBe('deepseek-v4-pro');
    expect(models[0]!.ownedBy).toBe('deepseek');
    expect(models[0]!.object).toBe('model');
  });

  it('过滤空 ID 模型', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        object: 'list',
        data: [
          { id: 'deepseek-v4-flash', object: 'model', owned_by: 'deepseek' },
          { id: '', object: 'model', owned_by: 'deepseek' },
          { id: '   ', object: 'model', owned_by: 'deepseek' },
        ],
      }),
    } as Response));
    const models = await listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike);
    expect(models).toHaveLength(1);
    expect(models[0]!.id).toBe('deepseek-v4-flash');
  });

  it('空列表返回空数组', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ object: 'list', data: [] }),
    } as Response));
    const models = await listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike);
    expect(models).toEqual([]);
  });

  it('非法响应结构抛出中文错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ foo: 'bar' }),
    } as Response));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('非法的模型列表格式');
  });

  it('401 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) } as Response));
    await expect(listDeepSeekModels('sk-invalid', mockFetch as unknown as AIFetchLike)).rejects.toThrow('API Key 无效');
  });

  it('402 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({ ok: false, status: 402, json: () => Promise.resolve({}) } as Response));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('余额不足');
  });

  it('429 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({}) } as Response));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('频繁');
  });

  it('5xx 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('服务器暂时不可用');
  });

  it('模型失效返回重新获取模型的提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) } as Response));
    await expect(callDeepSeekAPI('sk-test', 'deepseek-v4-pro', [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('模型不可用');
  });

  it('模型目录含非对象项时返回中文格式错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ object: 'list', data: [null] }),
    } as Response));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('非法的模型列表格式');
  });

  it('网络错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.reject(new TypeError('network error')));
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('无法连接');
  });

  it('超时返回中文提示', async () => {
    const mockFetch = vi.fn(() => {
      return new Promise((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 100);
      });
    });
    await expect(listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike)).rejects.toThrow('超时');
  });

  it('空 Key 抛出错误', async () => {
    await expect(listDeepSeekModels('')).rejects.toThrow('API Key');
  });

  it('请求使用 GET 方法和 Bearer Token', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ object: 'list', data: [] }),
    } as Response));
    await listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    expect(callArgs![0]).toContain('/models');
    expect(callArgs![1].method).toBe('GET');
    expect(callArgs![1].headers).toMatchObject({ Authorization: 'Bearer sk-test' });
  });

  it('API Key 不出现在 URL 中', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ object: 'list', data: [] }),
    } as Response));
    await listDeepSeekModels('sk-test', mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    expect(callArgs![0]).not.toContain('sk-test');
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
