import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getOnboardingDefaults,
  onboardingSubmission,
  onboardingStateToProfilePatch,
  shouldShowOnboarding,
  validateOnboardingStep,
  ONBOARDING_STEPS,
} from '@/services/onboarding-service';
import { useUserStore } from '@/stores/user-store';
import { defaultProfile } from '@/stores/user-persistence';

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

describe('shouldShowOnboarding', () => {
  it('onboardingCompleted 为 false 时返回 true', () => {
    expect(shouldShowOnboarding({ onboardingCompleted: false })).toBe(true);
  });

  it('onboardingCompleted 为 true 时返回 false', () => {
    expect(shouldShowOnboarding({ onboardingCompleted: true })).toBe(false);
  });
});

describe('getOnboardingDefaults', () => {
  it('返回与 defaultProfile 一致的必填字段', () => {
    const defaults = getOnboardingDefaults();
    expect(defaults.goal).toBe(defaultProfile.goal);
    expect(defaults.experience).toBe(defaultProfile.experience);
    expect(defaults.availableEquipment).toEqual(defaultProfile.availableEquipment);
    expect(defaults.location).toBe(defaultProfile.location);
  });

  it('保留每轮默认值且不写未选择的训练时长', () => {
    const defaults = getOnboardingDefaults();
    expect(defaults.preferredSplitCount).toBe(defaultProfile.preferredSplitCount);
    expect(onboardingStateToProfilePatch(defaults)).not.toHaveProperty('preferredSessionDurationMin');
  });

  it('可选身体数据字段默认不存在', () => {
    const defaults = getOnboardingDefaults();
    expect(defaults.gender).toBeUndefined();
    expect(defaults.age).toBeUndefined();
    expect(defaults.heightCm).toBeUndefined();
    expect(defaults.weightKg).toBeUndefined();
  });

  it('availableEquipment 是独立副本，修改不影响原默认值', () => {
    const defaults = getOnboardingDefaults();
    defaults.availableEquipment.push('barbell');
    const fresh = getOnboardingDefaults();
    expect(fresh.availableEquipment).not.toContain('barbell');
  });
});

describe('validateOnboardingStep', () => {
  it('welcome 和 create-plan 步骤始终返回 true', () => {
    expect(validateOnboardingStep('welcome', null)).toBe(true);
    expect(validateOnboardingStep('create-plan', null)).toBe(true);
  });

  it('goal 步骤验证有效的训练目标', () => {
    expect(validateOnboardingStep('goal', 'hypertrophy')).toBe(true);
    expect(validateOnboardingStep('goal', 'strength')).toBe(true);
    expect(validateOnboardingStep('goal', 'progression')).toBe(true);
  });

  it('goal 步骤拒绝无效值', () => {
    expect(validateOnboardingStep('goal', 'invalid')).toBe(false);
    expect(validateOnboardingStep('goal', 123)).toBe(false);
    expect(validateOnboardingStep('goal', null)).toBe(false);
  });

  it('experience 步骤验证三个经验等级', () => {
    expect(validateOnboardingStep('experience', 'beginner')).toBe(true);
    expect(validateOnboardingStep('experience', 'intermediate')).toBe(true);
    expect(validateOnboardingStep('experience', 'advanced')).toBe(true);
  });

  it('experience 步骤拒绝无效值', () => {
    expect(validateOnboardingStep('experience', 'expert')).toBe(false);
    expect(validateOnboardingStep('experience', undefined)).toBe(false);
  });

  it('equipment 步骤验证字符串数组', () => {
    expect(validateOnboardingStep('equipment', ['dumbbell'])).toBe(true);
    expect(validateOnboardingStep('equipment', ['dumbbell', 'barbell'])).toBe(true);
    expect(validateOnboardingStep('equipment', [])).toBe(true);
  });

  it('equipment 步骤拒绝非数组', () => {
    expect(validateOnboardingStep('equipment', 'dumbbell')).toBe(false);
    expect(validateOnboardingStep('equipment', 123)).toBe(false);
    expect(validateOnboardingStep('equipment', [123])).toBe(false);
  });

  it('location 步骤验证三个地点', () => {
    expect(validateOnboardingStep('location', 'home')).toBe(true);
    expect(validateOnboardingStep('location', 'gym')).toBe(true);
    expect(validateOnboardingStep('location', 'outdoor')).toBe(true);
  });

  it('location 步骤拒绝无效值', () => {
    expect(validateOnboardingStep('location', 'office')).toBe(false);
    expect(validateOnboardingStep('location', null)).toBe(false);
  });

  it('body 步骤空值（跳过）返回 true', () => {
    expect(validateOnboardingStep('body', null)).toBe(true);
    expect(validateOnboardingStep('body', undefined)).toBe(true);
  });

  it('body 步骤验证合法身体数据', () => {
    expect(validateOnboardingStep('body', { gender: 'male', age: 25, heightCm: 175, weightKg: 70 })).toBe(true);
    expect(validateOnboardingStep('body', { gender: 'female' })).toBe(true);
    expect(validateOnboardingStep('body', { age: 30 })).toBe(true);
  });

  it('body 步骤拒绝越界值', () => {
    expect(validateOnboardingStep('body', { age: 5 })).toBe(false);
    expect(validateOnboardingStep('body', { age: 150 })).toBe(false);
    expect(validateOnboardingStep('body', { heightCm: 50 })).toBe(false);
    expect(validateOnboardingStep('body', { heightCm: 300 })).toBe(false);
    expect(validateOnboardingStep('body', { weightKg: 10 })).toBe(false);
    expect(validateOnboardingStep('body', { weightKg: 400 })).toBe(false);
  });

  it('body 步骤拒绝无效性别', () => {
    expect(validateOnboardingStep('body', { gender: 'other' })).toBe(false);
  });

  it('frequency 步骤验证合法频率', () => {
    expect(validateOnboardingStep('frequency', { preferredSplitCount: 3, preferredSessionDurationMin: 60 })).toBe(true);
    expect(validateOnboardingStep('frequency', { preferredSplitCount: 7 })).toBe(true);
    expect(validateOnboardingStep('frequency', { preferredSessionDurationMin: 120 })).toBe(true);
  });

  it('frequency 步骤拒绝越界值', () => {
    expect(validateOnboardingStep('frequency', { preferredSplitCount: 2 })).toBe(false);
    expect(validateOnboardingStep('frequency', { preferredSplitCount: 8 })).toBe(false);
    expect(validateOnboardingStep('frequency', { preferredSessionDurationMin: 10 })).toBe(false);
    expect(validateOnboardingStep('frequency', { preferredSessionDurationMin: 200 })).toBe(false);
  });

  it('frequency 步骤拒绝非对象', () => {
    expect(validateOnboardingStep('frequency', null)).toBe(false);
    expect(validateOnboardingStep('frequency', '3')).toBe(false);
  });

  it('未知步骤返回 false', () => {
    expect(validateOnboardingStep('unknown', null)).toBe(false);
  });
});

