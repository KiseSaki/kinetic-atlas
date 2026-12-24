import {
  DEFAULT_REST_TARGET_SECONDS, finishReviewedWorkoutDraft, isGeneratedWarmupSet, isSplitCount, projectWorkoutDraftForCompletion, readRecordedExercise,
  validatePrescription, workoutSetSequence,
} from '@/services/training-cycle-service';
import { isPlanSupersets } from '@/services/workout-superset-service';
import type { TrainingAdjustmentRow } from '@/services/training-adjustment-service';
import type {
  ExercisePrescription, PlanSession, PlanWorkoutLog, TrainingPlan, WorkoutDraft, WorkoutExerciseSetScope, WorkoutLog, WorkoutSet, WorkoutTargetPrescriptionEvidence,
  WorkoutTargetRow, WorkoutTargetSnapshot,
} from '@/types/training';

/** 只留会影响训练目标或组间间隔的数值，处方备注仍属于原计划。 */
export function workoutTargetPrescriptionEvidence(
  { repMin, repMax, durationSeconds, restSeconds }: Omit<ExercisePrescription, 'sets'>,
): WorkoutTargetPrescriptionEvidence {
  return { repMin: repMin ?? null, repMax: repMax ?? null, durationSeconds: durationSeconds ?? null,
    restSeconds: restSeconds ?? DEFAULT_REST_TARGET_SECONDS };
}

export function sameWorkoutTargetPrescription(one: WorkoutTargetPrescriptionEvidence, two: WorkoutTargetPrescriptionEvidence) {
  return one.repMin === two.repMin && one.repMax === two.repMax
    && one.durationSeconds === two.durationSeconds && one.restSeconds === two.restSeconds;
}

/** 只从开练时的原单元和已确认的本次选择取值，不从临时处方、后来编辑的计划或实做反推。 */
export function createWorkoutTargetSnapshot(
  plan: TrainingPlan, session: PlanSession,
  adjusted?: readonly Pick<TrainingAdjustmentRow, 'sourceRowId' | 'exerciseId' | 'prescription'>[],
): WorkoutTargetSnapshot | undefined {
  const sessionIds = plan.sessions.map(({ id }) => id);
  const originalIds = new Set(session.exercises.map(({ id }) => id));
  if (!isSplitCount(plan.splitCount) || sessionIds.length !== plan.splitCount || sessionIds.some((id) => !id)
    || new Set(sessionIds).size !== sessionIds.length || sessionIds[session.order] !== session.id
    || !session.exercises.length || originalIds.size !== session.exercises.length
    || !isPlanSupersets(session.supersets, [...originalIds])) return undefined;
  const selected = adjusted && new Map(adjusted.map((row) => [row.sourceRowId, row]));
  if (adjusted && (!adjusted.length || selected?.size !== adjusted.length
    || adjusted.some((row) => !row.sourceRowId || !originalIds.has(row.sourceRowId)))) return undefined;
  const rows: WorkoutTargetRow[] = [];
  const ordered = [...session.exercises].sort((left, right) => left.order - right.order);
  for (const { id, exerciseId, prescription } of ordered) {
    const chosen = selected?.get(id);
    if (!id || !exerciseId || !validatePrescription(prescription).valid
      || (chosen && (!chosen.exerciseId || !validatePrescription(chosen.prescription).valid
        || chosen.prescription.sets > prescription.sets))) return undefined;
    rows.push({
      planExerciseId: id, originalExerciseId: exerciseId, exerciseId: chosen?.exerciseId ?? exerciseId,
      originalSets: prescription.sets, targetSets: selected ? chosen?.prescription.sets ?? 0 : prescription.sets,
      type: (chosen?.prescription ?? prescription).durationSeconds === undefined ? 'working' : 'timed',
      prescriptionEvidence: {
        original: workoutTargetPrescriptionEvidence(prescription),
        target: selected && !chosen ? null : workoutTargetPrescriptionEvidence(chosen?.prescription ?? prescription),
      },
    });
  }
  const supersets = (session.supersets ?? []).map(({ exerciseIds, restSeconds }) => ({ exerciseIds: [...exerciseIds], restSeconds }));
  return { sessionIds, isDeload: session.isDeload === true, rows, supersets };
}

export interface WorkoutGoalCounts {
  originalSets: number;
  targetSets: number;
  completedSets: number;
  extraSets: number;
  warmupSets: number;
  timedSets: number;
  partialSideSets: number;
}

export interface WorkoutGoals extends WorkoutGoalCounts {
  isDeload: boolean;
  rows: (WorkoutTargetRow & WorkoutGoalCounts & { actualExerciseIds: string[] })[];
}

function emptyCounts(): WorkoutGoalCounts {
  return { originalSets: 0, targetSets: 0, completedSets: 0, extraSets: 0, warmupSets: 0, timedSets: 0, partialSideSets: 0 };
}

