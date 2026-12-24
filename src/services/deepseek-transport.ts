import { redactAISecret } from './ai-secret';
import { aiFetch } from './ai-fetch';
import { aiEndpoint, AI_PROVIDER_LABELS, DEEPSEEK_ENDPOINT, redactAIEndpoint, type AIEndpoint } from './ai-endpoint';
import type { DeepSeekModelInfo } from '@/types/ai';

export type AIFetchLike = typeof globalThis.fetch;
export interface AIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface CallOptions {
  timeoutMs?: number;
  thinking: 'enabled' | 'disabled';
  reasoningEffort?: 'high' | 'max';
  temperature?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
}

export function canceledAIRequest(): Error {
  const error = new Error('发送已取消。');
  error.name = 'AbortError';
  return error;
}

function httpError(status: number, endpoint: AIEndpoint): string {
  const deepSeek = endpoint.provider === 'deepseek';
  if (status === 401) return 'API Key 无效，请检查设置';
  if (status === 402) return deepSeek ? '账户余额不足，请充值后重试' : '服务拒绝了请求，请检查账户额度或账单设置';
  if (status === 403) return '服务拒绝了访问，请检查 API Key 和模型权限';
  if (status === 429) return '请求过于频繁或额度已用尽，请稍后重试';
  if (status === 404) return deepSeek ? '所选模型不可用，请刷新模型列表后重新选择' : '找不到接口或所选模型，请检查 Base URL 与模型 ID';
  if (status === 400) return deepSeek ? '请求参数无效，可能是所选模型不可用，请刷新模型列表后重试' : '服务无法处理请求，请检查模型是否支持 Chat Completions';
  if (status >= 500) return `${AI_PROVIDER_LABELS[endpoint.provider]}服务器暂时不可用，请稍后重试`;
  return Number.isInteger(status) ? `请求失败（HTTP ${status}）` : '请求失败，请稍后重试';
}

/** 覆盖响应正文的读取；即使传输未及时响应取消，也不使用之后返回的数据。 */
async function withRequestDeadline<T>(
  timeout: number, timeoutMessage: string, outer: AbortSignal | undefined, request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (outer?.aborted) throw canceledAIRequest();
  const controller = new AbortController();
  let timedOut = false;
  const cancelFromOutside = () => controller.abort();
  outer?.addEventListener('abort', cancelFromOutside, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  try {
    const canceled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(timedOut ? new Error(timeoutMessage) : canceledAIRequest()), { once: true });
    });
    if (outer?.aborted) {
      cancelFromOutside();
      return await canceled;
    }
    const result = await Promise.race([canceled, request(controller.signal)]);
    if (outer?.aborted) throw canceledAIRequest();
    return result;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', cancelFromOutside);
  }
}

async function getResponse(
  fetchFn: AIFetchLike, endpoint: AIEndpoint, path: string, apiKey: string, request: RequestInit, timeoutMessage: string,
): Promise<Response> {
  let response: Response;
  const url = `${endpoint.baseUrl}${path}`;
  const name = AI_PROVIDER_LABELS[endpoint.provider];
  try {
    response = await fetchFn(url, {
      ...request, redirect: 'error', credentials: 'omit',
      headers: { ...request.headers, Authorization: `Bearer ${apiKey}` },
    });
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError') throw new Error(timeoutMessage);
    throw new Error(`无法连接到 ${name} 服务器，请检查网络后重试`);
  }
  if (response.redirected || (response.url && response.url !== url)) throw new Error(`${name} 响应地址异常，请稍后重试`);
  if (!response.ok) throw new Error(httpError(response.status, endpoint));
  return response;
}

async function responseJson(response: Response, name: string): Promise<unknown> {
  try {
    return await response.json() as unknown;
  } catch {
    throw new Error(`${name} 返回了无效的响应格式，请重试`);
  }
}

/** 请求传输只由授权入口与最小连接探测调用。 */
export async function callAIChatCompletions(
  connection: AIEndpoint, apiKey: string, model: string, messages: readonly AIMessage[], options: CallOptions, fetchImpl?: AIFetchLike,
): Promise<string> {
  const key = apiKey.trim();
  const selected = model.trim();
  if (!key) throw new Error('请先在设置中填写 API Key');
  const endpoint = aiEndpoint(connection.provider, connection.baseUrl, key);
  const name = AI_PROVIDER_LABELS[endpoint.provider];
  const redact = (content: string) => redactAIEndpoint(redactAISecret(content, key), endpoint);
  if (!selected || redact(selected) !== selected) throw new Error('请先选择有效的聊天模型');
  const timeoutMessage = '请求超时，请稍后重试';
  const body = {
    model: selected,
    messages: messages.map(({ role, content }) => ({ role, content: redact(content) })),
    ...(endpoint.provider === 'deepseek' ? {
      thinking: { type: options.thinking },
      ...(options.thinking === 'enabled' ? { reasoning_effort: options.reasoningEffort ?? 'high' }
        : options.temperature === undefined ? {} : { temperature: options.temperature }),
      ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    } : {}),
  };
  return withRequestDeadline(options.timeoutMs ?? 30_000, timeoutMessage, options.signal, async (signal) => {
    const response = await getResponse(fetchImpl ?? aiFetch, endpoint, '/chat/completions', key, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    }, timeoutMessage);
    const data = await responseJson(response, name) as { choices?: { finish_reason?: unknown; message?: { content?: unknown } }[] } | null;
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new Error('AI 回复不完整，请缩小发送范围或重新提问');
    if (choice?.finish_reason === 'content_filter') throw new Error('AI 未返回完整内容，请重新提问');
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error(`${name} 返回了空内容，请重试`);
    return redact(content);
  });
}

export async function listDeepSeekModels(apiKey: string, fetchImpl?: AIFetchLike, outer?: AbortSignal): Promise<DeepSeekModelInfo[]> {
  const key = apiKey.trim();
  if (!key) throw new Error('请先输入 API Key');
  const timeoutMessage = '获取模型列表超时，请稍后重试';
  return withRequestDeadline(15_000, timeoutMessage, outer, async (signal) => {
    const response = await getResponse(fetchImpl ?? aiFetch, DEEPSEEK_ENDPOINT, '/models', key, { method: 'GET', signal }, timeoutMessage);
    const data = (await responseJson(response, 'DeepSeek') ?? {}) as Record<string, unknown>;
    if (data.object !== 'list' || !Array.isArray(data.data)) throw new Error('DeepSeek 返回了非法的模型列表格式，请重试');
    const models: DeepSeekModelInfo[] = [];
    for (const item of data.data as unknown[]) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('DeepSeek 返回了非法的模型列表格式，请重试');
      const record = item as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      if (!id || redactAISecret(id, key) !== id) continue;
      const ownedBy = typeof record.owned_by === 'string' ? redactAISecret(record.owned_by, key) : '';
      models.push({ id, object: 'model', ownedBy });
    }
    return models.sort((a, b) => a.id.localeCompare(b.id));
  });
}

export async function testAIConnection(apiKey: string, model: string, fetchImpl?: AIFetchLike, signal?: AbortSignal, endpoint = DEEPSEEK_ENDPOINT): Promise<boolean> {
  await callAIChatCompletions(endpoint, apiKey, model, [{ role: 'user', content: '你好' }], { timeoutMs: 15_000, thinking: 'disabled', ...(signal ? { signal } : {}) }, fetchImpl);
  return true;
}
