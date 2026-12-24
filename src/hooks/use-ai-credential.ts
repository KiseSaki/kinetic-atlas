import { useSyncExternalStore } from 'react';
import { aiConnection } from '@/services/ai-connection';
import { aiCredential } from '@/services/ai-credential';
import { aiEndpointScope, DEEPSEEK_ENDPOINT, redactAIEndpoint } from '@/services/ai-endpoint';
import { redactAISecret } from '@/services/ai-secret';
import { createAISettingsChecks } from '@/services/ai-settings-checks';
import { useUserStore } from '@/stores/user-store';
import type { AIRequestScenario } from '@/types/ai';

export function useAIConnection() {
  return useSyncExternalStore(aiConnection.subscribe, aiConnection.getSnapshot, aiConnection.getSnapshot);
}

export function subscribeAIAccess(listener: () => void) {
  const stopConnection = aiConnection.subscribe(listener);
  const stopCredential = aiCredential.subscribe(listener);
  return () => { stopConnection(); stopCredential(); };
}

export function useAICredential() {
  const connection = useAIConnection();
  const credential = useSyncExternalStore(aiCredential.subscribe, aiCredential.getSnapshot, aiCredential.getSnapshot);
  return { ...credential, revision: credential.revision + connection.revision,
    available: (connection.status === 'ready' || connection.status === 'authorizing')
      && Boolean(aiCredential.readFor(aiEndpointScope(connection.connection?.endpoint ?? DEEPSEEK_ENDPOINT))) };
}

export function redactCurrentAISecret(text: string) {
  const endpoint = aiConnection.getSnapshot().connection?.endpoint ?? DEEPSEEK_ENDPOINT;
  return redactAIEndpoint(redactAISecret(text, aiCredential.readKey()), endpoint);
}

type Settings = ReturnType<typeof useUserStore.getState>['aiSettings'];
type Connection = NonNullable<ReturnType<typeof aiConnection.getSnapshot>['connection']>;
const currentSettings = new WeakMap<Settings, WeakMap<Connection, Settings>>();

/** 返回可用于 UI 判断的稳定快照，密钥和端点地址仅交给请求层。 */
export function currentAISettings(origin = useUserStore.getState().aiSettings) {
  const { connection } = aiConnection.getSnapshot();
  if (!connection) return origin;
  const byConnection = currentSettings.get(origin) ?? new WeakMap<Connection, Settings>();
  const prior = byConnection.get(connection);
  if (prior) return prior;
  const effective = { ...origin, sceneConsent: connection.consent,
    selectedModelId: connection.endpoint.provider === 'deepseek' ? origin.selectedModelId : connection.model };
  byConnection.set(connection, effective);
  currentSettings.set(origin, byConnection);
  return effective;
}

export function useActiveAISettings() {
  const origin = useUserStore((state) => state.aiSettings);
  useAIConnection();
  return currentAISettings(origin);
}

export async function setCurrentAIScenarioConsent(scenario: AIRequestScenario, accepted: boolean) {
  const { status, connection } = aiConnection.getSnapshot();
  if (status !== 'ready') return false;
  if (connection) return aiConnection.setConsent(scenario, accepted);
  useUserStore.getState().setAIScenarioConsent(scenario, accepted);
  return true;
}

/** 仅用于签发预览和发送前校验，不交给页面、状态写入或序列化。 */
export function currentAIRequestSettings() {
  const origin = currentAISettings();
  const { connection, revision, status } = aiConnection.getSnapshot();
  const endpoint = connection?.endpoint ?? DEEPSEEK_ENDPOINT;
  return { ...origin, origin, endpoint, credentialRevision: aiCredential.getSnapshot().revision + revision,
    apiKey: status === 'ready' || status === 'authorizing' ? aiCredential.readFor(aiEndpointScope(endpoint)) : '' };
}

export function createCredentialChecks() {
  return createAISettingsChecks(currentAIRequestSettings);
}
