import type {
  ExercisePrescription,
  PlanExercise,
  PlanSession,
  SplitCount,
  TrainingPlan,
  WorkoutDraft,
  WorkoutExerciseResult,
  WorkoutLog,
  WorkoutSet,
  WorkoutSetType,
  WorkoutSkip,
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

/** 校验一组目标组次：组数 1–20，次数或时长至少配置一种，次数为正整数且最小值不大于最大值。 */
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
    if (!Number.isInteger(prescription.repMin) || !Number.isInteger(prescription.repMax) || prescription.repMin! < 1) {
      return { valid: false, message: '次数需为正整数' };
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
        sets: createInitialSets(planExercise),
      };
    });
}

export function completedCount(exercises: WorkoutExerciseResult[]): number {
  return exercises.filter((item) => item.completed).length;
}

/** 由目标组次生成初始逐组行：至少一行，第一行按计划组数，其余行留空待填充。 */
export function createInitialSets(planExercise: Pick<PlanExercise, 'prescription'>): WorkoutSet[] {
  const prescription = planExercise.prescription;
  const planned = prescription.sets >= 1 ? prescription.sets : 1;
  return Array.from({ length: planned }, (_, index) => createEmptySet(index, planned, prescription));
}

function createEmptySet(index: number, planned: number, prescription: ExercisePrescription): WorkoutSet {
  const isTimed = typeof prescription.durationSeconds === 'number' && prescription.durationSeconds > 0;
  if (isTimed) {
    return {
      id: `ws-${index}-${Date.now().toString(36)}`,
      type: 'timed',
      ...(typeof prescription.durationSeconds === 'number' ? { durationSeconds: prescription.durationSeconds } : {}),
    };
  }
  // 仅第一行带出目标次数作为提示，其余行留空待实际填写
  if (index === 0 && typeof prescription.repMin === 'number') {
    return {
      id: `ws-${index}-${Date.now().toString(36)}`,
      type: 'working',
      reps: prescription.repMin,
    };
  }
  return { id: `ws-${index}-${Date.now().toString(36)}`, type: 'working' };
}

/** 从某动作最近一次完成的记录中，带出上一次的逐组数据作为参考；返回可供修改的副本。 */
export function recallLastSets(
  previous: Pick<WorkoutExerciseResult, 'sets'> | undefined,
  targetCount: number,
  fallback: WorkoutSet[],
): WorkoutSet[] {
  const source = previous?.sets ?? [];
  if (!source.length) return fallback.map(cloneSet);
  return Array.from({ length: targetCount }, (_, index) => {
    const reference = source[index] ?? source[source.length - 1];
    return reference ? cloneSet(reference) : cloneSet(fallback[index]!);
  });
}

function cloneSet(set: WorkoutSet): WorkoutSet {
  return { ...set, id: `${set.id}-ref-${Date.now().toString(36)}` };
}

/** 回算动作级聚合字段，供列表与旧版展示兼容：组数为正式+递减组数，重量取最大，次数取最重组对应的次数。 */
export function computeExerciseSummary(exercise: WorkoutExerciseResult): { actualSets?: number; actualReps?: number; actualWeightKg?: number } {
  const sets = exercise.sets ?? [];
  const summary: { actualSets?: number; actualReps?: number; actualWeightKg?: number } = {};
  const workedSets = sets.filter((set) => set.type === 'working' || set.type === 'drop');
  if (workedSets.length) summary.actualSets = workedSets.length;
  const withWeight = workedSets.filter((set): set is WorkoutSet & { weightKg: number } => typeof set.weightKg === 'number');
  if (withWeight.length) {
    const heaviest = withWeight.reduce((a, b) => (a.weightKg >= b.weightKg ? a : b));
    summary.actualWeightKg = heaviest.weightKg;
    if (typeof heaviest.reps === 'number') summary.actualReps = heaviest.reps;
  } else {
    const reps = workedSets.map((set) => set.reps).filter((value): value is number => typeof value === 'number');
    if (reps.length) summary.actualReps = Math.max(...reps);
  }
  return summary;
}

