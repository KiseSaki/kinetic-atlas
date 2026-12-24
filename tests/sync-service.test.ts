import { describe, expect, it, vi } from 'vitest';
import { exportBackup, parseBackup } from '@/services/backup-service';
import { downloadSync, mergeSync, readSyncPreview, uploadSync } from '@/components/settings/sync-actions';
import { confirmBackupChange } from '@/utils/confirm-backup-change';
import { createFreeWorkoutLog, workoutSetId } from '@/services/training-cycle-service';
import {
  applyLocalOverRemote,
  applyMergeSync,
  applyRemoteOverLocal,
  describeSyncDraft,
  detectConflict,
  downloadBackup,
  extractLastModified,
  getActiveSyncConfig,
  isLocalNewer,
  mergeTopLevelFields,
  normalizeBaseUrl,
  probeRemoteFile,
  requestWebDav,
  remoteFileUrl,
  setActiveSyncConfig,
  SyncDraftCancelledError,
  SyncRemoteChangedError,
  testConnection,
  uploadBackup,
  type FetchLike,
  type SyncConfig,
} from '@/services/sync-service';
import { defaultProfile, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { resolveWorkoutLogHistory } from '@/services/workout-log-revision-service';
import type { FreeWorkoutDraft, LocalDateKey, WorkoutLogRevision } from '@/types/training';

const storage = new Map<string, string>();

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('@/theme/appearance-context', () => ({}));
vi.mock('@/utils/confirm-backup-change', () => ({ confirmBackupChange: vi.fn() }));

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
    source: 'plan' as const,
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
function createMemoryServer(initialJson?: string, etag: string | null = '"fixture-v1"') {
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
      return { status: 200, text: async () => body, headers: { get: (key) => key === 'ETag' ? etag : null } };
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
  return { fetchImpl, setVersion: (value: string) => { etag = value; } };
}

describe('聊天删除随备份传播', () => {
  const now = '2026-08-01T00:00:00.000Z';
  const chat = (id: string, updatedAt = now) => ({
    id, createdAt: now, updatedAt, title: '私密标题-' + id,
    messages: [{ id: 'message-' + id, role: 'user' as const, content: '私密正文-' + id, timestamp: updatedAt }],
  });
  const deleted = makeState({ chatSessionDeletions: ['x'] });
  const offline = makeState({ chatSessions: [chat('x', '2026-08-02T00:00:00.000Z'), chat('y')] });
  const request = { isCurrent: () => true, resolveDraft: vi.fn() };

  it.each([true, false])('A 清空已知 X，B 追加 X 并新建 Y，交替合并、重载后无 X，A 先同步 %s', async (firstA) => {
    const server = createMemoryServer(exportBackup(makeState({ chatSessions: [chat('x')] }), now), '"v1"');
    const fetchImpl = vi.fn(server.fetchImpl);
    const devices = firstA ? { a: deleted, b: offline } : { a: offline, b: deleted };
    for (const side of ['a', 'b', 'a', 'b'] as const) {
      const { merged } = await applyMergeSync(devices[side], config, now, fetchImpl);
      devices[side] = parseBackup(exportBackup(merged, now)).data;
    }
    for (const state of [devices.a, devices.b, (await downloadBackup(config, server.fetchImpl)).backup]) {
      expect(state.chatSessions).toEqual([chat('y')]);
      expect(state.chatSessionDeletions).toEqual(['x']);
    }
    const writes = fetchImpl.mock.calls.filter(([, init]) => init.method === 'PUT');
    expect(writes).toHaveLength(4);
    expect(writes.every(([, init]) => init.headers['If-Match'] === '"v1"')).toBe(true);
    expect(writes.at(-1)?.[1].body).not.toContain('私密正文-x');
  });

  it('合并核对仅传数量与远端版本，取消或等待期间变更均不写入', async () => {
    const remote = makeState({ ...offline, chatSessionDeletions: ['z'] });
    const local = makeState({ ...deleted, chatSessions: [chat('z')], bodyWeightRecords: [
      { id: 'b', weightKg: 72.5, localDate: '2026-08-01', recordedAt: now, source: 'manual' },
    ] });
    const server = createMemoryServer(exportBackup(remote, now), '"v1"');
    const fetchImpl = vi.fn(server.fetchImpl);
    await expect(applyMergeSync(local, config, now, fetchImpl, {
      confirmMerge: async (review) => {
        expect(review).toMatchObject({
          version: '"v1"', local: { chatSessions: 1, bodyWeightRecords: 1 }, remote: { chatSessions: 2, bodyWeightRecords: 0 },
          merged: { chatSessions: 1, chatSessionDeletions: 2, bodyWeightRecords: 1 }, filtered: { local: 1, incoming: 1 },
        });
        expect(JSON.stringify(review)).not.toMatch(/私密|72\.5/u);
        return false;
      },
    })).rejects.toBeInstanceOf(SyncDraftCancelledError);
    let current = true;
    await expect(applyMergeSync(local, config, now, fetchImpl, {
      isCurrent: () => current, confirmMerge: async () => { current = false; return true; },
    })).rejects.toThrow('已变化');
    expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET']);
  });

  it('无版本时不能覆盖会话或回写相同的删除。读取不受影响，补足版本后可合并', async () => {
    const unsafe = vi.fn(createMemoryServer(exportBackup(offline, now), 'W/"v1"').fetchImpl);
    await expect(applyMergeSync(deleted, config, now, unsafe)).rejects.toThrow('无法安全覆盖远端备份');
    await expect(uploadBackup(deleted, config, now, unsafe)).rejects.toThrow('无法安全覆盖远端备份');
    expect(unsafe.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET']);
    const unversioned = vi.fn(createMemoryServer(exportBackup(deleted, now), null).fetchImpl);
    await expect(applyMergeSync(deleted, config, now, unversioned)).rejects.toThrow('可校验的版本');
    expect((await downloadBackup(config, unversioned)).backup.chatSessionDeletions).toEqual(['x']);
    expect(unversioned.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'GET']);
    const server = createMemoryServer(exportBackup(deleted, now));
    await applyMergeSync(deleted, config, now, server.fetchImpl);
    expect((await downloadBackup(config, server.fetchImpl)).backup.chatSessionDeletions).toEqual(['x']);
  });

  it('同步页直接合并复用首次读取，确认中显示两端及过滤后的数量，写入同一版本', async () => {
    await useUserStore.persist.rehydrate();
    useUserStore.setState(deleted);
    const fetchImpl = vi.fn(createMemoryServer(exportBackup(offline, now), '"v1"').fetchImpl);
    vi.stubGlobal('fetch', fetchImpl);
    vi.mocked(confirmBackupChange).mockImplementationOnce(async (title, message) => {
      expect(title).toBe('合并两端训练数据');
      expect(message).toContain('本机 0 个聊天会话');
      expect(message).toContain('远端 2 个聊天会话');
      expect(message).toContain('合并后 1 个聊天会话');
      expect(message).toContain('过滤本机 0 个、远端 1 个会话');
      expect(message).not.toContain('私密');
      return true;
    });
    try {
      expect(await mergeSync(config, request)).toContain('本机和远端备份均已更新');
      expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'PUT']);
      expect(fetchImpl.mock.calls[1]?.[1].headers['If-Match']).toBe('"v1"');
      expect(useUserStore.getState().chatSessions).toEqual([chat('y')]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('上传覆盖过滤已被远端删除的 X，本机保留等待期间新加的会话和删除，不追加 PUT', async () => {
    await useUserStore.persist.rehydrate();
    useUserStore.setState({ ...offline, chatSessionDeletions: [] });
    const server = createMemoryServer(exportBackup({ ...deleted, chatSessions: [chat('仅远端')] }, now), '"v1"');
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (init.method === 'PUT') useUserStore.setState({ chatSessions: [chat('x'), chat('z')], chatSessionDeletions: ['y'] });
      return server.fetchImpl(url, init);
    });
    vi.stubGlobal('fetch', fetchImpl);
    vi.mocked(confirmBackupChange).mockResolvedValueOnce(true);
    try {
      const preview = await readSyncPreview(config, null);
      expect(await uploadSync(config, request, preview)).toContain('请再次合并');
      expect(useUserStore.getState().chatSessions).toEqual([chat('z')]);
      expect([...(useUserStore.getState().chatSessionDeletions ?? [])].sort()).toEqual(['x', 'y']);
      const remote = (await downloadBackup(config, server.fetchImpl)).backup;
      expect(remote.chatSessions).toEqual([chat('y')]);
      expect(remote.chatSessionDeletions).toEqual(['x']);
      expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET', 'PUT']);
      expect(fetchImpl.mock.calls[2]?.[1].body).not.toContain('私密正文-x');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('下载覆盖只写本机。即使原文未改，版本变化也要求重新预览，未上传删除给出提示', async () => {
    await useUserStore.persist.rehydrate();
    useUserStore.setState(deleted);
    const server = createMemoryServer(exportBackup(offline, now), '"v1"');
    const fetchImpl = vi.fn(server.fetchImpl);
    vi.stubGlobal('fetch', fetchImpl);
    vi.mocked(confirmBackupChange).mockResolvedValue(true);
    try {
      const stale = await readSyncPreview(config, null);
      server.setVersion('"v2"');
      await expect(downloadSync(config, request, stale)).rejects.toBeInstanceOf(SyncRemoteChangedError);
      await expect(mergeSync(config, request, stale)).rejects.toBeInstanceOf(SyncRemoteChangedError);
      await expect(uploadSync(config, request, stale)).rejects.toBeInstanceOf(SyncRemoteChangedError);
      expect(useUserStore.getState().chatSessionDeletions).toEqual(['x']);
      const preview = await readSyncPreview(config, null);
      expect(await downloadSync(config, request, preview)).toContain('1 条会话删除记录未上传');
      expect(useUserStore.getState().chatSessions).toEqual([chat('y')]);
      expect(fetchImpl.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
      const result = await applyRemoteOverLocal(config, server.fetchImpl, deleted);
      expect(result.backup.chatSessions).toEqual([chat('y')]);
      expect(result.summary).toMatchObject({ chatSessions: 1, chatSessionDeletions: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('双端训练草稿决议', () => {
  const now = '2026-01-01T12:00:00.000Z';
  const date = 'Thu, 01 Jan 2026 00:00:00 GMT';

  function draft(weightKg = 60, reps = 10, id = 'same'): FreeWorkoutDraft {
    const exerciseInstanceId = 'adjusted-0';
    const setId = workoutSetId({ draftId: id, exerciseInstanceId }, 0);
    return {
      source: 'free', id, startedAt: now, updatedAt: now, nextExerciseSequence: 1,
      exercises: [{
        exerciseInstanceId, exerciseId: '0025', source: { kind: 'temporary' }, chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press',
        sets: [{ id: setId, type: 'working', reps, weightKg, confirmedAt: now }],
        plannedSetCount: 0, nextSetSequence: 1, restTargetSeconds: 90,
      }],
    };
  }

  function server(state: PersistedUserState, headers: Record<string, string> = { ETag: '"v1"' }, putStatus = 204) {
    let raw = exportBackup(state, now);
    const requests: Parameters<FetchLike>[1][] = [];
    const fetchImpl: FetchLike = async (_url, request) => {
      requests.push(request);
      if (request.method === 'GET') return { status: 200, text: async () => raw, headers: { get: (key) => headers[key] ?? null } };
      if (putStatus === 204) raw = request.body!;
      return { status: putStatus, text: async () => '', headers: { get: () => null } };
    };
    return { requests, fetchImpl, read: () => parseBackup(raw).data, raw: () => raw };
  }

  it('远端唯一的 60 kg × 10 默认仍在远端，恢复后再合并不再重复询问', async () => {
    const remote = makeState({ activeWorkout: draft() });
    const dav = server(remote);
    const local = makeState({ favorites: ['0025'] });
    const first = await applyMergeSync(local, config, now, dav.fetchImpl);
    expect(first.merged.activeWorkout).toBeNull();
    expect(dav.read()).toMatchObject({ favorites: ['0025'], activeWorkout: remote.activeWorkout });
    const { merged } = await applyMergeSync(first.merged, config, now, dav.fetchImpl, {
      resolveDraft: async (review) => {
        expect(review).toMatchObject({
          kind: 'remote-only', local: null, choices: ['separate', 'remote'],
          remote: { name: '自由训练', confirmedSets: 1, lastSet: '杠铃卧推 · 60 kg × 10 次' },
        });
        return 'remote';
      },
    });
    expect(merged.activeWorkout).toEqual(remote.activeWorkout);
    const resolveDraft = vi.fn();
    await applyMergeSync(merged, config, now, dav.fetchImpl, { resolveDraft });
    expect(resolveDraft).not.toHaveBeenCalled();
    expect(dav.read().activeWorkout).toEqual(remote.activeWorkout);
  });

  it('同 ID、同时间和同组数仍核对完整内容，各自保留后可明确覆盖远端', async () => {
    const local = makeState({ activeWorkout: draft(50, 9), favorites: ['0025'] });
    const remote = makeState({ activeWorkout: draft(), favorites: ['0294'] });
    const dav = server(remote, { ETag: '"v1"', 'Last-Modified': date });
    const result = await applyMergeSync(local, config, now, dav.fetchImpl, {
      resolveDraft: async (review) => {
        expect(review).toMatchObject({ kind: 'diverged', choices: ['separate', 'remote', 'local'], protectedWrite: true });
        return 'separate';
      },
    });
    expect(result.merged.activeWorkout).toEqual(local.activeWorkout);
    expect(dav.read().activeWorkout).toEqual(remote.activeWorkout);
    expect(dav.read().favorites).toEqual(result.merged.favorites);
    const second = await applyMergeSync(result.merged, config, now, dav.fetchImpl, { resolveDraft: async () => 'local' });
    expect(dav.requests.map(({ method }) => method)).toEqual(['GET', 'PUT', 'GET', 'PUT']);
    expect(dav.requests[3]!.headers['If-Match']).toBe('"v1"');
    expect(dav.requests[3]!.headers['If-Unmodified-Since']).toBeUndefined();
    expect(dav.read().activeWorkout).toEqual(local.activeWorkout);
    expect(second.merged.activeWorkout).toEqual(local.activeWorkout);
  });

  it('冲突页预览、上一次本机快照或用户选择失效均不发 PUT', async () => {
    const dav = server(makeState({ activeWorkout: draft() }));
    const local = makeState({ activeWorkout: draft(62.5, 10, 'another') });
    const resolveDraft = vi.fn(async () => null);
    await expect(applyLocalOverRemote(local, config, now, dav.fetchImpl, { expectedRaw: null, resolveDraft })).rejects.toThrow('远程备份已变化');
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, { expectedRaw: exportBackup(local, now), resolveDraft })).rejects.toThrow('远程备份已变化');
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, { isCurrent: () => false, resolveDraft })).rejects.toThrow('本机训练草稿');
    expect(resolveDraft).not.toHaveBeenCalled();
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, { resolveDraft })).rejects.toBeInstanceOf(SyncDraftCancelledError);
    expect(dav.requests.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('整包覆盖删除远端稿须单独确认，弱标签回退到有效 HTTP 日期', async () => {
    const dav = server(makeState({ activeWorkout: draft() }), { ETag: 'W/"v1"', 'Last-Modified': date });
    const local = makeState();
    await expect(uploadBackup(local, config, now, dav.fetchImpl)).rejects.toThrow('请先核对');
    await applyLocalOverRemote(local, config, now, dav.fetchImpl, {
      expectedRaw: dav.raw(),
      resolveDraft: async (review) => {
        expect(review).toMatchObject({ kind: 'upload', local: null, choices: ['local'] });
        return 'local';
      },
    });
    expect(dav.requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'PUT']);
    expect(dav.requests[2]!.headers['If-Unmodified-Since']).toBe(date);
    expect(dav.requests[2]!.headers['If-Match']).toBeUndefined();
    expect(dav.read().activeWorkout).toBeNull();
  });

  it('本机刚编辑时，无冲突合并与已确认整包上传也在写入前中止', async () => {
    const local = makeState();
    const empty = server(makeState());
    await expect(applyMergeSync(local, config, now, empty.fetchImpl, { isCurrent: () => false })).rejects.toThrow('本机训练草稿');
    expect(empty.requests).toHaveLength(1);
    const dav = server(makeState({ activeWorkout: draft() }));
    let current = true;
    await expect(uploadBackup(local, config, now, dav.fetchImpl, {
      isCurrent: () => current,
      resolveDraft: async () => {
        current = false;
        return 'local';
      },
    })).rejects.toThrow('本机训练草稿');
    expect(dav.requests).toHaveLength(1);
  });

  it.each([
    ['W/"v1"', 'invalid'],
    ['*', '2026-01-01'],
    ['"v1", "v2"', 'Mon, 01 Jan 2026 00:00:00 GMT'],
  ])('不把无效条件 %s 和 %s 视为远端覆盖保护', async (etag, lastModified) => {
    const dav = server(makeState({ activeWorkout: draft() }), { ETag: etag, 'Last-Modified': lastModified });
    const local = makeState({ activeWorkout: draft(62.5) });
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, {
      resolveDraft: async () => { throw new Error('无效版本应在询问草稿前拒绝'); },
    })).rejects.toThrow('无法安全覆盖');
    await expect(uploadBackup(local, config, now, dav.fetchImpl, { resolveDraft: async () => 'local' })).rejects.toThrow('无法安全覆盖');
    expect(dav.requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
  });

  it('412 不做无条件覆盖重试，也不改写本机输入', async () => {
    const local = makeState({ activeWorkout: draft(62.5) });
    const dav = server(makeState({ activeWorkout: draft() }), { ETag: '"old"' }, 412);
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, { resolveDraft: async () => 'local' })).rejects.toBeInstanceOf(SyncRemoteChangedError);
    expect(dav.requests.map(({ method }) => method)).toEqual(['GET', 'PUT']);
    expect(dav.requests[1]!.headers['If-Match']).toBe('"old"');
    expect(local.activeWorkout).toEqual(draft(62.5));
    expect(dav.read().activeWorkout).toEqual(draft());
  });

  it('合并使原计划下一练失效时禁止改绑或回写', async () => {
    const plan = makePlan('plan', '原计划', now);
    plan.sessions.push(...[1, 2, 3].map((order) => ({ ...plan.sessions[0]!, id: 'session-' + order, order })));
    const local = makeState({
      plans: [plan], activePlanId: plan.id,
      activeWorkout: { ...draft(), source: 'plan', planId: plan.id, planSessionId: plan.sessions[0]!.id, cycleNumber: 1 },
    });
    const dav = server(makeState({ plans: [{ ...plan, currentSessionIndex: 1, updatedAt: '2026-01-02T00:00:00.000Z' }] }));
    await expect(applyMergeSync(local, config, now, dav.fetchImpl)).rejects.toThrow('无法按原计划打卡');
    await expect(applyMergeSync(local, config, now, dav.fetchImpl, {
      resolveDraft: async (review) => {
        expect(review).toMatchObject({ kind: 'binding', choices: [], local: { bindingIssue: expect.stringContaining('下一练') } });
        return null;
      },
    })).rejects.toBeInstanceOf(SyncDraftCancelledError);
    expect(dav.requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
  });

  it('同源已结算不恢复，区分未变处方、私有输入和确认成绩差异', async () => {
    const original = draft();
    const log = createFreeWorkoutLog(original, now, '2026-01-01');
    const local = makeState({ workoutLogs: [log] });
    const settled = server(local);
    await expect(uploadBackup(makeState({ activeWorkout: original }), config, now, settled.fetchImpl, { resolveDraft: async () => 'local' })).rejects.toThrow('已打卡');
    expect(settled.requests.map(({ method }) => method)).toEqual(['GET']);
    const row = original.exercises[0]!;
    const set = { id: workoutSetId({ draftId: original.id, exerciseInstanceId: row.exerciseInstanceId }, 1), type: 'working' as const, reps: 8 };
    const pending = { ...row, plannedSetCount: 2, nextSetSequence: 2, prescriptionTargets: { repMin: 8, repMax: 10 }, sets: [...row.sets, set] };
    const summary = (exercise: typeof pending) => describeSyncDraft(local, makeState({ activeWorkout: { ...original, exercises: [exercise] } }))?.remote;
    expect(summary(pending)).toMatchObject({ logId: log.id, unrecorded: false });
    expect(summary({ ...pending, sets: [...row.sets, { ...set, reps: 9 }] })?.unrecorded).toBe(true);
    expect(summary({ ...pending, sets: [...row.sets, { ...set, confirmedAt: now }] })?.unrecorded).toBe(true);
    expect(summary({ ...pending, note: '尚未记录的内容' })?.unrecorded).toBe(true);
    const dav = server(makeState({ activeWorkout: draft(62.5) }));
    await expect(applyMergeSync(local, config, now, dav.fetchImpl)).rejects.toThrow('未记入日志');
    expect(dav.requests).toHaveLength(1);
    const { merged } = await applyMergeSync(local, config, now, dav.fetchImpl, {
      resolveDraft: async (review) => {
        expect(review).toMatchObject({ kind: 'settled', choices: ['separate'], remote: { logId: log.id, unrecorded: true } });
        return 'separate';
      },
    });
    expect(merged.activeWorkout).toBeNull();
    expect(dav.read()).toMatchObject({ activeWorkout: null, workoutLogs: [log] });
  });
});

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
  it('文件探针失败不能把已有文件认作空目录', async () => {
    await expect(probeRemoteFile(config, async () => ({ status: 403, text: async () => '', headers: { get: () => null } })))
      .rejects.toThrow('HTTP 403');
  });

  it.each([['GET', '响应头'], ['GET', '正文'], ['PUT', '响应头'], ['PUT', '正文']] as const)(
    '%s 在等待%s时超时，取消悬挂请求且从不自动重放',
    async (method, stage) => {
      vi.useFakeTimers();
      try {
        const pending = new Promise<never>(() => undefined);
        const fetchImpl = vi.fn<FetchLike>(async () => stage === '响应头' ? pending : {
          status: 200, text: () => pending, headers: { get: () => null },
        });
        const run = requestWebDav(remoteFileUrl(config.baseUrl), method, config, method === 'PUT' ? '{}' : undefined, fetchImpl);
        const checked = expect(run).rejects.toThrow(method === 'PUT' ? '写入结果待核对' : '读取 WebDAV 超时');
        await vi.advanceTimersByTimeAsync(30_000);
        await checked;
        expect(fetchImpl).toHaveBeenCalledOnce();
        expect(fetchImpl.mock.calls[0]![1].signal?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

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

  it('同源、内容相同的日志只保留本地记录 ID，同源冲突即使 ID 相同也须由用户处理', () => {
    const log = makeLog('log-local', '2026-08-01');
    const local = makeState({ workoutLogs: [log] });
    const duplicate = makeState({ workoutLogs: [{ ...log, id: 'log-remote' }] });
    expect(mergeTopLevelFields(duplicate, local).workoutLogs).toEqual([log]);
    const conflict = makeState({ workoutLogs: [{ ...log, completedCycle: !log.completedCycle }] });
    expect(() => mergeTopLevelFields(conflict, local)).toThrow(/远端.*本地/);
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
    const server = createMemoryServer(exportBackup(makeState(), '2026-08-01T00:00:00.000Z'));
    await applyLocalOverRemote(makeState({ plans: [makePlan('plan-1', '本地', '2026-01-01T00:00:00.000Z')] }), config, '2026-08-02T00:00:00.000Z', server.fetchImpl);
    const { backup } = await downloadBackup(config, server.fetchImpl);
    expect(backup.plans[0]!.name).toBe('本地');
  });

  it('合并时 selectedModelId 保留本地选择，结果中不保留任一端凭据', () => {
    const remote = makeState({
      aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-pro' },
    });
    const local = makeState({
      aiSettings: { apiKey: 'sk-local', consentAccepted: false, enabled: false, selectedModelId: 'deepseek-v4-flash' },
    });
    const merged = mergeTopLevelFields(remote, local);
    expect(merged.aiSettings.apiKey).toBe('');
    expect(merged.aiSettings.selectedModelId).toBe('deepseek-v4-flash');
    expect(merged.aiSettings.consentAccepted).toBe(false);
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

describe('训练历史更正的模拟同步', () => {
  const now = '2026-08-05T00:00:00.000Z';
  const original = makeLog('log-1', '2026-08-01');
  const other = makeLog('log-2', '2026-08-02');

  function move(id: string, logId: string, localDate: LocalDateKey): WorkoutLogRevision {
    return { id, logId, parentId: null, createdAt: now, changes: { localDate, effectiveCompletedAt: `${localDate}T11:00:00.000+00:00` } };
  }

  it('两个方向合并得到同一修订集合，保存解决记录后再次同步不出现同一冲突', async () => {
    const left = move('left', original.id, '2026-08-02');
    const right = move('right', original.id, '2026-08-03');
    const local = makeState({ workoutLogs: [original, other], workoutLogRevisions: [left] });
    const remote = makeState({ workoutLogs: [original], workoutLogRevisions: [right] });
    expect(mergeTopLevelFields(remote, local).workoutLogRevisions).toEqual(mergeTopLevelFields(local, remote).workoutLogRevisions);

    const server = createMemoryServer(exportBackup(remote, now));
    const { merged } = await applyMergeSync(local, config, now, server.fetchImpl);
    const pending = await downloadBackup(config, server.fetchImpl);
    expect(pending.summary).toMatchObject({ logs: 2, revisions: 2, revisionConflicts: 1, revisionDiagnostics: 0 });
    expect(resolveWorkoutLogHistory(pending.backup.workoutLogs, pending.backup.workoutLogRevisions).logs).toEqual([original, other]);

    const resolution = { ...left, id: 'resolution', parentId: left.id, resolves: [left.id, right.id], changes: {} };
    const resolved = makeState({ ...merged, workoutLogRevisions: [resolution, right, left] });
    await applyMergeSync(resolved, config, now, server.fetchImpl);
    const retry = await applyMergeSync(local, config, now, server.fetchImpl);
    const downloaded = await downloadBackup(config, server.fetchImpl);
    expect(downloaded.summary).toMatchObject({ logs: 2, revisions: 3, revisionConflicts: 0, revisionDiagnostics: 0 });
    expect(retry.merged.workoutLogs).toEqual([original, other]);
    const effective = resolveWorkoutLogHistory(downloaded.backup.workoutLogs, downloaded.backup.workoutLogRevisions);
    expect(effective.logs.map(({ id, localDate }) => [id, localDate])).toEqual([[original.id, '2026-08-02'], [other.id, other.localDate]]);
  });

  it('两个同 ID 不同内容的修订都被保留，缺源和无效补丁也不会污染其他历史', async () => {
    const collision = move('collision', original.id, '2026-08-02');
    const orphan = move('orphan', 'missing-log', '2026-08-03');
    const invalid = { ...collision, id: 'invalid', changes: { sets: [{ exerciseKey: 'missing', setId: 'missing', weightKg: 62.5 }] } };
    const valid = move('valid', other.id, '2026-08-04');
    const remote = makeState({ workoutLogs: [original], workoutLogRevisions: [move(collision.id, original.id, '2026-08-03'), orphan] });
    const local = makeState({ workoutLogs: [original, other], workoutLogRevisions: [invalid, collision, valid] });
    expect(mergeTopLevelFields(remote, local).workoutLogRevisions).toEqual(mergeTopLevelFields(local, remote).workoutLogRevisions);
    const server = createMemoryServer(exportBackup(remote, now));
    await applyMergeSync(local, config, now, server.fetchImpl);
    await applyMergeSync(local, config, now, server.fetchImpl);
    const { backup, summary } = await downloadBackup(config, server.fetchImpl);
    expect(summary).toMatchObject({ logs: 2, revisions: 5, revisionConflicts: 0 });
    expect(backup.workoutLogRevisions.filter(({ id }) => id === 'collision')).toHaveLength(2);
    const effective = resolveWorkoutLogHistory(backup.workoutLogs, backup.workoutLogRevisions);
    expect(new Set(effective.diagnostics.map(({ reason }) => reason))).toEqual(new Set(['duplicate-id', 'missing-source', 'invalid-patch']));
    expect(summary.revisionDiagnostics).toBe(effective.diagnostics.length);
    expect(effective.logs.map(({ id, localDate }) => [id, localDate])).toEqual([[original.id, original.localDate], [other.id, '2026-08-04']]);
  });

  it('跨端去重保留修订引用的原始 ID，两个 ID 都被引用时远端不会被覆盖', async () => {
    const duplicate = { ...original, id: 'same-draft' };
    const remoteRevision = move('remote-revision', duplicate.id, '2026-08-02');
    const remote = makeState({ workoutLogs: [duplicate], workoutLogRevisions: [remoteRevision] });
    const local = makeState({ workoutLogs: [original] });
    expect(mergeTopLevelFields(remote, local).workoutLogs).toEqual([duplicate]);
    expect(mergeTopLevelFields(local, remote).workoutLogs).toEqual([duplicate]);

    const server = createMemoryServer(exportBackup(remote, now));
    const fetchImpl = vi.fn(server.fetchImpl);
    const snapshot = { ...local, workoutLogRevisions: [move('local-revision', original.id, '2026-08-03')] };
    await expect(applyMergeSync(snapshot, config, now, fetchImpl)).rejects.toThrow('两个已被更正引用的日志 ID');
    expect(fetchImpl.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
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
  it('setSyncMeta 记录同步时间，clearSyncMeta 重置为 null', async () => {
    await useUserStore.persist.rehydrate();
    useUserStore.setState({ lastSyncedAt: null, lastRemoteModified: null });
    await useUserStore.getState().setSyncMeta('2026-08-05T00:00:00.000Z', '2026-08-05T00:00:00.000Z');
    expect(useUserStore.getState().lastSyncedAt).toBe('2026-08-05T00:00:00.000Z');
    expect(useUserStore.getState().lastRemoteModified).toBe('2026-08-05T00:00:00.000Z');
    useUserStore.getState().clearSyncMeta();
    expect(useUserStore.getState().lastSyncedAt).toBeNull();
    expect(useUserStore.getState().lastRemoteModified).toBeNull();
  });
});
