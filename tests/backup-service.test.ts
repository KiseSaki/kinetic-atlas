import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiCredential } from '@/services/ai-credential';
import { exerciseById } from '@/data';
import { chatDeletionImpact, exportBackup, parseBackup, summarizeBackup } from '@/services/backup-service';
import { applyMergeSync, mergeTopLevelFields, type FetchLike } from '@/services/sync-service';
import { prepareWorkoutLogRevision, resolveWorkoutLogHistory, workoutLogEditableRows } from '@/services/workout-log-revision-service';
import { createUserStateStorage, defaultProfile, migratePersistedState, USER_STATE_STORAGE_KEY, USER_STATE_VERSION, type PersistedUserState } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import type { ManualWorkoutLog, PlanWorkoutLog, WorkoutLogRevision, WorkoutSetDraft } from '@/types/training';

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

function makeState(): PersistedUserState {
  return {
    favorites: ['0025'],
    recentViewed: ['0032'],
    recentSearches: ['胸肌'],
    compareIds: ['0025'],
    customExercises: [],
    profile: { ...defaultProfile, goal: 'strength' },
    plans: [{
      id: 'plan-1',
      name: '四分化',
      splitCount: 4,
      sessions: [{ id: 's1', name: '第 1 练', order: 0, exercises: [{ id: 'pe1', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] }],
      currentSessionIndex: 0,
      cycleNumber: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }],
    activePlanId: 'plan-1',
    activeWorkout: null,
    workoutLogs: [{
      source: 'plan',
      id: 'log-1',
      sourceDraftId: 'wd-1',
      planId: 'plan-1',
      planNameSnapshot: '四分化',
      planSessionId: 's1',
      sessionNameSnapshot: '第 1 练',
      sessionOrderSnapshot: 0,
      cycleNumber: 1,
      localDate: '2026-08-03',
      startedAt: '2026-08-03T10:00:00.000Z',
      completedAt: '2026-08-03T11:00:00.000Z',
      exercises: [{ planExerciseId: 'pe1', exerciseId: '0025', chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press', completed: true, actualSets: 3 }],
      completedCycle: false,
    }],
    workoutLogRevisions: [],
    workoutCombinations: [],
    workoutCombinationDeletions: [],
    workoutSkips: [{
      id: 'skip-1',
      planId: 'plan-1',
      planNameSnapshot: '四分化',
      planSessionId: 's1',
      sessionNameSnapshot: '第 1 练',
      sessionOrderSnapshot: 0,
      cycleNumber: 1,
      localDate: '2026-08-04',
      reason: '身体疲劳',
      createdAt: '2026-08-04T09:00:00.000Z',
    }],
    lastSyncedAt: null,
    lastRemoteModified: null,
    achievements: [],
    bodyWeightRecords: [],
    onboardingCompleted: true,
    chatSessions: [],
    aiSettings: { apiKey: '', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
  };
}

const legacyExportedAt = '2026-08-05T00:00:00.000Z';

function makeLegacyDuplicates() {
  const state = makeState();
  const base = state.workoutLogs[0] as PlanWorkoutLog;
  const row = base.exercises[0]!;
  const set = (id: string, reps: number, weightKg?: number): WorkoutSetDraft => ({
    id, type: 'working', reps, ...(weightKg === undefined ? {} : { weightKg }),
  });
  const log: PlanWorkoutLog = { ...base, exercises: [
    { ...row, sets: [set('same', 8, 50), set('other', 7), set('same', 6, 0), set('other', 5, 60), set('across', 4, 65)] },
    { ...row, planExerciseId: 'pe2', completed: false, sets: [set('same', 10), set('same', 9), set('across', 8)] },
    { ...row, planExerciseId: 'pe3', sets: [set('legacy-set:1:1:same', 7, 50), set('single', 5, 60)] },
    { ...row, planExerciseId: 'pe4', setModel: 'confirmed', plannedSetCount: 1,
      sets: [{ ...set('same', 8, 60), confirmedAt: base.completedAt }] },
  ] };
  state.workoutLogs = [log];
  const legacyJson = JSON.stringify({
    app: 'kinetic-atlas', backupVersion: 1, exportedAt: legacyExportedAt, data: { ...state, workoutLogs: [{ ...log, source: undefined }] },
  });
  return { state, log, legacyJson };
}

describe('备份导出与解析', () => {
  it('导出包含应用标识、版本、时间戳与完整状态', () => {
    const json = exportBackup(makeState(), '2026-08-05T00:00:00.000Z');
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(parsed.app).toBe('kinetic-atlas');
    expect(parsed.backupVersion).toBe(1);
    expect(parsed.stateVersion).toBe(USER_STATE_VERSION);
    expect(parsed.exportedAt).toBe('2026-08-05T00:00:00.000Z');
    const data = parsed.data as PersistedUserState;
    expect(data.plans).toHaveLength(1);
    expect(data.workoutLogs).toHaveLength(1);
    expect(data.workoutSkips).toHaveLength(1);
    expect(data.favorites).toEqual(['0025']);
  });

  it('导出再解析可还原相同状态', () => {
    const state = makeState();
    const restored = parseBackup(exportBackup(state, '2026-08-05T00:00:00.000Z')).data;
    expect(restored.plans).toHaveLength(1);
    expect(restored.plans[0]!.name).toBe('四分化');
    expect(restored.workoutLogs[0]).toMatchObject({ source: 'plan', planNameSnapshot: '四分化' });
    expect(restored.profile.goal).toBe('strength');
  });

  it('备份清除本机密钥及授权并保留模型选择', () => {
    const state = makeState();
    state.aiSettings = { ...state.aiSettings, apiKey: 'sk-secret-key', consentAccepted: true, selectedModelId: 'deepseek-v4-pro' };
    const json = exportBackup(state, '2026-08-05T00:00:00.000Z');
    expect(json).not.toContain('sk-secret-key');
    expect(JSON.parse(json).data.aiSettings.consentAccepted).toBe(false);
    const restored = parseBackup(json).data;
    expect(restored.aiSettings.apiKey).toBe('');
    expect(restored.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });

  it('备份保留 selectedModelId', () => {
    const state = makeState();
    state.aiSettings.selectedModelId = 'deepseek-v4-pro';
    const restored = parseBackup(exportBackup(state, '2026-08-05T00:00:00.000Z')).data;
    expect(restored.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });

  it('旧备份缺少 selectedModelId 时迁移补默认值', () => {
    const legacy = {
      app: 'kinetic-atlas',
      backupVersion: 0,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: {
        ...makeState(),
        aiSettings: { apiKey: 'sk-old', consentAccepted: true, enabled: true },
      },
    };
    const restored = parseBackup(JSON.stringify(legacy)).data;
    expect(restored.aiSettings.selectedModelId).toBe('deepseek-v4-flash');
    expect(restored.aiSettings.apiKey).toBe('');
    expect(restored.aiSettings.consentAccepted).toBe(false);
  });

  it('非本应用备份或非法 JSON 抛出可读错误', () => {
    expect(() => parseBackup('not json')).toThrow(/不是有效的 JSON/);
    expect(() => parseBackup('{"app":"other","data":{}}')).toThrow(/不是 Kinetic Atlas/);
    expect(() => parseBackup('{"app":"kinetic-atlas"}')).toThrow(/缺少数据内容/);
  });
});

describe('备份结构升级兼容', () => {
  it('旧版本备份（缺少 v4 新字段）导入时归一化，不丢基础字段', () => {
    // 模拟第二版之前的旧备份：没有 workoutSkips / workoutRestStartedAt / archivedAt
    const legacy = {
      app: 'kinetic-atlas',
      backupVersion: 0,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: {
        favorites: ['0025'],
        recentViewed: ['0032'],
        recentSearches: [],
        compareIds: [],
        profile: { ...defaultProfile, goal: 'beginner' },
        plans: [{
          id: 'plan-legacy',
          name: '旧计划',
          splitCount: 3,
          sessions: [],
          currentSessionIndex: 0,
          cycleNumber: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }],
        activePlanId: 'plan-legacy',
        activeWorkout: null,
        workoutLogs: [],
      },
    };
    const backup = parseBackup(JSON.stringify(legacy));
    expect(backup.data.favorites).toEqual(['0025']);
    expect(backup.data.profile.goal).toBe('beginner');
    expect(backup.data.plans).toHaveLength(1);
    expect(backup.data.workoutSkips).toEqual([]);
    expect(backup.data.activeWorkout).toBeNull();
  });

  it.each([10, 11, 12, 13, 14, 15, 16, 17])('v%i 旧备份升级并再次读写后保留历史和其他训练数据', (stateVersion) => {
    const current = makeState();
    const legacy = {
      ...current,
      workoutLogs: current.workoutLogs.map((log) => ({ ...log, source: stateVersion < 16 ? undefined : log.source })),
      workoutLogRevisions: undefined,
    };
    const exportedAt = '2026-08-05T00:00:00.000Z';
    const first = parseBackup(JSON.stringify({ app: 'kinetic-atlas', backupVersion: 1, stateVersion, exportedAt, data: legacy }));
    expect(first.stateVersion).toBe(USER_STATE_VERSION);
    expect(first.data).toEqual({ ...current, chatSessionDeletions: [], bodyWeightDeletions: [] });
    expect(parseBackup(exportBackup(first.data, exportedAt))).toEqual(first);
  });

  it('本机 v17 升级保留脱敏恢复副本，修订写入后能重新启动读取', async () => {
    const key = 'fixture';
    const current = makeState();
    const createdAt = '2026-08-05T00:00:00.000Z';
    const revision: WorkoutLogRevision = {
      id: 'move-day', logId: 'log-1', parentId: null, createdAt,
      changes: { localDate: '2026-08-04', effectiveCompletedAt: '2026-08-04T11:00:00.000+00:00' },
    };
    const legacy = { ...current, workoutLogRevisions: undefined, aiSettings: { ...current.aiSettings, apiKey: 'sk-fixture' } };
    const values = new Map([[key, JSON.stringify({ version: 17, state: legacy })]]);
    const disk = {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => { values.set(name, value); },
      removeItem: (name: string) => { values.delete(name); },
    };
    const adapter = createUserStateStorage(disk);
    const restored = await adapter.getItem(key);
    expect(restored?.state.workoutLogRevisions).toEqual([]);
    const recovery = JSON.parse(values.get(`${key}-before-v${USER_STATE_VERSION}`)!);
    expect(recovery).toMatchObject({ version: 17, state: { workoutLogs: current.workoutLogs, aiSettings: { apiKey: '' } } });
    expect(recovery.state).not.toHaveProperty('workoutLogRevisions');

    await adapter.setItem(key, { version: USER_STATE_VERSION, state: { ...restored!.state, workoutLogRevisions: [revision] } });
    const restarted = await createUserStateStorage(disk).getItem(key);
    expect(restarted).toMatchObject({ version: USER_STATE_VERSION, state: { workoutLogs: current.workoutLogs, workoutLogRevisions: [revision] } });
  });

  it('JSON 恢复按原始身份去重，并拒绝未来版本或损坏的修订容器', () => {
    const state = makeState();
    const exportedAt = '2026-08-05T00:00:00.000Z';
    const log = state.workoutLogs[0]!;
    const sameSource = { ...log, id: 'log-duplicate' };
    const revision: WorkoutLogRevision = {
      id: 'move-day', logId: log.id, parentId: null, createdAt: exportedAt,
      changes: { localDate: '2026-08-04', effectiveCompletedAt: '2026-08-04T11:00:00.000+00:00' },
    };
    const envelope = {
      app: 'kinetic-atlas', backupVersion: 1, stateVersion: 18, exportedAt,
      data: { ...state, workoutLogs: [log, sameSource], workoutLogRevisions: [revision, revision] },
    };
    const restored = parseBackup(JSON.stringify(envelope));
    expect(restored.data.workoutLogs).toEqual([log]);
    expect(summarizeBackup(restored).revisions).toBe(1);
    expect(() => parseBackup(JSON.stringify({ ...envelope, stateVersion: USER_STATE_VERSION + 1 }))).toThrow('较新版本');
    expect(() => parseBackup(JSON.stringify({ ...envelope, data: { ...envelope.data, workoutLogRevisions: {} } }))).toThrow('修订列表格式无效');
  });

  it('破损修订保留隔离诊断，未知内容不会被再次导出', () => {
    const state = makeState();
    const exportedAt = '2026-08-05T00:00:00.000Z';
    const invalid = { id: 'bad-revision', logId: 'log-1', changes: { note: '虚构备注' } };
    const backup = parseBackup(JSON.stringify({
      app: 'kinetic-atlas', backupVersion: 1, stateVersion: 18, exportedAt, data: { ...state, workoutLogRevisions: [invalid] },
    }));
    expect(backup.data.workoutLogs).toEqual(state.workoutLogs);
    expect(summarizeBackup(backup)).toMatchObject({ revisions: 1, revisionConflicts: 0, revisionDiagnostics: 1 });
    const exported = exportBackup(backup.data, exportedAt);
    expect(exported).not.toContain('虚构备注');
    expect(parseBackup(exported)).toEqual(backup);
  });

  it('旧组修复保留合法更正并隔离会误命中新标识的旧修订', () => {
    const { state, log } = makeLegacyDuplicates();
    const revision = (id: string, setId: string, parentId: string | null = null): WorkoutLogRevision => ({
      id, logId: log.id, parentId, createdAt: legacyExportedAt, changes: { sets: [{ exerciseKey: 'plan:pe1', setId, weightKg: 72.5 }] },
    });
    const saved = revision('saved', 'across');
    const oldAmbiguous = revision('old-ambiguous', 'same');
    const oldCollision = revision('old-collision', 'legacy-set:1:1:same:1', 'saved');
    const raw = { ...state, workoutLogRevisions: [saved, oldAmbiguous, oldCollision] };
    const originalText = JSON.stringify(raw);
    const restored = migratePersistedState(raw, USER_STATE_VERSION);
    expect(JSON.stringify(raw)).toBe(originalText);
    expect(restored.workoutLogRevisions).toEqual([saved, oldAmbiguous, {
      kind: 'quarantined', reason: 'invalid-patch', id: oldCollision.id, logId: log.id,
    }]);
    const parsed = parseBackup(exportBackup(restored, legacyExportedAt)).data;
    expect(parsed.workoutLogRevisions).toEqual(restored.workoutLogRevisions);
    const view = resolveWorkoutLogHistory(parsed.workoutLogs, parsed.workoutLogRevisions).byLog.get(log.id)!;
    expect(view.headId).toBe(saved.id);
    expect(view.diagnostics).toEqual(expect.arrayContaining([
      { logId: log.id, revisionId: oldAmbiguous.id, reason: 'invalid-patch' },
      { logId: log.id, revisionId: oldCollision.id, reason: 'invalid-patch' },
    ]));
    expect(view.effective.exercises[0]!.sets!.map(({ weightKg }) => weightKg)).toEqual([50, undefined, 0, 60, 72.5]);
    const row = workoutLogEditableRows(view.effective)[0]!;
    const result = prepareWorkoutLogRevision(view, {
      kind: 'edit', logId: log.id, expectedHeadId: saved.id,
      changes: { sets: [{ exerciseKey: row.exerciseKey, setId: row.sets[2]!.setId, weightKg: 20 }] },
    }, 'new-edit', legacyExportedAt);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    const effective = resolveWorkoutLogHistory(parsed.workoutLogs, [...parsed.workoutLogRevisions, result.revision]).logs[0]!;
    expect(effective.exercises[0]!.sets!.map(({ weightKg }) => weightKg)).toEqual([50, undefined, 20, 60, 72.5]);
  });

  it('模拟 WebDAV 交叉合并旧组和已修复组，保留修复后同时产生的有效更正', async () => {
    const { state, log, legacyJson } = makeLegacyDuplicates();
    const local = parseBackup(legacyJson).data;
    const first = workoutLogEditableRows(local.workoutLogs[0]!)[0]!;
    local.workoutLogRevisions = [{
      id: 'local-edit', logId: log.id, parentId: null, createdAt: legacyExportedAt,
      changes: { sets: [{ exerciseKey: first.exerciseKey, setId: first.sets[0]!.setId, weightKg: 55 }] },
    }];
    // 用不同日志 ID 模拟另一端针对相同草稿产生的旧快照，唯一保留已被更正引用的日志。
    const legacyRemote = { ...state, workoutLogs: [{ ...log, id: 'remote-log' }] };
    expect(mergeTopLevelFields(legacyRemote, local).workoutLogs).toEqual(local.workoutLogs);
    expect(mergeTopLevelFields(local, legacyRemote).workoutLogs).toEqual(local.workoutLogs);

    let remoteJson = JSON.stringify({ ...JSON.parse(legacyJson), data: legacyRemote });
    const fetch: FetchLike = async (_url, { method, body, headers }) => {
      if (method === 'PUT') {
        expect(headers?.['If-Match']).toBe('"fixture-v1"');
        remoteJson = body!;
      }
      return { status: method === 'GET' ? 200 : 204, text: async () => remoteJson,
        headers: { get: (name) => name.toLowerCase() === 'etag' ? '"fixture-v1"' : null } };
    };
    const config = { baseUrl: 'https://backup.example.test', username: 'fixture', password: 'fixture' };
    const firstSync = await applyMergeSync(local, config, legacyExportedAt, fetch);
    const secondSync = await applyMergeSync(firstSync.merged, config, legacyExportedAt, fetch);
    expect(secondSync.merged.workoutLogs).toEqual(local.workoutLogs);
    expect(secondSync.merged.workoutLogRevisions).toEqual(local.workoutLogRevisions);
    const history = resolveWorkoutLogHistory(secondSync.merged.workoutLogs, secondSync.merged.workoutLogRevisions);
    expect(history.diagnostics).toEqual([]);
    expect(history.logs[0]!.exercises[0]!.sets![0]!.weightKg).toBe(55);
  });
});

describe('备份摘要与 store 导入闭环', () => {
  beforeEach(async () => {
    storage.clear();
    await useUserStore.persist.rehydrate();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
      workoutLogRevisions: [],
      workoutSkips: [],
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      chatSessions: [],
      chatSessionDeletions: [],
      onboardingCompleted: false,
    });
  });

  it('摘要统计计划、日志、跳过与收藏数量', () => {
    const summary = summarizeBackup(parseBackup(exportBackup(makeState(), '2026-08-05T00:00:00.000Z')));
    expect(summary.plans).toBe(1);
    expect(summary.logs).toBe(1);
    expect(summary.revisions).toBe(0);
    expect(summary.revisionConflicts).toBe(0);
    expect(summary.revisionDiagnostics).toBe(0);
    expect(summary.skips).toBe(1);
    expect(summary.favorites).toBe(1);
    expect(summary.bodyWeightRecords).toBe(0);
  });

  it('store 导入备份后恢复训练数据', async () => {
    const json = exportBackup(makeState(), '2026-08-05T00:00:00.000Z');
    const summary = await useUserStore.getState().importBackup(json);
    const state = useUserStore.getState();
    expect(summary.plans).toBe(1);
    expect(state.plans).toHaveLength(1);
    expect(state.workoutLogs).toHaveLength(1);
    expect(state.workoutSkips).toHaveLength(1);
    expect(state.activePlanId).toBe('plan-1');
    expect(state.profile.goal).toBe('strength');
  });

  it('v30 本机旧日志和缺少数据版本的反复导入按原顺序修复同一批组', async () => {
    const { state, log, legacyJson } = makeLegacyDuplicates();
    const manual: ManualWorkoutLog = {
      source: 'manual', id: 'manual-log', entryId: 'manual-event', localDate: log.localDate, recordedAt: legacyExportedAt,
      exercises: [{ source: { kind: 'temporary' }, exerciseInstanceId: 'manual-row', exerciseId: '0025',
        chineseNameSnapshot: '卧推', englishNameSnapshot: 'Bench Press', completed: true, setModel: 'manual',
        sets: [{ id: 'same', type: 'working', reps: 10, weightKg: 0 }] }],
    };
    storage.set(USER_STATE_STORAGE_KEY, JSON.stringify({ version: USER_STATE_VERSION, state: { ...state, workoutLogs: [log, manual] } }));
    await useUserStore.persist.rehydrate();
    const [repaired, manualRestored] = useUserStore.getState().workoutLogs;
    expect(manualRestored).toEqual(manual);
    expect(repaired!.exercises.map(({ sets }) => sets!.map(({ id }) => id))).toEqual([
      ['legacy-set:1:1:same:1', 'legacy-set:1:2:other', 'legacy-set:1:3:same', 'legacy-set:1:4:other', 'across'],
      ['legacy-set:2:1:same', 'legacy-set:2:2:same', 'across'],
      ['legacy-set:1:1:same', 'single'], ['same'],
    ]);
    const withoutSetIds = (value: PlanWorkoutLog) => ({ ...value, exercises: value.exercises.map((exercise) => ({
      ...exercise, sets: exercise.sets!.map((set) => ({ ...set, id: '' })),
    })) });
    expect(withoutSetIds(repaired as PlanWorkoutLog)).toEqual(withoutSetIds(log));
    const first = workoutLogEditableRows(repaired!)[0]!;
    expect(first.sets.map(({ setId }) => setId)).toEqual(repaired!.exercises[0]!.sets!.map(({ id }) => id));

    await useUserStore.getState().importBackup(legacyJson);
    expect(useUserStore.getState().workoutLogs).toEqual([repaired]);
    await useUserStore.getState().importBackup(legacyJson);
    expect(useUserStore.getState().workoutLogs).toEqual([repaired]);
    await useUserStore.persist.rehydrate();
    expect(useUserStore.getState().workoutLogs).toEqual([repaired]);
  });

  it('旧文件导入先预览过滤数量，实际导入不复活已删会话，保留未见会话和删除依据', async () => {
    const now = '2026-08-01T00:00:00.000Z';
    const chat = (id: string) => ({
      id, createdAt: now, updatedAt: now, title: '标题-' + id,
      messages: [{ id: 'msg-' + id, role: 'user' as const, content: '正文-' + id, timestamp: now }],
    });
    const file = JSON.stringify({
      app: 'kinetic-atlas', backupVersion: 1, stateVersion: 28, exportedAt: now,
      data: { ...makeState(), chatSessions: [chat('x'), chat('y')] },
    });
    const before = parseBackup(file);
    expect(before.data.chatSessionDeletions).toEqual([]);
    expect(summarizeBackup(before)).toMatchObject({ chatSessions: 2, chatSessionDeletions: 0 });
    useUserStore.setState({ chatSessionDeletions: ['x'] });
    expect(chatDeletionImpact(useUserStore.getState(), before.data)).toEqual({ local: 0, incoming: 1, pending: 1 });
    const applied = await useUserStore.getState().importBackup(file);
    expect(applied).toMatchObject({ chatSessions: 1, chatSessionDeletions: 1 });
    const safe = useUserStore.getState().createBackup();
    expect(safe).not.toMatch(/标题-x|正文-x/u);
    expect(parseBackup(safe).data.chatSessions).toEqual([chat('y')]);

    const incoming = exportBackup({ ...before.data, chatSessionDeletions: ['y', 'y'] }, now);
    expect(incoming).not.toMatch(/标题-y|正文-y/u);
    expect(chatDeletionImpact(useUserStore.getState(), parseBackup(incoming).data)).toEqual({ local: 1, incoming: 1, pending: 1 });
    expect(await useUserStore.getState().importBackup(incoming)).toMatchObject({ chatSessions: 0, chatSessionDeletions: 2 });
    expect(useUserStore.getState().chatSessionDeletions).toEqual(['x', 'y']);
  });

  it('store 导入备份时保留本机 API Key 和授权', async () => {
    await aiCredential.save('sk-local');
    useUserStore.getState().setAIConsent(false);
    const legacy = JSON.stringify({
      app: 'kinetic-atlas',
      backupVersion: 0,
      exportedAt: '2026-08-05T00:00:00.000Z',
      data: { ...makeState(), aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: true } },
    });
    await useUserStore.getState().importBackup(legacy);
    expect(useUserStore.getState().aiSettings.apiKey).toBe('');
    expect(aiCredential.readKey()).toBe('sk-local');
    expect(useUserStore.getState().aiSettings.consentAccepted).toBe(false);
    useUserStore.getState().setAIConsent(true);
    await useUserStore.getState().importBackup(legacy);
    expect(useUserStore.getState().aiSettings.consentAccepted).toBe(true);
  });

  it('store 导出备份包含当前所有训练数据', () => {
    const bench = exerciseById.get('0025')!;
    const plan = useUserStore.getState().createPlan({
      name: '导出计划',
      splitCount: 3,
      sessions: Array.from({ length: 3 }, (_, index) => ({
        name: `第 ${index + 1} 练`,
        exercises: [{ id: `pe${index + 1}`, exerciseId: bench.id, order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }],
      })),
    });
    const json = useUserStore.getState().createBackup();
    const backup = parseBackup(json);
    expect(backup.data.plans[0]!.id).toBe(plan.id);
    expect(backup.data.plans[0]!.name).toBe('导出计划');
  });
});
