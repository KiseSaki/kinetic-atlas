import { describe, expect, it, vi } from 'vitest';
import {
  testAIConnection,
  prepareAIRequest,
  sendAIRequest,
  listDeepSeekModels,
  type AIFetchLike,
  type AIRequestInput,
} from '@/services/ai-service';
import { createAISettingsChecks } from '@/services/ai-settings-checks';
import { callAIChatCompletions } from '@/services/deepseek-transport';
import { DEEPSEEK_ENDPOINT } from '@/services/ai-endpoint';
import { buildAIContext } from '@/services/ai-prompt-builder';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { AISettings } from '@/types/ai';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const TEST_MODEL = 'deepseek-v4-flash';

function authorizedRequest(input: AIRequestInput, mockFetch: AIFetchLike) {
  const settings: AISettings = { apiKey: 'sk-test', selectedModelId: TEST_MODEL, enabled: true, consentAccepted: false, sceneConsent: { [input.scenario]: true } };
  const history = 'workoutHistory' in input ? input.workoutHistory : undefined;
  return sendAIRequest(prepareAIRequest(input, settings), {
    getSettings: () => settings, ...(history ? { getWorkoutLogHistory: () => history } : {}),
  }, { fetchImpl: mockFetch });
}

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

describe('DeepSeek Chat Completions', () => {
  it('空 API Key 抛出错误', async () => {
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, '', TEST_MODEL, [], { thinking: 'disabled' })).rejects.toThrow('API Key');
  });

  it('空模型 ID 抛出错误', async () => {
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', '', [], { thinking: 'disabled' })).rejects.toThrow('模型');
  });

  it('成功返回响应内容', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('你好！')));
    const content = await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: '你好' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
    expect(content).toBe('你好！');
    // 验证请求包含 Authorization 头
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const init = callArgs?.[1];
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
  });

  it('401 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 401)));
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-invalid', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('API Key 无效');
  });

  it('429 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 429)));
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('频繁');
  });

  it('500 错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('', 500)));
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('服务器暂时不可用');
  });

  it('网络错误返回中文提示', async () => {
    const mockFetch = vi.fn(() => Promise.reject(new TypeError('network error')));
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('无法连接');
  });

  it('超时返回中文提示', async () => {
    const mockFetch = vi.fn(() => {
      return new Promise((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 100);
      });
    });
    await expect(
      callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { timeoutMs: 10, thinking: 'disabled' }, mockFetch as unknown as AIFetchLike),
    ).rejects.toThrow('超时');
  });

  it('空响应内容抛出错误', async () => {
    const mockFetch = vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] }),
    } as Response));
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('空内容');
  });

  it('思考模式响应含 reasoning_content 时只返回 content', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponseWithReasoning('最终回复', '思考过程...')));
    const content = await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', reasoningEffort: 'high' }, mockFetch as unknown as AIFetchLike);
    expect(content).toBe('最终回复');
  });
});

describe('请求体模式映射', () => {
  it('非思考模式包含 thinking.disabled 且可传 temperature', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled', temperature: 0.7 }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.temperature).toBe(0.7);
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('非思考模式不传 temperature 时不包含该字段', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.temperature).toBeUndefined();
  });

  it('思考模式包含 thinking.enabled 和 reasoning_effort=high，不传 temperature', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', reasoningEffort: 'high', temperature: 0.5 }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.reasoning_effort).toBe('high');
    expect(body.temperature).toBeUndefined();
  });

  it('思考模式默认 reasoning_effort 为 high', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled' }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.reasoning_effort).toBe('high');
  });

  it('JSON 模式包含 response_format', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('{}')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', TEST_MODEL, [{ role: 'user', content: 'hi' }], { thinking: 'enabled', jsonMode: true }, mockFetch as unknown as AIFetchLike);
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('请求体包含用户选择的模型 ID', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('ok')));
    await callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', 'deepseek-v4-pro', [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike);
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

describe('问答预览发送', () => {
  it('成功返回回复', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('这是 AI 回复')));
    const context = buildAIContext(defaultProfile, null, [], []);
    const reply = await authorizedRequest({ scenario: 'chat', context, message: '如何安排训练？' }, mockFetch as unknown as AIFetchLike);
    expect(reply).toEqual({ scenario: 'chat', text: '这是 AI 回复' });
    // 验证使用非思考模式
    const callArgs = (mockFetch.mock.calls as unknown as [string, RequestInit][])[0];
    const body = JSON.parse(callArgs![1].body as string);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.reasoning_effort).toBeUndefined();
  });
});

