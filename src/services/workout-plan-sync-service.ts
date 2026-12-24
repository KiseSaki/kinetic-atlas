import { exerciseCatalog } from '@/services/custom-exercise-service';
import { validatePlanInput } from '@/services/training-cycle-service';
import { workoutReplacementEligibility } from '@/services/workout-exercise-eligibility';
import type { UserProfile } from '@/types/profile';
import type { ExercisePrescription, PlanExercise, PlanWorkoutDraft, TrainingPlan, WorkoutDraft, WorkoutPrescriptionTargets } from '@/types/training';

export type WorkoutPlanSyncTargets = WorkoutPrescriptionTargets & { sets: number; restSeconds?: number };

export interface WorkoutPlanSyncOption {
  id: string;
  originalName: string;
  candidateName: string;
  current: WorkoutPlanSyncTargets;
  proposal: WorkoutPlanSyncTargets;
}

export interface WorkoutPlanSyncSelection {
  id: string;
  targets?: WorkoutPlanSyncTargets;
}

interface WorkoutPlanSyncChange extends WorkoutPlanSyncOption {
  originalExerciseId: string;
  candidateExerciseId: string;
  exerciseInstanceId: string;
  order: number;
}

export interface WorkoutPlanSyncPreview {
  draftId: string;
  sessionId: string;
  unitName: string;
  /** 仅在预览打开时引用现有计划，用来识别同毫秒内的本机修改。 */
  plan: TrainingPlan;
  planVersion: string;
  changes: readonly WorkoutPlanSyncChange[];
  conflictCount: number;
}

export type WorkoutPlanSyncResult = { status: 'saved' | 'already-applied' } | { status: 'blocked'; message: string };
type PlannedUpdate = WorkoutPlanSyncResult | { status: 'changed'; plan: TrainingPlan; syncedPlanExercises: NonNullable<PlanWorkoutDraft['syncedPlanExercises']> };

function planSessionForWorkout(draft: WorkoutDraft | null, plan: TrainingPlan | undefined) {
  if (draft?.source !== 'plan' || !plan || plan.id !== draft.planId || plan.archivedAt || draft.cycleNumber !== plan.cycleNumber
    || plan.sessions.length !== plan.splitCount || !Number.isInteger(plan.currentSessionIndex) || plan.currentSessionIndex < 0
    || plan.sessions.some((session, index) => session.order !== index)
    || new Set(plan.sessions.map(({ id }) => id)).size !== plan.sessions.length) return undefined;
  const session = plan.sessions[plan.currentSessionIndex];
  return session?.id === draft.planSessionId ? session : undefined;
}

export function uniqueWorkoutPlan(plans: readonly TrainingPlan[], planId: string) {
  const matches = plans.filter(({ id }) => id === planId);
  return matches.length === 1 ? matches[0] : undefined;
}

function uniquePlanExercise(exercises: readonly PlanExercise[], rowId: string) {
  const matches = exercises.filter(({ id }) => id === rowId);
  return matches.length === 1 ? matches[0] : undefined;
}

export function hasWorkoutPlanReplacements(draft: WorkoutDraft | null, planId: string | undefined) {
  return draft?.source === 'plan' && draft.planId === planId && draft.exercises.some(({ source, finish }) => source?.kind === 'replacement' && finish !== 'skipped');
}

function targetsOf({ sets, repMin, repMax, durationSeconds, restSeconds }: WorkoutPlanSyncTargets): WorkoutPlanSyncTargets {
  return {
    sets, ...(repMin === undefined ? {} : { repMin }), ...(repMax === undefined ? {} : { repMax }),
    ...(durationSeconds === undefined ? {} : { durationSeconds }), ...(restSeconds === undefined ? {} : { restSeconds }),
  };
}

export function nextPlanUpdatedAt(previous: string, now: string): string {
  const prior = Date.parse(previous);
  return prior >= Date.parse(now) && prior < 8.64e15 ? new Date(prior + 1).toISOString() : now;
}

export function previewWorkoutPlanSync(draft: WorkoutDraft | null, plan: TrainingPlan | undefined, catalog = exerciseCatalog()):
  { status: 'ready'; preview: WorkoutPlanSyncPreview } | { status: 'blocked'; message: string } {
  const session = planSessionForWorkout(draft, plan);
  if (draft?.source !== 'plan' || !plan || !session) return { status: 'blocked', message: '原计划或训练进度已变化。请重新查看计划，草稿已保留。' };
  const candidates = new Map<string, typeof draft.exercises[number]>();
  for (const exercise of draft.exercises) {
    if (exercise.source?.kind !== 'replacement' || !exercise.planExerciseId || exercise.finish === 'skipped') continue;
    const prior = candidates.get(exercise.planExerciseId);
    // 动作清单排序可变，替换先后使用本次分配的动作序号。
    const sequence = (id: string) => Number(id.slice('adjusted-'.length));
    if (!prior || sequence(exercise.exerciseInstanceId) > sequence(prior.exerciseInstanceId)) candidates.set(exercise.planExerciseId, exercise);
  }
  const anchors = new Map(draft.syncedPlanExercises?.map(({ planExerciseId, exerciseId }) => [planExerciseId, exerciseId]));
  let conflictCount = 0;
  const changes: WorkoutPlanSyncChange[] = [];
  for (const [id, candidate] of candidates) {
    const row = uniquePlanExercise(session.exercises, id);
    if (!row || row.exerciseId !== (anchors.get(id) ?? (candidate.source?.kind === 'replacement' && candidate.source.originalExerciseId))) {
      conflictCount += 1;
      continue;
    }
    if (row.exerciseId === candidate.exerciseId) continue;
    const current = targetsOf(row.prescription);
    changes.push({
      id, exerciseInstanceId: candidate.exerciseInstanceId, order: row.order,
      originalExerciseId: row.exerciseId, originalName: catalog.byId.get(row.exerciseId)?.chineseName ?? row.exerciseId,
      candidateExerciseId: candidate.exerciseId, candidateName: candidate.chineseNameSnapshot,
      // 拆分后的草稿只分配实际组，未来处方默认沿用原计划完整组数。
      current, proposal: current,
    });
  }
  if (!changes.length) return { status: 'blocked', message: conflictCount
    ? '原计划动作已被修改。请查看最新计划，本次调整仍保留在草稿中。' : '当前替换已同步，或没有可同步的替换。' };
  return {
    status: 'ready',
    preview: {
      draftId: draft.id, sessionId: session.id, unitName: session.name.trim() || `第 ${session.order + 1} 练`,
      plan, planVersion: plan.updatedAt, changes, conflictCount,
    },
  };
}

