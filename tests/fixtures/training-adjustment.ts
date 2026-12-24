import { buildTrainingAdjustment } from '@/services/training-adjustment-service';
import { defaultProfile } from '@/stores/user-persistence';
import type { PlanExercise, TrainingPlan } from '@/types/training';

export const adjustmentProfile = { ...defaultProfile, location: 'gym' as const, availableEquipment: ['dumbbell', 'barbell', 'cable'] };
const instant = '2026-08-01T10:00:00.000Z';

export function makeAdjustmentPlan(exercises: PlanExercise[] = [
  { id: 'private-locked-row', order: 0, exerciseId: '0289', prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 60, note: '私人处方备注' } },
  { id: 'private-bench-row', order: 1, exerciseId: '0025', prescription: { sets: 4, repMin: 8, repMax: 10, restSeconds: 60 } },
  { id: 'private-long-row', order: 2, exerciseId: '0287', prescription: { sets: 20, repMin: 8, repMax: 12, restSeconds: 120 } },
]): TrainingPlan {
  return {
    id: 'private-plan-id', name: '私人计划名', splitCount: 3, currentSessionIndex: 0, cycleNumber: 2, createdAt: instant, updatedAt: instant,
    sessions: [
      { id: 'private-session-id', name: '私人单元名', order: 0, exercises },
      { id: 'session-2', name: '第二练', order: 1, exercises: [exercises[0]!] },
      { id: 'session-3', name: '第三练', order: 2, exercises: [exercises[0]!] },
    ],
  };
}

export function makeLocalAdjustment(profile = adjustmentProfile, plan = makeAdjustmentPlan()) {
  return buildTrainingAdjustment({
    scope: 'session', profile, plan, minutes: 30, equipment: ['dumbbell'], lockedRowIds: ['private-locked-row'],
  });
}
