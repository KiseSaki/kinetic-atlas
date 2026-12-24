import { useMemo } from 'react';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import {
  assessWorkoutTrial, type WorkoutTrial, type WorkoutTrialContext, type WorkoutTrialValues,
} from '@/services/workout-trial-service';
import { selectWorkoutLogHistory, useUserStore } from '@/stores/user-store';
import { editableTargetNumber } from './workout-set-input';

export function trialValues(values: WorkoutTrialValues) {
  return editableTargetNumber.format(values.weightKg) + ' kg × ' + values.reps + ' 次';
}

/** 使用来源当时的名称，不用同名新动作替代丢失的身份。 */
export function trialSourceLabel(context: WorkoutTrialContext, trial: WorkoutTrial) {
  const { source } = trial;
  const log = context.history.byLog.get(source.logId)?.original;
  const row = log?.exercises.find((item) => item.exerciseInstanceId === source.exerciseInstanceId && item.exerciseId === source.exerciseId);
  return [log?.source === 'plan' && log.sessionNameSnapshot, row?.chineseNameSnapshot || '原动作', '第 ' + (source.sequence + 1) + ' 个目标组']
    .filter(Boolean).join(' · ');
}

export function useWorkoutTrial(now: string) {
  const history = useUserStore(selectWorkoutLogHistory);
  const plans = useUserStore((state) => state.plans);
  const activePlanId = useUserStore((state) => state.activePlanId);
  const activeWorkout = useUserStore((state) => state.activeWorkout);
  const trial = useUserStore((state) => state.workoutTrial);
  const error = useUserStore((state) => state.workoutTrialReadError);
  const pending = useUserStore((state) => state.pendingWorkoutTrial);
  const catalog = useExerciseCatalog();
  const context = useMemo<WorkoutTrialContext>(() => ({ history, plans, activePlanId, activeWorkout, catalog, now }),
    [history, plans, activePlanId, activeWorkout, catalog, now]);
  const assessment = useMemo(() => trial && !error ? assessWorkoutTrial(context, trial) : undefined, [context, trial, error]);
  return { context, trial, assessment, pending, error };
}
