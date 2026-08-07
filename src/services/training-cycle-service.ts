import type {
  ExercisePrescription,
  PlanSession,
  SplitCount,
  TrainingPlan,
  WorkoutDraft,
  WorkoutExerciseResult,
  WorkoutLog,
} from '@/types/training';

export const SPLIT_COUNTS: SplitCount[] = [3, 4, 5, 6, 7];

export function isSplitCount(value: number): value is SplitCount {
  return value >= 3 && value <= 7;
}

export function clampSplitCount(value: number): SplitCount {
  if (value < 3) return 3;
  if (value > 7) return 7;
  return value as SplitCount;
}

/** 完成一次训练后推进周期：最后一练回到第 1 练并增加周期号，否则推进到下一练。 */
export function advanceCycleIndex(currentSessionIndex: number, splitCount: SplitCount): {
  nextSessionIndex: number;
  nextCycleNumber: number;
  completedCycle: boolean;
} {
  if (currentSessionIndex + 1 >= splitCount) {
    return { nextSessionIndex: 0, nextCycleNumber: 1, completedCycle: true };
  }
  return { nextSessionIndex: currentSessionIndex + 1, nextCycleNumber: 0, completedCycle: false };
}

/** 保存草稿或勾选动作不得推进周期。 */
export function keepSession(plan: TrainingPlan): TrainingPlan {
  return { ...plan };
}

export interface ValidatePrescriptionResult {
  valid: boolean;
  message?: string;
}

/** 校验一组目标组次：组数 1–20，次数或时长至少配置一种，次数最小值不大于最大值。 */
export function validatePrescription(prescription: ExercisePrescription): ValidatePrescriptionResult {
  if (!Number.isInteger(prescription.sets) || prescription.sets < 1 || prescription.sets > 20) {
    return { valid: false, message: '组数需为 1–20 的整数' };
  }
  const hasReps = typeof prescription.repMin === 'number' && typeof prescription.repMax === 'number';
  const hasDuration = typeof prescription.durationSeconds === 'number' && prescription.durationSeconds > 0;
  if (!hasReps && !hasDuration) {
    return { valid: false, message: '次数或时长至少配置一种' };
  }
  if (hasReps) {
    if (prescription.repMin! > prescription.repMax!) {
      return { valid: false, message: '次数最小值不能大于最大值' };
    }
    if (prescription.repMin! < 1 || prescription.repMax! > 200) {
      return { valid: false, message: '次数范围需在 1–200 之间' };
    }
  }
  return { valid: true };
}

/** 训练单元保存前必须包含至少一个有效动作。 */
export function hasValidExercises(session: PlanSession): boolean {
  return session.exercises.length > 0;
}

/** 同一训练单元不允许重复添加同一动作。 */
export function isDuplicateExercise(session: PlanSession, exerciseId: string): boolean {
  return session.exercises.some((item) => item.exerciseId === exerciseId);
}

/** 由训练单元生成草稿快照，目标字段复制，实际训练字段留空；动作名称由调用方从动作库解析后快照。 */
export function createDraftExercises(
  session: PlanSession,
  resolveName: (exerciseId: string) => { chineseName: string; englishName: string },
): WorkoutExerciseResult[] {
  return session.exercises
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((planExercise) => {
      const name = resolveName(planExercise.exerciseId);
      return {
        planExerciseId: planExercise.id,
        exerciseId: planExercise.exerciseId,
        chineseNameSnapshot: name.chineseName,
        englishNameSnapshot: name.englishName,
        completed: false,
      };
    });
}

export function completedCount(exercises: WorkoutExerciseResult[]): number {
  return exercises.filter((item) => item.completed).length;
}

/** 完成打卡至少需要一个勾选完成的动作。 */
export function hasAtLeastOneCompleted(exercises: WorkoutExerciseResult[]): boolean {
  return completedCount(exercises) >= 1;
}

export function createWorkoutLog(draft: WorkoutDraft, plan: TrainingPlan, session: PlanSession, nowIso: string, localDate: string, completedCycle: boolean): WorkoutLog {
  return {
    id: `log-${draft.id}`,
    sourceDraftId: draft.id,
    planId: plan.id,
    planNameSnapshot: plan.name,
    planSessionId: session.id,
    sessionNameSnapshot: session.name,
    sessionOrderSnapshot: session.order,
    cycleNumber: draft.cycleNumber,
    localDate,
    startedAt: draft.startedAt,
    completedAt: nowIso,
    exercises: draft.exercises,
    completedCycle,
  };
}