/** 混有旧记录时保留各场目标，整段分母未知。 */
export function totalWorkoutGoals(entries: readonly (WorkoutGoalCounts | undefined)[]) {
  if (!entries.length) return undefined;
  const totals = emptyCounts();
  for (const entry of entries) {
    if (!entry) return undefined;
    for (const key of Object.keys(totals) as (keyof WorkoutGoalCounts)[]) totals[key] += entry[key];
  }
  return totals;
}

/** 只处理已经核实的实做组。后来添加的组与只做了一侧的分侧组不能代替原目标位。 */
export function isWorkoutTargetSet(scope: WorkoutExerciseSetScope, set: WorkoutSet, target: WorkoutTargetRow, limit: number) {
  if (set.type !== target.type || set.split?.endedWith || isGeneratedWarmupSet(scope, set.id)) return false;
  const sequence = workoutSetSequence(scope, set.id);
  return sequence !== null && sequence < limit;
}

/** 预览以打卡将实际写入的确认组为准。拆段保留各自原序号范围，合计不超过开练分母。 */
export function projectWorkoutGoals(workout: WorkoutDraft | WorkoutLog): WorkoutGoals | undefined {
  if (workout.source !== 'plan' || !workout.targetSnapshot) return undefined;
  const { targetSnapshot } = workout;
  const draftId = 'completedAt' in workout ? workout.sourceDraftId : workout.id;
  const exercises = 'completedAt' in workout ? workout.exercises
    : projectWorkoutDraftForCompletion(finishReviewedWorkoutDraft(workout)).exercises;
  const rows: WorkoutGoals['rows'] = targetSnapshot.rows.map((row) => ({ ...emptyCounts(), ...row, actualExerciseIds: [] }));
  const byId = new Map(rows.map((row) => [row.planExerciseId, row]));
  const additions = emptyCounts();
  const counted = new Set<string>();
  for (const exercise of exercises) {
    const recorded = readRecordedExercise(exercise);
    if (!recorded) continue;
    const target = exercise.planExerciseId && exercise.source?.kind !== 'temporary' ? byId.get(exercise.planExerciseId) : undefined;
    if (target && !target.actualExerciseIds.includes(exercise.exerciseId)) target.actualExerciseIds.push(exercise.exerciseId);
    const counts = target ?? additions;
    const scope = draftId && exercise.exerciseInstanceId ? { draftId, exerciseInstanceId: exercise.exerciseInstanceId } : undefined;
    const planned = exercise.plannedSetCount ?? 0;
    const limit = exercise.plannedSequenceLimit ?? planned;
    let credited = 0;
    for (const set of recorded.sets) {
      if (set.type === 'warmup') {
        counts.warmupSets++;
        continue;
      }
      if (set.type === 'timed') counts.timedSets++;
      if (set.split?.endedWith) {
        counts.partialSideSets++;
        continue;
      }
      if (target && scope && isWorkoutTargetSet(scope, set, target, limit)
        && exercise.setModel === 'confirmed' && !counted.has(set.id)
        && credited < planned && target.completedSets < target.targetSets) {
        counted.add(set.id);
        credited++;
        target.completedSets++;
      } else counts.extraSets++;
    }
  }
  return { ...totalWorkoutGoals([...rows, additions])!, isDeload: targetSnapshot.isDeload, rows };
}

export interface WorkoutCycleCoverage {
  wrapped: boolean;
  covered: number;
  total: number | null;
  status: 'unknown' | 'changed' | 'partial' | 'duplicate' | 'complete';
}

/** 只核对同计划、同轮的开练证据。回绕、单元覆盖和目标组完成度是三个独立事实。 */
export function workoutCycleCoverage(logs: readonly PlanWorkoutLog[]): WorkoutCycleCoverage {
  const first = logs[0];
  const wrapped = logs.some((log) => log.completedCycle);
  const covered = new Set(logs.map((log) => log.planSessionId)).size;
  const ids = first?.targetSnapshot?.sessionIds;
  if (!first || !ids || logs.some((log) => !log.targetSnapshot)) return { wrapped, covered, total: null, status: 'unknown' };
  const changed = logs.some((log) => log.planId !== first.planId || log.cycleNumber !== first.cycleNumber
    || ids[log.sessionOrderSnapshot] !== log.planSessionId || log.targetSnapshot!.sessionIds.length !== ids.length
    || log.targetSnapshot!.sessionIds.some((id, index) => id !== ids[index]));
  if (changed) return { wrapped, covered, total: null, status: 'changed' };
  const total = ids.length;
  if (covered !== logs.length) return { wrapped, covered, total, status: 'duplicate' };
  const complete = wrapped && covered === total && logs.every((log) => log.completedCycle === (log.planSessionId === ids.at(-1)));
  return { wrapped, covered, total, status: complete ? 'complete' : 'partial' };
}
