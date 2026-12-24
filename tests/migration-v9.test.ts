import { describe, expect, it } from 'vitest';
import { defaultProfile, migratePersistedState, partializeUserState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { defaultAISettings } from '@/types/ai';
import type { SplitCount } from '@/types/training';

/** 构造一个包含旧 Profile 字段的 v8 状态 */
function makeLegacyV8State(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    favorites: ['0025'],
    recentViewed: [],
    recentSearches: [],
    compareIds: [],
    profile: {
      goal: 'hypertrophy',
      experience: 'beginner',
      availableEquipment: ['body weight', 'dumbbell'],
      location: 'home',
      preferredBodyParts: ['chest', 'back', 'upper legs'],
      excludedEquipment: [],
      avoidedPatterns: [],
      ...overrides,
    },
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
    aiSettings: { ...defaultAISettings },
  };
}

describe('持久化迁移 v8 -> v9（训练轮次偏好）', () => {
  it('availableDaysPerWeek 优先于 weeklyFrequency', () => {
    const legacy = makeLegacyV8State({
      weeklyFrequency: 3,
      availableDaysPerWeek: 4,
    });
    const migrated = migratePersistedState(legacy);
    expect(migrated.profile.preferredSplitCount).toBe(4);
    expect(migrated.profile).not.toHaveProperty('weeklyFrequency');
    expect(migrated.profile).not.toHaveProperty('availableDaysPerWeek');
  });

  it('只有 weeklyFrequency 时迁移为对应值', () => {
    const legacy = makeLegacyV8State({ weeklyFrequency: 5 });
    const migrated = migratePersistedState(legacy);
    expect(migrated.profile.preferredSplitCount).toBe(5);
  });

  it('只有 availableDaysPerWeek 时迁移为对应值', () => {
    const legacy = makeLegacyV8State({ availableDaysPerWeek: 6 });
    const migrated = migratePersistedState(legacy);
    expect(migrated.profile.preferredSplitCount).toBe(6);
  });

  it('旧值 1 或 2 迁移为 3', () => {
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: 1 })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: 2 })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({ availableDaysPerWeek: 1 })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({ availableDaysPerWeek: 2 })).profile.preferredSplitCount).toBe(3);
  });

  it('旧值大于 7 迁移为 7', () => {
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: 8 })).profile.preferredSplitCount).toBe(7);
    expect(migratePersistedState(makeLegacyV8State({ availableDaysPerWeek: 99 })).profile.preferredSplitCount).toBe(7);
  });

  it('旧值 3–7 原样保留', () => {
    for (const value of [3, 4, 5, 6, 7]) {
      const migrated = migratePersistedState(makeLegacyV8State({ weeklyFrequency: value }));
      expect(migrated.profile.preferredSplitCount).toBe(value);
    }
  });

  it('非数字、NaN、无穷值或缺失值回退到 3', () => {
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: NaN })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: Infinity })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({ weeklyFrequency: 'abc' })).profile.preferredSplitCount).toBe(3);
    expect(migratePersistedState(makeLegacyV8State({})).profile.preferredSplitCount).toBe(3);
  });

  it('迁移后新状态不包含旧字段', () => {
    const legacy = makeLegacyV8State({ weeklyFrequency: 4, availableDaysPerWeek: 5 });
    const migrated = migratePersistedState(legacy);
    expect(migrated.profile).not.toHaveProperty('weeklyFrequency');
    expect(migrated.profile).not.toHaveProperty('availableDaysPerWeek');
  });

  it('已有 preferredSplitCount 的 v9 状态原样保留', () => {
    const legacy = makeLegacyV8State({ preferredSplitCount: 5 });
    const migrated = migratePersistedState(legacy);
    expect(migrated.profile.preferredSplitCount).toBe(5);
    expect(migrated.profile).not.toHaveProperty('weeklyFrequency');
    expect(migrated.profile).not.toHaveProperty('availableDaysPerWeek');
  });

  it('已有非整数 preferredSplitCount 迁移为最近的合法整数', () => {
    expect(migratePersistedState(makeLegacyV8State({ preferredSplitCount: 4.4 })).profile.preferredSplitCount).toBe(4);
    expect(migratePersistedState(makeLegacyV8State({ preferredSplitCount: 6.6 })).profile.preferredSplitCount).toBe(7);
  });

  it('迁移不修改计划分化数、周期进度、草稿和历史', () => {
    const legacy = makeLegacyV8State({ weeklyFrequency: 5 });
    legacy.plans = [{
      id: 'plan-1',
      name: '三分化',
      splitCount: 3 as SplitCount,
      sessions: [{ id: 's1', name: '第 1 练', order: 0, exercises: [] }],
      currentSessionIndex: 1,
      cycleNumber: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }];
    legacy.activePlanId = 'plan-1';
    const legacyLogs = [{
      id: 'log-1',
      sourceDraftId: 'wd-1',
      planId: 'plan-1',
      planNameSnapshot: '三分化',
      planSessionId: 's1',
      sessionNameSnapshot: '第 1 练',
      sessionOrderSnapshot: 0,
      cycleNumber: 1,
      localDate: '2026-08-01',
      startedAt: '2026-08-01T10:00:00.000Z',
      completedAt: '2026-08-01T11:00:00.000Z',
      exercises: [],
      completedCycle: false,
    }];
    const legacyDraft = {
      id: 'wd-1',
      planId: 'plan-1',
      planSessionId: 's1',
      cycleNumber: 2,
      startedAt: '2026-08-05T10:00:00.000Z',
      updatedAt: '2026-08-05T10:30:00.000Z',
      exercises: [],
    };
    legacy.workoutLogs = legacyLogs;
    legacy.activeWorkout = legacyDraft;

    const migrated = migratePersistedState(legacy);
    expect(migrated.plans[0]!.splitCount).toBe(3);
    expect(migrated.plans[0]!.currentSessionIndex).toBe(1);
    expect(migrated.plans[0]!.cycleNumber).toBe(2);
    expect(migrated.activeWorkout).toEqual({ ...legacyDraft, source: 'plan' });
    expect(migrated.workoutLogs).toEqual(legacyLogs.map((log) => ({ ...log, source: 'plan' })));
  });

  it('迁移保留收藏、AI 设置和引导完成状态', () => {
    const legacy = makeLegacyV8State({ weeklyFrequency: 4 });
    legacy.aiSettings = { apiKey: 'sk-test', consentAccepted: true, enabled: false };
    legacy.chatSessions = [
      { id: 'chat-1', title: '测试', messages: [], createdAt: '', updatedAt: '' },
    ];

    const migrated = migratePersistedState(legacy);
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.aiSettings.apiKey).toBe('');
    expect(migrated.aiSettings.consentAccepted).toBe(true);
    expect(migrated.aiSettings.enabled).toBe(false);
    expect(migrated.chatSessions).toHaveLength(1);
    expect(migrated.onboardingCompleted).toBe(true);
  });

  it('v8 状态连续迁移到当前版本时保留所有用户数据域', () => {
    const legacy = makeLegacyV8State({ weeklyFrequency: 4 });
    legacy.plans = [{
      id: 'plan-v8',
      name: '旧计划',
      splitCount: 4,
      sessions: [],
      currentSessionIndex: 0,
      cycleNumber: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    }];
    legacy.activePlanId = 'plan-v8';
    const legacyDraft = {
      id: 'draft-v8',
      planId: 'plan-v8',
      planSessionId: 'session-v8',
      cycleNumber: 2,
      startedAt: '2026-08-05T10:00:00.000Z',
      updatedAt: '2026-08-05T10:10:00.000Z',
      exercises: [],
    };
    const legacyLogs = [{
      id: 'log-v8',
      sourceDraftId: 'draft-v8',
      planId: 'plan-v8',
      planNameSnapshot: '旧计划',
      planSessionId: 'session-v8',
      sessionNameSnapshot: '第 1 练',
      sessionOrderSnapshot: 0,
      cycleNumber: 2,
      localDate: '2026-08-05',
      startedAt: '2026-08-05T10:00:00.000Z',
      completedAt: '2026-08-05T11:00:00.000Z',
      exercises: [],
      completedCycle: false,
    }];
    legacy.activeWorkout = legacyDraft;
    legacy.workoutLogs = legacyLogs;
    const legacyWeight = {
      id: 'weight-v8',
      weightKg: 72.4,
      recordedAt: '2026-08-05T08:00:00.000Z',
      source: 'manual',
    };
    legacy.bodyWeightRecords = [legacyWeight];
    legacy.chatSessions = [{
      id: 'chat-v8',
      title: '旧对话',
      messages: [],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    }];
    legacy.aiSettings = {
      apiKey: 'sk-local',
      consentAccepted: true,
      enabled: false,
      selectedModelId: 'deepseek-v4-pro',
    };

    const migrated = migratePersistedState(legacy);
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.plans).toEqual(legacy.plans);
    expect(migrated.activeWorkout).toEqual({ ...legacyDraft, source: 'plan' });
    expect(migrated.workoutLogs).toEqual(legacyLogs.map((log) => ({ ...log, source: 'plan' })));
    expect(migrated.bodyWeightRecords).toEqual([{ ...legacyWeight, localDate: '2026-08-05', dateFromTimestamp: true }]);
    expect(migratePersistedState(migrated, USER_STATE_VERSION).bodyWeightRecords).toEqual(migrated.bodyWeightRecords);
    expect(migrated.chatSessions).toEqual(legacy.chatSessions);
    expect(migrated.aiSettings).toEqual({ apiKey: '', consentAccepted: true, enabled: false, selectedModelId: 'deepseek-v4-pro' });
    expect(migrated.profile.preferredSplitCount).toBe(4);
  });
});

describe('partializeUserState 不包含旧字段', () => {
  it('partialize 结果中 profile 只有 preferredSplitCount', () => {
    const state = migratePersistedState(makeLegacyV8State({ weeklyFrequency: 4, availableDaysPerWeek: 5 }));
    const partialized = partializeUserState(state);
    expect(partialized.profile).toHaveProperty('preferredSplitCount', 5);
    expect(partialized.profile).not.toHaveProperty('weeklyFrequency');
    expect(partialized.profile).not.toHaveProperty('availableDaysPerWeek');
  });

  it('defaultProfile 包含 preferredSplitCount 且默认为 3', () => {
    expect(defaultProfile.preferredSplitCount).toBe(3);
    expect(defaultProfile).not.toHaveProperty('weeklyFrequency');
    expect(defaultProfile).not.toHaveProperty('availableDaysPerWeek');
  });
});
