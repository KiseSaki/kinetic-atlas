import type { AIGeneratedPlan, AIGeneratedPlanPreview, ChatMessage, DeepSeekModelInfo } from '@/types/ai';
import type { NormalizedExercise } from '@/types/exercise';
import type { SplitCount, PlanSession } from '@/types/training';
import {
  buildAIContext,
  buildPlanGenerationPrompt,
  buildChatSystemPrompt,
  buildAnalysisPrompt,
  type AIContext,
} from '@/services/ai-prompt-builder';
import { matchExercisesByName } from '@/services/exercise-matcher';

export { buildAIContext, buildPlanGenerationPrompt, buildChatSystemPrompt, buildAnalysisPrompt, matchExercisesByName };
export type { AIContext };

/** DeepSeek API 基础地址 */
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

/** 请求超时时间（毫秒） */
const PLAN_TIMEOUT_MS = 60_000;
const CHAT_TIMEOUT_MS = 30_000;
const ANALYSIS_TIMEOUT_MS = 60_000;
const MODELS_TIMEOUT_MS = 15_000;
const CONNECTION_TIMEOUT_MS = 15_000;

/** 可注入的 fetch 类型，便于测试 */
export type AIFetchLike = typeof globalThis.fetch;

/** 思考模式类型 */
export type ThinkingMode = 'enabled' | 'disabled';

/** DeepSeek API 请求消息 */
interface DeepSeekMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** DeepSeek API 请求体 */
interface DeepSeekRequest {
  model: string;
  messages: DeepSeekMessage[];
  thinking: { type: ThinkingMode };
  reasoning_effort?: 'high' | 'max';
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  response_format?: { type: 'json_object' };
}

/** DeepSeek API 响应体中的选择项 */
interface DeepSeekChoice {
  message: { role: string; content: string; reasoning_content?: string };
  finish_reason: string;
}

/** DeepSeek API 响应体 */
interface DeepSeekResponse {
  choices: DeepSeekChoice[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

/** 调用选项 */
interface CallOptions {
  timeoutMs?: number;
  thinking: ThinkingMode;
  reasoningEffort?: 'high' | 'max';
  temperature?: number;
  jsonMode?: boolean;
}

/**
 * 调用 DeepSeek API 的核心函数。
 * 使用 fetch + AbortController 实现超时控制。
 * API Key 不出现在任何日志或错误信息中。
 * 思考模式下不发送 temperature，只读取最终 content。
 */
export async function callDeepSeekAPI(
  apiKey: string,
  model: string,
  messages: DeepSeekMessage[],
  options: CallOptions,
  fetchImpl?: AIFetchLike,
): Promise<string> {
  const normalizedApiKey = apiKey.trim();
  const normalizedModel = model.trim();
  if (!normalizedApiKey) {
    throw new Error('请先在设置中填写 DeepSeek API Key');
  }

  if (!normalizedModel) {
    throw new Error('请先选择 DeepSeek 模型');
  }

  const fetchFn = fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? CHAT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const requestBody: DeepSeekRequest = {
    model: normalizedModel,
    messages,
    thinking: { type: options.thinking },
  };

  // 思考模式下不发送 temperature
  if (options.thinking === 'enabled') {
    requestBody.reasoning_effort = options.reasoningEffort ?? 'high';
  } else if (options.temperature !== undefined) {
    requestBody.temperature = options.temperature;
  }

  if (options?.jsonMode) {
    requestBody.response_format = { type: 'json_object' };
  }

  let response: Response;
  try {
    response = await fetchFn(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${normalizedApiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
  } catch (error) {
    if (isAbortError(error, controller.signal)) {
      throw new Error('请求超时，请稍后重试');
    }
    throw new Error('无法连接到 DeepSeek 服务器，请检查网络后重试');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new Error(parseHttpError(response.status));
  }

  let data: DeepSeekResponse;
  try {
    data = (await response.json()) as DeepSeekResponse;
  } catch {
    throw new Error('DeepSeek 返回了无效的响应格式，请重试');
  }

  // 只读取最终 content，不展示或持久化 reasoning_content
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('DeepSeek 返回了空内容，请重试');
  }
  return content;
}

/** 将 HTTP 状态码转换为中文错误提示 */
function parseHttpError(status: number): string {
  if (status === 401) return 'API Key 无效，请检查设置';
  if (status === 402) return '账户余额不足，请充值后重试';
  if (status === 429) return '请求过于频繁或额度已用尽，请稍后重试';
  if (status === 404) return '所选模型不可用，请刷新模型列表后重新选择';
  if (status === 400) return '请求参数无效，可能是所选模型不可用，请刷新模型列表后重试';
  if (status >= 500) return 'DeepSeek 服务器暂时不可用，请稍后重试';
  return `请求失败（HTTP ${status}）`;
}

/** AbortController 在 Web、React Native 和测试环境中的错误对象形态不同。 */
function isAbortError(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

/**
 * 获取当前 API Key 可用的 DeepSeek 模型列表。
 * GET https://api.deepseek.com/models
 * 15 秒超时，API Key 不出现在 URL、日志或错误信息中。
 */
export async function listDeepSeekModels(
  apiKey: string,
  fetchImpl?: AIFetchLike,
): Promise<DeepSeekModelInfo[]> {
  const normalizedApiKey = apiKey.trim();
  if (!normalizedApiKey) {
    throw new Error('请先输入 API Key');
  }

  const fetchFn = fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchFn(`${DEEPSEEK_BASE_URL}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${normalizedApiKey}`,
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (isAbortError(error, controller.signal)) {
      throw new Error('获取模型列表超时，请稍后重试');
    }
    throw new Error('无法连接到 DeepSeek 服务器，请检查网络后重试');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new Error(parseHttpError(response.status));
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('DeepSeek 返回了无效的响应格式，请重试');
  }

  const obj = (data ?? {}) as Record<string, unknown>;
  if (obj.object !== 'list' || !Array.isArray(obj.data)) {
    throw new Error('DeepSeek 返回了非法的模型列表格式，请重试');
  }

  const models: DeepSeekModelInfo[] = [];
  for (const item of obj.data) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('DeepSeek 返回了非法的模型列表格式，请重试');
    }
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!id) continue;
    const ownedBy = typeof record.owned_by === 'string' ? record.owned_by : '';
    models.push({ id, object: 'model', ownedBy });
  }

  // 按模型 ID 稳定排序
  models.sort((a, b) => a.id.localeCompare(b.id));

  return models;
}

/**
 * 调用 DeepSeek API 生成训练计划（思考模式，reasoning_effort = high）。
 * 返回解析后的 AIGeneratedPlan。
 */
export async function generatePlanWithAI(
  apiKey: string,
  model: string,
  context: AIContext,
  splitCount?: SplitCount,
  fetchImpl?: AIFetchLike,
): Promise<AIGeneratedPlan> {
  const systemPrompt = buildPlanGenerationPrompt(context, splitCount);
  const content = await callDeepSeekAPI(
    apiKey,
    model,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: splitCount ? `请生成一份 ${splitCount} 分化的训练计划。` : '请根据我的信息生成一份训练计划。' },
    ],
    { timeoutMs: PLAN_TIMEOUT_MS, thinking: 'enabled', reasoningEffort: 'high', jsonMode: true },
    fetchImpl,
  );

  const plan = extractPlanFromResponse(content);
  if (!plan) {
    throw new Error('AI 返回的计划格式异常，请重新生成');
  }
  return plan;
}

