import { defaultProfile } from '@/stores/user-persistence';
import type { ExperienceLevel, UserProfile } from '@/types/profile';
import type { TrainingGoal } from '@/types/exercise';
import type { SplitCount } from '@/types/training';

/**
 * 引导流程纯函数：触发判定、默认值生成、输入验证和数据转换。
 * 全部为纯函数，不依赖 React Native，便于 Vitest 测试。
 */

/** 引导流程中收集的数据 */
export interface OnboardingState {
  goal: TrainingGoal;
  experience: ExperienceLevel;
  availableEquipment: string[];
  location: 'home' | 'gym' | 'outdoor';
  gender?: 'male' | 'female';
  age?: number;
  heightCm?: number;
  weightKg?: number;
  preferredSplitCount?: SplitCount;
  preferredSessionDurationMin?: number;
}

/** 引导步骤标识，顺序即为引导流程顺序 */
export const ONBOARDING_STEPS = [
  'welcome',
  'goal',
  'experience',
  'equipment',
  'location',
  'body',
  'frequency',
  'create-plan',
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

const VALID_GOALS: readonly TrainingGoal[] = [
  'hypertrophy', 'strength', 'beginner', 'home', 'bodyweight',
  'dumbbell', 'gym', 'isolation', 'low-stability', 'unilateral', 'progression',
];

const VALID_EXPERIENCES: readonly ExperienceLevel[] = ['beginner', 'intermediate', 'advanced'];

const VALID_LOCATIONS: readonly ('home' | 'gym' | 'outdoor')[] = ['home', 'gym', 'outdoor'];

const VALID_GENDERS: readonly ('male' | 'female')[] = ['male', 'female'];

/** 检查是否需要展示引导（onboardingCompleted 为 false 时触发） */
export function shouldShowOnboarding(state: { onboardingCompleted: boolean }): boolean {
  return !state.onboardingCompleted;
}

/** 表单初始值。欢迎页直接进入训练、模板或首页时不提交。 */
export function getOnboardingDefaults(): OnboardingState {
  return {
    goal: defaultProfile.goal,
    experience: defaultProfile.experience,
    availableEquipment: [...defaultProfile.availableEquipment],
    location: defaultProfile.location,
    preferredSplitCount: defaultProfile.preferredSplitCount,
  };
}

/** 只有走到偏好设置末页才提交，返回欢迎页后保留在表单里的内容仍是草稿。 */
export function onboardingSubmission(step: OnboardingStepId, state: OnboardingState) {
  if (step !== 'create-plan') return;
  return { profile: onboardingStateToProfilePatch(state), weightKg: state.weightKg };
}

/**
 * 验证引导各步骤的输入。
 * 每步允许跳过（返回 true），有值时验证类型和范围。
 */
export function validateOnboardingStep(step: string, value: unknown): boolean {
  switch (step) {
    case 'welcome':
    case 'create-plan':
      return true;
    case 'goal':
      return typeof value === 'string' && (VALID_GOALS as readonly string[]).includes(value);
    case 'experience':
      return typeof value === 'string' && (VALID_EXPERIENCES as readonly string[]).includes(value);
    case 'equipment':
      return Array.isArray(value) && value.every((item) => typeof item === 'string');
    case 'location':
      return typeof value === 'string' && (VALID_LOCATIONS as readonly string[]).includes(value);
    case 'body': {
      // 身体数据可以全部跳过，空值有效；有值时验证范围
      if (value === null || value === undefined) return true;
      if (typeof value !== 'object') return false;
      const body = value as Record<string, unknown>;
      if (body.gender !== undefined) {
        if (typeof body.gender !== 'string' || !VALID_GENDERS.includes(body.gender as 'male' | 'female')) return false;
      }
      if (body.age !== undefined) {
        if (typeof body.age !== 'number' || !Number.isInteger(body.age) || body.age < 10 || body.age > 100) return false;
      }
      if (body.heightCm !== undefined) {
        if (typeof body.heightCm !== 'number' || !Number.isFinite(body.heightCm) || body.heightCm < 100 || body.heightCm > 250) return false;
      }
      if (body.weightKg !== undefined) {
        if (typeof body.weightKg !== 'number' || !Number.isFinite(body.weightKg) || body.weightKg < 20 || body.weightKg > 300) return false;
      }
      return true;
    }
    case 'frequency': {
      if (typeof value !== 'object' || value === null) return false;
      const freq = value as Record<string, unknown>;
      if (freq.preferredSplitCount !== undefined) {
        if (typeof freq.preferredSplitCount !== 'number' || !Number.isInteger(freq.preferredSplitCount) || freq.preferredSplitCount < 3 || freq.preferredSplitCount > 7) return false;
      }
      if (freq.preferredSessionDurationMin !== undefined) {
        if (typeof freq.preferredSessionDurationMin !== 'number' || !Number.isInteger(freq.preferredSessionDurationMin) || freq.preferredSessionDurationMin < 15 || freq.preferredSessionDurationMin > 120) return false;
      }
      return true;
    }
    default:
      return false;
  }
}

/** 将引导收集的数据合并为 profile patch（不含体重，体重单独写入体重记录） */
export function onboardingStateToProfilePatch(state: OnboardingState): Partial<UserProfile> {
  const patch: Partial<UserProfile> = {
    goal: state.goal,
    experience: state.experience,
    availableEquipment: state.availableEquipment,
    location: state.location,
  };
  if (state.gender) patch.gender = state.gender;
  if (state.age !== undefined) patch.age = state.age;
  if (state.heightCm !== undefined) patch.heightCm = state.heightCm;
  if (state.preferredSplitCount !== undefined) patch.preferredSplitCount = state.preferredSplitCount;
  if (state.preferredSessionDurationMin !== undefined) patch.preferredSessionDurationMin = state.preferredSessionDurationMin;
  return patch;
}
