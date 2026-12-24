import { calendarOpeningDate, localDateKeyDistance, toLocalDateKey } from '@/services/calendar-service';
import { hasComparableWorkoutWeight, isComparableWorkoutSet } from '@/services/personal-record-service';
import { workoutExerciseHistoryLogs } from '@/services/statistics-service';
import {
  applyWorkoutDraftSetCommand, isGeneratedWarmupSet, readRecordedExercise, workoutReferenceLogs, workoutSetSequence,
  type WorkoutDraftEditResult, type WorkoutReferenceWindow,
} from '@/services/training-cycle-service';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import { createWorkoutTargetSnapshot, projectWorkoutGoals, sameWorkoutTargetPrescription, workoutTargetPrescriptionEvidence } from '@/services/workout-goal-service';
import type { WorkoutLogHistory } from '@/services/workout-log-revision-service';
import { samePlanSupersets } from '@/services/workout-superset-service';
import type {
  ExercisePrescription, LocalDateKey, PlanExercise, PlanSession, PlanWorkoutDraft, PlanWorkoutLog, TrainingPlan, WorkoutDraft, WorkoutDraftExercise,
  WorkoutExerciseSetScope, WorkoutLog, WorkoutSetDraft, WorkoutTargetPrescriptionEvidence, WorkoutTargetSnapshot,
} from '@/types/training';

export interface WorkoutTargetRule {
  enabled: boolean;
  incrementKg?: number;
  repMin?: number;
  repMax?: number;
}

export type WorkoutReferencePrescription = Pick<ExercisePrescription, 'sets' | 'repMin' | 'repMax' | 'durationSeconds' | 'restSeconds'>;

export interface WorkoutTargetReference {
  weightKg: number;
  reps: number;
  previousWeightKg: number;
  previousLogId: string;
  previousLocalDate: LocalDateKey;
  targetSets: number;
  achievedReps: number;
  incrementKg: number;
}

export type WorkoutTargetSetScope = WorkoutExerciseSetScope & { setId: string };

export interface WorkoutTargetOrigin {
  planId: string;
  planSessionId: string;
  planExerciseId: string;
  exerciseId: string;
}

export interface WorkoutTargetBasis extends WorkoutTargetOrigin {
  prescription: WorkoutReferencePrescription | undefined;
  targetSnapshot: WorkoutTargetSnapshot | undefined;
  plan?: TrainingPlan;
  draft?: PlanWorkoutDraft;
  exercise?: WorkoutDraftExercise;
  setId?: string;
}

export interface WorkoutTargetEvidence extends WorkoutTargetOrigin {
  logId: string;
  localDate: LocalDateKey;
  exerciseInstanceId: string;
  exerciseNumber: number;
  setId: string;
  setNumber: number;
  intervalDays: number;
}

export interface WorkoutTargetAssessment {
  key: string;
  status: 'blocked' | 'review' | 'ready';
  reason?: string;
  evidence?: WorkoutTargetEvidence;
  reference?: WorkoutTargetReference;
  ruleDifference?: WorkoutTargetRuleDifference;
}

export interface WorkoutTargetRuleDifference {
  plan: { repMin: number; repMax: number };
  rule: { repMin: number; repMax: number };
}

export interface WorkoutTargetAssessmentOptions extends WorkoutReferenceWindow {
  now?: string | undefined;
  reviewed?: WorkoutTargetAssessment | undefined;
  byLog?: WorkoutLogHistory['byLog'] | undefined;
}

export const WORKOUT_TARGET_REVIEW_DAYS = 14;

export function sameUnitWorkoutLogs(
  logs: readonly WorkoutLog[], planId: string, planSessionId: string, window: WorkoutReferenceWindow = {},
): PlanWorkoutLog[] {
  return workoutReferenceLogs(logs, window).filter((log): log is PlanWorkoutLog =>
    log.source === 'plan' && log.planId === planId && log.planSessionId === planSessionId);
}

export function sessionWorkoutTargetBasis(plan: TrainingPlan, session: PlanSession, row: PlanExercise): WorkoutTargetBasis | undefined {
  if (!plan.sessions.includes(session) || !session.exercises.includes(row)) return;
  return {
    plan, planId: plan.id, planSessionId: session.id, planExerciseId: row.id, exerciseId: row.exerciseId,
    prescription: row.prescription, targetSnapshot: createWorkoutTargetSnapshot(plan, session),
  };
}

