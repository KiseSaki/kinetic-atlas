import { useNavigation, useNavigationContainerRef, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  createExerciseWorkoutLauncher, createWorkoutEntryLauncher, findWorkoutPlan, resolveExerciseWorkoutEntry, resolveWorkoutEntry,
  workoutSessionForPlan, type ExerciseEntryRequest, type WorkoutEntryDialogState, type WorkoutEntryRequest, type WorkoutTeachingOrigin,
} from '@/services/workout-entry-service';
import { useUserStore, type UserState } from '@/stores/user-store';
import type { WorkoutDraft } from '@/types/training';

function selectEntryData(state: UserState) {
  const { plans, activePlanId, activeWorkout, pendingWorkoutSave, persistenceError } = state;
  return { plans, activePlanId, activeWorkout, pendingWorkoutSave, persistenceError };
}

// 多个入口共享同一次同步开始操作，点击时重新读取当前训练状态。
const launchWorkoutEntry = createWorkoutEntryLauncher(() => {
  const data = useUserStore.getState();
  return { data, ready: useUserStore.persist.hasHydrated() && !data.persistenceError, startWorkout: data.startWorkout, startFreeWorkout: data.startFreeWorkout };
}, (release) => { requestAnimationFrame(release); });

export function useWorkoutEntry() {
  const router = useRouter();
  const navigation: { getCurrentRoute: () => { name: string } | undefined } = useNavigationContainerRef();
  const data = useUserStore(useShallow(selectEntryData));
  const entry = resolveWorkoutEntry(data, useUserStore.persist.hasHydrated() && !data.persistenceError);
  const currentPlan = findWorkoutPlan(data.plans, data.activePlanId);
  const startablePlanId = currentPlan && workoutSessionForPlan(currentPlan) ? currentPlan.id : undefined;
  const [startError, setStartError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<WorkoutEntryDialogState | null>(null);

  function begin(request: WorkoutEntryRequest = 'primary', discardDraft?: WorkoutDraft) {
    // 转场尚未收尾时，忽略已经离开的首页或训练页传来的点击。
    const route = navigation.getCurrentRoute()?.name;
    if (route === 'workout/active' || route === 'plans/create') return;
    const result = launchWorkoutEntry((path) => router.navigate(path), request, discardDraft);
    if (result.status === 'busy') return;
    setStartError(result.status === 'blocked' ? result.message : null);
    if (result.status === 'conflict') setDialog(result);
    else if (result.status === 'opened') setDialog(null);
  }

  function closeDialog() {
    setDialog(null);
    setStartError(null);
  }

  return {
    entry, startablePlanId, dialog, startError, closeDialog, begin,
    beginWorkout: () => begin('primary'),
    beginFreeWorkout: () => begin('free'),
    beginPlanWorkout: (planId: string) => begin({ planId }),
  };
}

function selectExerciseEntry(state: UserState) {
  const { profile, customExercises, pendingWorkoutPauseSaveId } = state;
  return { ...selectEntryData(state), profile, customExercises, pendingWorkoutPauseSaveId };
}

const launchExercise = createExerciseWorkoutLauncher(() => {
  const data = useUserStore.getState();
  return { data, ready: useUserStore.persist.hasHydrated() && !data.persistenceError };
}, (release) => { requestAnimationFrame(release); });

/** 欢迎页先选动作，详情页可直接记录。教学返回复用栈内训练页，保留输入原文和滚动位置。 */
export function useExerciseWorkoutEntry(exerciseId?: string, origin?: WorkoutTeachingOrigin) {
  const router = useRouter();
  const navigation = useNavigation();
  const data = useUserStore(useShallow(selectExerciseEntry));
  const entry = resolveExerciseWorkoutEntry(data, useUserStore.persist.hasHydrated() && !data.persistenceError, exerciseId, origin);
  const selection = useRef<ReturnType<typeof selectExerciseEntry> | null>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function beginSelection() {
    const current = selectExerciseEntry(useUserStore.getState());
    const action = resolveExerciseWorkoutEntry(current, useUserStore.persist.hasHydrated() && !current.persistenceError);
    const message = action.kind === 'start-free' ? undefined : action.note;
    selection.current = message ? null : current;
    setError(message ?? null);
    return message;
  }

  function cancelSelection() {
    selection.current = null;
    setError(null);
  }

  async function perform(expected: typeof data, request: ExerciseEntryRequest) {
    if (!navigation.isFocused() || running.current) return '正在打开训练，请稍候。';
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const message = await launchExercise(expected, request, ({ draftId, instance }) => {
        if (!navigation.isFocused()) return;
        const target = { pathname: '/workout/active' as const, params: instance ? { draftId, instance } : {} };
        if ('initialIds' in request) router.replace(target);
        else if (navigation.getState()?.routes.some((route) => route.name === 'workout/active')) router.dismissTo(target);
        else router.navigate(target);
      });
      if (!message) selection.current = null;
      setError(message ?? null);
      return message;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function confirmSelection(initialIds: readonly string[]) {
    if (!selection.current) return '请重新选择要记录的动作。';
    return perform(selection.current, { initialIds });
  }

  async function open(instance?: string) {
    if (!exerciseId) return '未找到动作，请重新选择。';
    return perform(data, { exerciseId, ...(instance ? { instance } : {}), ...(origin ? { origin } : {}) });
  }

  return { entry, busy, error, open, beginSelection, confirmSelection, cancelSelection };
}
