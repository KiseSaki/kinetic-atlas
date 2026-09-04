import { exerciseById } from '@/data';
import { checkAchievements } from '@/services/achievement-service';
import { exportBackup, parseBackup, summarizeBackup, type BackupSummary } from '@/services/backup-service';
import { toLocalDateKey } from '@/services/calendar-service';
import { adjustCurrentSession, advanceCycleIndex, clonePlan, computeExerciseSummary, createInitialSets, createSkipRecord, createWorkoutLog, hasAtLeastOneCompleted, normalizeExerciseSets, recallLastSets, totalRestSeconds } from '@/services/training-cycle-service';
import type { AchievementId } from '@/types/achievements';
import type { AISettings, ChatRole, ChatSession } from '@/types/ai';
import { defaultAISettings } from '@/types/ai';
import type { BodyWeightRecord, WeightSource } from '@/types/body-weight';
import type { UserProfile } from '@/types/profile';
import type { PlanSession, SplitCount, TrainingPlan, WorkoutDraft, WorkoutExerciseResult, WorkoutSet, WorkoutSetPatch, WorkoutSetType } from '@/types/training';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
    defaultProfile,
    migratePersistedState,
    partializeUserState,
    type PersistedUserState,
} from './user-persistence';

const CURRENT_VERSION = 10;

let setIdCounter = 0;
function emptySet(type: WorkoutSetType): WorkoutSet {
  setIdCounter += 1;
  const base: WorkoutSet = { id: `ws-${Date.now().toString(36)}-${setIdCounter}`, type };
  if (type === 'timed') {
    base.durationSeconds = 30;
  }
  return base;
}

/** 最近一次同动作完成记录；从已完成的历史日志向前查找，无记录返回 undefined。 */
function lastCompletedForExercise(logs: { exercises: WorkoutExerciseResult[] }[], exerciseId: string): WorkoutExerciseResult | undefined {
  for (let index = logs.length - 1; index >= 0; index -= 1) {
    const found = logs[index]!.exercises.find((item) => item.exerciseId === exerciseId && item.completed);
    if (found) return found;
  }
  return undefined;
}

export interface UserState extends PersistedUserState {
  toggleFavorite: (id: string) => void;
  addRecentViewed: (id: string) => void;
  addRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  toggleCompare: (id: string) => void;
  clearCompare: () => void;
  updateProfile: (patch: Partial<UserProfile>) => void;
  addBodyWeight: (weightKg: number, source?: WeightSource) => void;
  deleteBodyWeight: (id: string) => void;
  updateProfileHeight: (heightCm: number) => void;
  completeOnboarding: () => void;
  updateAISettings: (patch: Partial<AISettings>) => void;
  setAIConsent: (accepted: boolean) => void;
  createChatSession: () => string;
  addChatMessage: (sessionId: string, role: ChatRole, content: string) => void;
  deleteChatSession: (sessionId: string) => void;
  clearAllChatSessions: () => void;
  createPlan: (input: { name: string; splitCount: SplitCount; sessions: Omit<PlanSession, 'id' | 'order'>[] }) => TrainingPlan;
  updatePlan: (planId: string, patch: Partial<Pick<TrainingPlan, 'name' | 'sessions' | 'currentSessionIndex' | 'cycleNumber' | 'reminderEnabled'>>) => void;
  deletePlan: (planId: string) => void;
  activatePlan: (planId: string | null) => void;
  duplicatePlan: (planId: string) => TrainingPlan | null;
  archivePlan: (planId: string) => void;
  restorePlan: (planId: string) => void;
  setNextSession: (planId: string, nextIndex: number) => void;
  toggleDeloadSession: (planId: string, sessionId: string) => void;
  skipWorkout: (planId: string, reason: string) => void;
  toggleReminder: (planId: string) => void;
  createBackup: () => string;
  importBackup: (json: string) => BackupSummary;
  startWorkout: (planId: string) => void;
  updateWorkoutExercise: (planExerciseId: string, patch: Partial<Pick<WorkoutExerciseResult, 'completed' | 'actualSets' | 'actualReps' | 'actualWeightKg' | 'note'>>) => void;
  updateWorkoutSet: (planExerciseId: string, setId: string, patch: WorkoutSetPatch) => void;
  addWorkoutSet: (planExerciseId: string, type: WorkoutSetType) => void;
  removeWorkoutSet: (planExerciseId: string, setId: string) => void;
  updateWorkoutNote: (planExerciseId: string, note: string | undefined) => void;
  startRestTimer: () => void;
  stopRestTimer: () => void;
  discardWorkout: () => void;
  completeWorkout: (options?: { bodyWeightKg?: number }) => void;
  setSyncMeta: (lastSyncedAt: string | null, lastRemoteModified: string | null) => void;
  clearSyncMeta: () => void;
  unlockAchievement: (achievementId: AchievementId) => void;
  /** 待展示的成就解锁提示队列；由页面订阅并消费，不随持久化保存。 */
  achievementToastQueue: string[];
  clearAchievementToast: () => void;
}

