import { describe, expect, it } from 'vitest';
import { defaultProfile, migratePersistedState } from '@/stores/user-persistence';

describe('持久化迁移 v6 -> v7', () => {
  it('旧状态（无 bodyWeightRecords 和 onboardingCompleted）迁移后初始化新字段', () => {
    const legacyV6 = {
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
    };
    const migrated = migratePersistedState(legacyV6);
    expect(migrated.bodyWeightRecords).toEqual([]);
    // 旧用户 onboardingCompleted 为 true，不触发引导
    expect(migrated.onboardingCompleted).toBe(true);
    // 旧字段保持不变
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.profile.goal).toBe('strength');
  });

  it('新状态保留已有的 bodyWeightRecords 和 onboardingCompleted', () => {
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
      bodyWeightRecords: [
        { id: 'bw-1', weightKg: 70, localDate: '2026-08-01', recordedAt: '2026-08-01T08:00:00.000Z', source: 'manual' },
      ],
      onboardingCompleted: false,
    };
    const migrated = migratePersistedState(state);
    expect(migrated.bodyWeightRecords).toHaveLength(1);
    expect(migrated.bodyWeightRecords[0]!.weightKg).toBe(70);
    // 新用户 onboardingCompleted 保持 false
    expect(migrated.onboardingCompleted).toBe(false);
  });

  it('空对象迁移后所有字段有安全默认值', () => {
    const migrated = migratePersistedState({});
    expect(migrated.bodyWeightRecords).toEqual([]);
    expect(migrated.onboardingCompleted).toBe(true);
    expect(migrated.favorites).toEqual([]);
    expect(migrated.plans).toEqual([]);
    expect(migrated.workoutLogs).toEqual([]);
  });
});
