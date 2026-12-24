import AsyncStorage from '@react-native-async-storage/async-storage';
import { aiCredential } from '@/services/ai-credential';
import { aiEndpoint, aiEndpointScope, DEEPSEEK_ENDPOINT, redactAIEndpoint, type AIEndpoint, type AIProvider } from './ai-endpoint';
import { redactAISecret } from './ai-secret';
import { AI_REQUEST_SCENARIOS, type AIConsentDecisions, type AIRequestScenario } from '@/types/ai';

export const AI_CONNECTION_STORAGE_KEY = 'kinetic-atlas.ai-connection.v1';

interface Connection {
  readonly endpoint: AIEndpoint;
  readonly model: string;
  readonly consent: Readonly<AIConsentDecisions>;
}

interface ConnectionSnapshot {
  readonly connection: Connection | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'saving' | 'authorizing' | 'error';
  readonly revision: number;
  readonly error: string | null;
}

function modelId(model: string, endpoint: AIEndpoint, key = ''): string {
  if (endpoint.provider === 'deepseek') return '';
  const value = model.trim();
  if (!value || value.length > 256 || /[\s\p{Cc}]/u.test(value) || redactAISecret(value, key) !== value || redactAIEndpoint(value, endpoint) !== value) {
    throw new Error('请填写服务商提供的聊天模型 ID。');
  }
  return value;
}

function readConnection(raw: string | null): Connection | null {
  if (raw === null) return null;
  const record = JSON.parse(raw) as { provider: AIProvider; baseUrl: string; model: string; consent: AIConsentDecisions };
  const endpoint = aiEndpoint(record.provider, record.baseUrl);
  const model = modelId(record.model, endpoint);
  const consent: AIConsentDecisions = {};
  for (const scene of AI_REQUEST_SCENARIOS) {
    const value = record.consent?.[scene];
    if (typeof value === 'boolean') consent[scene] = value;
  }
  return Object.freeze({ endpoint, model, consent: Object.freeze(consent) });
}

/** 配置只写入设备专用键，凭据仍由原生保险库或当前网页持有。 */
export function createAIConnection(
  storage: Pick<typeof AsyncStorage, 'getItem' | 'setItem'>,
  credential: Pick<typeof aiCredential, 'readKey' | 'getSnapshot' | 'restore' | 'clear'>,
) {
  let snapshot: ConnectionSnapshot = Object.freeze({ connection: null, status: 'idle', revision: 0, error: null });
  let reading: Promise<boolean> | undefined;
  const listeners = new Set<() => void>();

  function publish(patch: Partial<ConnectionSnapshot>) {
    snapshot = Object.freeze({ ...snapshot, ...patch });
    for (const listener of listeners) listener();
  }

  function load(): Promise<boolean> {
    if (reading) return reading;
    if (snapshot.status !== 'idle' && snapshot.status !== 'error') return Promise.resolve(snapshot.status === 'ready');
    const revision = snapshot.revision + 1;
    publish({ status: 'loading', revision, error: null });
    reading = (async () => {
      try {
        const connection = readConnection(await storage.getItem(AI_CONNECTION_STORAGE_KEY));
        publish({ connection, status: 'ready' });
        return true;
      } catch {
        publish({ status: 'error', error: '无法读取本机 AI 服务设置，请重试。' });
        return false;
      } finally {
        reading = undefined;
      }
    })();
    return reading;
  }

  async function restoreCredential(legacy = '') {
    if (!await load() || snapshot.status !== 'ready') return false;
    const { connection } = snapshot;
    return credential.restore(connection ? '' : legacy, aiEndpointScope(connection?.endpoint ?? DEEPSEEK_ENDPOINT));
  }

  async function write({ endpoint, model, consent }: Connection) {
    const value = JSON.stringify({ ...endpoint, model, consent });
    await storage.setItem(AI_CONNECTION_STORAGE_KEY, value);
    if (await storage.getItem(AI_CONNECTION_STORAGE_KEY) !== value) throw new Error('本机 AI 服务设置核验失败');
  }

  async function save(provider: AIProvider, baseUrl: string, modelInput: string) {
    if (snapshot.status !== 'ready') return false;
    const { connection, revision } = snapshot;
    const key = credential.readKey();
    let endpoint: AIEndpoint;
    let model: string;
    try {
      endpoint = aiEndpoint(provider, baseUrl, key);
      model = modelId(modelInput, endpoint, key);
    } catch (error) {
      publish({ error: error instanceof Error ? error.message : '请检查服务设置。' });
      return false;
    }
    const changedEndpoint = aiEndpointScope(connection?.endpoint ?? DEEPSEEK_ENDPOINT) !== aiEndpointScope(endpoint);
    if (!changedEndpoint && model === (connection?.model ?? '')) {
      if (snapshot.error) publish({ error: null });
      return true;
    }
    const next = Object.freeze({ endpoint, model, consent: changedEndpoint ? Object.freeze({}) : Object.freeze({ ...connection?.consent }) });
    publish({ status: 'saving', revision: revision + 1, error: null });
    try {
      if (changedEndpoint && !await credential.clear()) {
        publish({ status: 'ready', error: '旧凭据尚未核实清除。请重试清除，再保存服务设置。' });
        return false;
      }
      await write(next);
      publish({ connection: next, status: 'ready' });
      return true;
    } catch {
      publish({ status: 'error', error: '无法核验本机 AI 服务设置，请重新读取。' });
      return false;
    }
  }

  async function setConsent(scenario: AIRequestScenario, accepted: boolean) {
    const { connection, status } = snapshot;
    if (!connection || status !== 'ready') return false;
    if (connection.consent[scenario] === accepted) return true;
    const next = Object.freeze({ ...connection, consent: Object.freeze({ ...connection.consent, [scenario]: accepted }) });
    publish({ status: 'authorizing', error: null, ...(!accepted ? { connection: next } : {}) });
    try {
      await write(next);
      publish({ connection: next, status: 'ready' });
      return true;
    } catch {
      publish({ status: 'error', revision: snapshot.revision + 1, error: '无法核验本机 AI 场景授权，请重新读取。' });
      return false;
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load, restoreCredential, save, setConsent,
  };
}

export const aiConnection = createAIConnection(AsyncStorage, aiCredential);
