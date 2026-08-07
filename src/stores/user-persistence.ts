import type { UserProfile } from '@/types/profile';
import type { SplitCount, TrainingPlan, WorkoutDraft, WorkoutLog, WorkoutSkip } from '@/types/training';
import type { UnlockedAchievement } from '@/types/achievements';
import type { BodyWeightRecord } from '@/types/body-weight';
import type { AISettings, ChatSession } from '@/types/ai';
import { defaultAISettings, DEFAULT_DEEPSEEK_MODEL } from '@/types/ai';

export const defaultProfile: UserProfile = {
  goal: 'hypertrophy',
  experience: 'beginner',
  availableEquipment: ['body weight', 'dumbbell'],
  location: 'home',
  preferredSplitCount: 3,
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
  /** 上次成功同步的时间（ISO）；无同步历史时为 null。 */
  lastSyncedAt: string | null;
  /** 远程备份文件最后修改时间；用于与 lastSyncedAt 对比检测冲突。 */
  lastRemoteModified: string | null;
  /** 已解锁的训练成就；判定逻辑由 achievement-service 从历史重算。 */
  achievements: UnlockedAchievement[];
  /** 体重记录列表，按时间升序存储。 */
  bodyWeightRecords: BodyWeightRecord[];
  /** 是否已完成首次引导；旧用户迁移后为 true，不触发引导。 */
  onboardingCompleted: boolean;
  /** AI 聊天会话列表，持久化保存。 */
  chatSessions: ChatSession[];
  /** AI 设置（API Key 仅存本地，不参与 WebDAV 同步）。 */
  aiSettings: AISettings;
}

const EMPTY_TRAINING_STATE = {
  plans: [],
  activePlanId: null,
  activeWorkout: null,
  workoutLogs: [],
  workoutSkips: [],
} as const;

/** 将旧 Profile 中的 weeklyFrequency / availableDaysPerWeek 迁移为 preferredSplitCount，并剔除旧字段。 */
function migrateProfile(raw: Record<string, unknown>): Partial<UserProfile> {
  const { weeklyFrequency, availableDaysPerWeek, preferredSplitCount: existing, ...rest } = raw;
  // 已有合法 preferredSplitCount 时保留并归一化，否则从旧字段迁移。
  if (typeof existing === 'number' && Number.isFinite(existing)) {
    return { ...(rest as Partial<UserProfile>), preferredSplitCount: normalizeSplitCount(existing) };
  }
  const legacy = availableDaysPerWeek ?? weeklyFrequency;
  const preferredSplitCount = typeof legacy === 'number' && Number.isFinite(legacy)
    ? normalizeSplitCount(legacy)
    : 3;
  return { ...(rest as Partial<UserProfile>), preferredSplitCount };
}

/** 将任意数值归一化到三至七分化，保证新状态始终为整数分化数。 */
function normalizeSplitCount(value: number): SplitCount {
  return Math.min(7, Math.max(3, Math.round(value))) as SplitCount;
}

/** 将旧 AI 设置迁移为包含 selectedModelId 的 v10 格式，校验非法值并回退到默认模型。 */
function migrateAISettings(raw: unknown): AISettings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const base: AISettings = {
    ...defaultAISettings,
    apiKey: typeof source.apiKey === 'string' ? source.apiKey : '',
    consentAccepted: typeof source.consentAccepted === 'boolean' ? source.consentAccepted : defaultAISettings.consentAccepted,
    enabled: typeof source.enabled === 'boolean' ? source.enabled : defaultAISettings.enabled,
    selectedModelId: DEFAULT_DEEPSEEK_MODEL,
  };
  // 校验 selectedModelId：空字符串、非字符串、纯空白值回退到默认模型
  const rawModel = source.selectedModelId;
  if (typeof rawModel === 'string' && rawModel.trim()) {
    base.selectedModelId = rawModel.trim();
  } else {
    base.selectedModelId = DEFAULT_DEEPSEEK_MODEL;
  }
  return base;
}

export function partializeUserState(state: PersistedUserState): PersistedUserState {
  return {
    favorites: state.favorites,
    recentViewed: state.recentViewed,
    recentSearches: state.recentSearches,
    compareIds: state.compareIds,
    profile: { ...defaultProfile, ...migrateProfile(state.profile as unknown as Record<string, unknown>) } as UserProfile,
    plans: state.plans,
    activePlanId: state.activePlanId,
    activeWorkout: state.activeWorkout,
    workoutLogs: state.workoutLogs,
    workoutSkips: state.workoutSkips,
    workoutRestStartedAt: state.workoutRestStartedAt,
    lastSyncedAt: state.lastSyncedAt,
    lastRemoteModified: state.lastRemoteModified,
    achievements: state.achievements,
    bodyWeightRecords: state.bodyWeightRecords,
    onboardingCompleted: state.onboardingCompleted,
    chatSessions: state.chatSessions,
    aiSettings: migrateAISettings(state.aiSettings),
  };
}

/** 将任意历史持久化数据迁移到当前版本，保留旧字段并初始化训练与同步字段。 */
export function migratePersistedState(persisted: unknown): PersistedUserState {
  const source = (persisted ?? {}) as Record<string, unknown>;
  // 旧用户（无 onboardingCompleted 字段）标记为 true，不触发引导
  const isOldUser = source.onboardingCompleted === undefined;
  const rawProfile = typeof source.profile === 'object' && source.profile
    ? (source.profile as Record<string, unknown>)
    : {};
  const migratedProfile = migrateProfile(rawProfile);
  return {
    favorites: Array.isArray(source.favorites) ? (source.favorites as string[]) : [],
    recentViewed: Array.isArray(source.recentViewed) ? (source.recentViewed as string[]) : [],
    recentSearches: Array.isArray(source.recentSearches) ? (source.recentSearches as string[]) : [],
    compareIds: Array.isArray(source.compareIds) ? (source.compareIds as string[]) : [],
    profile: { ...defaultProfile, ...migratedProfile },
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
    lastSyncedAt: typeof source.lastSyncedAt === 'string' ? (source.lastSyncedAt as string) : null,
    lastRemoteModified: typeof source.lastRemoteModified === 'string' ? (source.lastRemoteModified as string) : null,
    achievements: Array.isArray(source.achievements) ? (source.achievements as UnlockedAchievement[]) : [],
    bodyWeightRecords: Array.isArray(source.bodyWeightRecords) ? (source.bodyWeightRecords as BodyWeightRecord[]) : [],
    onboardingCompleted: isOldUser ? true : Boolean(source.onboardingCompleted),
    chatSessions: Array.isArray(source.chatSessions) ? (source.chatSessions as ChatSession[]) : [],
    aiSettings: migrateAISettings(source.aiSettings),
  };
}