export function draftWorkoutTargetBasis(draft: WorkoutDraft, exercise: WorkoutDraftExercise, setId: string): WorkoutTargetBasis | undefined {
  if (draft.source !== 'plan' || !exercise.planExerciseId || !draft.exercises.includes(exercise)) return;
  return {
    draft, exercise, setId, planId: draft.planId, planSessionId: draft.planSessionId, planExerciseId: exercise.planExerciseId,
    exerciseId: exercise.exerciseId, targetSnapshot: draft.targetSnapshot,
    prescription: exercise.prescriptionTargets ? draftReferencePrescription(exercise) : undefined,
  };
}

function draftReferencePrescription(exercise: WorkoutDraftExercise): WorkoutReferencePrescription {
  const { prescriptionTargets, plannedSetCount, restTargetSeconds } = exercise;
  return { ...prescriptionTargets, sets: plannedSetCount, ...(restTargetSeconds === undefined ? {} : { restSeconds: restTargetSeconds }) };
}

interface PerformedSession {
  logId: string;
  localDate: LocalDateKey;
  maxWeightKg: number;
  repsAtMaxWeight: number;
  effectiveSets: number | null;
  comparableSets: number;
  comparableDrops: number;
  completedAt: string | undefined;
}

interface RecentWorkoutPerformance {
  sessions: PerformedSession[];
  sameTopSet: boolean;
  sameWeight?: { weightKg: number; reps: [number, number, number] };
}

/** 只取最近三次同动作可比负重，保留每次的实际有效组数。 */
export function recentWorkoutPerformance(logs: readonly WorkoutLog[], exerciseId: string, pendingLogId?: string): RecentWorkoutPerformance {
  const sessions: PerformedSession[] = [];
  if (!hasComparableWorkoutWeight(exerciseId)) return { sessions, sameTopSet: false };
  const repsPerSession: Map<number, number>[] = [];
  const seenLogs = new Set<string>();
  for (const log of workoutExerciseHistoryLogs(logs, exerciseId, pendingLogId)) {
    if (seenLogs.has(log.id)) continue;
    seenLogs.add(log.id);
    const byWeight = new Map<number, number>();
    let effectiveSets = 0;
    let countsKnown = true;
    let comparableSets = 0;
    let comparableDrops = 0;
    for (const exercise of log.exercises) {
      if (exercise.exerciseId !== exerciseId) continue;
      const recorded = readRecordedExercise(exercise);
      if (!recorded) continue;
      effectiveSets += recorded.totalSets;
      if (!recorded.groupCountsKnown) countsKnown = false;
      for (const set of recorded.sets) {
        if (!isComparableWorkoutSet(set)) continue;
        comparableSets++;
        if (set.type === 'drop') comparableDrops++;
        byWeight.set(set.weightKg, Math.max(byWeight.get(set.weightKg) ?? 0, set.reps));
      }
    }
    if (!byWeight.size) continue;
    const maxWeightKg = Math.max(...byWeight.keys());
    sessions.push({
      logId: log.id, localDate: log.localDate, completedAt: log.completedAt, maxWeightKg, repsAtMaxWeight: byWeight.get(maxWeightKg)!,
      effectiveSets: countsKnown ? effectiveSets : null, comparableSets, comparableDrops,
    });
    repsPerSession.push(byWeight);
    if (sessions.length === 3) break;
  }

  const [latest, previous, earliest] = sessions;
  if (!latest || !previous || !earliest) return { sessions, sameTopSet: false };
  const sameTopSet = sessions.every(({ maxWeightKg, repsAtMaxWeight }) => maxWeightKg === latest.maxWeightKg && repsAtMaxWeight === latest.repsAtMaxWeight);
  const [latestReps, previousReps, earliestReps] = repsPerSession;
  let sameWeight: RecentWorkoutPerformance['sameWeight'];
  for (const [weightKg, reps] of latestReps!) {
    const previousCount = previousReps!.get(weightKg);
    const earliestCount = earliestReps!.get(weightKg);
    if (previousCount === undefined || earliestCount === undefined || (sameWeight && weightKg <= sameWeight.weightKg)) continue;
    sameWeight = { weightKg, reps: [reps, previousCount, earliestCount] };
  }
  return { sessions, sameTopSet, ...(sameWeight ? { sameWeight } : {}) };
}