describe('onboardingStateToProfilePatch', () => {
  it('欢迎页直达模板或跳过时不提交默认值，返回欢迎页也不提交中途填写的资料', () => {
    const defaults = getOnboardingDefaults();
    expect(onboardingSubmission('welcome', defaults)).toBeUndefined();
    const edited = { ...defaults, heightCm: 178, weightKg: 68, availableEquipment: ['barbell'] };
    expect(onboardingSubmission('welcome', edited)).toBeUndefined();
    expect(onboardingSubmission('create-plan', edited)).toMatchObject({
      profile: { heightCm: 178, availableEquipment: ['barbell'] }, weightKg: 68,
    });
  });

  it('将必填字段正确映射到 profile patch', () => {
    const state = getOnboardingDefaults();
    state.goal = 'strength';
    state.experience = 'advanced';
    state.location = 'gym';
    state.availableEquipment = ['barbell', 'cable'];

    const patch = onboardingStateToProfilePatch(state);
    expect(patch.goal).toBe('strength');
    expect(patch.experience).toBe('advanced');
    expect(patch.location).toBe('gym');
    expect(patch.availableEquipment).toEqual(['barbell', 'cable']);
  });

  it('包含可选身体数据字段', () => {
    const state = getOnboardingDefaults();
    state.gender = 'male';
    state.age = 25;
    state.heightCm = 175;
    state.preferredSplitCount = 4;
    state.preferredSessionDurationMin = 90;

    const patch = onboardingStateToProfilePatch(state);
    expect(patch.gender).toBe('male');
    expect(patch.age).toBe(25);
    expect(patch.heightCm).toBe(175);
    expect(patch.preferredSplitCount).toBe(4);
    expect(patch.preferredSessionDurationMin).toBe(90);
  });

  it('不含 weightKg（体重单独写入体重记录）', () => {
    const state = getOnboardingDefaults();
    state.weightKg = 70;
    const patch = onboardingStateToProfilePatch(state);
    expect(patch).not.toHaveProperty('weightKg');
  });

  it('跳过身体数据时 patch 不含 gender/age/heightCm', () => {
    const state = getOnboardingDefaults();
    const patch = onboardingStateToProfilePatch(state);
    expect(patch).not.toHaveProperty('gender');
    expect(patch).not.toHaveProperty('age');
    expect(patch).not.toHaveProperty('heightCm');
  });
});

describe('ONBOARDING_STEPS', () => {
  it('包含 8 个步骤且顺序正确', () => {
    expect(ONBOARDING_STEPS).toHaveLength(8);
    expect(ONBOARDING_STEPS[0]).toBe('welcome');
    expect(ONBOARDING_STEPS[1]).toBe('goal');
    expect(ONBOARDING_STEPS[2]).toBe('experience');
    expect(ONBOARDING_STEPS[3]).toBe('equipment');
    expect(ONBOARDING_STEPS[4]).toBe('location');
    expect(ONBOARDING_STEPS[5]).toBe('body');
    expect(ONBOARDING_STEPS[6]).toBe('frequency');
    expect(ONBOARDING_STEPS[7]).toBe('create-plan');
  });
});

describe('completeOnboarding store action', () => {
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
      lastSyncedAt: null,
      lastRemoteModified: null,
      bodyWeightRecords: [],
      onboardingCompleted: false,
    });
  });

  it('completeOnboarding 设置 onboardingCompleted 为 true', () => {
    expect(useUserStore.getState().onboardingCompleted).toBe(false);
    useUserStore.getState().completeOnboarding();
    expect(useUserStore.getState().onboardingCompleted).toBe(true);
  });

  it('shouldShowOnboarding 在 completeOnboarding 后返回 false', () => {
    expect(shouldShowOnboarding(useUserStore.getState())).toBe(true);
    useUserStore.getState().completeOnboarding();
    expect(shouldShowOnboarding(useUserStore.getState())).toBe(false);
  });
});
