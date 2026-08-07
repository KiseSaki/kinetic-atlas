import { describe, expect, it } from 'vitest';
import { defaultProfile, migratePersistedState, partializeUserState } from '@/stores/user-persistence';
import { defaultAISettings } from '@/types/ai';

describe('持久化迁移 v7 -> v8（AI 字段）', () => {
  it('旧状态（无 chatSessions 和 aiSettings）迁移后初始化 AI 字段', () => {
    const legacyV7 = {
      favorites: ['0025'],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: { ...defaultProfile, goal: 'strength' },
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
    };
    const migrated = migratePersistedState(legacyV7);
    expect(migrated.chatSessions).toEqual([]);
    expect(migrated.aiSettings).toEqual(defaultAISettings);
    expect(migrated.aiSettings.apiKey).toBe('');
    expect(migrated.aiSettings.consentAccepted).toBe(false);
    expect(migrated.aiSettings.enabled).toBe(true);
    // 旧字段保持不变
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.onboardingCompleted).toBe(true);
  });

  it('新状态保留已有的 chatSessions 和 aiSettings', () => {
    const state = {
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
      chatSessions: [
        { id: 'chat-1', title: '测试对话', messages: [], createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
      ],
      aiSettings: { apiKey: 'sk-test-key', consentAccepted: true, enabled: false },
    };
    const migrated = migratePersistedState(state);
    expect(migrated.chatSessions).toHaveLength(1);
    expect(migrated.chatSessions[0]!.title).toBe('测试对话');
    expect(migrated.aiSettings.apiKey).toBe('sk-test-key');
    expect(migrated.aiSettings.consentAccepted).toBe(true);
    expect(migrated.aiSettings.enabled).toBe(false);
  });

  it('部分 aiSettings 字段缺失时使用默认值补全', () => {
    const state = {
      favorites: [],
      profile: { ...defaultProfile },
      aiSettings: { apiKey: 'sk-test' },
    };
    const migrated = migratePersistedState(state);
    expect(migrated.aiSettings.apiKey).toBe('sk-test');
    expect(migrated.aiSettings.consentAccepted).toBe(false);
    expect(migrated.aiSettings.enabled).toBe(true);
  });

  it('空对象迁移后 AI 字段有安全默认值', () => {
    const migrated = migratePersistedState({});
    expect(migrated.chatSessions).toEqual([]);
    expect(migrated.aiSettings).toEqual(defaultAISettings);
  });
});

describe('partializeUserState 包含 AI 字段', () => {
  it('partialize 结果包含 chatSessions 和 aiSettings', () => {
    const state = migratePersistedState({});
    const partialized = partializeUserState(state);
    expect(partialized).toHaveProperty('chatSessions');
    expect(partialized).toHaveProperty('aiSettings');
    expect(partialized.chatSessions).toEqual([]);
    expect(partialized.aiSettings.apiKey).toBe('');
  });
});
