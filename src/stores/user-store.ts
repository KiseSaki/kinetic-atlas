import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  defaultProfile,
  migratePersistedState,
  partializeUserState,
  type PersistedUserState,
} from './user-persistence';
import { exerciseById } from '@/data';
import { advanceCycleIndex, computeExerciseSummary, createInitialSets, createWorkoutLog, hasAtLeastOneCompleted, normalizeExerciseSets, recallLastSets, totalRestSeconds } from '@/services/training-cycle-service';
import { toLocalDateKey } from '@/services/calendar-service';
import type { PlanSession, SplitCount, TrainingPlan, WorkoutDraft, WorkoutExerciseResult, WorkoutSet, WorkoutSetPatch, WorkoutSetType } from '@/types/training';
import type { UserProfile } from '@/types/profile';

const CURRENT_VERSION = 3;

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
  createPlan: (input: { name: string; splitCount: SplitCount; sessions: Omit<PlanSession, 'id' | 'order'>[] }) => TrainingPlan;
  updatePlan: (planId: string, patch: Partial<Pick<TrainingPlan, 'name' | 'sessions' | 'currentSessionIndex' | 'cycleNumber'>>) => void;
  deletePlan: (planId: string) => void;
  activatePlan: (planId: string | null) => void;
  startWorkout: (planId: string) => void;
  updateWorkoutExercise: (planExerciseId: string, patch: Partial<Pick<WorkoutExerciseResult, 'completed' | 'actualSets' | 'actualReps' | 'actualWeightKg' | 'note'>>) => void;
  updateWorkoutSet: (planExerciseId: string, setId: string, patch: WorkoutSetPatch) => void;
  addWorkoutSet: (planExerciseId: string, type: WorkoutSetType) => void;
  removeWorkoutSet: (planExerciseId: string, setId: string) => void;
  updateWorkoutNote: (planExerciseId: string, note: string | undefined) => void;
  startRestTimer: () => void;
  stopRestTimer: () => void;
  discardWorkout: () => void;
  completeWorkout: () => void;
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
      workoutRestStartedAt: null,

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

      startWorkout: (planId) => {
        const state = get();
        const plan = state.plans.find((item) => item.id === planId);
        if (!plan) return;
        const session = plan.sessions[plan.currentSessionIndex];
        if (!session) return;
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

      completeWorkout: () => {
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
        set((current) => ({
          workoutLogs: [...current.workoutLogs, log],
          activeWorkout: null,
          workoutRestStartedAt: null,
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
        }));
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
  type PersistedUserState,
} from './user-persistence';
