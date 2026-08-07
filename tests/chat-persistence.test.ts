import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import {
  mergeTopLevelFields,
  uploadBackup,
  downloadBackup,
  type FetchLike,
  type SyncConfig,
} from '@/services/sync-service';
import { defaultProfile, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { ChatSession } from '@/types/ai';

const storage = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
      storage.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      storage.delete(key);
      return Promise.resolve();
    },
  },
}));

const config: SyncConfig = { baseUrl: 'https://dav.example.com/dav/', username: 'user', password: 'pass' };

function makeState(overrides: Partial<PersistedUserState> = {}): PersistedUserState {
  return {
    favorites: [],
    recentViewed: [],
    recentSearches: [],
    compareIds: [],
    profile: { ...defaultProfile },
    plans: [],
    activePlanId: null,
    activeWorkout: null,
    workoutLogs: [],
    workoutSkips: [],
    workoutRestStartedAt: null,
    lastSyncedAt: null,
    lastRemoteModified: null,
    achievements: [],
    bodyWeightRecords: [],
    onboardingCompleted: true,
    chatSessions: [],
    aiSettings: { apiKey: '', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
    ...overrides,
  };
}

function makeChatSession(id: string, title: string, updatedAt: string, messages: { role: 'user' | 'assistant'; content: string }[] = []): ChatSession {
  const createdAt = '2026-01-01T00:00:00.000Z';
  return {
    id,
    title,
    createdAt,
    updatedAt,
    messages: messages.map((msg, index) => ({
      id: `msg-${id}-${index}`,
      role: msg.role,
      content: msg.content,
      timestamp: `2026-01-0${index + 1}T00:00:00.000Z`,
    })),
  };
}

/** 内存版 WebDAV 服务器 */
function createMemoryServer(initialJson?: string) {
  const store = new Map<string, string>();
  if (initialJson) store.set('/dav/kinetic-atlas-backup.json', initialJson);
  const fetchImpl: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === 'PUT') {
      store.set(path, init.body ?? '');
      return { status: 201, text: async () => '', headers: { get: () => null } };
    }
    if (init.method === 'GET') {
      const body = store.get(path);
      if (!body) return { status: 404, text: async () => '', headers: { get: () => null } };
      return { status: 200, text: async () => body, headers: { get: () => null } };
    }
    if (init.method === 'PROPFIND') {
      if (path.endsWith('/')) return { status: 207, text: async () => '<D:multistatus/>', headers: { get: () => null } };
      if (!store.has(path)) return { status: 404, text: async () => '', headers: { get: () => null } };
      return { status: 207, text: async () => '<D:multistatus/>', headers: { get: () => null } };
    }
    return { status: 405, text: async () => '', headers: { get: () => null } };
  };
  return { fetchImpl };
}

