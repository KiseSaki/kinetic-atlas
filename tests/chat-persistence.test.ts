import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import {
  mergeTopLevelFields,
  uploadBackup,
  downloadBackup,
  type FetchLike,
  type SyncConfig,
} from '@/services/sync-service';
import { defaultProfile, migratePersistedState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { ChatSession } from '@/types/ai';

const storage = new Map<string, string>();
let nextWrite: (() => Promise<void>) | undefined;

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    getAllKeys: async () => [...storage.keys()],
    setItem: async (key: string, value: string) => {
      const wait = nextWrite;
      nextWrite = undefined;
      if (wait) await wait();
      storage.set(key, value);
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
    customExercises: [],
    profile: { ...defaultProfile },
    plans: [],
    activePlanId: null,
    activeWorkout: null,
    workoutLogs: [],
    workoutLogRevisions: [],
    workoutSkips: [],
    workoutCombinations: [],
    workoutCombinationDeletions: [],
    lastSyncedAt: null,
    lastRemoteModified: null,
    achievements: [],
    bodyWeightRecords: [],
    onboardingCompleted: true,
    chatSessions: [],
    chatSessionDeletions: [],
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
function createMemoryServer(initialJson?: string, versioned = true) {
  const store = new Map<string, string>();
  let version = 1;
  if (initialJson) store.set('/dav/kinetic-atlas-backup.json', initialJson);
  const fetchImpl: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    const etag = '"chat-' + version + '"';
    if (init.method === 'PUT') {
      if (versioned && store.has(path) && init.headers['If-Match'] !== etag) {
        return { status: 412, text: async () => '', headers: { get: () => null } };
      }
      store.set(path, init.body ?? '');
      version += 1;
      return { status: 201, text: async () => '', headers: { get: () => null } };
    }
    if (init.method === 'GET') {
      const body = store.get(path);
      if (!body) return { status: 404, text: async () => '', headers: { get: () => null } };
      return { status: 200, text: async () => body, headers: { get: (name) => versioned && name === 'ETag' ? etag : null } };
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

function holdOperation() {
  let begin!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { begin = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { entered, release, pause: async () => { begin(); await wait; } };
}

const current = useUserStore.getState;
const day = '2026-01-02T00:00:00.000Z';
const x = makeChatSession('chat-x', '会话 X', day, [{ role: 'user', content: '删除目标正文' }]);
const y = makeChatSession('chat-y', '会话 Y', day);

describe('聊天会话 store 持久化', () => {
  beforeEach(async () => {
    storage.clear();
    nextWrite = undefined;
    storage.set(USER_STATE_STORAGE_KEY, JSON.stringify({ version: USER_STATE_VERSION, state: makeState() }));
    await useUserStore.persist.rehydrate();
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

  it('deleteChatSession 删除指定会话，迟到消息、重启和重复删除均不能找回正文', async () => {
    const id1 = useUserStore.getState().createChatSession();
    const id2 = useUserStore.getState().createChatSession();
    await useUserStore.getState().addChatMessage(id1, 'user', '被删除的训练问题');
    expect(await useUserStore.getState().deleteChatSession(id1)).toEqual({ status: 'deleted', count: 1 });
    expect(await useUserStore.getState().deleteChatSession(id1)).toEqual({ status: 'deleted', count: 0 });
    useUserStore.getState().addChatMessage(id1, 'assistant', '迟到的回答');
    await useUserStore.persist.rehydrate();
    const sessions = useUserStore.getState().chatSessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.id).toBe(id2);
    expect(useUserStore.getState().chatSessionDeletions).toEqual([id1]);
    expect(storage.get(USER_STATE_STORAGE_KEY)).not.toMatch(/被删除的训练问题|迟到的回答|pendingChatDeletionIds/);
    expect(useUserStore.getState().createBackup()).not.toContain('被删除的训练问题');
  });

  it('clearAllChatSessions 清空全部会话', async () => {
    useUserStore.getState().createChatSession();
    useUserStore.getState().createChatSession();
    useUserStore.getState().createChatSession();
    expect(await useUserStore.getState().clearAllChatSessions()).toEqual({ status: 'deleted', count: 3 });
    expect(useUserStore.getState().chatSessions).toEqual([]);
    expect(useUserStore.getState().chatSessionDeletions).toHaveLength(3);
  });

  it('v28 旧文件默认无删除，v29 只接收非空标识并去重，已删除的会话不回填', () => {
    const legacy = makeState({ chatSessions: [x, y] });
    delete legacy.chatSessionDeletions;
    expect(migratePersistedState(legacy, 28)).toMatchObject({ chatSessions: [x, y], chatSessionDeletions: [] });
    expect(migratePersistedState({ ...legacy, chatSessionDeletions: [x.id, x.id] }, USER_STATE_VERSION))
      .toMatchObject({ chatSessions: [y], chatSessionDeletions: [x.id] });
    for (const invalid of [null, {}, [' '], [{ id: x.id, title: '不能夹带标题' }]]) {
      expect(() => migratePersistedState({ ...legacy, chatSessionDeletions: invalid }, USER_STATE_VERSION)).toThrow('聊天删除');
    }
  });

  it('确认清空只移除本机已知会话，旧文件的同一 ID 被过滤，未见过的远端会话仍在', async () => {
    await useUserStore.setState({ chatSessions: [x] });
    const confirmed = current().chatSessions.map(({ id }) => id);
    const newer = current().createChatSession();
    expect(await current().clearAllChatSessions([...confirmed, '本机从未见过'])).toEqual({ status: 'deleted', count: 1 });
    expect(current().chatSessions.map(({ id }) => id)).toEqual([newer]);
    expect(current().chatSessionDeletions).toEqual([x.id]);
    const backup = exportBackup(makeState({ chatSessions: [x, y], chatSessionDeletions: [newer] }), day);
    expect(await current().importBackup(backup)).toMatchObject({ chatSessions: 1, chatSessionDeletions: 2 });
    await useUserStore.persist.rehydrate();
    expect(current().chatSessions).toEqual([y]);
    expect(current().chatSessionDeletions).toEqual([x.id, newer]);
    expect(storage.get(USER_STATE_STORAGE_KEY)).not.toContain('删除目标正文');
  });

  it('删除落盘失败保留原会话，重试不覆盖另一会话的追加、收藏和新会话', async () => {
    await useUserStore.setState({ chatSessions: [x, y] });
    const held = holdOperation();
    nextWrite = async () => { await held.pause(); throw new Error('模拟删除被拒绝'); };
    const deleting = current().deleteChatSession(x.id);
    await held.entered;
    expect(current().pendingChatDeletionIds).toEqual([x.id]);
    expect(() => current().createBackup()).toThrow('聊天删除');
    expect(await current().clearAllChatSessions()).toMatchObject({ status: 'blocked' });
    current().addChatMessage(x.id, 'assistant', '不能写回的答复');
    current().addChatMessage(y.id, 'user', '等待期间改动');
    current().toggleFavorite('0662');
    const fresh = current().createChatSession();
    held.release();
    expect(await deleting).toMatchObject({ status: 'blocked', message: expect.stringContaining('重试') });
    await useUserStore.persist.rehydrate();
    expect(current().pendingChatDeletionIds).toEqual([]);
    expect(current().chatSessionDeletions).toEqual([]);
    expect(current().chatSessions).toMatchObject([x, { id: y.id, messages: [{ content: '等待期间改动' }] }, { id: fresh }]);
    expect(current().favorites).toEqual(['0662']);
    expect(await current().deleteChatSession(x.id)).toEqual({ status: 'deleted', count: 1 });
    expect(current().chatSessions.map(({ id }) => id)).toEqual([y.id, fresh]);
    expect(current().chatSessionDeletions).toEqual([x.id]);
  });

  it('同一时刻重新交谈使用新 ID，不复用已删除的会话', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    onTestFinished(() => { random.mockRestore(); vi.useRealTimers(); });
    const first = current().createChatSession();
    await current().deleteChatSession(first);
    const next = current().createChatSession();
    expect(next).not.toBe(first);
    await current().addChatMessage(next, 'user', '新对话');
    await useUserStore.persist.rehydrate();
    expect(current().chatSessions).toMatchObject([{ id: next, title: '新对话' }]);
    expect(current().chatSessionDeletions).toEqual([first]);
  });

  it('覆盖上传成功回填元数据时等待本机删除，双方删除都不丢失', async () => {
    await useUserStore.setState({ chatSessions: [x, y] });
    const held = holdOperation();
    nextWrite = held.pause;
    const deleting = current().deleteChatSession(x.id);
    await held.entered;
    const writing = current().setSyncMeta(day, day, undefined, [y.id]);
    held.release();
    expect(await deleting).toMatchObject({ status: 'deleted' });
    await writing;
    await useUserStore.persist.rehydrate();
    expect(current().chatSessionDeletions).toEqual([x.id, y.id]);
    expect(current().chatSessions).toEqual([]);
    expect(current().lastSyncedAt).toBe(day);
  });

  it('合并 PUT 已发出后删除仍在本机生效，下一次同步传播给离线追加的另一端', async () => {
    await useUserStore.setState({ chatSessions: [x] });
    const peer = { ...x, updatedAt: '2026-02-01T00:00:00.000Z', messages: [...x.messages, { ...x.messages[0]!, id: 'later', content: '离线追加' }] };
    const server = createMemoryServer(exportBackup(makeState({ chatSessions: [peer, y] }), day));
    const held = holdOperation();
    const syncing = current().mergeRemoteBackup(config, async (url, request) => {
      if (request.method === 'PUT') await held.pause();
      return server.fetchImpl(url, request);
    });
    await held.entered;
    expect(await current().deleteChatSession(x.id)).toMatchObject({ status: 'deleted' });
    held.release();
    expect(await syncing).toEqual({ hasNewLocalChanges: true });
    expect(current().chatSessions).toEqual([y]);
    expect((await downloadBackup(config, server.fetchImpl)).backup.chatSessions).toContainEqual(peer);
    await current().mergeRemoteBackup(config, server.fetchImpl);
    await useUserStore.persist.rehydrate();
    const remote = (await downloadBackup(config, server.fetchImpl)).backup;
    expect(remote).toMatchObject({ chatSessions: [y], chatSessionDeletions: [x.id] });
    expect(current().chatSessions).toEqual([y]);
    expect(current().chatSessionDeletions).toEqual([x.id]);
  });

  it('条件写入前新增删除则不上传旧快照，远端无版本时也保留本机删除依据', async () => {
    await useUserStore.setState({ chatSessions: [x] });
    const server = createMemoryServer(exportBackup(makeState({ chatSessions: [x, y] }), day), false);
    const held = holdOperation();
    const methods: string[] = [];
    const request: FetchLike = async (url, init) => {
      methods.push(init.method);
      if (init.method === 'GET') await held.pause();
      return server.fetchImpl(url, init);
    };
    const syncing = current().mergeRemoteBackup(config, request);
    await held.entered;
    expect(await current().deleteChatSession(x.id)).toMatchObject({ status: 'deleted' });
    held.release();
    await expect(syncing).rejects.toThrow();
    await expect(current().mergeRemoteBackup(config, request)).rejects.toThrow('可校验的版本');
    expect(methods).toEqual(['GET', 'GET']);
    await useUserStore.persist.rehydrate();
    expect(current().chatSessionDeletions).toEqual([x.id]);
    expect(current().chatSessions).toEqual([]);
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

  it('上传清除本机密钥和授权，仍保留 AI 启用设置', async () => {
    const server = createMemoryServer();
    const state = makeState({
      aiSettings: { apiKey: 'sk-secret-key', consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-flash' },
    });
    await uploadBackup(state, config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.backup.aiSettings.apiKey).toBe('');
    expect(downloaded.backup.aiSettings.consentAccepted).toBe(false);
    expect(downloaded.backup.aiSettings.enabled).toBe(true);
  });

  it('合并时沿用本机授权', () => {
    const remote = makeState({
      aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: false, selectedModelId: 'deepseek-v4-flash' },
    });
    const local = makeState({
      aiSettings: { apiKey: 'sk-local', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.aiSettings.apiKey).toBe('');
    expect(merged.aiSettings.consentAccepted).toBe(false);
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