describe('分析预览发送', () => {
  it('成功返回分析报告', async () => {
    const mockFetch = vi.fn(() => Promise.resolve(mockFetchResponse('分析报告...')));
    const log = makePartialWorkoutLog();
    const context = buildAIContext(defaultProfile, null, [log], []);
    const report = await authorizedRequest({
      scenario: 'analysis', context, workoutHistory: resolveWorkoutLogHistory([log], []), selectedLogIds: [log.id],
    }, mockFetch as unknown as AIFetchLike);
    expect(report).toEqual({ scenario: 'analysis', text: '分析报告...' });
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
    await expect(callAIChatCompletions(DEEPSEEK_ENDPOINT, 'sk-test', 'deepseek-v4-pro', [{ role: 'user', content: 'hi' }], { thinking: 'disabled' }, mockFetch as unknown as AIFetchLike)).rejects.toThrow('模型不可用');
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

function delayedResponse() {
  let finish!: (value: Response) => void;
  let signal: AbortSignal | null | undefined;
  const network: AIFetchLike = (_url, init) => new Promise<Response>((resolve) => {
    // 故意不监听取消，模拟迟到的网关。
    signal = init?.signal;
    finish = resolve;
  });
  return { network, aborted: () => signal?.aborted, finish: (value: Response) => finish(value) };
}

function directory(...ids: string[]) {
  return new Response(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id })) }));
}

describe('设置页目录和连接探测', () => {
  const first = { apiKey: 'fixture-key-a', credentialRevision: 1, selectedModelId: TEST_MODEL };

  it.each(['test', 'models'] as const)('%s 取消即结束，忽略传输层迟到的响应', async (kind) => {
    const mock = delayedResponse();
    const controller = new AbortController();
    const result = kind === 'models' ? listDeepSeekModels(first.apiKey, mock.network, controller.signal)
      : testAIConnection(first.apiKey, TEST_MODEL, mock.network, controller.signal);
    controller.abort();
    expect(mock.aborted()).toBe(true);
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    mock.finish(directory('expired-a'));
  });

  it('慢目录不能修改新账号的选择或结束其连接测试', async () => {
    let current = first;
    const checks = createAISettingsChecks(() => current);
    const publish = vi.fn();
    const a = delayedResponse(), b = delayedResponse();
    const old = checks.run('models', publish, a.network);
    current = { ...current, apiKey: 'fixture-key-b', credentialRevision: 2 };
    const recent = checks.run('test', publish, b.network);
    expect(a.aborted()).toBe(true);
    a.finish(directory('expired-a'));
    await old;
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith({ status: 'loading', kind: 'test' });
    b.finish(mockFetchResponse('成功'));
    await recent;
    expect(publish).toHaveBeenLastCalledWith({ status: 'connected' });
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it('先完成的新目录不会被旧账号探测的成功提示覆盖', async () => {
    let current = first;
    const checks = createAISettingsChecks(() => current);
    const publish = vi.fn();
    const a = delayedResponse();
    const old = checks.run('test', publish, a.network);
    current = { ...current, apiKey: 'fixture-key-b', selectedModelId: 'gone', credentialRevision: 2 };
    await checks.run('models', publish, async () => directory('aaa', TEST_MODEL, current.apiKey));
    a.finish(mockFetchResponse('成功'));
    await old;
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish).toHaveBeenLastCalledWith({ status: 'listed', fallback: TEST_MODEL,
      models: [{ id: 'aaa', object: 'model', ownedBy: '' }, { id: TEST_MODEL, object: 'model', ownedBy: '' }] });
  });

  it('凭据 A→B→A、编辑或离开、切模型、清空均不能发布旧结果，清空后不再发请求', async () => {
    let current = first;
    const checks = createAISettingsChecks(() => current);
    for (const change of ['换回原值', '编辑或离开', '切模型', '清空']) {
      const mock = delayedResponse();
      const publish = vi.fn();
      const pending = checks.run('test', publish, mock.network);
      if (change === '换回原值') current = { ...first, credentialRevision: 3 };
      if (change === '编辑或离开') checks.cancel();
      if (change === '切模型') current = { ...current, selectedModelId: 'changed' };
      if (change === '清空') current = { ...current, apiKey: '', credentialRevision: 4 };
      mock.finish(mockFetchResponse('旧账号成功'));
      await pending;
      expect(publish).toHaveBeenCalledExactlyOnceWith({ status: 'loading', kind: 'test' });
    }
    const network = vi.fn(async () => directory('unused'));
    await checks.run('models', vi.fn(), network);
    expect(network).not.toHaveBeenCalled();
  });

  it('空目录、断网和有效选择都不回退，只有成功目录明确缺失时回退到第一项', async () => {
    const checks = createAISettingsChecks(() => first);
    const publish = vi.fn();
    await checks.run('models', publish, async () => directory());
    expect(publish).toHaveBeenLastCalledWith({ status: 'listed', models: [] });
    await checks.run('models', publish, async () => { throw new Error(first.apiKey); });
    expect(publish).toHaveBeenLastCalledWith({ status: 'failed', kind: 'models', message: expect.stringContaining('网络') });
    await checks.run('models', publish, async () => directory(TEST_MODEL));
    expect(publish).toHaveBeenLastCalledWith({ status: 'listed', models: expect.any(Array) });
    await checks.run('models', publish, async () => directory('zzz', 'aaa'));
    expect(publish).toHaveBeenLastCalledWith({ status: 'listed', models: expect.any(Array), fallback: 'aaa' });
    expect(JSON.stringify(publish.mock.calls)).not.toContain(first.apiKey);
  });
});