/**
 * 调用 DeepSeek API 进行健身问答（非思考模式）。
 * 返回 AI 回复文本。
 */
export async function chatWithAI(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  context: AIContext,
  fetchImpl?: AIFetchLike,
): Promise<string> {
  const systemPrompt = buildChatSystemPrompt(context);
  const apiMessages: DeepSeekMessage[] = [
    { role: 'system', content: systemPrompt },
    ...messages.map((msg) => ({
      role: msg.role as 'user' | 'assistant',
      content: msg.content,
    })),
  ];

  return callDeepSeekAPI(apiKey, model, apiMessages, { timeoutMs: CHAT_TIMEOUT_MS, thinking: 'disabled' }, fetchImpl);
}

/**
 * 调用 DeepSeek API 进行训练数据分析（思考模式，reasoning_effort = high）。
 * 返回分析报告文本（Markdown 格式）。
 */
export async function analyzeTrainingWithAI(
  apiKey: string,
  model: string,
  context: AIContext,
  fetchImpl?: AIFetchLike,
): Promise<string> {
  const systemPrompt = buildAnalysisPrompt(context);
  return callDeepSeekAPI(
    apiKey,
    model,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: '请分析我的训练数据并给出建议。' },
    ],
    { timeoutMs: ANALYSIS_TIMEOUT_MS, thinking: 'enabled', reasoningEffort: 'high' },
    fetchImpl,
  );
}

/**
 * 测试 API Key 连通性（非思考模式）。
 * 发送一个最简请求，成功返回 true，失败抛出可读错误。
 */
export async function testAIConnection(apiKey: string, model: string, fetchImpl?: AIFetchLike): Promise<boolean> {
  if (!apiKey.trim()) {
    throw new Error('请先输入 API Key');
  }
  if (!model || !model.trim()) {
    throw new Error('请先选择 DeepSeek 模型');
  }
  await callDeepSeekAPI(
    apiKey,
    model,
    [{ role: 'user', content: '你好' }],
    { timeoutMs: CONNECTION_TIMEOUT_MS, thinking: 'disabled' },
    fetchImpl,
  );
  return true;
}

