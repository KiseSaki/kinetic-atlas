import { describe, expect, it, vi } from 'vitest';
import { exportBackup } from '@/services/backup-service';
import {
  applyLocalOverRemote,
  applyMergeSync,
  applyRemoteOverLocal,
  detectConflict,
  downloadBackup,
  extractLastModified,
  getActiveSyncConfig,
  isLocalNewer,
  mergeTopLevelFields,
  normalizeBaseUrl,
  probeRemoteFile,
  remoteFileUrl,
  setActiveSyncConfig,
  testConnection,
  uploadBackup,
  type FetchLike,
  type SyncConfig,
} from '@/services/sync-service';
import { defaultProfile, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';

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

function makePlan(id: string, name: string, updatedAt: string) {
  return {
    id,
    name,
    splitCount: 4 as const,
    sessions: [{ id: `s-${id}`, name: '第 1 练', order: 0, exercises: [] }],
    currentSessionIndex: 0,
    cycleNumber: 1,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeLog(id: string, localDate: string) {
  return {
    id,
    sourceDraftId: `wd-${id}`,
    planId: 'plan-1',
    planNameSnapshot: '四分化',
    planSessionId: 's1',
    sessionNameSnapshot: '第 1 练',
    sessionOrderSnapshot: 0,
    cycleNumber: 1,
    localDate,
    startedAt: `${localDate}T10:00:00.000Z`,
    completedAt: `${localDate}T11:00:00.000Z`,
    exercises: [],
    completedCycle: false,
  };
}

/** 内存版 WebDAV 服务器：支持 GET/PUT/PROPFIND，记录每次写入的最后修改时间。 */
function createMemoryServer(initialJson?: string) {
  const filePath = new URL(remoteFileUrl(config.baseUrl)).pathname;
  const store = new Map<string, string>();
  let lastModified = 'Thu, 01 Jan 2026 00:00:00 GMT';
  if (initialJson) store.set(filePath, initialJson);
  const fetchImpl: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === 'PUT') {
      store.set(path, init.body ?? '');
      lastModified = 'Fri, 02 Jan 2026 00:00:00 GMT';
      return { status: 201, text: async () => '', headers: { get: () => null } };
    }
    if (init.method === 'GET') {
      const body = store.get(path);
      if (!body) return { status: 404, text: async () => '', headers: { get: () => null } };
      return { status: 200, text: async () => body, headers: { get: () => null } };
    }
    if (init.method === 'PROPFIND') {
      // 目录探针（路径以斜杠结尾）视为可读，文件探针按是否存在返回
      if (path.endsWith('/')) {
        const body = `<D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop><D:getlastmodified>${lastModified}</D:getlastmodified></D:prop></D:propstat></D:response></D:multistatus>`;
        return { status: 207, text: async () => body, headers: { get: () => null } };
      }
      if (!store.has(path)) return { status: 404, text: async () => '', headers: { get: () => null } };
      const body = `<D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop><D:getlastmodified>${lastModified}</D:getlastmodified></D:prop></D:propstat></D:response></D:multistatus>`;
      return { status: 207, text: async () => body, headers: { get: () => null } };
    }
    return { status: 405, text: async () => '', headers: { get: () => null } };
  };
  return { fetchImpl };
}

describe('WebDAV 地址规整与认证', () => {
  it('规整 baseUrl 保证单斜杠结尾，并拼接固定远程文件名', () => {
    expect(normalizeBaseUrl('https://dav.example.com/dav')).toBe('https://dav.example.com/dav/');
    expect(normalizeBaseUrl('https://dav.example.com/dav//')).toBe('https://dav.example.com/dav/');
    expect(normalizeBaseUrl('https://dav.example.com/dav?q=1#frag')).toBe('https://dav.example.com/dav/');
    expect(() => normalizeBaseUrl('')).toThrow(/请输入 WebDAV 地址/);
    expect(() => normalizeBaseUrl('   ')).toThrow(/请输入 WebDAV 地址/);
    expect(remoteFileUrl('https://dav.example.com/dav/')).toBe('https://dav.example.com/dav/kinetic-atlas-backup.json');
  });

  it('生成 Basic Auth 请求头，非 ASCII 凭据可正确编码', async () => {
    // 通过请求捕获 Authorization 头
    let authHeader = '';
    const fetchImpl: FetchLike = async (_url, init) => {
      authHeader = init.headers.Authorization ?? '';
      return { status: 200, text: async () => '', headers: { get: () => null } };
    };
    await testConnection({ baseUrl: 'https://dav.example.com/dav/', username: '张三', password: '密码' }, fetchImpl);
    expect(authHeader.startsWith('Basic ')).toBe(true);
    expect(authHeader.length).toBeGreaterThan(7);
  });
});

describe('PROPFIND 连接测试与远程状态', () => {
  it('testConnection 返回根可读、文件可写与最后修改时间', async () => {
    // 空远程：目录可达，暂无备份文件，lastModified 为 null
    const server = createMemoryServer();
    const result = await testConnection(config, server.fetchImpl);
    expect(result.readable).toBe(true);
    expect(result.writable).toBe(true);
    expect(result.lastRemoteModified).toBeNull();
    // 已有备份文件：可读取其最后修改时间
    const seeded = createMemoryServer('{}');
    const seededResult = await testConnection(config, seeded.fetchImpl);
    expect(seededResult.readable).toBe(true);
    expect(seededResult.writable).toBe(true);
    expect(seededResult.lastRemoteModified).toContain('2026');
  });

  it('probeRemoteFile 区分文件存在与不存在', async () => {
    const server = createMemoryServer();
    expect(await probeRemoteFile(config, server.fetchImpl)).toEqual({ exists: false, lastModified: null });
    const serverWithFile = createMemoryServer('{}');
    const info = await probeRemoteFile(config, serverWithFile.fetchImpl);
    expect(info.exists).toBe(true);
    expect(info.lastModified).toContain('2026');
  });

  it('extractLastModified 支持大小写两种命名空间', () => {
    expect(extractLastModified('<d:getlastmodified>Mon, 01 Jun 2026 10:00:00 GMT</d:getlastmodified>')).toBe('Mon, 01 Jun 2026 10:00:00 GMT');
    expect(extractLastModified('<D:getlastmodified>Mon, 01 Jun 2026 10:00:00 GMT</D:getlastmodified>')).toBe('Mon, 01 Jun 2026 10:00:00 GMT');
    expect(extractLastModified('<response/>')).toBeNull();
  });

  it('网络错误抛出中文提示，不静默失败', async () => {
    const failing: FetchLike = async () => {
      throw new Error('network down');
    };
    await expect(testConnection(config, failing)).rejects.toThrow(/无法连接 WebDAV 服务器/);
  });

  it('HTTP 401 时抛出带状态码的可读错误', async () => {
    const unauthorized: FetchLike = async () => ({ status: 401, text: async () => '', headers: { get: () => null } });
    await expect(testConnection(config, unauthorized)).rejects.toThrow(/HTTP 401/);
  });
});

describe('上传与下载', () => {
  it('上传后远程文件可完整下载并还原状态', async () => {
    const server = createMemoryServer();
    const state = makeState({ plans: [makePlan('plan-1', '四分化', '2026-01-01T00:00:00.000Z')] });
    await uploadBackup(state, config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const result = await downloadBackup(config, server.fetchImpl);
    expect(result.summary.plans).toBe(1);
    expect(result.backup.plans[0]!.name).toBe('四分化');
  });

  it('下载不存在的远程文件抛出中文错误', async () => {
    const server = createMemoryServer();
    await expect(downloadBackup(config, server.fetchImpl)).rejects.toThrow(/远程还没有备份文件/);
  });

  it('上传失败时抛出带状态码的可读错误', async () => {
    const forbidden: FetchLike = async () => ({ status: 403, text: async () => '', headers: { get: () => null } });
    await expect(uploadBackup(makeState(), config, '2026-08-01T00:00:00.000Z', forbidden)).rejects.toThrow(/HTTP 403/);
  });

  it('上传内容格式与本地备份一致，可被 parseBackup 识别', async () => {
    const server = createMemoryServer();
    await uploadBackup(makeState(), config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const { backup } = await downloadBackup(config, server.fetchImpl);
    expect(backup).toBeDefined();
  });
});

describe('时间比较与冲突检测', () => {
  it('isLocalNewer 正确比较本地与远程时间', () => {
    expect(isLocalNewer('2026-08-02T00:00:00.000Z', '2026-08-01T00:00:00.000Z')).toBe(true);
    expect(isLocalNewer('2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z')).toBe(false);
    expect(isLocalNewer('2026-08-01T00:00:00.000Z', null)).toBe(true);
    expect(isLocalNewer(null, '2026-08-02T00:00:00.000Z')).toBe(false);
  });

  it('detectConflict 在远程发生变化时标记冲突', () => {
    // 远程比本地同步时间更新 → 已变化
    expect(detectConflict({ exists: true, lastModified: '2026-08-05T00:00:00.000Z' }, '2026-08-01T00:00:00.000Z').remoteChangedSinceLastSync).toBe(true);
    // 远程与本地同步时间一致 → 无变化
    expect(detectConflict({ exists: true, lastModified: '2026-08-05T00:00:00.000Z' }, '2026-08-05T00:00:00.000Z').remoteChangedSinceLastSync).toBe(false);
    expect(detectConflict({ exists: true, lastModified: '2026-08-01T00:00:00.000Z' }, '2026-08-05T00:00:00.000Z').remoteChangedSinceLastSync).toBe(false);
    expect(detectConflict({ exists: false, lastModified: null }, null).remoteChangedSinceLastSync).toBe(false);
    expect(detectConflict({ exists: true, lastModified: '2026-08-01T00:00:00.000Z' }, null).remoteChangedSinceLastSync).toBe(true);
  });
});

describe('合并策略', () => {
  it('按 ID 去重合并计划与日志，同名计划取较新的 updatedAt', () => {
    const remote = makeState({
      plans: [makePlan('plan-1', '旧名', '2026-01-01T00:00:00.000Z'), makePlan('plan-2', '仅远程', '2026-02-01T00:00:00.000Z')],
      workoutLogs: [makeLog('log-1', '2026-08-01')],
    });
    const local = makeState({
      plans: [makePlan('plan-1', '新名', '2026-03-01T00:00:00.000Z'), makePlan('plan-3', '仅本地', '2026-04-01T00:00:00.000Z')],
      workoutLogs: [makeLog('log-2', '2026-08-02')],
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.plans.map((plan) => plan.id).sort()).toEqual(['plan-1', 'plan-2', 'plan-3']);
    expect(merged.plans.find((plan) => plan.id === 'plan-1')!.name).toBe('新名');
    expect(merged.workoutLogs.map((log) => log.id).sort()).toEqual(['log-1', 'log-2']);
  });

  it('字符串集合去重合并，保留本地顺序', () => {
    const merged = mergeTopLevelFields(
      makeState({ favorites: ['0025', '0032'] }),
      makeState({ favorites: ['0025', '0041'] }),
    );
    expect(merged.favorites).toEqual(['0025', '0041', '0032']);
  });

  it('体重记录按 ID 合并，onboardingCompleted 取 true', () => {
    const remote = makeState({
      bodyWeightRecords: [
        { id: 'bw-1', weightKg: 70, localDate: '2026-08-01', recordedAt: '2026-08-01T08:00:00.000Z', source: 'manual' },
      ],
      onboardingCompleted: true,
    });
    const local = makeState({
      bodyWeightRecords: [
        { id: 'bw-2', weightKg: 71, localDate: '2026-08-02', recordedAt: '2026-08-02T08:00:00.000Z', source: 'workout' },
      ],
      onboardingCompleted: false,
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.bodyWeightRecords.map((r) => r.id).sort()).toEqual(['bw-1', 'bw-2']);
    // onboardingCompleted 取 true（任一为 true 即为 true）
    expect(merged.onboardingCompleted).toBe(true);
  });

  it('applyMergeSync 下载、合并并重新上传', async () => {
    const server = createMemoryServer(
      exportBackup(makeState({ plans: [makePlan('plan-remote', '远程计划', '2026-01-01T00:00:00.000Z')] }), '2026-08-01T00:00:00.000Z'),
    );
    const result = await applyMergeSync(
      makeState({ plans: [makePlan('plan-local', '本地计划', '2026-01-01T00:00:00.000Z')] }),
      config,
      '2026-08-02T00:00:00.000Z',
      server.fetchImpl,
    );
    expect(result.merged.plans).toHaveLength(2);
    // 上传后远程应包含合并结果
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.backup.plans).toHaveLength(2);
  });

  it('applyRemoteOverLocal 返回远程数据供导入', async () => {
    const server = createMemoryServer(
      exportBackup(makeState({ workoutLogs: [makeLog('log-1', '2026-08-01')] }), '2026-08-01T00:00:00.000Z'),
    );
    const { backup } = await applyRemoteOverLocal(config, server.fetchImpl);
    expect(backup.workoutLogs).toHaveLength(1);
  });

  it('applyLocalOverRemote 覆盖远程内容', async () => {
    const server = createMemoryServer('{}');
    await applyLocalOverRemote(makeState({ plans: [makePlan('plan-1', '本地', '2026-01-01T00:00:00.000Z')] }), config, '2026-08-02T00:00:00.000Z', server.fetchImpl);
    const { backup } = await downloadBackup(config, server.fetchImpl);
    expect(backup.plans[0]!.name).toBe('本地');
  });

  it('合并时 selectedModelId 保留本地选择，API Key 保留本地', () => {
    const remote = makeState({
      aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-pro' },
    });
    const local = makeState({
      aiSettings: { apiKey: 'sk-local', consentAccepted: false, enabled: false, selectedModelId: 'deepseek-v4-flash' },
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.aiSettings.apiKey).toBe('sk-local');
    expect(merged.aiSettings.selectedModelId).toBe('deepseek-v4-flash');
    expect(merged.aiSettings.consentAccepted).toBe(true);
    expect(merged.aiSettings.enabled).toBe(false);
  });

  it('上传时 API Key 置空但保留 selectedModelId', async () => {
    const server = createMemoryServer();
    const state = makeState({
      aiSettings: { apiKey: 'sk-secret', consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-pro' },
    });
    await uploadBackup(state, config, '2026-08-01T00:00:00.000Z', server.fetchImpl);
    const { backup } = await downloadBackup(config, server.fetchImpl);
    expect(backup.aiSettings.apiKey).toBe('');
    expect(backup.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });
});

describe('会话配置缓存', () => {
  it('测试连接后可复用同一份凭据，避免通过路由传递密码', () => {
    setActiveSyncConfig(null);
    expect(getActiveSyncConfig()).toBeNull();
    setActiveSyncConfig({ baseUrl: 'https://dav.example.com/dav/', username: 'user', password: 'secret' });
    expect(getActiveSyncConfig()).toEqual({ baseUrl: 'https://dav.example.com/dav/', username: 'user', password: 'secret' });
  });
});

describe('store 同步元数据闭环', () => {
  it('setSyncMeta 记录同步时间，clearSyncMeta 重置为 null', () => {
    useUserStore.setState({ lastSyncedAt: null, lastRemoteModified: null });
    useUserStore.getState().setSyncMeta('2026-08-05T00:00:00.000Z', '2026-08-05T00:00:00.000Z');
    expect(useUserStore.getState().lastSyncedAt).toBe('2026-08-05T00:00:00.000Z');
    expect(useUserStore.getState().lastRemoteModified).toBe('2026-08-05T00:00:00.000Z');
    useUserStore.getState().clearSyncMeta();
    expect(useUserStore.getState().lastSyncedAt).toBeNull();
    expect(useUserStore.getState().lastRemoteModified).toBeNull();
  });
});
