import { describe, expect, it } from 'vitest';
import { exerciseById } from '@/data';
import { resolveGifUrl, resolveImageUrl } from '@/services/asset-url';
import { defaultProfile, partializeUserState, type PersistedUserState } from '@/stores/user-persistence';

describe('收藏持久化与媒体地址', () => {
  it('持久化快照保留收藏数据但不包含操作函数', () => {
    const state: PersistedUserState & { toggleFavorite: () => void } = {
      favorites: ['0025'], recentViewed: ['0032'], recentSearches: ['胸肌'], compareIds: ['0025', '0662'], customExercises: [], profile: defaultProfile,
      plans: [], activePlanId: null, activeWorkout: null, workoutLogs: [], workoutLogRevisions: [], workoutSkips: [],
      workoutCombinations: [], workoutCombinationDeletions: [],
      lastSyncedAt: null, lastRemoteModified: null, achievements: [],
      bodyWeightRecords: [], onboardingCompleted: true,
      chatSessions: [], aiSettings: { apiKey: '', consentAccepted: false, enabled: true, selectedModelId: 'deepseek-v4-flash' },
      toggleFavorite: () => undefined,
    };
    const snapshot = partializeUserState(state);
    expect(snapshot.favorites).toEqual(['0025']);
    expect(snapshot.recentViewed).toEqual(['0032']);
    expect('toggleFavorite' in snapshot).toBe(false);
  });

  it('图片和 GIF 统一通过可配置基础地址解析', () => {
    const exercise = exerciseById.get('0025')!;
    expect(resolveImageUrl(exercise, 'http://assets.test/base/')).toBe(`http://assets.test/base/${exercise.imagePath}`);
    expect(resolveGifUrl(exercise, 'http://assets.test/base')).toBe(`http://assets.test/base/${exercise.gifPath}`);
  });
});