/**
 * 从 AI 回复中提取结构化计划 JSON。
 * 支持：纯 JSON、嵌套在 Markdown 代码块中的 JSON、文本中包含的 JSON。
 */
export function extractPlanFromResponse(content: string): AIGeneratedPlan | null {
  // 尝试直接解析
  const direct = tryParseJSON(content);
  if (direct && isValidPlan(direct)) return direct;

  // 尝试从 Markdown 代码块中提取
  const codeBlockMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch?.[1]) {
    const parsed = tryParseJSON(codeBlockMatch[1].trim());
    if (parsed && isValidPlan(parsed)) return parsed;
  }

  // 尝试从文本中提取第一个 JSON 对象
  const jsonObjectMatch = content.match(/\{[\s\S]*\}/);
  if (jsonObjectMatch?.[0]) {
    const parsed = tryParseJSON(jsonObjectMatch[0]);
    if (parsed && isValidPlan(parsed)) return parsed;
  }

  return null;
}

/** 尝试解析 JSON，失败返回 null */
function tryParseJSON(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text.trim());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 忽略解析错误
  }
  return null;
}

/** 校验对象是否符合 AIGeneratedPlan 结构 */
function isValidPlan(obj: unknown): obj is AIGeneratedPlan {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Record<string, unknown>;
  if (typeof o.name !== 'string') return false;
  if (typeof o.splitCount !== 'number' || o.splitCount < 3 || o.splitCount > 7) return false;
  if (!Array.isArray(o.sessions) || o.sessions.length === 0) return false;
  for (const session of o.sessions) {
    if (!session || typeof session !== 'object') return false;
    const s = session as Record<string, unknown>;
    if (typeof s.name !== 'string') return false;
    if (!Array.isArray(s.exercises)) return false;
    for (const exercise of s.exercises) {
      if (!exercise || typeof exercise !== 'object') return false;
      const e = exercise as Record<string, unknown>;
      if (typeof e.exerciseName !== 'string') return false;
      if (typeof e.sets !== 'number') return false;
    }
  }
  return true;
}

/**
 * 将 AI 生成计划转换为可创建的 TrainingPlan 输入。
 * 只包含成功匹配到动作库的动作；如果所有动作都未匹配则返回 null。
 */
export function aiPlanToCreateInput(
  preview: AIGeneratedPlanPreview,
): { name: string; splitCount: SplitCount; sessions: Omit<PlanSession, 'id' | 'order'>[] } | null {
  const sessions: Omit<PlanSession, 'id' | 'order'>[] = [];
  let totalMatched = 0;

  preview.plan.sessions.forEach((session, sessionIndex) => {
    const sessionMatches = preview.matches[sessionIndex] ?? [];
    const exercises: PlanSession['exercises'] = [];
    sessionMatches.forEach((match, matchIndex) => {
      if (!match.exerciseId) return;
      totalMatched += 1;
      const sourceExercise = session.exercises[matchIndex];
      if (!sourceExercise) return;
      exercises.push({
        id: `pe-ai-${Date.now().toString(36)}-${sessionIndex}-${matchIndex}-${Math.random().toString(36).slice(2, 6)}`,
        exerciseId: match.exerciseId,
        order: exercises.length,
        prescription: {
          sets: sourceExercise.sets,
          ...(sourceExercise.repMin !== undefined ? { repMin: sourceExercise.repMin } : {}),
          ...(sourceExercise.repMax !== undefined ? { repMax: sourceExercise.repMax } : {}),
          ...(sourceExercise.durationSeconds !== undefined ? { durationSeconds: sourceExercise.durationSeconds } : {}),
          ...(sourceExercise.restSeconds !== undefined ? { restSeconds: sourceExercise.restSeconds } : {}),
          ...(sourceExercise.note ? { note: sourceExercise.note } : {}),
        },
      });
    });
    sessions.push({ name: session.name, exercises });
  });

  if (totalMatched === 0) return null;
  return { name: preview.plan.name, splitCount: preview.plan.splitCount, sessions };
}

/**
 * 完整的计划生成与匹配流程（调用 API + 匹配动作库）。
 */
export async function generateAndMatchPlan(
  apiKey: string,
  model: string,
  context: AIContext,
  exercises: NormalizedExercise[],
  splitCount?: SplitCount,
  fetchImpl?: AIFetchLike,
): Promise<AIGeneratedPlanPreview> {
  const plan = await generatePlanWithAI(apiKey, model, context, splitCount, fetchImpl);
  return matchExercisesByName(plan, exercises);
}
