import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiCredential } from '@/services/ai-credential';
import { buildAIContext, prepareAIRequest, sendAIRequest, type AIFetchLike } from '@/services/ai-service';
import { exportBackup, parseBackup } from '@/services/backup-service';
import type { FetchLike } from '@/services/sync-service';
import { migratePersistedState, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { AISettings, ChatSession } from '@/types/ai';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';
import { makeLocalAdjustment } from './fixtures/training-adjustment';

const storage = new Map<string, string>();
let failedWrite = '';
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: async () => [...storage.keys()],
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (key === failedWrite) throw new Error('模拟写入中断');
      storage.set(key, value);
    },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));

const mainKey = 'kinetic-atlas-user-v1';
const localApiKey = 'fixture-local-secret';
const remoteApiKey = 'fixture-remote-secret';
const now = '2026-03-09T12:00:00.000Z';
const config = { baseUrl: 'https://example.invalid/dav/', username: 'fixture', password: 'fixture' };
const remoteSettings: AISettings = {
  apiKey: remoteApiKey, consentAccepted: true, sceneConsent: { chat: true, plan: true, analysis: true },
  enabled: true, selectedModelId: 'deepseek-v4-pro',
};

function historyWithKey(apiKey: string): ChatSession[] {
  const content = `假凭据 ${apiKey} 带入聊天`;
  return [{
    id: 'chat-1', title: content.slice(0, 20), createdAt: now, updatedAt: now,
    messages: [{ id: 'message-1', role: 'user', content, timestamp: now }],
  }];
}

function fixture(overrides: Partial<PersistedUserState> = {}): PersistedUserState {
  return { ...migratePersistedState({}), workoutLogs: [makePartialWorkoutLog()], ...overrides };
}

function current() {
  return useUserStore.getState();
}

async function restoreLocal(state: PersistedUserState, version = USER_STATE_VERSION) {
  storage.set(mainKey, JSON.stringify({ version, state }));
  await useUserStore.persist.rehydrate();
}

function remoteFile() {
  return JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion: USER_STATE_VERSION, exportedAt: now,
    data: fixture({ aiSettings: remoteSettings, chatSessions: historyWithKey(remoteApiKey) }),
  });
}

beforeEach(() => {
  storage.clear();
  failedWrite = '';
  aiCredential.deactivate();
});

