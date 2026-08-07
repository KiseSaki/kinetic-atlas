import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseById } from '@/data';
import { exportBackup, parseBackup, summarizeBackup } from '@/services/backup-service';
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

function makeState(): PersistedUserState {
  return {
    favorites: ['0025'],
    recentViewed: ['0032'],
    recentSearches: ['胸肌'],
    compareIds: ['0025'],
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
    workoutRestStartedAt: null,
    lastSyncedAt: null,
    lastRemoteModified: null,
    achievements: [],
    bodyWeightRecords: [],
    onboardingCompleted: true,
    chatSessions: [],
    aiSettings: { apiKey: '', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
  };
}

describe('备份导出与解析', () => {
  it('导出包含应用标识、版本、时间戳与完整状态', () => {
    const json = exportBackup(makeState(), '2026-08-05T00:00:00.000Z');
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(parsed.app).toBe('kinetic-atlas');
    expect(parsed.backupVersion).toBe(1);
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
    expect(restored.workoutLogs[0]!.planNameSnapshot).toBe('四分化');
    expect(restored.profile.goal).toBe('strength');
  });

  it('备份 JSON 不包含 API Key，但保留模型选择', () => {
    const state = makeState();
    state.aiSettings = { ...state.aiSettings, apiKey: 'sk-secret-key', selectedModelId: 'deepseek-v4-pro' };
    const json = exportBackup(state, '2026-08-05T00:00:00.000Z');
    expect(json).not.toContain('sk-secret-key');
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
    expect(backup.data.workoutRestStartedAt).toBeNull();
  });
});

describe('备份摘要与 store 导入闭环', () => {
  beforeEach(() => {
    storage.clear();
    useUserStore.setState({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
      workoutSkips: [],
      workoutRestStartedAt: null,
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      onboardingCompleted: false,
    });
  });

  it('摘要统计计划、日志、跳过与收藏数量', () => {
    const summary = summarizeBackup(parseBackup(exportBackup(makeState(), '2026-08-05T00:00:00.000Z')));
    expect(summary.plans).toBe(1);
    expect(summary.logs).toBe(1);
    expect(summary.skips).toBe(1);
    expect(summary.favorites).toBe(1);
    expect(summary.bodyWeightRecords).toBe(0);
  });

  it('store 导入备份后恢复训练数据', () => {
    const json = exportBackup(makeState(), '2026-08-05T00:00:00.000Z');
    const summary = useUserStore.getState().importBackup(json);
    const state = useUserStore.getState();
    expect(summary.plans).toBe(1);
    expect(state.plans).toHaveLength(1);
    expect(state.workoutLogs).toHaveLength(1);
    expect(state.workoutSkips).toHaveLength(1);
    expect(state.activePlanId).toBe('plan-1');
    expect(state.profile.goal).toBe('strength');
  });

  it('store 导入备份时保留本机 API Key', () => {
    useUserStore.getState().updateAISettings({ apiKey: 'sk-local' });
    const legacy = JSON.stringify({
      app: 'kinetic-atlas',
      backupVersion: 0,
      exportedAt: '2026-08-05T00:00:00.000Z',
      data: { ...makeState(), aiSettings: { apiKey: 'sk-remote', consentAccepted: true, enabled: true } },
    });
    useUserStore.getState().importBackup(legacy);
    expect(useUserStore.getState().aiSettings.apiKey).toBe('sk-local');
    expect(useUserStore.getState().aiSettings.consentAccepted).toBe(true);
  });

  it('store 导出备份包含当前所有训练数据', () => {
    const bench = exerciseById.get('0025')!;
    const plan = useUserStore.getState().createPlan({
      name: '导出计划',
      splitCount: 3,
      sessions: [{ name: '第 1 练', exercises: [{ id: 'pe1', exerciseId: bench.id, order: 0, prescription: { sets: 3 } }] }],
    });
    const json = useUserStore.getState().createBackup();
    const backup = parseBackup(json);
    expect(backup.data.plans[0]!.id).toBe(plan.id);
    expect(backup.data.plans[0]!.name).toBe('导出计划');
  });
});