describe('聊天会话 store 持久化', () => {
  beforeEach(() => {
    storage.clear();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: { ...defaultProfile },
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
      workoutSkips: [],
      workoutRestStartedAt: null,
      lastSyncedAt: null,
      lastRemoteModified: null,
      achievements: [],
      bodyWeightRecords: [],
      onboardingCompleted: true,
      chatSessions: [],
      aiSettings: { apiKey: '', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
      achievementToastQueue: [],
    });
  });

  it('createChatSession 创建新会话并返回 ID', () => {
    const id = useUserStore.getState().createChatSession();
    const sessions = useUserStore.getState().chatSessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.id).toBe(id);
    expect(sessions[0]!.title).toBe('新对话');
    expect(sessions[0]!.messages).toEqual([]);
  });

  it('addChatMessage 向正确会话添加消息', () => {
    const sessionId = useUserStore.getState().createChatSession();
    useUserStore.getState().addChatMessage(sessionId, 'user', '你好');
    useUserStore.getState().addChatMessage(sessionId, 'assistant', '你好！有什么可以帮你的？');

    const session = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    expect(session!.messages).toHaveLength(2);
    expect(session!.messages[0]!.role).toBe('user');
    expect(session!.messages[0]!.content).toBe('你好');
    expect(session!.messages[1]!.role).toBe('assistant');
    expect(session!.messages[1]!.content).toBe('你好！有什么可以帮你的？');
  });

  it('第一条用户消息自动设为会话标题', () => {
    const sessionId = useUserStore.getState().createChatSession();
    useUserStore.getState().addChatMessage(sessionId, 'user', '帮我分析深蹲动作');
    const session = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    expect(session!.title).toBe('帮我分析深蹲动作');
  });

  it('标题超过 20 字符时截断', () => {
    const sessionId = useUserStore.getState().createChatSession();
    const longText = '这是一段非常长的提问内容，超过了二十个字符的限制应该被截断';
    useUserStore.getState().addChatMessage(sessionId, 'user', longText);
    const session = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    expect(session!.title).toBe(longText.slice(0, 20));
  });

  it('后续消息不修改标题', () => {
    const sessionId = useUserStore.getState().createChatSession();
    useUserStore.getState().addChatMessage(sessionId, 'user', '第一个问题');
    useUserStore.getState().addChatMessage(sessionId, 'assistant', '回答');
    useUserStore.getState().addChatMessage(sessionId, 'user', '第二个问题');
    const session = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    expect(session!.title).toBe('第一个问题');
  });

  it('assistant 消息不设标题', () => {
    const sessionId = useUserStore.getState().createChatSession();
    useUserStore.getState().addChatMessage(sessionId, 'assistant', 'AI 先开口');
    const session = useUserStore.getState().chatSessions.find((s) => s.id === sessionId);
    expect(session!.title).toBe('新对话');
  });

  it('addChatMessage 更新 updatedAt', () => {
    const sessionId = useUserStore.getState().createChatSession();
    const before = useUserStore.getState().chatSessions.find((s) => s.id === sessionId)!.updatedAt;
    // 等待时间推进
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        useUserStore.getState().addChatMessage(sessionId, 'user', 'test');
        const after = useUserStore.getState().chatSessions.find((s) => s.id === sessionId)!.updatedAt;
        expect(after >= before).toBe(true);
        resolve();
      }, 10);
    });
  });

  it('deleteChatSession 删除指定会话', () => {
    const id1 = useUserStore.getState().createChatSession();
    const id2 = useUserStore.getState().createChatSession();
    useUserStore.getState().deleteChatSession(id1);
    const sessions = useUserStore.getState().chatSessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.id).toBe(id2);
  });

  it('clearAllChatSessions 清空全部会话', () => {
    useUserStore.getState().createChatSession();
    useUserStore.getState().createChatSession();
    useUserStore.getState().createChatSession();
    useUserStore.getState().clearAllChatSessions();
    expect(useUserStore.getState().chatSessions).toEqual([]);
  });

  it('addChatMessage 不影响其他会话', () => {
    const id1 = useUserStore.getState().createChatSession();
    const id2 = useUserStore.getState().createChatSession();
    useUserStore.getState().addChatMessage(id1, 'user', '会话1消息');
    const session2 = useUserStore.getState().chatSessions.find((s) => s.id === id2);
    expect(session2!.messages).toHaveLength(0);
  });
});

