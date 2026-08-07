import type { UserProfile } from '@/types/profile';
import type { TrainingPlan, WorkoutDraft, WorkoutLog, WorkoutSkip } from '@/types/training';

export const defaultProfile: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  weeklyFrequency: 3,
  preferredBodyParts: ['chest', 'back', 'upper legs'],
  excludedEquipment: [],
  avoidedPatterns: [],
};

export interface PersistedUserState {
  favorites: string[];
  recentViewed: string[];
  recentSearches: string[];
  compareIds: string[];
  profile: UserProfile;
  plans: TrainingPlan[];
  activePlanId: string | null;
  activeWorkout: WorkoutDraft | null;
  workoutLogs: WorkoutLog[];
  workoutSkips: WorkoutSkip[];
  /** 组间休息计时器状态：正在计时中的起始时间戳；仅在真机前台交互时记录，不强依赖后台精确性。 */
  workoutRestStartedAt: string | null;
}

const EMPTY_TRAINING_STATE = {
  plans: [],
  activePlanId: null,
  activeWorkout: null,
  workoutLogs: [],
  workoutSkips: [],
} as const;

export function partializeUserState(state: PersistedUserState): PersistedUserState {
  return {
    favorites: state.favorites,
    recentViewed: state.recentViewed,
    recentSearches: state.recentSearches,
    compareIds: state.compareIds,
    profile: state.profile,
    plans: state.plans,
    activePlanId: state.activePlanId,
    activeWorkout: state.activeWorkout,
    workoutLogs: state.workoutLogs,
    workoutSkips: state.workoutSkips,
    workoutRestStartedAt: state.workoutRestStartedAt,
  };
}

/** 将任意历史持久化数据迁移到当前版本，保留旧字段并初始化训练字段。 */
export function migratePersistedState(persisted: unknown): PersistedUserState {
  const source = (persisted ?? {}) as Record<string, unknown>;
  return {
    favorites: Array.isArray(source.favorites) ? (source.favorites as string[]) : [],
    recentViewed: Array.isArray(source.recentViewed) ? (source.recentViewed as string[]) : [],
    recentSearches: Array.isArray(source.recentSearches) ? (source.recentSearches as string[]) : [],
    compareIds: Array.isArray(source.compareIds) ? (source.compareIds as string[]) : [],
    profile: { ...defaultProfile, ...(typeof source.profile === 'object' && source.profile ? (source.profile as Partial<UserProfile>) : {}) },
    plans: Array.isArray(source.plans) ? (source.plans as TrainingPlan[]) : [...EMPTY_TRAINING_STATE.plans],
    activePlanId: typeof source.activePlanId === 'string' ? (source.activePlanId as string) : EMPTY_TRAINING_STATE.activePlanId,
    activeWorkout: source.activeWorkout && typeof source.activeWorkout === 'object'
      ? (source.activeWorkout as WorkoutDraft)
      : EMPTY_TRAINING_STATE.activeWorkout,
    workoutLogs: Array.isArray(source.workoutLogs) ? (source.workoutLogs as WorkoutLog[]) : [...EMPTY_TRAINING_STATE.workoutLogs],
    workoutSkips: Array.isArray(source.workoutSkips) ? (source.workoutSkips as WorkoutSkip[]) : [...EMPTY_TRAINING_STATE.workoutSkips],
    workoutRestStartedAt: typeof source.workoutRestStartedAt === 'string'
      ? (source.workoutRestStartedAt as string)
      : null,
  };
}
