import { useState } from 'react';
import { WorkoutPlanSyncReview } from '@/components/training/WorkoutPlanSyncReview';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { hasWorkoutPlanReplacements, previewWorkoutPlanSync, uniqueWorkoutPlan, type WorkoutPlanSyncPreview } from '@/services/workout-plan-sync-service';
import { useUserStore } from '@/stores/user-store';

export function useWorkoutPlanSync(planId: string | undefined) {
  const catalog = useExerciseCatalog();
  const canReview = useUserStore(({ activeWorkout, pendingWorkoutSave }) => !pendingWorkoutSave && hasWorkoutPlanReplacements(activeWorkout, planId));
  const [preview, setPreview] = useState<WorkoutPlanSyncPreview | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);

  const open = () => {
    if (planId === undefined) return;
    const { activeWorkout, plans } = useUserStore.getState();
    const result = previewWorkoutPlanSync(activeWorkout, uniqueWorkoutPlan(plans, planId), catalog);
    if (result.status === 'blocked') setFeedback({ message: result.message, error: true });
    else {
      setFeedback(null);
      setPreview(result.preview);
    }
  };
  const dialog = preview && (
    <WorkoutPlanSyncReview
      visible
      unitName={preview.unitName}
      changes={preview.changes}
      {...(preview.conflictCount > 0 ? { warning: `${preview.conflictCount} 项原计划动作已变化，仅可同步其余替换。` } : {})}
      onClose={() => setPreview(null)}
      onConfirm={async (selections) => {
        const result = await useUserStore.getState().syncWorkoutPlan(preview, selections);
        if (result.status === 'blocked') return result.message;
        setPreview(null);
        setFeedback({ message: result.status === 'already-applied' ? '已同步所选动作。' : '所选调整已同步到后续计划。', error: false });
      }}
    />
  );
  return { canReview, open, dialog, feedback };
}