describe('聊天会话 WebDAV 同步合并', () => {
  it('按 ID 合并聊天会话，同 ID 保留 updatedAt 更新的那份', () => {
    const remote = makeState({
      chatSessions: [
        makeChatSession('chat-1', '远程旧', '2026-01-01T00:00:00.000Z', [{ role: 'user', content: '远程消息' }]),
        makeChatSession('chat-2', '仅远程', '2026-01-02T00:00:00.000Z'),
      ],
    });
    const local = makeState({
      chatSessions: [
        makeChatSession('chat-1', '本地新', '2026-03-01T00:00:00.000Z', [{ role: 'user', content: '本地消息' }]),
        makeChatSession('chat-3', '仅本地', '2026-01-03T00:00:00.000Z'),
      ],
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.chatSessions.map((s) => s.id).sort()).toEqual(['chat-1', 'chat-2', 'chat-3']);
    // chat-1 的本地版本 updatedAt 更新（3月 > 1月），应保留本地
    const chat1 = merged.chatSessions.find((s) => s.id === 'chat-1')!;
    expect(chat1.title).toBe('本地新');
    expect(chat1.messages[0]!.content).toBe('本地消息');
  });

  it('远程 updatedAt 更新时保留远程版本', () => {
    const remote = makeState({
      chatSessions: [
        makeChatSession('chat-1', '远程新', '2026-05-01T00:00:00.000Z', [{ role: 'user', content: '远程消息' }]),
      ],
    });
    const local = makeState({
      chatSessions: [
        makeChatSession('chat-1', '本地旧', '2026-01-01T00:00:00.000Z', [{ role: 'user', content: '本地消息' }]),
      ],
    });
    const merged = mergeTopLevelFields(remote, local);
    const chat1 = merged.chatSessions.find((s) => s.id === 'chat-1')!;
    expect(chat1.title).toBe('远程新');
  });

  it('本地和远程各有独立会话时全部保留', () => {
    const remote = makeState({
      chatSessions: [makeChatSession('chat-r1', '远程1', '2026-01-01T00:00:00.000Z')],
    });
    const local = makeState({
      chatSessions: [makeChatSession('chat-l1', '本地1', '2026-01-01T00:00:00.000Z')],
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.chatSessions).toHaveLength(2);
  });

  it('API Key 不参与同步，上传时置空', async () => {
    const server = createMemoryServer();
    const state = makeState({
      aiSettings: { apiKey: 'sk-secret-key', consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-flash' },
    });
    await uploadBackup(state, config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.backup.aiSettings.apiKey).toBe('');
    // consentAccepted 和 enabled 保留
    expect(downloaded.backup.aiSettings.consentAccepted).toBe(true);
    expect(downloaded.backup.aiSettings.enabled).toBe(true);
  });

  it('合并时 consentAccepted 取两者为 true', () => {
    const remote = makeState({
      aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: false, selectedModelId: 'deepseek-v4-flash' },
    });
    const local = makeState({
      aiSettings: { apiKey: 'sk-local', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.aiSettings.apiKey).toBe('sk-local');
    expect(merged.aiSettings.consentAccepted).toBe(true);
    expect(merged.aiSettings.enabled).toBe(true);
  });

  it('聊天会话完整上传和下载还原', async () => {
    const server = createMemoryServer();
    const session = makeChatSession('chat-1', '测试对话', '2026-01-01T00:00:00.000Z', [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好！有什么可以帮你的？' },
    ]);
    const state = makeState({ chatSessions: [session] });
    await uploadBackup(state, config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.backup.chatSessions).toHaveLength(1);
    expect(downloaded.backup.chatSessions[0]!.title).toBe('测试对话');
    expect(downloaded.backup.chatSessions[0]!.messages).toHaveLength(2);
    expect(downloaded.backup.chatSessions[0]!.messages[0]!.content).toBe('你好');
    expect(downloaded.backup.chatSessions[0]!.messages[1]!.content).toBe('你好！有什么可以帮你的？');
  });

  it('合并后聊天会话可被备份文件正确序列化和还原', () => {
    const remote = makeState({
      chatSessions: [makeChatSession('chat-1', '远程', '2026-01-01T00:00:00.000Z', [{ role: 'user', content: '远程' }])],
    });
    const local = makeState({
      chatSessions: [makeChatSession('chat-2', '本地', '2026-01-02T00:00:00.000Z', [{ role: 'assistant', content: '本地' }])],
    });
    const merged = mergeTopLevelFields(remote, local);
    // 序列化为备份 JSON 再解析回来
    const json = exportBackup(merged, '2026-08-01T00:00:00.000Z');
    const parsed = JSON.parse(json);
    expect(parsed.data.chatSessions).toHaveLength(2);
    expect(parsed.data.chatSessions.map((s: ChatSession) => s.id).sort()).toEqual(['chat-1', 'chat-2']);
  });
});
