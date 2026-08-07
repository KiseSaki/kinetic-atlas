import { describe, expect, it } from 'vitest';
import { defaultProfile, migratePersistedState, partializeUserState } from '@/stores/user-persistence';
import { defaultAISettings, DEFAULT_DEEPSEEK_MODEL } from '@/types/ai';

/** 构造一个 v9 状态（已有 preferredSplitCount 但缺少 selectedModelId） */
function makeV9State(aiSettingsOverrides: Record<string, unknown> = {}): Record<string, unknown> {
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
      preferredSplitCount: 4,
      preferredBodyParts: ['chest', 'back', 'upper legs'],
      excludedEquipment: [],
      avoidedPatterns: [],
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
    aiSettings: { apiKey: '', consentAccepted: false, enabled: true, ...aiSettingsOverrides },
  };
}

describe('持久化迁移 v9 -> v10（AI 模型选择）', () => {
  it('v9 状态缺少 selectedModelId 时补为默认模型', () => {
    const legacy = makeV9State();
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('已包含合法非空 selectedModelId 时原样保留', () => {
    const legacy = makeV9State({ selectedModelId: 'deepseek-v4-pro' });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });

  it('空字符串 selectedModelId 回退到默认模型', () => {
    const legacy = makeV9State({ selectedModelId: '' });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('纯空白 selectedModelId 回退到默认模型', () => {
    const legacy = makeV9State({ selectedModelId: '   ' });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('非字符串 selectedModelId 回退到默认模型', () => {
    const legacy = makeV9State({ selectedModelId: 123 });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('null selectedModelId 回退到默认模型', () => {
    const legacy = makeV9State({ selectedModelId: null });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('迁移保留 API Key、consentAccepted 和 enabled', () => {
    const legacy = makeV9State({ apiKey: 'sk-test', consentAccepted: true, enabled: false, selectedModelId: 'deepseek-v4-pro' });
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.apiKey).toBe('sk-test');
    expect(migrated.aiSettings.consentAccepted).toBe(true);
    expect(migrated.aiSettings.enabled).toBe(false);
    expect(migrated.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });

  it('迁移保留收藏、计划、聊天和引导状态', () => {
    const legacy = makeV9State({ selectedModelId: 'my-model' });
    legacy.chatSessions = [
      { id: 'chat-1', title: '测试', messages: [], createdAt: '', updatedAt: '' },
    ];
    const migrated = migratePersistedState(legacy);
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.chatSessions).toHaveLength(1);
    expect(migrated.onboardingCompleted).toBe(true);
    expect(migrated.aiSettings.selectedModelId).toBe('my-model');
  });

  it('无 aiSettings 时使用默认设置', () => {
    const legacy = makeV9State();
    delete legacy.aiSettings;
    const migrated = migratePersistedState(legacy);
    expect(migrated.aiSettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
    expect(migrated.aiSettings.apiKey).toBe('');
    expect(migrated.aiSettings.enabled).toBe(true);
  });
});

describe('partializeUserState 保留 selectedModelId', () => {
  it('partialize 结果中 aiSettings 包含 selectedModelId', () => {
    const state = migratePersistedState(makeV9State({ selectedModelId: 'deepseek-v4-pro' }));
    const partialized = partializeUserState(state);
    expect(partialized.aiSettings.selectedModelId).toBe('deepseek-v4-pro');
  });

  it('defaultAISettings 包含 selectedModelId 且默认为 flash', () => {
    expect(defaultAISettings.selectedModelId).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it('defaultProfile 仍包含 preferredSplitCount', () => {
    expect(defaultProfile.preferredSplitCount).toBe(3);
  });
});
