import { redactAISecret } from './ai-secret';

export type AIProvider = 'deepseek' | 'openai' | 'custom';

export interface AIEndpoint {
  readonly provider: AIProvider;
  readonly baseUrl: string;
}

export const DEEPSEEK_ENDPOINT: AIEndpoint = Object.freeze({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com' });
export const OPENAI_ENDPOINT: AIEndpoint = Object.freeze({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' });
export const AI_PROVIDER_LABELS: Record<AIProvider, string> = { deepseek: 'DeepSeek', openai: 'OpenAI', custom: '自定义兼容服务' };

export function aiEndpoint(provider: AIProvider, input = '', key = ''): AIEndpoint {
  if (provider === 'deepseek') return DEEPSEEK_ENDPOINT;
  if (provider === 'openai') return OPENAI_ENDPOINT;
  const raw = input.trim();
  const invalid = '请填写有效的 HTTPS Base URL，例如 https://api.example.com/v1。';
  if (provider !== 'custom' || !/^https:\/\//iu.test(raw) || /[\s\\?#@]/u.test(raw)) throw new Error(invalid);
  try {
    const url = new URL(raw);
    const baseUrl = url.origin + url.pathname.replace(/\/+$/u, '');
    const decoded = decodeURIComponent(raw);
    if (!url.hostname || url.username || url.password || redactAISecret(decoded, key) !== decoded
      || redactAISecret(baseUrl, key) !== baseUrl) throw new Error(invalid);
    if (url.pathname.replace(/\/+$/u, '').endsWith('/chat/completions')) {
      throw new Error('请填写服务的 Base URL，应用会自动拼接 /chat/completions。');
    }
    return Object.freeze({ provider, baseUrl });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('请填写')) throw error;
    throw new Error(invalid);
  }
}

export function aiEndpointScope(endpoint: AIEndpoint): string {
  return endpoint.provider === 'deepseek' ? '' : `${endpoint.provider}:${endpoint.baseUrl}`;
}

export function aiRecipient(endpoint: AIEndpoint): string {
  return endpoint.provider === 'custom' ? endpoint.baseUrl : AI_PROVIDER_LABELS[endpoint.provider];
}

/** 自定义地址只用于显示接收方和寻址，不进入训练消息或对话记录。 */
export function redactAIEndpoint(text: string, endpoint: AIEndpoint): string {
  if (endpoint.provider !== 'custom') return text;
  const { hostname } = new URL(endpoint.baseUrl);
  const escaped = hostname.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return text.replaceAll(endpoint.baseUrl, '［服务地址已隐藏］')
    .replace(new RegExp(escaped, 'giu'), '［服务地址已隐藏］');
}
