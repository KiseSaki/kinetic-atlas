import { listDeepSeekModels, testAIConnection, type AIFetchLike } from '@/services/deepseek-transport';
import { aiEndpointScope, DEEPSEEK_ENDPOINT, type AIEndpoint } from '@/services/ai-endpoint';
import { DEFAULT_DEEPSEEK_MODEL, type DeepSeekModelInfo } from '@/types/ai';

type CheckKind = 'test' | 'models';
type CheckResult =
  | { status: 'loading'; kind: CheckKind }
  | { status: 'connected' }
  | { status: 'listed'; models: DeepSeekModelInfo[]; fallback?: string }
  | { status: 'failed'; kind: CheckKind; message: string };

/** 目录与探测共用一个当前请求。取消先摘掉身份，旧回调不能结束新请求。 */
export function createAISettingsChecks(read: () => { apiKey: string; credentialRevision: number; selectedModelId: string; endpoint?: AIEndpoint }) {
  let active: AbortController | undefined;
  function cancel() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }
  async function run(kind: CheckKind, publish: (result: CheckResult) => void, fetchImpl?: AIFetchLike) {
    cancel();
    const { apiKey, credentialRevision, selectedModelId, endpoint = DEEPSEEK_ENDPOINT } = read();
    if (kind === 'models' && endpoint.provider !== 'deepseek') return;
    if (!apiKey) {
      publish({ status: 'failed', kind, message: '请先保存本机凭据。' });
      return;
    }
    const request = new AbortController();
    active = request;
    const current = () => {
      if (active !== request) return false;
      const latest = read();
      return latest.credentialRevision === credentialRevision && latest.selectedModelId === selectedModelId && latest.apiKey === apiKey
        && aiEndpointScope(latest.endpoint ?? DEEPSEEK_ENDPOINT) === aiEndpointScope(endpoint);
    };
    publish({ status: 'loading', kind });
    try {
      if (kind === 'test') {
        await testAIConnection(apiKey, selectedModelId, fetchImpl, request.signal, endpoint);
        if (current()) publish({ status: 'connected' });
      } else {
        const models = await listDeepSeekModels(apiKey, fetchImpl, request.signal);
        if (!current()) return;
        const fallback = models.some(({ id }) => id === selectedModelId) ? undefined
          : (models.find(({ id }) => id === DEFAULT_DEEPSEEK_MODEL) ?? models[0])?.id;
        publish({ status: 'listed', models, ...(fallback ? { fallback } : {}) });
      }
    } catch (cause) {
      if (current()) publish({ status: 'failed', kind, message: cause instanceof Error ? cause.message : '请求失败，请重试。' });
    } finally {
      if (active === request) active = undefined;
    }
  }
  return { run, cancel };
}