function matchesTargets(current: ExercisePrescription, target: WorkoutPlanSyncTargets) {
  return current.sets === target.sets && current.repMin === target.repMin && current.repMax === target.repMax
    && current.durationSeconds === target.durationSeconds && current.restSeconds === target.restSeconds;
}

export function prepareWorkoutPlanSync(
  draft: WorkoutDraft | null, plan: TrainingPlan | undefined, preview: WorkoutPlanSyncPreview,
  selections: readonly WorkoutPlanSyncSelection[], profile: UserProfile, now: string, catalog = exerciseCatalog(),
): PlannedUpdate {
  const session = planSessionForWorkout(draft, plan);
  if (draft?.source !== 'plan' || !plan || !session || draft.id !== preview.draftId || plan.id !== preview.plan.id || session.id !== preview.sessionId) {
    return { status: 'blocked', message: '原计划或训练进度已变化。请重新预览，草稿已保留。' };
  }
  if (!selections.length) return { status: 'blocked', message: '请勾选要同步的替换动作。' };
  const updates = new Map<string, { change: WorkoutPlanSyncChange; targets: WorkoutPlanSyncTargets }>();
  for (const selection of selections) {
    const change = preview.changes.find(({ id }) => id === selection.id);
    if (!change || updates.has(selection.id)) return { status: 'blocked', message: '同步选项已变化，请重新预览。' };
    if (selection.targets && (selection.targets.durationSeconds === undefined) !== (change.current.durationSeconds === undefined)) {
      return { status: 'blocked', message: '请按原处方类型设置后续目标。' };
    }
    updates.set(selection.id, { change, targets: selection.targets ? targetsOf(selection.targets) : change.current });
  }
  const anchors = new Map(draft.syncedPlanExercises?.map(({ planExerciseId, exerciseId }) => [planExerciseId, exerciseId]));
  if ([...updates.values()].every(({ change, targets }) => {
    const row = uniquePlanExercise(session.exercises, change.id);
    return anchors.get(change.id) === change.candidateExerciseId && row?.exerciseId === change.candidateExerciseId
      && matchesTargets(row.prescription, targets);
  })) return { status: 'already-applied' };
  if (plan !== preview.plan || plan.updatedAt !== preview.planVersion) {
    return { status: 'blocked', message: '计划已在预览后变更。请关闭并重新预览，本次草稿已保留。' };
  }
  const latest = previewWorkoutPlanSync(draft, plan, catalog);
  if (latest.status !== 'ready') return latest;
  const replacements = new Map<string, PlanExercise>();
  for (const { change, targets } of updates.values()) {
    const candidate = latest.preview.changes.find(({ id }) => id === change.id);
    const row = uniquePlanExercise(session.exercises, change.id);
    if (!row || !candidate || candidate.exerciseInstanceId !== change.exerciseInstanceId || candidate.candidateExerciseId !== change.candidateExerciseId
      || row.exerciseId !== change.originalExerciseId || row.order !== change.order || !matchesTargets(row.prescription, change.current)) {
      return { status: 'blocked', message: '本次替换或原处方已变化，请关闭并重新预览。' };
    }
    const eligibility = workoutReplacementEligibility({
      originalExerciseId: row.exerciseId, candidateExerciseId: change.candidateExerciseId, profile, manual: true,
      ...(draft.conditions ? { conditions: draft.conditions } : {}),
    }, catalog);
    if (!eligibility.eligible) return { status: 'blocked', message: `${change.candidateName}：${eligibility.reason}` };
    const { note } = row.prescription;
    replacements.set(row.id, { ...row, exerciseId: change.candidateExerciseId,
      prescription: { ...targets, ...(note === undefined ? {} : { note }) } });
    anchors.set(row.id, change.candidateExerciseId);
  }
  const nextPlan = {
    ...plan, updatedAt: nextPlanUpdatedAt(plan.updatedAt, now),
    sessions: plan.sessions.map((item) => item === session
      ? { ...item, exercises: item.exercises.map((exercise) => replacements.get(exercise.id) ?? exercise) } : item),
  };
  const error = validatePlanInput(nextPlan, (id) => catalog.byId.has(id));
  if (error) return { status: 'blocked', message: error };
  return {
    status: 'changed', plan: nextPlan,
    syncedPlanExercises: [...anchors].map(([planExerciseId, exerciseId]) => ({ planExerciseId, exerciseId })),
  };
}