/** 规范化逐组数据：无逐组记录的旧动作回填初始组行，有逐组记录时回算聚合字段。 */
export function normalizeExerciseSets(exercise: WorkoutExerciseResult, planExercise?: Pick<PlanExercise, 'prescription'>): WorkoutExerciseResult {
  const hasSets = Array.isArray(exercise.sets) && exercise.sets.length > 0;
  const next = { ...exercise };
  if (!hasSets) {
    next.sets = createInitialSets(planExercise ?? { prescription: { sets: 1 } });
    return next;
  }
  return { ...next, ...computeExerciseSummary(next) };
}

/** 累计训练期间组间休息秒数。 */
export function totalRestSeconds(restSeconds: number | undefined, restStartedAt: string | null, nowIso: string): number {
  const elapsed = restStartedAt ? Math.max(0, Math.floor((new Date(nowIso).getTime() - new Date(restStartedAt).getTime()) / 1000)) : 0;
  return (restSeconds ?? 0) + elapsed;
}

/** 将累计秒数格式化为可读的 H 时 M 分 / M 分 S 秒，不改变原始数据。 */
export function formatDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours} 时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

/** 完成打卡至少需要一个勾选完成的动作。 */
export function hasAtLeastOneCompleted(exercises: WorkoutExerciseResult[]): boolean {
  return completedCount(exercises) >= 1;
}

export function createWorkoutLog(draft: WorkoutDraft, plan: TrainingPlan, session: PlanSession, nowIso: string, localDate: string, completedCycle: boolean): WorkoutLog {
  const log: WorkoutLog = {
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
  if (typeof draft.restSeconds === 'number' && draft.restSeconds > 0) {
    log.restSeconds = draft.restSeconds;
  }
  return log;
}

export const WORKOUT_SET_TYPE_LABELS: Record<WorkoutSetType, string> = {
  warmup: '热身',
  working: '正式',
  drop: '递减',
  timed: '计时',
};

/** 深拷贝一份计划（复制训练单元与动作），重置进度与生命周期字段，保持同一动作不重复复制。 */
export function clonePlan(plan: TrainingPlan, nowIso: string): TrainingPlan {
  const sessions: PlanSession[] = plan.sessions.map((session, sessionIndex) => {
    const clone: PlanSession = {
      id: `${session.id}-copy-${sessionIndex}-${Date.now().toString(36)}`,
      name: session.name,
      order: session.order,
      exercises: session.exercises.map((exercise, index) => ({
        id: `${exercise.id}-copy-${index}-${Date.now().toString(36)}`,
        exerciseId: exercise.exerciseId,
        order: exercise.order,
        prescription: { ...exercise.prescription },
      })),
    };
    if (session.isDeload) clone.isDeload = true;
    return clone;
  });
  return {
    id: `plan-${nowIso}-${Math.random().toString(36).slice(2, 8)}`,
    name: `${plan.name}（副本）`,
    splitCount: plan.splitCount,
    sessions,
    currentSessionIndex: 0,
    cycleNumber: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/** 手动调整下一练：必须落在合法下标（0 到 sessions.length-1），返回调整后的计划。 */
export function adjustCurrentSession(plan: TrainingPlan, nextIndex: number): TrainingPlan {
  if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= plan.sessions.length) {
    return plan;
  }
  return { ...plan, currentSessionIndex: nextIndex };
}

/** 生成带原因的跳过记录；跳过不推进周期、不生成训练日志。 */
export function createSkipRecord(
  plan: TrainingPlan,
  session: PlanSession,
  reason: string,
  nowIso: string,
  localDate: string,
): WorkoutSkip {
  return {
    id: `skip-${nowIso}-${Math.random().toString(36).slice(2, 8)}`,
    planId: plan.id,
    planNameSnapshot: plan.name,
    planSessionId: session.id,
    sessionNameSnapshot: session.name,
    sessionOrderSnapshot: session.order,
    cycleNumber: plan.cycleNumber,
    localDate,
    reason: reason.trim() || '未填写原因',
    createdAt: nowIso,
  };
}

/** 当前训练单元标记为减量/主动恢复后，保持进度不变，仅提示训练强度降低。 */
export function toggleSessionDeload(session: PlanSession): PlanSession {
  return { ...session, isDeload: !session.isDeload };
}

export const SKIP_REASON_OPTIONS = [
  '身体疲劳',
  '时间不足',
  '肌肉酸痛',
  '临时受伤',
  '其他',
] as const;

export type SkipReason = (typeof SKIP_REASON_OPTIONS)[number];