export const useUserStore = create<UserState>()(
  persist<UserState, [], [], PersistedUserState>(
    (set, get) => ({
      favorites: [],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: defaultProfile,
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
      onboardingCompleted: false,
      chatSessions: [],
      aiSettings: { ...defaultAISettings },
      achievementToastQueue: [],

      toggleFavorite: (id) =>
        set((state) => ({
          favorites: state.favorites.includes(id)
            ? state.favorites.filter((item) => item !== id)
            : [id, ...state.favorites],
        })),
      addRecentViewed: (id) =>
        set((state) => ({ recentViewed: [id, ...state.recentViewed.filter((item) => item !== id)].slice(0, 20) })),
      addRecentSearch: (query) => {
        const normalized = query.trim();
        if (!normalized) return;
        set((state) => ({
          recentSearches: [normalized, ...state.recentSearches.filter((item) => item !== normalized)].slice(0, 8),
        }));
      },
      clearRecentSearches: () => set({ recentSearches: [] }),
      toggleCompare: (id) =>
        set((state) => {
          if (state.compareIds.includes(id)) {
            return { compareIds: state.compareIds.filter((item) => item !== id) };
          }
          if (state.compareIds.length >= 3) return state;
          return { compareIds: [...state.compareIds, id] };
        }),
      clearCompare: () => set({ compareIds: [] }),
      updateProfile: (patch) => set((state) => ({ profile: { ...state.profile, ...patch } })),

      addBodyWeight: (weightKg, source = 'manual') => {
        const now = new Date().toISOString();
        const record: BodyWeightRecord = {
          id: `bw-${now}-${Math.random().toString(36).slice(2, 8)}`,
          weightKg: Math.round(weightKg * 10) / 10,
          localDate: toLocalDateKey(new Date()),
          recordedAt: now,
          source,
        };
        set((state) => ({ bodyWeightRecords: [...state.bodyWeightRecords, record] }));
      },

      deleteBodyWeight: (id) =>
        set((state) => ({ bodyWeightRecords: state.bodyWeightRecords.filter((item) => item.id !== id) })),

      updateProfileHeight: (heightCm) =>
        set((state) => ({ profile: { ...state.profile, heightCm: Math.round(heightCm * 10) / 10 } })),

      completeOnboarding: () => set({ onboardingCompleted: true }),

      updateAISettings: (patch) =>
        set((state) => ({ aiSettings: { ...state.aiSettings, ...patch } })),

      setAIConsent: (accepted) =>
        set((state) => ({ aiSettings: { ...state.aiSettings, consentAccepted: accepted } })),

      createChatSession: () => {
        const now = new Date().toISOString();
        const id = `chat-${now}-${Math.random().toString(36).slice(2, 8)}`;
        const session: ChatSession = {
          id,
          title: '新对话',
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ chatSessions: [...state.chatSessions, session] }));
        return id;
      },

      addChatMessage: (sessionId, role, content) =>
        set((state) => {
          const now = new Date().toISOString();
          const message = {
            id: `msg-${now}-${Math.random().toString(36).slice(2, 8)}`,
            role,
            content,
            timestamp: now,
          };
          return {
            chatSessions: state.chatSessions.map((session) =>
              session.id === sessionId
                ? {
                    ...session,
                    messages: [...session.messages, message],
                    // 第一条用户消息自动设为会话标题
                    title: session.messages.length === 0 && role === 'user'
                      ? content.slice(0, 20)
                      : session.title,
                    updatedAt: now,
                  }
                : session,
            ),
          };
        }),

      deleteChatSession: (sessionId) =>
        set((state) => ({ chatSessions: state.chatSessions.filter((session) => session.id !== sessionId) })),

      clearAllChatSessions: () => set({ chatSessions: [] }),

      createPlan: ({ name, splitCount, sessions }) => {
        const now = new Date().toISOString();
        const plan: TrainingPlan = {
          id: `plan-${now}-${Math.random().toString(36).slice(2, 8)}`,
          name: name.trim(),
          splitCount,
          sessions: sessions.map((session, index) => ({
            ...session,
            order: index,
            id: `ps-${now}-${index}-${Math.random().toString(36).slice(2, 6)}`,
          })),
          currentSessionIndex: 0,
          cycleNumber: 1,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ plans: [...state.plans, plan] }));
        return plan;
      },

      updatePlan: (planId, patch) =>
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...plan, ...patch, updatedAt: new Date().toISOString() } : plan,
          ),
        })),

      deletePlan: (planId) =>
        set((state) => ({
          plans: state.plans.filter((plan) => plan.id !== planId),
          activePlanId: state.activePlanId === planId ? null : state.activePlanId,
          activeWorkout: state.activeWorkout?.planId === planId ? null : state.activeWorkout,
          workoutRestStartedAt: state.activeWorkout?.planId === planId ? null : state.workoutRestStartedAt,
        })),

      activatePlan: (planId) => set({ activePlanId: planId }),

      duplicatePlan: (planId) => {
        const plan = get().plans.find((item) => item.id === planId);
        if (!plan) return null;
        const now = new Date().toISOString();
        const copy = clonePlan(plan, now);
        set((state) => ({ plans: [...state.plans, copy] }));
        return copy;
      },

      archivePlan: (planId) =>
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...plan, archivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : plan,
          ),
          activePlanId: state.activePlanId === planId ? null : state.activePlanId,
          activeWorkout: state.activeWorkout?.planId === planId ? null : state.activeWorkout,
          workoutRestStartedAt: state.activeWorkout?.planId === planId ? null : state.workoutRestStartedAt,
        })),

      restorePlan: (planId) =>
        set((state) => ({
          plans: state.plans.map((plan) => {
            if (plan.id !== planId) return plan;
            const restored = { ...plan, updatedAt: new Date().toISOString() };
            delete restored.archivedAt;
            return restored;
          }),
        })),

      setNextSession: (planId, nextIndex) =>
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...adjustCurrentSession(plan, nextIndex), updatedAt: new Date().toISOString() } : plan,
          ),
        })),

      toggleDeloadSession: (planId, sessionId) =>
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId
              ? {
                  ...plan,
                  updatedAt: new Date().toISOString(),
                  sessions: plan.sessions.map((session) => (session.id === sessionId ? { ...session, isDeload: !session.isDeload } : session)),
                }
              : plan,
          ),
        })),

      skipWorkout: (planId, reason) => {
        const state = get();
        const plan = state.plans.find((item) => item.id === planId);
        if (!plan) return;
        const session = plan.sessions[plan.currentSessionIndex];
        if (!session) return;
        const now = new Date().toISOString();
        const skip = createSkipRecord(plan, session, reason, now, toLocalDateKey(new Date()));
        // 跳过只记录原因，不推进周期、不生成训练日志
        set((current) => ({ workoutSkips: [...current.workoutSkips, skip] }));
      },

      toggleReminder: (planId) =>
        set((state) => ({
          plans: state.plans.map((plan) =>
            plan.id === planId ? { ...plan, reminderEnabled: !plan.reminderEnabled, updatedAt: new Date().toISOString() } : plan,
          ),
        })),

      createBackup: () => {
        const state = get();
        return exportBackup(partializeUserState(state), new Date().toISOString());
      },

      importBackup: (json) => {
        const backup = parseBackup(json);
        const summary = summarizeBackup(backup);
        // 覆盖式导入训练数据；API Key 始终保留在当前设备，不受备份或远程文件影响。
        const current = get();
        set({
          ...backup.data,
          aiSettings: { ...backup.data.aiSettings, apiKey: current.aiSettings.apiKey },
        });
        return summary;
      },

      startWorkout: (planId) => {
        const state = get();
        const plan = state.plans.find((item) => item.id === planId);
        if (!plan) return;
        const session = plan.sessions[plan.currentSessionIndex];
        if (!session) return;
        // 已有该计划当前训练单元的进行中草稿，保持计时与组数据，不重复重置
        if (state.activeWorkout && state.activeWorkout.planId === plan.id && state.activeWorkout.planSessionId === session.id) {
          if (state.activePlanId !== plan.id) {
            set({ activePlanId: plan.id });
          }
          return;
        }
        const now = new Date().toISOString();
        const exercises = session.exercises
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((planExercise) => {
            const exercise = exerciseById.get(planExercise.exerciseId);
            const base: WorkoutExerciseResult = {
              planExerciseId: planExercise.id,
              exerciseId: planExercise.exerciseId,
              chineseNameSnapshot: exercise?.chineseName ?? '未知动作',
              englishNameSnapshot: exercise?.name ?? planExercise.exerciseId,
              completed: false,
              sets: createInitialSets(planExercise),
            };
            const previous = lastCompletedForExercise(state.workoutLogs, planExercise.exerciseId);
            if (previous?.sets?.length) {
              return { ...base, sets: recallLastSets(previous, base.sets!.length, base.sets!) };
            }
            return base;
          });
        const draft: WorkoutDraft = {
          id: `wd-${now}-${Math.random().toString(36).slice(2, 8)}`,
          planId: plan.id,
          planSessionId: session.id,
          cycleNumber: plan.cycleNumber,
          startedAt: now,
          updatedAt: now,
          exercises,
        };
        set({ activeWorkout: draft, activePlanId: plan.id, workoutRestStartedAt: null });
      },

      updateWorkoutExercise: (planExerciseId, patch) =>
        set((state) => {
          if (!state.activeWorkout) return state;
          return {
            activeWorkout: {
              ...state.activeWorkout,
              updatedAt: new Date().toISOString(),
              exercises: state.activeWorkout.exercises.map((item) =>
                item.planExerciseId === planExerciseId ? { ...item, ...patch } : item,
              ),
            },
          };
        }),

      updateWorkoutSet: (planExerciseId, setId, patch) =>
        set((state) => {
          if (!state.activeWorkout) return state;
          return {
            activeWorkout: {
              ...state.activeWorkout,
              updatedAt: new Date().toISOString(),
              exercises: state.activeWorkout.exercises.map((item) => {
                if (item.planExerciseId !== planExerciseId) return item;
                const nextSets = (item.sets ?? []).map((set) => (set.id === setId ? { ...set, ...patch } : set));
                return { ...item, sets: nextSets, ...computeExerciseSummary({ ...item, sets: nextSets }) };
              }),
            },
          };
        }),

      addWorkoutSet: (planExerciseId, type) =>
        set((state) => {
          if (!state.activeWorkout) return state;
          return {
            activeWorkout: {
              ...state.activeWorkout,
              updatedAt: new Date().toISOString(),
              exercises: state.activeWorkout.exercises.map((item) => {
                if (item.planExerciseId !== planExerciseId) return item;
                const nextSets = [...(item.sets ?? []), emptySet(type)];
                return { ...item, sets: nextSets, ...computeExerciseSummary({ ...item, sets: nextSets }) };
              }),
            },
          };
        }),

      removeWorkoutSet: (planExerciseId, setId) =>
        set((state) => {
          if (!state.activeWorkout) return state;
          return {
            activeWorkout: {
              ...state.activeWorkout,
              updatedAt: new Date().toISOString(),
              exercises: state.activeWorkout.exercises.map((item) => {
                if (item.planExerciseId !== planExerciseId) return item;
                const nextSets = (item.sets ?? []).filter((set) => set.id !== setId);
                return { ...item, sets: nextSets, ...computeExerciseSummary({ ...item, sets: nextSets }) };
              }),
            },
          };
        }),

      updateWorkoutNote: (planExerciseId, note) =>
        set((state) => {
          if (!state.activeWorkout) return state;
          const patch: { note?: string } = typeof note === 'string' && note.trim() ? { note: note.trim() } : {};
          return {
            activeWorkout: {
              ...state.activeWorkout,
              updatedAt: new Date().toISOString(),
              exercises: state.activeWorkout.exercises.map((item) =>
                item.planExerciseId === planExerciseId ? { ...item, ...patch } : item,
              ),
            },
          };
        }),

      startRestTimer: () => {
        const state = get();
        if (!state.activeWorkout) return;
        if (state.workoutRestStartedAt) return;
        set({ workoutRestStartedAt: new Date().toISOString() });
      },

      stopRestTimer: () => {
        const state = get();
        if (!state.activeWorkout) return;
        if (!state.workoutRestStartedAt) return;
        const activeWorkout = {
          ...state.activeWorkout,
          restSeconds: totalRestSeconds(state.activeWorkout.restSeconds, state.workoutRestStartedAt, new Date().toISOString()),
          updatedAt: new Date().toISOString(),
        };
        set({ activeWorkout, workoutRestStartedAt: null });
      },

      discardWorkout: () => set({ activeWorkout: null, workoutRestStartedAt: null }),

      setSyncMeta: (lastSyncedAt, lastRemoteModified) => set({ lastSyncedAt, lastRemoteModified }),

      clearSyncMeta: () => set({ lastSyncedAt: null, lastRemoteModified: null }),

      unlockAchievement: (achievementId) =>
        set((state) => {
          if (state.achievements.some((item) => item.id === achievementId)) return state;
          return {
            achievements: [...state.achievements, { id: achievementId, unlockedAt: new Date().toISOString() }],
            achievementToastQueue: [...state.achievementToastQueue, achievementId],
          };
        }),

      clearAchievementToast: () => set({ achievementToastQueue: [] }),

      completeWorkout: (options) => {
        const state = get();
        const draft = state.activeWorkout;
        if (!draft) return;
        if (!hasAtLeastOneCompleted(draft.exercises)) return;
        const plan = state.plans.find((item) => item.id === draft.planId);
        if (!plan) return;
        const session = plan.sessions.find((item) => item.id === draft.planSessionId);
        if (!session) return;
        const advance = advanceCycleIndex(plan.currentSessionIndex, plan.splitCount);
        const now = new Date().toISOString();
        const completedDraft: WorkoutDraft = {
          ...draft,
          restSeconds: totalRestSeconds(draft.restSeconds, state.workoutRestStartedAt, now),
          exercises: draft.exercises.map((item) => normalizeExerciseSets(item, session.exercises.find((planExercise) => planExercise.id === item.planExerciseId))),
        };
        const log = createWorkoutLog(completedDraft, plan, session, now, toLocalDateKey(new Date()), advance.completedCycle);
        // 打卡时顺带记录体重（可选）
        const weightRecord: BodyWeightRecord | null =
          options?.bodyWeightKg && options.bodyWeightKg > 0
            ? {
                id: `bw-${now}-${Math.random().toString(36).slice(2, 8)}`,
                weightKg: Math.round(options.bodyWeightKg * 10) / 10,
                localDate: toLocalDateKey(new Date()),
                recordedAt: now,
                source: 'workout',
              }
            : null;
        set((current) => {
          const nextLogs = [...current.workoutLogs, log];
          // 完成打卡后从历史重算成就，首次满足的进入解锁与提示队列
          const newAchievements = checkAchievements(
            { workoutLogs: nextLogs, workoutSkips: current.workoutSkips, todayKey: toLocalDateKey(new Date()) },
            current.achievements,
          );
          return {
            workoutLogs: nextLogs,
            activeWorkout: null,
            workoutRestStartedAt: null,
            achievements: [...current.achievements, ...newAchievements],
            achievementToastQueue: newAchievements.length
              ? [...current.achievementToastQueue, ...newAchievements.map((item) => item.id)]
              : current.achievementToastQueue,
            bodyWeightRecords: weightRecord
              ? [...current.bodyWeightRecords, weightRecord]
              : current.bodyWeightRecords,
            plans: current.plans.map((item) =>
              item.id === plan.id
                ? {
                    ...item,
                    currentSessionIndex: advance.nextSessionIndex,
                    cycleNumber: item.cycleNumber + advance.nextCycleNumber,
                    updatedAt: now,
                  }
                : item,
            ),
          };
        });
      },
    }),
    {
      name: 'kinetic-atlas-user-v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => partializeUserState(state),
      version: CURRENT_VERSION,
      migrate: (persisted) => migratePersistedState(persisted as unknown),
    },
  ),
);

export {
    defaultProfile,
    migratePersistedState,
    partializeUserState,
    type PersistedUserState
} from './user-persistence';
