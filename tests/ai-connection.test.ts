import { describe, expect, it, vi } from 'vitest';
import { AI_CONNECTION_STORAGE_KEY, createAIConnection } from '@/services/ai-connection';
import { createAICredential } from '@/services/ai-credential-shared';
import { aiEndpoint, aiEndpointScope, DEEPSEEK_ENDPOINT, OPENAI_ENDPOINT } from '@/services/ai-endpoint';
import { buildAIContext, prepareAIRequest, sendAIRequest, type AIFetchLike } from '@/services/ai-service';
import { createAISettingsChecks } from '@/services/ai-settings-checks';
import { defaultProfile } from '@/stores/user-persistence';
import { defaultAISettings } from '@/types/ai';
import { createNativeAICredential } from '../src/services/ai-credential';

const key = 'fixture-local-bearer';
const custom = aiEndpoint('custom', 'https://training-gateway.invalid/tenant/v1/');
const data = { scenario: 'chat', context: buildAIContext(defaultProfile, null, [], []), message: '如何安排训练？' } as const;
const settings = { ...defaultAISettings, apiKey: key, selectedModelId: 'example-chat', sceneConsent: { chat: true } };

function response(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
}

describe('OpenAI 兼容接入', () => {
  it.each(['http://api.example.com/v1', 'https://name:secret@api.example.com/v1', 'https://api.example.com/v1?key=123',
    'https://api.example.com/v1#key', 'https:\\other.invalid', 'https://api.example.com/v1/chat/completions'])('拒绝无效 Base URL %s', (value) => {
    expect(() => aiEndpoint('custom', value)).toThrow();
  });

  it.each([OPENAI_ENDPOINT, custom])('按预览向 $provider 发送基础聊天字段和该地址绑定的 Key', async (endpoint) => {
    const configured = { ...settings, endpoint };
    const preview = prepareAIRequest(data, configured);
    const fetchImpl = vi.fn<AIFetchLike>(async () => response('先安排动作，再安排组数。'));
    await expect(sendAIRequest(preview, { getSettings: () => configured }, { fetchImpl }))
      .resolves.toEqual({ scenario: 'chat', text: '先安排动作，再安排组数。' });
    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`${endpoint.baseUrl}/chat/completions`);
    expect(options).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: `Bearer ${key}` } });
    expect(JSON.parse(options?.body as string)).toEqual({ model: configured.selectedModelId, messages: preview.messages });
    expect(preview.recipient).toBe(endpoint.provider === 'openai' ? 'OpenAI' : 'https://training-gateway.invalid/tenant/v1');
  });

  it('模型测试只发问候，兼容服务不发目录请求，模型答复会隐藏自定义地址', async () => {
    const configured = { ...settings, endpoint: custom, credentialRevision: 1 };
    const checks = createAISettingsChecks(() => configured);
    const network = vi.fn<AIFetchLike>(async () => response('https://training-gateway.invalid/tenant/v1'));
    const status = vi.fn();
    await checks.run('models', status, network);
    expect(network).not.toHaveBeenCalled();
    await checks.run('test', status, network);
    expect(status).toHaveBeenLastCalledWith({ status: 'connected' });
    expect(JSON.parse(network.mock.calls[0]![1]?.body as string)).toEqual({ model: configured.selectedModelId, messages: [{ role: 'user', content: '你好' }] });
    const preview = prepareAIRequest({ ...data, message: `服务 ${custom.baseUrl} 与 ${key}` }, configured);
    expect(JSON.stringify(preview.messages)).not.toContain('training-gateway.invalid');
    expect(JSON.stringify(preview.messages)).not.toContain(key);
    await expect(sendAIRequest(preview, { getSettings: () => configured }, { fetchImpl: network }))
      .resolves.toEqual({ scenario: 'chat', text: '［服务地址已隐藏］' });
  });

  it('兼容端点切换时旧预览无法发送，已出发的迟到答复也失效', async () => {
    let configured = { ...settings, endpoint: custom, credentialRevision: 1 };
    const listeners = new Set<() => void>();
    const authority = { getSettings: () => configured, subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    } };
    const unsent = prepareAIRequest(data, configured);
    const sent = prepareAIRequest(data, configured);
    let finish: (value: Response) => void = () => {};
    const fetchImpl = vi.fn<AIFetchLike>(() => new Promise((resolve) => { finish = resolve; }));
    const pending = sendAIRequest(sent, authority, { fetchImpl });
    configured = { ...configured, endpoint: OPENAI_ENDPOINT, credentialRevision: 2 };
    for (const notify of listeners) notify();
    finish(response('迟到答复'));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(sendAIRequest(unsent, authority, { fetchImpl })).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('设备配置只保存接收方、模型与本机选择，更换接收方先清空 Key 和授权', async () => {
    const storage = new Map<string, string>();
    const device = { getItem: async (id: string) => storage.get(id) ?? null,
      setItem: async (id: string, value: string) => { storage.set(id, value); } };
    const credential = createAICredential();
    const service = createAIConnection(device, credential);
    expect(await service.restoreCredential(key)).toBe(true);
    expect(credential.readFor(aiEndpointScope(DEEPSEEK_ENDPOINT))).toBe(key);
    expect(await service.save('custom', custom.baseUrl, 'example-chat')).toBe(true);
    expect(credential.readKey()).toBe('');
    expect(storage.get(AI_CONNECTION_STORAGE_KEY)).not.toContain(key);
    expect(await service.setConsent('chat', true)).toBe(true);
    expect(await credential.save(key, aiEndpointScope(custom))).toBe(true);
    expect(await service.save('custom', custom.baseUrl, 'example-chat-next')).toBe(true);
    expect(credential.readFor(aiEndpointScope(custom))).toBe(key);
    expect(service.getSnapshot().connection?.consent.chat).toBe(true);
    const newPage = createAICredential();
    const restarted = createAIConnection(device, newPage);
    await restarted.restoreCredential();
    expect(restarted.getSnapshot().connection).toEqual(service.getSnapshot().connection);
    expect(newPage.readKey()).toBe('');
    expect(await service.save('openai', '', 'example-chat')).toBe(true);
    expect(service.getSnapshot().connection?.consent).toEqual({});
    expect(credential.readFor(aiEndpointScope(OPENAI_ENDPOINT))).toBe('');
    expect(await service.save('deepseek', '', '')).toBe(true);
    expect(await service.restoreCredential(key)).toBe(true);
    expect(service.getSnapshot().connection?.consent).toEqual({});
    expect(credential.readKey()).toBe('');
  });

  it('原生保险库即使遇到不匹配的本机设置也不会把旧密钥交给其他地址', async () => {
    let binding: string | null = null;
    let secret: string | null = null;
    const storage = {
      newId: () => 'fixture-id', readBinding: async () => binding,
      writeBinding: async (value: string) => { binding = value; }, readSecret: async () => secret,
      writeSecret: async (value: string) => { secret = value; }, deleteSecret: async () => { secret = null; },
    };
    const credential = createNativeAICredential(storage);
    await credential.save(key, aiEndpointScope(custom));
    expect(binding).not.toContain(key);
    for (const endpoint of [DEEPSEEK_ENDPOINT, OPENAI_ENDPOINT, aiEndpoint('custom', `${custom.baseUrl}/other`)]) {
      const restarted = createNativeAICredential(storage);
      await restarted.restore('', aiEndpointScope(endpoint));
      expect(restarted.readKey()).toBe('');
    }
    const restarted = createNativeAICredential(storage);
    await restarted.restore('', aiEndpointScope(custom));
    expect(restarted.readFor(aiEndpointScope(custom))).toBe(key);
  });
});