describe('AI 设备授权与 v28 凭据分离', () => {
  it('v23 同机旧值只在 Web 本次可用，显式场景选择可重启恢复，预览正文不写盘', async () => {
    const legacy = { apiKey: localApiKey, consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-flash' };
    await restoreLocal(fixture({ aiSettings: legacy, chatSessions: historyWithKey(localApiKey) }), 23);
    expect(current().aiSettings).toEqual({ ...legacy, apiKey: '' });
    expect(aiCredential.readKey()).toBe(localApiKey);
    expect(current().aiSettings.sceneConsent).toBeUndefined();
    const recovered = storage.get(`${mainKey}-before-v${USER_STATE_VERSION}`)!;
    expect(JSON.parse(recovered)).toMatchObject({ version: 23, state: { aiSettings: { apiKey: '', consentAccepted: true } } });
    expect(recovered).not.toContain(localApiKey);
    expect(current().chatSessions[0]!.title).toContain('凭据已隐藏');

    current().setAIScenarioConsent('chat', true);
    current().setAIScenarioConsent('analysis', false);
    const context = buildAIContext(current().profile, null, current().workoutLogs, []);
    const unsent = '合成的未发送训练预览';
    prepareAIRequest({ scenario: 'chat', context, message: unsent }, current().aiSettings);
    await useUserStore.persist.rehydrate();
    expect(current().aiSettings).toMatchObject({ apiKey: '', sceneConsent: { chat: true, analysis: false } });
    expect(aiCredential.readKey()).toBe(localApiKey);
    expect(current().aiSettings.sceneConsent?.plan).toBeUndefined();
    const local = storage.get(mainKey)!;
    expect(JSON.parse(local).version).toBe(USER_STATE_VERSION);
    expect(local).not.toContain(unsent);
    expect(local).not.toContain(localApiKey);
    vi.resetModules();
    const cold = await import('@/stores/user-store');
    const web = await import('@/services/ai-credential');
    await cold.useUserStore.persist.rehydrate();
    expect(web.aiCredential.readKey()).toBe('');
    expect(cold.useUserStore.getState().aiSettings).toEqual(current().aiSettings);
  });

  it('新设备导入不授予权限，覆盖保留本机 Key、场景决定与关闭的总开关', async () => {
    await restoreLocal(fixture());
    await current().importBackup(remoteFile());
    expect(current().aiSettings).toEqual({ apiKey: '', consentAccepted: false, enabled: true, selectedModelId: remoteSettings.selectedModelId });
    expect(JSON.stringify(current().chatSessions)).not.toContain(remoteApiKey);
    expect(aiCredential.readKey()).toBe('');

    const local: AISettings = { apiKey: localApiKey, consentAccepted: true, sceneConsent: { chat: true, plan: false }, enabled: false, selectedModelId: 'deepseek-v4-flash' };
    await restoreLocal(fixture({ aiSettings: local }));
    expect(aiCredential.readKey()).toBe('');
    await aiCredential.save(localApiKey);
    await current().importBackup(remoteFile());
    expect(current().aiSettings).toEqual({ ...local, apiKey: '', selectedModelId: remoteSettings.selectedModelId });
    expect(aiCredential.readKey()).toBe(localApiKey);

    const sessionId = current().createChatSession();
    await current().addChatMessage(sessionId, 'user', `仅测试 ${localApiKey}`);
    const exported = current().createBackup();
    const parsed = parseBackup(exported);
    expect(JSON.parse(exported).data.aiSettings).toEqual({ apiKey: '', consentAccepted: false, enabled: false, selectedModelId: remoteSettings.selectedModelId });
    expect(exported).not.toContain(localApiKey);
    expect(JSON.stringify(parsed.data.chatSessions)).not.toContain(remoteApiKey);
  });

  it('本机恢复、模型设置和导入都禁止用 Key 作为所选模型', async () => {
    await restoreLocal(fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey, selectedModelId: localApiKey } }), 23);
    expect(current().aiSettings).toMatchObject({ apiKey: '', selectedModelId: 'deepseek-v4-flash' });
    expect(aiCredential.readKey()).toBe(localApiKey);
    await current().updateAISettings({ selectedModelId: 'deepseek-v4-pro' });
    await current().updateAISettings({ selectedModelId: localApiKey });
    expect(current().aiSettings.selectedModelId).toBe('deepseek-v4-pro');

    const incoming = JSON.parse(remoteFile());
    incoming.data.aiSettings.selectedModelId = localApiKey;
    await current().importBackup(JSON.stringify(incoming));
    await useUserStore.persist.rehydrate();
    expect(current().aiSettings).toMatchObject({ apiKey: '', selectedModelId: 'deepseek-v4-pro' });
    expect(aiCredential.readKey()).toBe(localApiKey);
  });

  it('保存新凭据也清理已有模型名和聊天标题，切换后旧值不会重新进入磁盘或备份', async () => {
    await restoreLocal(fixture({ chatSessions: historyWithKey(localApiKey),
      aiSettings: { ...remoteSettings, apiKey: '', selectedModelId: localApiKey } }));
    expect(current().aiSettings.selectedModelId).toBe(localApiKey);
    expect(await aiCredential.save(localApiKey)).toBe(true);
    expect(current().chatSessions[0]!.title).toContain('凭据已隐藏');
    expect(current().aiSettings.selectedModelId).toBe('deepseek-v4-flash');
    expect(await aiCredential.save(remoteApiKey)).toBe(true);
    await current().addChatMessage('chat-1', 'assistant', '模拟消息 ' + remoteApiKey);
    for (const value of [storage.get(mainKey)!, current().createBackup()]) {
      expect(value).not.toContain(localApiKey);
      expect(value).not.toContain(remoteApiKey);
    }
  });

  it('模拟远端同意，两种读取路径和重复同步仍无法代替本机授权', async () => {
    const local: AISettings = { apiKey: localApiKey, consentAccepted: true, sceneConsent: { analysis: false }, enabled: true, selectedModelId: 'deepseek-v4-flash' };
    await restoreLocal(fixture({ aiSettings: local }), 27);
    let remote = remoteFile();
    const dav: FetchLike = async (_url, request) => {
      if (request.method === 'PUT') remote = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => remote };
    };
    await current().mergeRemoteBackup(config, dav);
    await current().mergeRemoteBackup(config, dav);
    expect(current().aiSettings).toEqual({ ...local, apiKey: '' });
    expect(aiCredential.readKey()).toBe(localApiKey);
    expect(parseBackup(remote).data.aiSettings).not.toHaveProperty('sceneConsent');
    expect(remote).not.toContain(localApiKey);
    expect(remote).not.toContain(remoteApiKey);

    const requestFetch = vi.fn<AIFetchLike>();
    const context = buildAIContext(current().profile, null, current().workoutLogs, []);
    const authority = { getSettings: () => current().aiSettings };
    const adjustment = makeLocalAdjustment();
    for (const input of [{ scenario: 'chat', context, message: '合成问答' }, { scenario: 'plan', context, adjustment }, { scenario: 'analysis', context }] as const) {
      const preview = prepareAIRequest(input, current().aiSettings);
      await expect(sendAIRequest(preview, authority, { fetchImpl: requestFetch })).rejects.toThrow('本机授权');
    }
    expect(requestFetch).not.toHaveBeenCalled();
  });

  it('异常场景值不会获得效力，撤回全部决定可跨重启保留', async () => {
    const raw = fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey } });
    const malformed = { ...raw, aiSettings: { ...raw.aiSettings, sceneConsent: { chat: 'true', plan: true, analysis: false, unknown: true } } };
    storage.set(mainKey, JSON.stringify({ version: USER_STATE_VERSION, state: malformed }));
    await useUserStore.persist.rehydrate();
    expect(current().aiSettings.sceneConsent).toEqual({ plan: true, analysis: false });
    current().setAIConsent(false);
    await useUserStore.persist.rehydrate();
    expect(current().aiSettings).toMatchObject({ consentAccepted: false, apiKey: '' });
    expect(aiCredential.readKey()).toBe('');
    expect(storage.get(mainKey)).not.toContain(localApiKey);
    expect(current().aiSettings.sceneConsent).toBeUndefined();
    expect(parseBackup(exportBackup(fixture({ aiSettings: remoteSettings }), now)).data.aiSettings).not.toHaveProperty('sceneConsent');
  });

  it('旧副本按各自凭据和旧主值一起清理，保留训练原结构、损坏原文和其他应用数据', async () => {
    const before = fixture();
    const copies = [19, 24, 27].map((version) => {
      const own = 'fixture-copy-key-' + version;
      const key = mainKey + '-before-v' + version;
      const state = { ...before, aiSettings: { ...remoteSettings, apiKey: own, selectedModelId: localApiKey },
        chatSessions: historyWithKey(own + ' ' + localApiKey), legacyField: 42 };
      storage.set(key, JSON.stringify({ version: version - 1, state }));
      return { key, own, version: version - 1 };
    });
    const malformed = mainKey + '-before-v22';
    const future = mainKey + '-before-v99';
    const other = 'other-app-before-v21';
    const untouched = JSON.stringify({ version: 99, state: { aiSettings: remoteSettings } });
    storage.set(malformed, '{不完整');
    storage.set(future, untouched);
    storage.set(other, untouched);
    await restoreLocal(fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey } }), 27);
    expect(aiCredential.readKey()).toBe(localApiKey);
    for (const { key, own, version } of copies) {
      const cleaned = storage.get(key)!;
      expect(cleaned).not.toContain(own);
      expect(cleaned).not.toContain(localApiKey);
      expect(JSON.parse(cleaned)).toMatchObject({ version, state: { legacyField: 42, activeWorkout: before.activeWorkout,
        workoutLogs: before.workoutLogs, workoutLogRevisions: before.workoutLogRevisions, aiSettings: { apiKey: '', sceneConsent: remoteSettings.sceneConsent } } });
      expect(JSON.parse(cleaned).state.chatSessions[0].title).toContain('凭据已隐藏');
    }
    expect(storage.get(malformed)).toBe('{不完整');
    expect(storage.get(future)).toBe(untouched);
    expect(storage.get(other)).toBe(untouched);
    expect(current().credentialCleanupError).toContain('未完成');
    expect(current().persistenceError).toBeNull();
    await current().retryCredentialCleanup();
    expect(current().credentialCleanupError).toContain('未完成');
    storage.delete(malformed);
    storage.delete(future);
    await current().retryCredentialCleanup();
    expect(current().credentialCleanupError).toBeNull();
  });

  it.each([undefined, {}, ['不可识别的消息']])('无法可靠清理的聊天结构保持原文，阻止载入或导出 · %#', async (messages) => {
    const key = mainKey + '-before-v16';
    const state = { ...fixture({ aiSettings: remoteSettings }), chatSessions: [{ title: remoteApiKey, messages }] };
    const raw = JSON.stringify({ version: 15, state });
    storage.set(key, raw);
    await restoreLocal(fixture());
    expect(current().credentialCleanupError).toContain('未完成');
    expect(storage.get(key)).toBe(raw);
    expect(() => parseBackup(JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion: 15, data: state }))).toThrow('chatSessions');
    storage.set(mainKey, raw);
    await useUserStore.persist.rehydrate();
    expect(current().persistenceError).toContain('chatSessions');
    expect(storage.get(mainKey)).toBe(raw);
    expect(aiCredential.readKey()).toBe('');
  });

  it.each([mainKey + '-before-v25', mainKey + '-before-v' + USER_STATE_VERSION, mainKey])('迁移写入中断不覆盖旧主值，重试前不允许激活或写入 · %s', async (name) => {
    const legacy = fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey } });
    const raw = JSON.stringify({ version: 27, state: legacy });
    storage.set(mainKey + '-before-v25', JSON.stringify({ version: 24, state: fixture({ aiSettings: remoteSettings }) }));
    failedWrite = name;
    await restoreLocal(legacy, 27);
    expect(useUserStore.persist.hasHydrated()).toBe(false);
    expect(aiCredential.readKey()).toBe('');
    expect(current().persistenceError).toBeTruthy();
    await expect(useUserStore.setState({ favorites: ['0662'] })).rejects.toThrow('恢复');
    expect(storage.get(mainKey)).toBe(raw);
    failedWrite = '';
    await useUserStore.persist.rehydrate();
    expect(aiCredential.readKey()).toBe(localApiKey);
    expect(current().persistenceError).toBeNull();
    expect(current().workoutLogs).toEqual(legacy.workoutLogs);
    for (const value of storage.values()) {
      expect(value).not.toContain(localApiKey);
      expect(value).not.toContain(remoteApiKey);
    }
  });

  it('v28 旧主记录夹带凭据也不能激活，删除依据只保留 ID 且授权不随旧文件改变', async () => {
    const state = fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey, sceneConsent: { chat: false } },
      chatSessions: historyWithKey(localApiKey) });
    delete state.chatSessionDeletions;
    await restoreLocal(state, 28);
    expect(aiCredential.readKey()).toBe('');
    expect(current().chatSessionDeletions).toEqual([]);
    expect(storage.get(mainKey)).not.toContain(localApiKey);
    expect(await current().deleteChatSession('chat-1')).toEqual({ status: 'deleted', count: 1 });
    const imported = await current().importBackup(remoteFile());
    expect(imported).toMatchObject({ chatSessions: 0, chatSessionDeletions: 1 });
    await useUserStore.persist.rehydrate();
    expect(current().chatSessions).toEqual([]);
    expect(current().chatSessionDeletions).toEqual(['chat-1']);
    expect(current().aiSettings.sceneConsent).toEqual({ chat: false });
    expect(current().createBackup()).not.toMatch(/假凭据|fixture-local-secret|fixture-remote-secret|带入聊天/);
    expect(aiCredential.readKey()).toBe('');
  });

  it('损坏的主记录不能触发旧值迁移，凭据模块不可用时仍可保存训练', async () => {
    const restore = vi.spyOn(aiCredential, 'restore');
    try {
      const legacy = fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey } });
      storage.set(mainKey, JSON.stringify({ version: 27, state: { ...legacy, workoutLogs: '损坏' } }));
      await useUserStore.persist.rehydrate();
      expect(restore).not.toHaveBeenCalled();
      expect(aiCredential.readKey()).toBe('');
      restore.mockResolvedValueOnce(false);
      await restoreLocal(legacy, 27);
      expect(current().persistenceError).toBeNull();
      expect(aiCredential.readKey()).toBe('');
      expect(current().startFreeWorkout().status).toBe('started');
      await useUserStore.persist.rehydrate();
      expect(current().activeWorkout?.source).toBe('free');
      expect(storage.get(mainKey)).not.toContain(localApiKey);
    } finally { restore.mockRestore(); }
  });

  it('清除可重复执行，旧文件导入、模拟远端、恢复副本及重启都不能重新激活', async () => {
    await restoreLocal(fixture({ aiSettings: { ...remoteSettings, apiKey: localApiKey } }), 27);
    expect(aiCredential.readKey()).toBe(localApiKey);
    expect(await aiCredential.clear()).toBe(true);
    expect(await aiCredential.clear()).toBe(true);
    const legacy = JSON.parse(remoteFile());
    await current().importBackup(JSON.stringify({ ...legacy, stateVersion: 23 }));
    let raw = remoteFile();
    await current().mergeRemoteBackup(config, async (_url, request) => {
      if (request.method === 'PUT') raw = request.body!;
      return { status: 200, headers: { get: (name) => name === 'ETag' ? '"fixture-v1"' : null }, text: async () => raw };
    });
    await useUserStore.persist.rehydrate();
    expect(aiCredential.readKey()).toBe('');
    expect(storage.get(mainKey)).not.toContain(remoteApiKey);
    expect(current().aiSettings.selectedModelId).toBe(remoteSettings.selectedModelId);
    expect(current().workoutLogs).toHaveLength(1);
  });
});