function positiveInteger(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

function decimalParts(value: number) {
  const [mantissa = '', exponent = '0'] = String(value).split('e');
  const [whole = '', fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

/** 按输入的十进制精度相加，避免带入浮点数加法产生的多余尾数。 */
function addWorkoutWeight(weightKg: number, incrementKg: number): number {
  const weight = decimalParts(weightKg);
  const increment = decimalParts(incrementKg);
  const places = Math.max(weight.places, increment.places);
  const sum = weight.digits * 10n ** BigInt(places - weight.places) + increment.digits * 10n ** BigInt(places - increment.places);
  return Number(`${sum}e${-places}`);
}

/** 整练任一原行被缩短、省略或替换，都不能把这次训练视作普通处方。 */
function ordinarySnapshot(snapshot: WorkoutTargetSnapshot, sessionId: string) {
  return !snapshot.isDeload && snapshot.sessionIds.includes(sessionId) && snapshot.rows.length > 0
    && snapshot.rows.every((row) => row.originalExerciseId === row.exerciseId && row.originalSets === row.targetSets && row.targetSets > 0);
}

type PrescriptionComparison = { status: 'same' } | { status: 'different' | 'unknown'; reason: string };

const repRange = ({ repMin, repMax }: Pick<WorkoutTargetPrescriptionEvidence, 'repMin' | 'repMax'>) =>
  repMin === null || repMax === null ? '未设置' : repMin === repMax ? `${repMin} 次` : `${repMin}–${repMax} 次`;
const seconds = (value: number | null) => value === null ? '未设置' : `${value} 秒`;

function prescriptionChanges(previous: WorkoutTargetPrescriptionEvidence, current: WorkoutTargetPrescriptionEvidence) {
  const changes: string[] = [];
  if (sameWorkoutTargetPrescription(previous, current)) return changes;
  if (previous.repMin !== current.repMin || previous.repMax !== current.repMax) changes.push(`次数 ${repRange(previous)} → ${repRange(current)}`);
  if (previous.durationSeconds !== current.durationSeconds) changes.push(`时长 ${seconds(previous.durationSeconds)} → ${seconds(current.durationSeconds)}`);
  if (previous.restSeconds !== current.restSeconds) changes.push(`组间休息 ${seconds(previous.restSeconds)} → ${seconds(current.restSeconds)}`);
  return changes;
}

/** 只核对开练时的超级组证据。手动选组可限定到所属超级组，其他组变化不影响该原行。 */
export function compareWorkoutTargetSuperset(
  previous: Pick<WorkoutTargetSnapshot, 'supersets'>, current: Pick<WorkoutTargetSnapshot, 'supersets'>, planExerciseId?: string,
): PrescriptionComparison {
  if (!previous.supersets || !current.supersets) return { status: 'unknown', reason: '缺少本次或上次的超级组证据，无法核对成员、顺序和轮休。' };
  const before = planExerciseId ? previous.supersets.filter(({ exerciseIds }) => exerciseIds.includes(planExerciseId)) : previous.supersets;
  const now = planExerciseId ? current.supersets.filter(({ exerciseIds }) => exerciseIds.includes(planExerciseId)) : current.supersets;
  if (samePlanSupersets(before, now)) return { status: 'same' };
  if (!before.length || !now.length) return { status: 'different', reason: before.length ? '取消了超级组。' : '增加了超级组。' };
  const sameOrder = before.length === now.length && before.every(({ exerciseIds }, index) =>
    exerciseIds.length === now[index]!.exerciseIds.length && exerciseIds.every((id, position) => now[index]!.exerciseIds[position] === id));
  if (!sameOrder) return { status: 'different', reason: '超级组成员或顺序有变化。' };
  const rest = before.flatMap(({ restSeconds }, index) => restSeconds === now[index]!.restSeconds ? [] : [
    `${before.length > 1 ? `第 ${index + 1} 个超级组 ` : ''}${restSeconds} 秒 → ${now[index]!.restSeconds} 秒`,
  ]);
  return { status: 'different', reason: `超级组轮休有变化。${rest.join('，')}。` };
}

/** 比较开练时的原处方。旧快照可说明组数，但不能证明次数、时长和休息一致。 */
export function compareWorkoutOriginalTargets(previous: WorkoutTargetSnapshot, current: WorkoutTargetSnapshot): PrescriptionComparison {
  if (previous.isDeload !== current.isDeload || previous.sessionIds.length !== current.sessionIds.length
    || previous.sessionIds.some((id, index) => current.sessionIds[index] !== id) || previous.rows.length !== current.rows.length) {
    return { status: 'different', reason: '本次与上次的计划单元或原行不同。' };
  }
  const changes: string[] = [];
  const missing: number[] = [];
  for (const [index, row] of previous.rows.entries()) {
    const other = current.rows[index]!;
    if (row.planExerciseId !== other.planExerciseId || row.originalExerciseId !== other.originalExerciseId || row.originalSets !== other.originalSets) {
      return { status: 'different', reason: '本次与上次的原动作、顺序或目标组数不同。' };
    }
    const before = row.prescriptionEvidence?.original;
    const now = other.prescriptionEvidence?.original;
    if (!before || !now) missing.push(index + 1);
    else {
      const fields = prescriptionChanges(before, now);
      if (fields.length) changes.push(`第 ${index + 1} 项${fields.join('，')}`);
    }
  }
  const supersets = compareWorkoutTargetSuperset(previous, current);
  if (changes.length || supersets.status === 'different') return { status: 'different', reason: [
    changes.length ? `原处方有变化。${changes.join('。')}。` : '', supersets.status === 'different' ? supersets.reason : '',
  ].filter(Boolean).join('') };
  if (missing.length) return { status: 'unknown', reason: `第 ${missing.join('、')} 项缺少本次或上次的原处方证据，无法核对次数、时长和组间休息。` };
  return supersets;
}

export function sameWorkoutOriginalTargets(previous: WorkoutTargetSnapshot, current: WorkoutTargetSnapshot) {
  return compareWorkoutOriginalTargets(previous, current).status === 'same';
}

function changedWorkoutTargetPrescription(snapshot: WorkoutTargetSnapshot) {
  for (const [index, row] of snapshot.rows.entries()) {
    const evidence = row.prescriptionEvidence;
    if (evidence?.target) {
      const changes = prescriptionChanges(evidence.original, evidence.target);
      if (changes.length) return `第 ${index + 1} 项开练时临时调整了处方。${changes.join('，')}。`;
    }
  }
}

function ordinaryRows(workout: PlanWorkoutDraft | PlanWorkoutLog, snapshot: WorkoutTargetSnapshot) {
  if (workout.exercises.length !== snapshot.rows.length) return false;
  const byId = new Map(workout.exercises.map((exercise) => [exercise.planExerciseId, exercise]));
  return snapshot.rows.every((target) => {
    const row = byId.get(target.planExerciseId);
    if (!row || row.source || row.plannedSequenceLimit !== undefined || row.exerciseId !== target.exerciseId
      || row.plannedSetCount !== target.targetSets || 'finish' in row && row.finish) return false;
    if ('completedAt' in workout) return true;
    if (!row.exerciseInstanceId || !row.sets) return false;
    const captured = target.prescriptionEvidence?.target;
    if (captured && (!('prescriptionTargets' in row) || !row.prescriptionTargets
      || !sameWorkoutTargetPrescription(captured, workoutTargetPrescriptionEvidence(draftReferencePrescription(row))))) return false;
    const scope = { draftId: workout.id, exerciseInstanceId: row.exerciseInstanceId };
    const planned = new Set<number>();
    for (const set of row.sets) {
      const sequence = workoutSetSequence(scope, set.id);
      if (sequence !== null && sequence < target.targetSets && set.type === target.type
        && !isGeneratedWarmupSet(scope, set.id) && !set.split?.endedWith) planned.add(sequence);
    }
    return planned.size === target.targetSets;
  });
}

export function workoutDraftTargetPrescription(draft: WorkoutDraft, exercise: WorkoutDraftExercise): WorkoutReferencePrescription | undefined {
  if (draft.source !== 'plan' || !draft.targetSnapshot || !exercise.prescriptionTargets || !exercise.planExerciseId
    || !ordinarySnapshot(draft.targetSnapshot, draft.planSessionId) || !ordinaryRows(draft, draft.targetSnapshot)
    || compareWorkoutTargetSuperset(draft.targetSnapshot, { supersets: draft.supersets ?? [] }).status !== 'same'
    || draft.targetSnapshot.rows.some((row) => !row.prescriptionEvidence?.target) || changedWorkoutTargetPrescription(draft.targetSnapshot)
    || !draft.targetSnapshot.rows.some((row) => row.planExerciseId === exercise.planExerciseId && row.type === 'working')) return;
  return draftReferencePrescription(exercise);
}

function editableTargetSequence(draft: WorkoutDraft, exercise: WorkoutDraftExercise, setId: string) {
  if (draft.pausedAt || !draft.exercises.includes(exercise)) return null;
  const set = exercise.sets.find((item) => item.id === setId);
  const scope = { draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId };
  const sequence = workoutSetSequence(scope, setId);
  return set?.type === 'working' && !set.split && set.confirmedAt === undefined && !isGeneratedWarmupSet(scope, setId)
    && sequence !== null && sequence < exercise.plannedSetCount ? sequence : null;
}

export function canApplyWorkoutTarget(draft: WorkoutDraft, exercise: WorkoutDraftExercise, setId: string): boolean {
  return !!workoutDraftTargetPrescription(draft, exercise) && editableTargetSequence(draft, exercise, setId) !== null;
}

interface TargetProof {
  key: string;
  owner: object;
  source: PlanWorkoutLog;
  rule: WorkoutTargetRule;
  set: WorkoutSetDraft | undefined;
  reviewed?: WorkoutTargetAssessment;
}

// 凭据只随本次核对或原参考存活，不缓存历史查询结果。
const proofs = new WeakMap<WorkoutTargetAssessment | WorkoutTargetReference, TargetProof>();

function matchesProof(expected: TargetProof | undefined, current: TargetProof | undefined) {
  return !!expected && !!current && expected.key === current.key && expected.source === current.source
    && expected.owner === current.owner && expected.rule === current.rule && expected.set === current.set;
}

/** 先锁定最近同单元与最近同动作。任一来源不符合都只显示历史事实，不能向前翻找达标场次。 */
export function assessWorkoutTarget(
  logs: readonly WorkoutLog[], basis: WorkoutTargetBasis | undefined, rule: WorkoutTargetRule | undefined,
  options: WorkoutTargetAssessmentOptions = {},
): WorkoutTargetAssessment {
  let ruleDifference: WorkoutTargetRuleDifference | undefined;
  const blocked = (reason: string): WorkoutTargetAssessment => ({ status: 'blocked', key: reason, reason, ...(ruleDifference ? { ruleDifference } : {}) });
  if (!basis) return blocked('缺少本次计划原行，暂不提供加重参考。');
  const { planId, planSessionId, planExerciseId, exerciseId, prescription, targetSnapshot, draft, exercise, setId } = basis;
  if (!targetSnapshot) return blocked('本次没有开练目标记录。');
  if (targetSnapshot.isDeload) return blocked('本次为减量训练。');
  if (!ordinarySnapshot(targetSnapshot, planSessionId) || draft && !ordinaryRows(draft, targetSnapshot)) {
    return blocked('本次有缩组、替换或其他临时调整。');
  }
  if (draft) {
    const layout = compareWorkoutTargetSuperset(targetSnapshot, { supersets: draft.supersets ?? [] });
    if (layout.status === 'different') return blocked(`本次超级组与开练安排不同。${layout.reason}`);
    if (layout.status === 'unknown') return blocked(layout.reason);
  }
  const currentChange = changedWorkoutTargetPrescription(targetSnapshot);
  if (currentChange) return blocked(`本次${currentChange}`);
  const target = targetSnapshot.rows.find((row) => row.planExerciseId === planExerciseId);
  if (!target || target.exerciseId !== exerciseId || target.type !== 'working' || !hasComparableWorkoutWeight(exerciseId)
    || !prescription || prescription.durationSeconds !== undefined || target.targetSets !== prescription.sets
    || !positiveInteger(prescription.sets) || !positiveInteger(prescription.repMin) || !positiveInteger(prescription.repMax)
    || prescription.repMin > prescription.repMax) return blocked('需要可核对的普通负重正式组和原定次数范围。');
  const captured = target.prescriptionEvidence?.target;
  if (!captured) return blocked('本次缺少开练处方记录。无法核对原定次数、时长和组间休息。');
  const changed = prescriptionChanges(captured, workoutTargetPrescriptionEvidence(prescription));
  if (changed.length) return blocked(`本组与开练目标不同。${changed.join('，')}。`);
  const currentSet = exercise?.sets.find((set) => set.id === setId);
  let selectedSequence = 0;
  if (draft) {
    const focus = currentWorkoutFocus(draft.exercises, draft.supersets);
    const sequence = exercise && setId && focus?.setId === setId && focus.exerciseInstanceId === exercise.exerciseInstanceId
      ? editableTargetSequence(draft, exercise, setId) : null;
    if (sequence === null) return blocked('当前组不能带入目标参考。');
    selectedSequence = sequence;
  }
  if (!rule?.enabled) return blocked('还没有启用该动作的加重规则。');
  const { incrementKg, repMin, repMax } = rule;
  if (typeof incrementKg !== 'number' || !Number.isFinite(incrementKg) || incrementKg <= 0
    || !positiveInteger(repMin) || !positiveInteger(repMax) || repMin > repMax) return blocked('请先核对步长与次数范围。');
  if (prescription.repMin !== repMin || prescription.repMax !== repMax) {
    ruleDifference = { plan: { repMin: prescription.repMin, repMax: prescription.repMax }, rule: { repMin, repMax } };
  }

  const now = options.now ?? options.before ?? new Date().toISOString();
  const before = draft?.startedAt ?? options.before ?? now;
  if (!Number.isFinite(Date.parse(now)) || !Number.isFinite(Date.parse(before)) || Date.parse(before) > Date.parse(now)) {
    return blocked('训练日期异常，无法核对间隔。');
  }
  const window = workoutReferenceLogs(logs, { before, excludeDraftId: draft?.id ?? options.excludeDraftId, pendingLogId: options.pendingLogId });
  const latest = window.find((log): log is PlanWorkoutLog => log.source === 'plan' && log.planId === planId && log.planSessionId === planSessionId);
  const action = window.find((log) => log.exercises.some((item) => item.exerciseId === exerciseId));
  if (!latest) return blocked('暂无同一计划单元的记录。');
  const view = options.byLog?.get(latest.id);
  if (view?.duplicateLogId || (view && view.branches.length > 1)) return blocked('上次记录有重复标识或更正冲突，请先核对。');
  if (view?.diagnostics.length) return blocked('上次记录存在无效或不完整的更正，请先核对来源。');
  const previous = latest.targetSnapshot;
  if (!previous || !latest.sourceDraftId) return blocked('上次同单元缺少开练目标记录。');
  if (previous.isDeload) return blocked('上次同单元是减量训练。');
  if (previous.supersetsChanged) return blocked('上次训练的超级组布局在开练后变化，请先核对。');
  if (!ordinarySnapshot(previous, planSessionId) || !ordinaryRows(latest, previous)) return blocked('上次同单元有缩组、替换或未完成的安排。');
  const previousChange = changedWorkoutTargetPrescription(previous);
  if (previousChange) return blocked(`上次${previousChange}`);
  const comparison = compareWorkoutOriginalTargets(previous, targetSnapshot);
  if (comparison.status !== 'same') return blocked(comparison.reason);
  if (latest !== action) return blocked('最近一次该动作来自其他训练，不能沿用更早的达标记录。');
  const matches = latest.exercises.filter((item) => item.exerciseId === exerciseId);
  const [row] = matches;
  if (matches.length !== 1 || !row?.exerciseInstanceId || row.planExerciseId !== planExerciseId || row.setModel !== 'confirmed'
    || window.some((other) => other !== latest && other.id === latest.id)) return blocked('无法唯一核对上次原动作和正式组。');
  const recorded = readRecordedExercise(row);
  const goals = projectWorkoutGoals(latest);
  if (!recorded || !goals || goals.completedSets !== goals.targetSets) return blocked('上次原定目标组未全部完成，额外组不能补位。');
  const scope = { draftId: latest.sourceDraftId, exerciseInstanceId: row.exerciseInstanceId };
  const sequences = new Set<number>();
  let previousWeightKg: number | undefined;
  let achievedReps = Infinity;
  let sourceSet: WorkoutSetDraft | undefined;
  for (const set of recorded.sets) {
    const sequence = workoutSetSequence(scope, set.id);
    if (sequence === null || sequence >= prescription.sets || isGeneratedWarmupSet(scope, set.id)) continue;
    if (sequences.has(sequence) || set.type !== 'working' || !isComparableWorkoutSet(set) || set.reps < repMax
      || previousWeightKg !== undefined && previousWeightKg !== set.weightKg) {
      return blocked('上次各目标组须以相同负重完成，并都达到所设次数上限。');
    }
    if (sequence === selectedSequence) sourceSet = set;
    previousWeightKg = set.weightKg;
    achievedReps = Math.min(achievedReps, set.reps);
    sequences.add(sequence);
  }
  if (!sourceSet || sequences.size !== prescription.sets || previousWeightKg === undefined) return blocked('缺少可核对的原正式组。');
  const day = toLocalDateKey(new Date(now));
  if (!calendarOpeningDate(latest.localDate, '')) return blocked('上次记录的日期异常，无法核对间隔。');
  const intervalDays = localDateKeyDistance(latest.localDate, day);
  if (intervalDays < 0) return blocked('上次记录的日期晚于当前日期。');
  const evidence: WorkoutTargetEvidence = {
    planId, planSessionId, planExerciseId, exerciseId, logId: latest.id, localDate: latest.localDate, intervalDays,
    exerciseInstanceId: row.exerciseInstanceId, exerciseNumber: latest.exercises.indexOf(row) + 1,
    setId: sourceSet.id, setNumber: row.sets!.indexOf(sourceSet) + 1,
  };
  const key = JSON.stringify([evidence, draft?.id, setId, currentSet?.weightKg, currentSet?.reps, prescription.sets,
    previousWeightKg, achievedReps, repMin, repMax, incrementKg, targetSnapshot.supersets, targetSnapshot.rows.map(({ prescriptionEvidence }) => prescriptionEvidence)]);
  const proof: TargetProof = {
    key, owner: basis.plan ?? targetSnapshot, source: latest, rule, set: currentSet,
  };
  if (intervalDays >= WORKOUT_TARGET_REVIEW_DAYS || ruleDifference) {
    const reviewed = options.reviewed;
    if (!reviewed || reviewed.status !== 'review' || !matchesProof(proofs.get(reviewed), proof)) {
      const reason = [intervalDays >= WORKOUT_TARGET_REVIEW_DAYS ? '距上次记录较久。' : '', ruleDifference
        ? `原计划次数 ${repRange(ruleDifference.plan)}，当前规则 ${repRange(ruleDifference.rule)}。` : '', '请核对后再查看参考。'].join('');
      const result: WorkoutTargetAssessment = { key, status: 'review', evidence, reason, ...(ruleDifference ? { ruleDifference } : {}) };
      proofs.set(result, proof);
      return result;
    }
    proof.reviewed = reviewed;
  }
  const weightKg = addWorkoutWeight(previousWeightKg, incrementKg);
  if (!Number.isFinite(weightKg) || weightKg <= previousWeightKg) return blocked('无法按当前步长计算合理数值。');
  const reference = Object.freeze({
    weightKg, reps: repMin, previousWeightKg, previousLogId: latest.id, previousLocalDate: latest.localDate,
    targetSets: prescription.sets, achievedReps, incrementKg,
  });
  proofs.set(reference, proof);
  return { key, status: 'ready', evidence, reference, ...(ruleDifference ? { ruleDifference } : {}) };
}

export function workoutTargetReference(
  logs: readonly WorkoutLog[], opts: WorkoutTargetBasis & WorkoutTargetAssessmentOptions & { rule: WorkoutTargetRule | undefined },
): WorkoutTargetReference | null {
  return assessWorkoutTarget(logs, opts, opts.rule, opts).reference ?? null;
}

/** 只接受本次发出的原参考。按最新生效历史、日期、规则、组和输入重新检查，再走普通编辑。 */
export function applyWorkoutTargetToDraft(
  draft: WorkoutDraft, scope: WorkoutTargetSetScope, proposed: WorkoutTargetReference,
  logs: readonly WorkoutLog[], rule: WorkoutTargetRule | undefined, now: string, pendingLogId?: string,
  byLog?: WorkoutLogHistory['byLog'],
): WorkoutDraftEditResult {
  const original = proofs.get(proposed);
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === scope.exerciseInstanceId);
  if (draft.id !== scope.draftId || !exercise || !original) return { status: 'blocked', message: '这个训练组或参考已变化，请重新查看。' };
  const basis = draftWorkoutTargetBasis(draft, exercise, scope.setId);
  const current = assessWorkoutTarget(logs, basis, rule, { now, pendingLogId, byLog, reviewed: original.reviewed }).reference;
  if (!current || !matchesProof(original, proofs.get(current))) return { status: 'blocked', message: '记录、规则或当前输入已变化，请重新核对。' };
  return applyWorkoutDraftSetCommand(draft, { ...scope, kind: 'edit', patch: { weightKg: current.weightKg, reps: current.reps } }, now);
}
